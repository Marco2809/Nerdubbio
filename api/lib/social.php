<?php
require_once __DIR__ . '/content.php';
require_once __DIR__ . '/moderation.php';

function social_public_card(array $row): array {
    return [
        'id'           => $row['id'] ?? null,
        'handle'       => $row['handle'],
        'display_name' => $row['display_name'],
        'avatar_url'   => $row['avatar_url'],
        'bio'          => $row['bio'],
    ];
}

function social_find_user_by_handle(PDO $pdo, string $handle): ?array {
    $handle = strtolower(trim($handle));
    if ($handle === '' || !preg_match('/^[a-z0-9_]{3,24}$/', $handle)) return null;

    $stmt = $pdo->prepare(
        'SELECT u.id, p.handle, p.display_name, p.avatar_url, p.bio, p.is_public,
                s.level, s.streak_days, s.xp
         FROM profiles p
         JOIN users u ON u.id = p.id
         LEFT JOIN user_stats s ON s.user_id = p.id
         WHERE p.handle = ? AND u.suspended_at IS NULL'
    );
    $stmt->execute([$handle]);
    $row = $stmt->fetch();
    return $row ?: null;
}

function social_public_media(PDO $pdo, string $userId, int $limit = 12): array {
    $stmt = $pdo->prepare(
        "SELECT media_key, media_type, status, rating, title, poster_url, year
         FROM user_media
         WHERE user_id = ? AND status IN ('watching','completed','favorite')
         ORDER BY COALESCE(rating, 0) DESC, updated_at DESC
         LIMIT $limit"
    );
    $stmt->execute([$userId]);
    $rows = $stmt->fetchAll();
    return array_map(static function (array $r): array {
        return [
            'id'        => $r['media_key'],
            'type'      => $r['media_type'],
            'status'    => $r['status'],
            'rating'    => $r['rating'] !== null ? (int) $r['rating'] : null,
            'title'     => $r['title'],
            'posterUrl' => $r['poster_url'],
            'year'      => $r['year'] !== null ? (int) $r['year'] : null,
        ];
    }, $rows);
}

/**
 * Profilo visto da fuori. Se non è pubblico, cosa guarda e i numeri li vedono solo la persona e i suoi amici.
 * Chi è stato bloccato non trova più il profilo di chi l'ha bloccato.
 */
function social_public_profile(PDO $pdo, string $handle, ?string $viewerId): ?array {
    $user = social_find_user_by_handle($pdo, $handle);
    if (!$user) return null;
    $mine = $viewerId === $user['id'];
    if ($viewerId !== null && !$mine && has_blocked($pdo, $user['id'], $viewerId)) return null;

    $friendship = $viewerId !== null && !$mine ? social_friends_context($pdo, $viewerId, $user['id']) : null;
    $card = [
        'handle'       => $user['handle'],
        'display_name' => $user['display_name'],
        'avatar_url'   => $user['avatar_url'],
        'bio'          => $user['bio'],
        'blocked'      => $viewerId !== null && !$mine && has_blocked($pdo, $viewerId, $user['id']),
        'private'      => false,
        'friendship'   => $friendship,
        'level'        => 1, 'streak' => 0, 'xp' => 0, 'watching' => [], 'topRated' => [],
    ];
    $open = $mine || $user['is_public'] || $friendship === 'accepted';
    if (!$open || $card['blocked']) return array_replace($card, ['private' => !$open]);

    $watching = $pdo->prepare(
        "SELECT media_key, media_type, title, poster_url, year
         FROM user_media WHERE user_id = ? AND status = 'watching'
         ORDER BY updated_at DESC LIMIT 6"
    );
    $watching->execute([$user['id']]);

    return array_replace($card, [
        'level'        => (int) ($user['level'] ?? 1),
        'streak'       => (int) ($user['streak_days'] ?? 0),
        'xp'           => (int) ($user['xp'] ?? 0),
        'watching'     => array_map(static fn ($r) => [
            'id'        => $r['media_key'],
            'type'      => $r['media_type'],
            'title'     => $r['title'],
            'posterUrl' => $r['poster_url'],
            'year'      => $r['year'] !== null ? (int) $r['year'] : null,
        ], $watching->fetchAll()),
        'topRated'     => social_public_media($pdo, $user['id'], 8),
    ]);
}

function social_search_users(PDO $pdo, string $userId, string $query, int $limit = 20): array {
    $q = strtolower(trim($query));
    if ($q === '' || strlen($q) < 2) return [];

    $stmt = $pdo->prepare(
        'SELECT p.id, p.handle, p.display_name, p.avatar_url, p.bio
         FROM profiles p
         JOIN users u ON u.id = p.id AND u.suspended_at IS NULL
         WHERE p.id != ?
           AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE (b.blocker_id = ? AND b.blocked_id = p.id)
                                                          OR (b.blocked_id = ? AND b.blocker_id = p.id))
           AND (p.handle LIKE ? OR p.display_name LIKE ?)
         ORDER BY p.handle ASC
         LIMIT ' . (int) $limit
    );
    // «%» e «_» sono lettere come le altre: senza, «%%» elencherebbe tutti.
    $like = '%' . addcslashes($q, '\\\\%_') . '%';
    $stmt->execute([$userId, $userId, $userId, $like, $like]);
    return array_map('social_public_card', $stmt->fetchAll());
}

function social_friends_context(PDO $pdo, string $userId, string $otherId): ?string {
    $stmt = $pdo->prepare(
        'SELECT user_id, friend_id, status FROM friendships
         WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)
         LIMIT 1'
    );
    $stmt->execute([$userId, $otherId, $otherId, $userId]);
    $row = $stmt->fetch();
    if (!$row) return null;
    if ($row['status'] === 'accepted') return 'accepted';
    if ($row['status'] === 'blocked') return 'blocked';
    if ($row['user_id'] === $userId) return 'pending_out';
    return 'pending_in';
}

function social_friends_list(PDO $pdo, string $userId): array {
    $stmt = $pdo->prepare(
        "SELECT f.user_id, f.friend_id, f.status, f.created_at,
                p.id, p.handle, p.display_name, p.avatar_url, p.bio
         FROM friendships f
         JOIN profiles p ON p.id = CASE WHEN f.user_id = ? THEN f.friend_id ELSE f.user_id END
         WHERE (f.user_id = ? OR f.friend_id = ?)
         ORDER BY f.created_at DESC"
    );
    $stmt->execute([$userId, $userId, $userId]);

    $friends = [];
    $incoming = [];
    $outgoing = [];

    foreach ($stmt->fetchAll() as $row) {
        $card = social_public_card($row);
        $card['since'] = $row['created_at'];
        if ($row['status'] === 'accepted') {
            $friends[] = $card;
        } elseif ($row['status'] === 'pending' && $row['friend_id'] === $userId) {
            $card['requester_id'] = $row['user_id'];
            $incoming[] = $card;
        } elseif ($row['status'] === 'pending' && $row['user_id'] === $userId) {
            $card['target_id'] = $row['friend_id'];
            $outgoing[] = $card;
        }
    }

    return compact('friends', 'incoming', 'outgoing');
}

function social_send_friend_request(PDO $pdo, string $userId, string $handle): array {
    $target = social_find_user_by_handle($pdo, $handle);
    if (!$target) api_err('user_not_found', 404);
    if ($target['id'] === $userId) api_err('cannot_add_self', 400);
    // Chi è stato bloccato non deve capirlo da un errore diverso.
    if (has_blocked($pdo, $target['id'], $userId)) api_err('user_not_found', 404);
    if (has_blocked($pdo, $userId, $target['id'])) api_err('unblock_first', 403);

    $ctx = social_friends_context($pdo, $userId, $target['id']);
    if ($ctx === 'accepted') api_err('already_friends', 409);
    if ($ctx === 'pending_out') api_err('request_already_sent', 409);
    if ($ctx === 'pending_in') {
        $pdo->prepare(
            'UPDATE friendships SET status = ? WHERE user_id = ? AND friend_id = ?'
        )->execute(['accepted', $target['id'], $userId]);
        return social_friends_list($pdo, $userId);
    }
    if ($ctx === 'blocked') api_err('cannot_send_request', 403);

    $pdo->prepare(
        'INSERT INTO friendships (user_id, friend_id, status) VALUES (?, ?, ?)'
    )->execute([$userId, $target['id'], 'pending']);

    return social_friends_list($pdo, $userId);
}

function social_respond_friend(PDO $pdo, string $userId, string $requesterId, bool $accept): array {
    $stmt = $pdo->prepare(
        'SELECT 1 FROM friendships WHERE user_id = ? AND friend_id = ? AND status = ?'
    );
    $stmt->execute([$requesterId, $userId, 'pending']);
    if (!$stmt->fetch()) api_err('request_not_found', 404);

    if ($accept) {
        $pdo->prepare(
            'UPDATE friendships SET status = ? WHERE user_id = ? AND friend_id = ?'
        )->execute(['accepted', $requesterId, $userId]);
    } else {
        $pdo->prepare(
            'DELETE FROM friendships WHERE user_id = ? AND friend_id = ?'
        )->execute([$requesterId, $userId]);
    }
    return social_friends_list($pdo, $userId);
}

function social_remove_friend(PDO $pdo, string $userId, string $friendId): array {
    $pdo->prepare(
        'DELETE FROM friendships
         WHERE status = ? AND ((user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?))'
    )->execute(['accepted', $userId, $friendId, $friendId, $userId]);
    return social_friends_list($pdo, $userId);
}

function social_group_card(PDO $pdo, array $group, string $userId): array {
    $members = $pdo->prepare(
        'SELECT p.id, p.handle, p.display_name, p.avatar_url, gm.role
         FROM group_members gm
         JOIN profiles p ON p.id = gm.user_id
         WHERE gm.group_id = ?
         ORDER BY gm.role DESC, p.display_name ASC'
    );
    $members->execute([$group['id']]);
    $memberRows = $members->fetchAll();

    return [
        'id'         => $group['id'],
        'name'       => $group['name'],
        'owner_id'   => $group['owner_id'],
        'is_owner'   => $group['owner_id'] === $userId,
        'created_at' => $group['created_at'],
        'members'    => array_map(static fn ($m) => [
            'id'           => $m['id'],
            'handle'       => $m['handle'],
            'display_name' => $m['display_name'],
            'avatar_url'   => $m['avatar_url'],
            'role'         => $m['role'],
        ], $memberRows),
    ];
}

function social_groups_list(PDO $pdo, string $userId): array {
    $stmt = $pdo->prepare(
        'SELECT g.*
         FROM groups g
         JOIN group_members gm ON gm.group_id = g.id
         WHERE gm.user_id = ?
         ORDER BY g.created_at DESC'
    );
    $stmt->execute([$userId]);
    return array_map(fn ($g) => social_group_card($pdo, $g, $userId), $stmt->fetchAll());
}

/**
 * Contesto per il Dubbio di gruppo: gusti fusi dei membri che chi chiede può vedere.
 * - seenIds: unione dei loro titoli visti/in corso (da escludere)
 * - dismissedIds: unione degli scartati
 * - favoriteGenres: unione dei generi preferiti
 * - platforms: intersezione delle piattaforme (ignora chi non le ha impostate)
 */
function social_group_context(PDO $pdo, string $userId, string $groupId): array {
    if ($groupId === '') api_err('missing_group_id', 400);
    $member = $pdo->prepare('SELECT user_id FROM group_members WHERE group_id = ?');
    $member->execute([$groupId]);
    $memberIds = array_column($member->fetchAll(), 'user_id');
    if (!in_array($userId, $memberIds, true)) api_err('not_group_member', 403);

    $ph = implode(',', array_fill(0, count($memberIds), '?'));

    // Si uniscono solo i gusti che chi chiede può vedere: stare nello stesso gruppo non basta.
    $tastes = $pdo->prepare('SELECT gm.user_id FROM group_members gm WHERE gm.group_id = ? AND ' . tastes_visible('gm.user_id'));
    $tastes->execute([$groupId, ...tastes_viewer($userId)]);
    $tasteIds = array_column($tastes->fetchAll(), 'user_id');
    $tastePh = implode(',', array_fill(0, count($tasteIds), '?'));

    $seenStmt = $pdo->prepare(
        "SELECT DISTINCT media_key FROM user_media
         WHERE user_id IN ($tastePh) AND status IN ('completed','watching','dropped')"
    );
    $seenStmt->execute($tasteIds);
    $seenIds = array_column($seenStmt->fetchAll(), 'media_key');

    $statsStmt = $pdo->prepare(
        "SELECT favorite_genres, platforms, dismissed FROM user_stats WHERE user_id IN ($tastePh)"
    );
    $statsStmt->execute($tasteIds);

    $genres = [];
    $dismissed = [];
    $platformSets = [];
    foreach ($statsStmt->fetchAll() as $row) {
        foreach (parse_json($row['favorite_genres'] ?? null, []) as $g) $genres[$g] = true;
        foreach (parse_json($row['dismissed'] ?? null, []) as $d) $dismissed[$d] = true;
        $p = parse_json($row['platforms'] ?? null, []);
        if (is_array($p) && count($p) > 0) $platformSets[] = $p;
    }
    $platforms = $platformSets ? array_shift($platformSets) : [];
    foreach ($platformSets as $set) {
        $platforms = array_values(array_intersect($platforms, $set));
    }

    $names = $pdo->prepare(
        "SELECT COALESCE(NULLIF(display_name, ''), handle) AS name FROM profiles WHERE id IN ($ph)"
    );
    $names->execute($memberIds);

    return [
        'memberCount'    => count($memberIds),
        'memberNames'    => array_column($names->fetchAll(), 'name'),
        'seenIds'        => $seenIds,
        'dismissedIds'   => array_keys($dismissed),
        'favoriteGenres' => array_keys($genres),
        'platforms'      => $platforms,
    ];
}

function social_group_create(PDO $pdo, string $userId, string $name): array {
    $name = trim($name);
    if ($name === '' || strlen($name) > 120) api_err('invalid_group_name', 400);
    content_require_clean($name);

    $id = uuid();
    $pdo->beginTransaction();
    try {
        $pdo->prepare('INSERT INTO groups (id, name, owner_id) VALUES (?, ?, ?)')
            ->execute([$id, $name, $userId]);
        $pdo->prepare('INSERT INTO group_members (group_id, user_id, role) VALUES (?, ?, ?)')
            ->execute([$id, $userId, 'owner']);
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        api_err('group_create_failed', 500);
    }

    return social_groups_list($pdo, $userId);
}

function social_group_add_member(PDO $pdo, string $userId, string $groupId, string $handle): array {
    $group = $pdo->prepare('SELECT * FROM groups WHERE id = ?');
    $group->execute([$groupId]);
    $g = $group->fetch();
    if (!$g) api_err('group_not_found', 404);

    $isMember = $pdo->prepare('SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?');
    $isMember->execute([$groupId, $userId]);
    if (!$isMember->fetch()) api_err('not_in_group', 403);

    $target = social_find_user_by_handle($pdo, $handle);
    if (!$target) api_err('user_not_found', 404);
    if (social_friends_context($pdo, $userId, $target['id']) !== 'accepted') {
        api_err('invite_friends_only', 400);
    }

    $exists = $pdo->prepare('SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?');
    $exists->execute([$groupId, $target['id']]);
    if ($exists->fetch()) api_err('already_in_group', 409);

    $pdo->prepare('INSERT INTO group_members (group_id, user_id, role) VALUES (?, ?, ?)')
        ->execute([$groupId, $target['id'], 'member']);

    return social_groups_list($pdo, $userId);
}

function social_group_remove_member(PDO $pdo, string $userId, string $groupId, string $memberId): array {
    $group = $pdo->prepare('SELECT * FROM groups WHERE id = ?');
    $group->execute([$groupId]);
    $g = $group->fetch();
    if (!$g) api_err('group_not_found', 404);

    if ($memberId === $g['owner_id'] && $userId !== $g['owner_id']) {
        api_err('cannot_remove_owner', 403);
    }
    if ($memberId !== $userId && $userId !== $g['owner_id']) {
        api_err('permission_denied', 403);
    }

    $pdo->prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?')
        ->execute([$groupId, $memberId]);

    if ($memberId === $g['owner_id']) {
        $pdo->prepare('DELETE FROM groups WHERE id = ?')->execute([$groupId]);
    }

    return social_groups_list($pdo, $userId);
}

function social_group_delete(PDO $pdo, string $userId, string $groupId): array {
    $group = $pdo->prepare('SELECT owner_id FROM groups WHERE id = ?');
    $group->execute([$groupId]);
    $g = $group->fetch();
    if (!$g) api_err('group_not_found', 404);
    if ($g['owner_id'] !== $userId) api_err('owner_only_delete', 403);

    $pdo->prepare('DELETE FROM groups WHERE id = ?')->execute([$groupId]);
    return social_groups_list($pdo, $userId);
}
