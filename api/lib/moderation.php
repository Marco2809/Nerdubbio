<?php
require_once __DIR__ . '/social.php';
require_once __DIR__ . '/uploads.php';

const REPORT_REASONS = ['spam', 'hate', 'harassment', 'sexual', 'violence', 'illegal', 'spoiler', 'other'];
// Con tre segnalazioni di persone diverse il commento si nasconde da solo, in attesa di una verifica.
const REPORTS_TO_HIDE = 3;

/** C'è un blocco tra i due, in qualunque direzione? */
function block_between(PDO $pdo, string $a, string $b): bool {
    $q = $pdo->prepare('SELECT 1 FROM user_blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?) LIMIT 1');
    $q->execute([$a, $b, $b, $a]);
    return (bool) $q->fetch();
}

function has_blocked(PDO $pdo, string $blocker, string $blocked): bool {
    $q = $pdo->prepare('SELECT 1 FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?');
    $q->execute([$blocker, $blocked]);
    return (bool) $q->fetch();
}

function blocks_list(PDO $pdo, string $userId): array {
    $q = $pdo->prepare(
        'SELECT p.handle, p.display_name, p.avatar_url FROM user_blocks b
         JOIN profiles p ON p.id = b.blocked_id WHERE b.blocker_id = ? ORDER BY b.created_at DESC'
    );
    $q->execute([$userId]);
    return ['blocked' => $q->fetchAll()];
}

function block_user(PDO $pdo, string $userId, string $handle): array {
    $target = social_find_user_by_handle($pdo, $handle);
    if (!$target) api_err('user_not_found', 404);
    $other = (string) $target['id'];
    if ($other === $userId) api_err('cannot_block_self', 400);

    $pdo->beginTransaction();
    try {
        $pdo->prepare('INSERT IGNORE INTO user_blocks (blocker_id, blocked_id) VALUES (?, ?)')->execute([$userId, $other]);
        $pair = [$userId, $other, $other, $userId];
        $pdo->prepare('DELETE FROM friendships WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)')->execute($pair);
        $pdo->prepare('DELETE FROM recommendations WHERE (from_user = ? AND to_user = ?) OR (from_user = ? AND to_user = ?)')->execute($pair);
        // Ognuno esce dai gruppi dell'altro; in quelli di terzi decide chi li ha creati.
        $pdo->prepare('DELETE gm FROM group_members gm JOIN groups g ON g.id = gm.group_id
                       WHERE (g.owner_id = ? AND gm.user_id = ?) OR (g.owner_id = ? AND gm.user_id = ?)')->execute($pair);
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        error_log('block_user: ' . $e->getMessage());
        api_err('block_failed', 500);
    }
    return blocks_list($pdo, $userId);
}

function unblock_user(PDO $pdo, string $userId, string $handle): array {
    // Direttamente dal profilo: si deve poter sbloccare anche chi nel frattempo è stato sospeso.
    $pdo->prepare('DELETE b FROM user_blocks b JOIN profiles p ON p.id = b.blocked_id WHERE b.blocker_id = ? AND p.handle = ?')
        ->execute([$userId, $handle]);
    return blocks_list($pdo, $userId);
}

/** Segnala un commento (id) o un profilo (nome utente). Una volta sola per persona. */
function report_content(PDO $pdo, string $userId, array $body): array {
    $kind   = (string) ($body['kind'] ?? '');
    $target = (string) ($body['target'] ?? '');
    $reason = (string) ($body['reason'] ?? '');
    $note   = mb_substr(trim((string) ($body['note'] ?? '')), 0, 500);
    if (!in_array($kind, ['comment', 'profile'], true) || !in_array($reason, REPORT_REASONS, true)) {
        api_err('invalid_report', 400);
    }
    throttle($pdo, 'report', $userId, 30, 60);

    if ($kind === 'comment') {
        $q = $pdo->prepare('SELECT id, user_id, body, media_url FROM media_comments WHERE id = ? AND deleted_at IS NULL');
        $q->execute([$target]);
        $row = $q->fetch();
        if (!$row) api_err('comment_not_found', 404);
        [$id, $owner] = [$row['id'], $row['user_id']];
        $snapshot = trim($row['body'] . "\n" . ($row['media_url'] ?? ''));
    } else {
        $row = social_find_user_by_handle($pdo, $target);
        if (!$row) api_err('user_not_found', 404);
        $id = $owner = $row['id'];
        $snapshot = trim(($row['display_name'] ?? '') . "\n" . ($row['bio'] ?? '') . "\n" . ($row['avatar_url'] ?? ''));
    }
    if ($owner === $userId) api_err('cannot_report_self', 400);

    // Se era già stata esaminata, la nuova segnalazione della stessa persona la riapre, a meno che
    // chi modera abbia già detto che quello stesso contenuto va bene.
    $pdo->prepare(
        'INSERT INTO content_reports (id, reporter_id, kind, target_id, target_user_id, reason, note, snapshot)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE reason = VALUES(reason), note = VALUES(note), created_at = NOW(),
           resolved_at = IF(resolution = \'keep\' AND snapshot <=> VALUES(snapshot), resolved_at, NULL),
           resolution = IF(resolved_at IS NULL, NULL, resolution), snapshot = VALUES(snapshot)'
    )->execute([uuid(), $userId, $kind, $id, $owner, $reason, $note !== '' ? $note : null, $snapshot]);

    if ($kind === 'comment') {
        $n = $pdo->prepare("SELECT COUNT(*) FROM content_reports WHERE kind = 'comment' AND target_id = ? AND resolved_at IS NULL");
        $n->execute([$id]);
        if ((int) $n->fetchColumn() >= REPORTS_TO_HIDE) {
            $pdo->prepare('UPDATE media_comments SET hidden_at = COALESCE(hidden_at, NOW()) WHERE id = ?')->execute([$id]);
        }
    }
    return ['ok' => true];
}

// --- Solo per chi modera ---------------------------------------------------------------------------

// Il titolo commentato, preso dalla libreria di chiunque ce l'abbia.
const MODERATION_TITLE = "(SELECT MAX(um.title) FROM user_media um WHERE um.media_key = CONCAT(c.media_type, '-', c.tmdb_id)) AS media_title";

function moderation_media(array $row): ?array {
    if (empty($row['media_type'])) return null;
    return ['type' => $row['media_type'], 'id' => (int) $row['tmdb_id'], 'title' => $row['media_title']];
}

function moderation_queue(PDO $pdo): array {
    $items = [];
    $reports = $pdo->query(
        'SELECT r.kind, r.target_id, r.target_user_id, r.reason, r.note, r.snapshot, r.created_at,
                p.handle, p.display_name, p.avatar_url, c.body, c.media_url, c.hidden_at, c.deleted_at,
                c.media_type, c.tmdb_id, u.suspended_at, ' . MODERATION_TITLE . '
         FROM content_reports r
         JOIN profiles p ON p.id = r.target_user_id
         JOIN users u ON u.id = p.id
         LEFT JOIN media_comments c ON r.kind = \'comment\' AND c.id = r.target_id
         WHERE r.resolved_at IS NULL ORDER BY r.created_at ASC LIMIT 200'
    );
    foreach ($reports->fetchAll() as $r) {
        $key = $r['kind'] . ':' . $r['target_id'];
        $items[$key] ??= [
            'kind'      => $r['kind'],
            'target_id' => $r['target_id'],
            'author'    => ['handle' => $r['handle'], 'display_name' => $r['display_name'], 'avatar_url' => $r['avatar_url']],
            'text'      => $r['body'] ?? $r['snapshot'],
            'image'     => $r['media_url'] ?? null,
            'hidden'    => !empty($r['hidden_at']) || !empty($r['deleted_at']),
            'since'     => $r['created_at'],
            'suspended' => $r['suspended_at'] !== null,
            'media'     => moderation_media($r),
            'reports'   => [],
        ];
        $items[$key]['reports'][] = ['reason' => $r['reason'], 'note' => $r['note'], 'snapshot' => $r['snapshot']];
    }
    $images = $pdo->query(
        'SELECT c.id, c.body, c.media_url, c.created_at, c.media_type, c.tmdb_id, p.handle, p.display_name, p.avatar_url,
                u.suspended_at, ' . MODERATION_TITLE . '
         FROM media_comments c JOIN profiles p ON p.id = c.user_id JOIN users u ON u.id = p.id
         WHERE c.image_pending = 1 AND c.hidden_at IS NULL AND c.deleted_at IS NULL ORDER BY c.created_at ASC LIMIT 100'
    );
    foreach ($images->fetchAll() as $c) {
        $items['comment:' . $c['id']] ??= [
            'kind' => 'comment', 'target_id' => $c['id'], 'text' => $c['body'], 'image' => $c['media_url'], 'hidden' => false,
            'author' => ['handle' => $c['handle'], 'display_name' => $c['display_name'], 'avatar_url' => $c['avatar_url']],
            'since' => $c['created_at'], 'reports' => [], 'suspended' => $c['suspended_at'] !== null, 'media' => moderation_media($c),
        ];
    }
    $suspended = $pdo->query(
        'SELECT p.handle, p.display_name, p.avatar_url, u.suspended_at AS since
         FROM users u JOIN profiles p ON p.id = u.id WHERE u.suspended_at IS NOT NULL ORDER BY u.suspended_at DESC'
    );
    return ['items' => array_values($items), 'suspended' => $suspended->fetchAll()];
}

/** keep: va bene così. remove: si nasconde (o si azzera il profilo). suspend: in più la persona non entra. */
function moderation_resolve(PDO $pdo, array $body): array {
    $kind   = (string) ($body['kind'] ?? '');
    $id     = (string) ($body['target_id'] ?? '');
    $action = (string) ($body['action'] ?? '');
    if (!in_array($kind, ['comment', 'profile'], true) || !in_array($action, ['keep', 'remove', 'suspend'], true)) {
        api_err('invalid_action', 400);
    }
    $q = $pdo->prepare($kind === 'comment' ? 'SELECT user_id FROM media_comments WHERE id = ?' : 'SELECT id FROM users WHERE id = ?');
    $q->execute([$id]);
    $owner = $q->fetchColumn();
    if (!$owner) api_err($kind === 'comment' ? 'comment_not_found' : 'user_not_found', 404);
    if ($action === 'suspend' && has_role($pdo, (string) $owner, 'admin')) api_err('cannot_suspend_admin', 403);

    $pdo->beginTransaction();
    try {
        if ($kind === 'comment') {
            $pdo->prepare($action === 'keep'
                ? 'UPDATE media_comments SET hidden_at = NULL, image_pending = 0 WHERE id = ?'
                : 'UPDATE media_comments SET hidden_at = COALESCE(hidden_at, NOW()) WHERE id = ?')->execute([$id]);
        } elseif ($action !== 'keep') {
            $pdo->prepare('UPDATE profiles SET display_name = handle, bio = NULL, avatar_url = NULL WHERE id = ?')->execute([$id]);
        }
        if ($action === 'suspend') {
            $pdo->prepare('UPDATE users SET suspended_at = NOW() WHERE id = ?')->execute([$owner]);
        }
        $pdo->prepare('UPDATE content_reports SET resolved_at = NOW(), resolution = ? WHERE kind = ? AND target_id = ? AND resolved_at IS NULL')
            ->execute([$action, $kind, $id]);
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        error_log('moderation_resolve: ' . $e->getMessage());
        api_err('moderation_failed', 500);
    }
    return moderation_queue($pdo);
}

function moderation_restore(PDO $pdo, string $handle): array {
    $pdo->prepare('UPDATE users u JOIN profiles p ON p.id = u.id SET u.suspended_at = NULL WHERE p.handle = ?')->execute([$handle]);
    return moderation_queue($pdo);
}
