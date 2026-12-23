<?php

const COMMENT_BODY_MAX = 2000;
const COMMENT_LIST_LIMIT = 30;

/**
 * Cosa può vedere chi legge: niente di cancellato, nascosto dalla moderazione, di persone sospese o
 * bloccate (nei due sensi), né ciò che ha già segnalato. Un proprio commento nascosto resta visibile
 * a chi l'ha scritto. Vuole cinque volte l'id di chi legge: comment_viewer().
 */
function comment_visible(string $c): string {
    return "$c.deleted_at IS NULL AND ($c.hidden_at IS NULL OR $c.user_id = ?)
        AND NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_id = ? AND ub.blocked_id = $c.user_id)
                                                        OR (ub.blocked_id = ? AND ub.blocker_id = $c.user_id))
        AND NOT EXISTS (SELECT 1 FROM users su WHERE su.id = $c.user_id AND su.suspended_at IS NOT NULL AND su.id <> ?)
        AND NOT EXISTS (SELECT 1 FROM content_reports cr WHERE cr.reporter_id = ? AND cr.kind = 'comment' AND cr.target_id = $c.id)";
}

function comment_viewer(string $viewerId): array {
    return array_fill(0, 5, $viewerId);
}

function comments_media_key(string $type, int $tmdbId): string {
    return $type . '-' . $tmdbId;
}

function comments_row_to_json(array $row, string $viewerId): array {
    $mine = ($row['user_id'] ?? '') === $viewerId;
    // Un'immagine caricata la vedono gli altri solo dopo la verifica.
    $pending = !empty($row['image_pending']);
    return [
        'id'         => $row['id'],
        'body'       => $row['body'],
        'media_url'  => $pending && !$mine ? null : ($row['media_url'] ?? null),
        'image_pending' => $pending,
        'hidden'     => !empty($row['hidden_at']),
        'spoiler'    => !empty($row['spoiler']),
        'rating'     => isset($row['rating']) && $row['rating'] !== null ? (int) $row['rating'] : null,
        'parent_id'  => $row['parent_id'] ?? null,
        'reply_count' => isset($row['reply_count']) ? (int) $row['reply_count'] : 0,
        'created_at' => $row['created_at'],
        'is_mine'    => $mine,
        'author'     => [
            'id'           => $row['user_id'],
            'handle'       => $row['handle'],
            'display_name' => $row['display_name'],
            'avatar_url'   => $row['avatar_url'],
        ],
        'author_status'   => $row['media_status'] ?? null,
        'author_rating'   => isset($row['media_rating']) && $row['media_rating'] !== null ? (int) $row['media_rating'] : null,
        'author_language' => normalize_locale($row['author_language'] ?? 'it'),
    ];
}

function comments_friend_ids(PDO $pdo, string $userId): array {
    $stmt = $pdo->prepare(
        "SELECT CASE WHEN user_id = ? THEN friend_id ELSE user_id END AS fid
         FROM friendships
         WHERE status = 'accepted' AND (user_id = ? OR friend_id = ?)"
    );
    $stmt->execute([$userId, $userId, $userId]);
    return array_column($stmt->fetchAll(), 'fid');
}

/** Commenti-episodio dell'utente per una stagione (per il recap personale). */
function comments_mine_for_season(PDO $pdo, string $userId, string $mediaType, int $tmdbId, int $season): array {
    $stmt = $pdo->prepare(
        'SELECT season, episode, body, rating, created_at
         FROM media_comments
         WHERE user_id = ? AND media_type = ? AND tmdb_id = ? AND season = ?
           AND episode IS NOT NULL AND parent_id IS NULL AND deleted_at IS NULL
           AND body IS NOT NULL AND body <> ""
         ORDER BY episode ASC'
    );
    $stmt->execute([$userId, $mediaType, $tmdbId, $season]);
    $out = [];
    foreach ($stmt->fetchAll() as $r) {
        $out[] = [
            'season'     => (int) $r['season'],
            'episode'    => (int) $r['episode'],
            'body'       => (string) $r['body'],
            'rating'     => $r['rating'] !== null ? (int) $r['rating'] : null,
            'created_at' => $r['created_at'],
        ];
    }
    return ['comments' => $out];
}

const COMMENT_SELECT = "c.id, c.user_id, c.body, c.media_url, c.image_pending, c.hidden_at, c.spoiler, c.rating, c.parent_id, c.created_at,
                        p.handle, p.display_name, p.avatar_url,
                        um.status AS media_status, um.rating AS media_rating, us.language AS author_language";

function comments_list(
    PDO $pdo,
    string $viewerId,
    string $mediaType,
    int $tmdbId,
    string $scope = 'all',
    int $offset = 0,
    ?int $season = null,
    ?int $episode = null,
): array {
    if (!in_array($mediaType, ['tv', 'movie'], true)) api_err('invalid_media_type', 400);
    if ($tmdbId <= 0) api_err('invalid_tmdb_id', 400);
    if (!in_array($scope, ['all', 'friends'], true)) $scope = 'all';

    $offset = max(0, $offset);
    $limit = COMMENT_LIST_LIMIT;

    // Scope episodio vs titolo.
    $episodeScope = ($season !== null && $episode !== null);
    $scopeWhere = $episodeScope ? 'c.season = ? AND c.episode = ?' : 'c.season IS NULL AND c.episode IS NULL';
    $scopeParams = $episodeScope ? [$season, $episode] : [];

    $params = array_merge([$mediaType, $tmdbId], $scopeParams, comment_viewer($viewerId));
    $friendFilter = '';
    if ($scope === 'friends') {
        $friendIds = comments_friend_ids($pdo, $viewerId);
        $allowed = array_values(array_unique(array_merge([$viewerId], $friendIds)));
        $placeholders = implode(',', array_fill(0, count($allowed), '?'));
        $friendFilter = " AND c.user_id IN ($placeholders)";
        $params = array_merge($params, $allowed);
    }

    $where = "c.media_type = ? AND c.tmdb_id = ? AND $scopeWhere
              AND c.parent_id IS NULL AND " . comment_visible('c') . " $friendFilter";

    $countStmt = $pdo->prepare("SELECT COUNT(*) FROM media_comments c WHERE $where");
    $countStmt->execute($params);
    $total = (int) $countStmt->fetchColumn();

    $mediaKey = comments_media_key($mediaType, $tmdbId);
    $sql = "SELECT " . COMMENT_SELECT . ",
                   (SELECT COUNT(*) FROM media_comments r WHERE r.parent_id = c.id AND " . comment_visible('r') . ") AS reply_count
            FROM media_comments c
            JOIN profiles p ON p.id = c.user_id
            LEFT JOIN user_stats us ON us.user_id = c.user_id
            LEFT JOIN user_media um ON um.user_id = c.user_id AND um.media_key = ? AND " . tastes_visible('c.user_id') . "
            WHERE $where
            ORDER BY c.created_at DESC
            LIMIT $limit OFFSET " . (int) $offset;
    $stmt = $pdo->prepare($sql);
    $stmt->execute([...comment_viewer($viewerId), $mediaKey, ...tastes_viewer($viewerId), ...$params]);
    $rows = $stmt->fetchAll();

    return [
        'comments' => array_map(fn ($r) => comments_row_to_json($r, $viewerId), $rows),
        'total'    => $total,
        'has_more' => $offset + count($rows) < $total,
    ];
}

/** Reply (thread) di un commento, in ordine cronologico. */
function comments_replies(PDO $pdo, string $viewerId, string $parentId): array {
    $parent = $pdo->prepare('SELECT media_type, tmdb_id FROM media_comments WHERE id = ?');
    $parent->execute([$parentId]);
    $pRow = $parent->fetch();
    if (!$pRow) return ['replies' => []];

    $mediaKey = comments_media_key((string) $pRow['media_type'], (int) $pRow['tmdb_id']);
    $sql = "SELECT " . COMMENT_SELECT . "
            FROM media_comments c
            JOIN profiles p ON p.id = c.user_id
            LEFT JOIN user_stats us ON us.user_id = c.user_id
            LEFT JOIN user_media um ON um.user_id = c.user_id AND um.media_key = ? AND " . tastes_visible('c.user_id') . "
            WHERE c.parent_id = ? AND " . comment_visible('c') . "
            ORDER BY c.created_at ASC
            LIMIT 200";
    $stmt = $pdo->prepare($sql);
    $stmt->execute([$mediaKey, ...tastes_viewer($viewerId), $parentId, ...comment_viewer($viewerId)]);

    return ['replies' => array_map(fn ($r) => comments_row_to_json($r, $viewerId), $stmt->fetchAll())];
}

/** Conteggio commenti per episodio (per i badge nella lista episodi). */
function comments_counts(PDO $pdo, string $viewerId, string $mediaType, int $tmdbId): array {
    if (!in_array($mediaType, ['tv', 'movie'], true)) api_err('invalid_media_type', 400);
    if ($tmdbId <= 0) api_err('invalid_tmdb_id', 400);

    $stmt = $pdo->prepare(
        "SELECT season, episode, COUNT(*) AS n FROM media_comments c
         WHERE media_type = ? AND tmdb_id = ? AND season IS NOT NULL AND episode IS NOT NULL AND " . comment_visible('c') . "
         GROUP BY season, episode"
    );
    $stmt->execute([$mediaType, $tmdbId, ...comment_viewer($viewerId)]);
    $counts = [];
    foreach ($stmt->fetchAll() as $r) {
        $counts['S' . (int) $r['season'] . 'E' . (int) $r['episode']] = (int) $r['n'];
    }
    return ['counts' => $counts];
}

function comments_create(
    PDO $pdo,
    string $userId,
    string $mediaType,
    int $tmdbId,
    string $body,
    bool $spoiler = false,
    ?int $season = null,
    ?int $episode = null,
    ?string $parentId = null,
    ?int $rating = null,
    ?string $mediaUrl = null,
): array {
    if (!in_array($mediaType, ['tv', 'movie'], true)) api_err('invalid_media_type', 400);
    if ($tmdbId <= 0) api_err('invalid_tmdb_id', 400);

    $body = trim($body);
    $mediaUrl = trim((string) $mediaUrl);
    $pending = 0;
    if ($mediaUrl === '') {
        $mediaUrl = null;
    } elseif (($file = upload_name($mediaUrl)) !== null) {
        if (!upload_is_mine($pdo, $userId, $file)) api_err('invalid_media_url', 400);
        $pending = 1;
    } elseif (mb_strlen($mediaUrl) > 512 || !preg_match('#^https://(?:media\d*|i)\.giphy\.com/[^\s"<>]+$#D', $mediaUrl)) {
        api_err('invalid_media_url', 400);
    }
    if ($body === '' && $mediaUrl === null) api_err('comment_empty', 400);
    if (mb_strlen($body) > COMMENT_BODY_MAX) {
        api_err('comment_too_long', 400, ['max' => COMMENT_BODY_MAX]);
    }
    $terms = $pdo->prepare('SELECT 1 FROM users WHERE id = ? AND terms_accepted_at IS NOT NULL');
    $terms->execute([$userId]);
    if (!$terms->fetch()) api_err('terms_required', 403);
    content_require_clean($body);

    // Una reply eredita il contesto (episodio/titolo) dal padre.
    if ($parentId !== null && $parentId !== '') {
        $p = $pdo->prepare('SELECT media_type, tmdb_id, season, episode FROM media_comments c WHERE id = ? AND ' . comment_visible('c'));
        $p->execute([$parentId, ...comment_viewer($userId)]);
        $pRow = $p->fetch();
        if (!$pRow) api_err('comment_not_found', 404);
        $mediaType = (string) $pRow['media_type'];
        $tmdbId    = (int) $pRow['tmdb_id'];
        $season    = $pRow['season'] !== null ? (int) $pRow['season'] : null;
        $episode   = $pRow['episode'] !== null ? (int) $pRow['episode'] : null;
    } else {
        $parentId = null;
    }

    $rating = $rating !== null ? max(1, min(10, $rating)) : null;

    $rate = $pdo->prepare(
        'SELECT COUNT(*) FROM media_comments
         WHERE user_id = ? AND created_at > DATE_SUB(NOW(), INTERVAL 1 HOUR)'
    );
    $rate->execute([$userId]);
    if ((int) $rate->fetchColumn() >= 40) api_err('comment_rate_limit', 429);

    $id = uuid();
    $pdo->prepare(
        'INSERT INTO media_comments (id, user_id, media_type, tmdb_id, season, episode, parent_id, body, media_url, image_pending, spoiler, rating)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )->execute([$id, $userId, $mediaType, $tmdbId, $season, $episode, $parentId, $body, $mediaUrl, $pending, $spoiler ? 1 : 0, $rating]);

    $stmt = $pdo->prepare(
        'SELECT ' . COMMENT_SELECT . '
         FROM media_comments c
         JOIN profiles p ON p.id = c.user_id
         LEFT JOIN user_stats us ON us.user_id = c.user_id
         LEFT JOIN user_media um ON um.user_id = c.user_id AND um.media_key = ? AND ' . tastes_visible('c.user_id') . '
         WHERE c.id = ?'
    );
    $stmt->execute([comments_media_key($mediaType, $tmdbId), ...tastes_viewer($userId), $id]);
    $row = $stmt->fetch();
    if (!$row) api_err('comment_create_failed', 500);

    return ['comment' => comments_row_to_json($row, $userId)];
}

function comments_delete(PDO $pdo, string $userId, string $commentId): array {
    $stmt = $pdo->prepare('SELECT user_id, media_url FROM media_comments WHERE id = ? AND deleted_at IS NULL');
    $stmt->execute([$commentId]);
    $row = $stmt->fetch();
    if (!$row) api_err('comment_not_found', 404);
    if ($row['user_id'] !== $userId) api_err('permission_denied', 403);

    // Cancellato davvero: resta solo il posto vuoto, che tiene in ordine le risposte.
    $pdo->prepare("UPDATE media_comments SET deleted_at = NOW(), body = '', media_url = NULL, rating = NULL, image_pending = 0 WHERE id = ?")
        ->execute([$commentId]);
    $file = upload_name($row['media_url']);
    if ($file !== null && upload_is_mine($pdo, $userId, $file)) {
        $used = $pdo->prepare('SELECT 1 FROM media_comments WHERE media_url = ? UNION SELECT 1 FROM profiles WHERE avatar_url = ?');
        $used->execute([$row['media_url'], $row['media_url']]);
        if (!$used->fetch()) {
            $pdo->prepare('DELETE FROM uploads WHERE name = ?')->execute([$file]);
            upload_unlink($file);
        }
    }
    return ['ok' => true];
}
