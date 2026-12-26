<?php

/** Nomi utente che farebbero passare una persona per chi gestisce il sito («admin_1» compreso). */
function handle_reserved(string $handle): bool {
    static $reserved = [
        'admin', 'admins', 'administrator', 'amministratore', 'amministrazione', 'moderator', 'moderators',
        'moderatore', 'moderatori', 'moderazione', 'mod', 'mods', 'staff', 'team', 'support', 'supporto',
        'assistenza', 'help', 'info', 'official', 'ufficiale', 'system', 'sistema', 'root', 'security',
        'sicurezza', 'privacy', 'cocoon',
    ];
    $plain = preg_replace('/[0-9_]+/', '', strtolower($handle));
    return in_array($plain, $reserved, true) || str_contains($plain, 'nerdubbio') || str_contains($plain, 'nerdacolo');
}

function make_unique_handle(PDO $pdo, string $seed): string {
    $plain = Normalizer::normalize($seed, Normalizer::FORM_D) ?: $seed;
    $base = preg_replace('/[^a-z0-9_]/', '', strtolower($plain)) ?? '';
    if (strlen($base) < 3) $base = 'nerd' . $base;
    if (strlen($base) > 20) $base = substr($base, 0, 20);
    if (handle_reserved($base)) $base = 'nerd';

    $candidate = $base;
    $suffix = 0;
    $check = $pdo->prepare('SELECT 1 FROM profiles WHERE handle = ? LIMIT 1');
    while (true) {
        $check->execute([$candidate]);
        if (!$check->fetch()) return $candidate;
        $suffix++;
        $candidate = substr($base, 0, 20) . $suffix;
        if (strlen($candidate) > 24) $candidate = 'nerd' . $suffix;
    }
}

function bootstrap_new_user(PDO $pdo, string $userId, string $email, string $displayName, ?string $avatarUrl = null): void {
    // Mai ricavare nome e nome utente dall'email: li vedono gli altri.
    $name   = $displayName !== '' ? $displayName : 'Nerd';
    $handle = make_unique_handle($pdo, $name);

    $pdo->prepare(
        'INSERT INTO profiles (id, handle, display_name, avatar_url) VALUES (?, ?, ?, ?)'
    )->execute([$userId, $handle, $name, $avatarUrl]);

    // Amministra solo chi si registra per primo in assoluto: se l'unico amministratore se ne va,
    // il ruolo non deve passare a chi arriva dopo.
    $others = $pdo->prepare('SELECT 1 FROM users WHERE id <> ? LIMIT 1');
    $others->execute([$userId]);
    $isFirst = !$others->fetch();
    $pdo->prepare('INSERT INTO user_roles (id, user_id, role) VALUES (?, ?, ?)')
        ->execute([uuid(), $userId, 'user']);
    if ($isFirst) {
        $pdo->prepare('INSERT INTO user_roles (id, user_id, role) VALUES (?, ?, ?)')
            ->execute([uuid(), $userId, 'admin']);
    }

    require_once __DIR__ . '/library.php';
    library_ensure_stats($pdo, $userId);
}

function fetch_profile(PDO $pdo, string $userId): ?array {
    $stmt = $pdo->prepare(
        'SELECT u.id, u.email, p.handle, p.display_name, p.avatar_url, p.bio, p.is_public,
                u.terms_accepted_at IS NOT NULL AS terms_accepted
         FROM users u
         JOIN profiles p ON p.id = u.id
         WHERE u.id = ?'
    );
    $stmt->execute([$userId]);
    $profile = $stmt->fetch();
    if (!$profile) return null;
    $profile['is_public'] = (bool) $profile['is_public'];
    $profile['terms_accepted'] = (bool) $profile['terms_accepted'];

    $roles = $pdo->prepare('SELECT role FROM user_roles WHERE user_id = ?');
    $roles->execute([$userId]);
    $profile['roles'] = array_column($roles->fetchAll(), 'role');
    return $profile;
}

function has_role(PDO $pdo, string $userId, string $role): bool {
    $stmt = $pdo->prepare('SELECT 1 FROM user_roles WHERE user_id = ? AND role = ? LIMIT 1');
    $stmt->execute([$userId, $role]);
    return (bool) $stmt->fetch();
}
