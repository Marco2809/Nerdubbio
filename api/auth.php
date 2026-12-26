<?php
require_once __DIR__ . '/lib/helpers.php';
require_once __DIR__ . '/lib/db.php';
require_once __DIR__ . '/lib/auth.php';
require_once __DIR__ . '/lib/google.php';
require_once __DIR__ . '/lib/bootstrap.php';
require_once __DIR__ . '/lib/throttle.php';
require_once __DIR__ . '/lib/content.php';
require_once __DIR__ . '/lib/account.php';
cors();

$action = $_GET['action'] ?? '';
$body   = body();

const PASSWORD_MIN = 8;

/** Nome mostrato agli altri: una riga, corto, senza caratteri invisibili. */
function clean_name(mixed $name): string {
    $s = is_string($name) ? preg_replace(['/\p{C}+/u', '/\s+/u'], ['', ' '], $name) : '';
    return mb_substr(trim($s ?? ''), 0, 40);
}

function body_email(array $body): string {
    return is_string($body['email'] ?? null) ? strtolower(trim($body['email'])) : '';
}

function body_password(array $body): string {
    return is_string($body['password'] ?? null) ? $body['password'] : '';
}

if ($action === 'signup') {
    $email = body_email($body);
    $pass  = body_password($body);
    $name  = clean_name($body['display_name'] ?? '');

    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) api_err('invalid_signup', 400);
    if (strlen($pass) < PASSWORD_MIN) api_err('password_too_short', 400);
    if (empty($body['terms'])) api_err('terms_required', 400);
    content_require_clean($name);
    throttle($pdo, 'signup', client_ip(), 10, 60);

    $exists = $pdo->prepare('SELECT id FROM users WHERE email = ?');
    $exists->execute([$email]);
    if ($exists->fetch()) api_err('email_taken', 409);

    $id   = uuid();
    $hash = password_hash($pass, PASSWORD_BCRYPT);

    $pdo->beginTransaction();
    try {
        $pdo->prepare(
            'INSERT INTO users (id, email, password_hash, display_name, terms_accepted_at) VALUES (?, ?, ?, ?, NOW())'
        )->execute([$id, $email, $hash, $name ?: 'Nerd']);
        bootstrap_new_user($pdo, $id, $email, $name);
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        api_err('account_create_failed', 500);
    }

    json_out(['token' => make_token($id, $email, 0), 'user' => fetch_profile($pdo, $id)]);
}

if ($action === 'login') {
    $email = body_email($body);
    $pass  = body_password($body);
    $here  = $email . '|' . client_ip();
    // Pochi errori dallo stesso posto, qualcuno in più in tutto: chi sbaglia altrove non chiude fuori il titolare.
    throttle_check($pdo, 'login', $here, 8, 15);
    throttle_check($pdo, 'login-email', $email, 40, 15);
    throttle_check($pdo, 'login-ip', client_ip(), 60, 15);

    $user = account_by_email($pdo, $email);
    if (!$user || !$user['password_hash'] || !password_verify($pass, $user['password_hash'])) {
        throttle_hit($pdo, 'login', $here);
        throttle_hit($pdo, 'login-email', $email);
        throttle_hit($pdo, 'login-ip', client_ip());
        api_err('invalid_credentials', 401);
    }
    if ($user['suspended_at'] !== null) api_err('account_suspended', 403);
    throttle_clear($pdo, 'login', $here);
    throttle_clear($pdo, 'login-email', $email);

    $profile = fetch_profile($pdo, $user['id']);
    if (!$profile) {
        bootstrap_new_user($pdo, $user['id'], $user['email'], $user['display_name'] ?? '');
        $profile = fetch_profile($pdo, $user['id']);
    }

    json_out(['token' => make_token($user['id'], $user['email'], (int) $user['session_version']), 'user' => $profile]);
}

if ($action === 'google') {
    $credential = trim($body['credential'] ?? '');
    $clientId   = (string) app_config('google_client_id');

    if (!$clientId) api_err('google_not_configured', 400);
    if (!$credential) api_err('google_token_missing', 400);

    $claims = verify_google_id_token($credential, $clientId);
    if (!$claims) api_err('google_token_invalid', 401);

    $email    = strtolower(trim($claims['email'] ?? ''));
    $sub      = (string) ($claims['sub'] ?? '');
    $name     = clean_name($claims['name'] ?? '');
    if (content_forbidden($name)) $name = '';
    $avatar   = $claims['picture'] ?? null;
    $verified = !empty($claims['email_verified']);

    if (!$email || !$verified) api_err('google_email_unverified', 401);

    $stmt = $pdo->prepare('SELECT * FROM users WHERE google_id = ? OR email = ? ORDER BY google_id <=> ? DESC LIMIT 1');
    $stmt->execute([$sub, $email, $sub]);
    $user = $stmt->fetch();
    // Per il database «josé» e «jose» sono uguali: per collegare un account l'indirizzo deve coincidere davvero.
    if ($user && $user['google_id'] !== $sub && strtolower($user['email']) !== $email) api_err('google_token_invalid', 401);
    if ($user && $user['suspended_at'] !== null) api_err('account_suspended', 403);

    $version = (int) ($user['session_version'] ?? 0);
    $pdo->beginTransaction();
    try {
        if ($user) {
            // Primo accesso con Google su un account la cui email non è mai stata verificata: chi l'ha
            // creato potrebbe non esserne il titolare. La sua password e le sue sessioni finiscono qui.
            if (!$user['google_id'] && $user['password_hash'] && !$user['email_verified_at']) {
                $pdo->prepare('UPDATE users SET password_hash = NULL, session_version = session_version + 1 WHERE id = ?')
                    ->execute([$user['id']]);
                $version++;
            }
            $pdo->prepare(
                'UPDATE users SET google_id = COALESCE(google_id, ?),
                                  avatar_url = COALESCE(avatar_url, ?),
                                  display_name = COALESCE(NULLIF(display_name, ""), ?),
                                  email_verified_at = COALESCE(email_verified_at, NOW())
                 WHERE id = ?'
            )->execute([$sub, $avatar, $name ?: 'Nerd', $user['id']]);
            $id = $user['id'];
            if (!fetch_profile($pdo, $id)) {
                bootstrap_new_user($pdo, $id, $email, $name, $avatar);
            } else {
                require_once __DIR__ . '/lib/library.php';
                library_ensure_stats($pdo, $id);
            }
        } else {
            $id = uuid();
            $pdo->prepare(
                'INSERT INTO users (id, email, password_hash, google_id, avatar_url, display_name, email_verified_at, terms_accepted_at)
                 VALUES (?, ?, NULL, ?, ?, ?, NOW(), ?)'
            )->execute([$id, $email, $sub, $avatar, $name ?: 'Nerd', empty($body['terms']) ? null : date('Y-m-d H:i:s')]);
            bootstrap_new_user($pdo, $id, $email, $name, $avatar);
        }
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        api_err('google_login_failed', 500);
    }

    json_out(['token' => make_token($id, $email, $version), 'user' => fetch_profile($pdo, $id)]);
}

if ($action === 'me') {
    $jwt = require_auth();
    $profile = fetch_profile($pdo, $jwt['sub']);
    if (!$profile) api_err('user_not_found', 404);
    json_out($profile);
}

if ($action === 'profile') {
    $jwt  = require_auth();
    $body = body();
    $allowed = ['display_name', 'bio', 'avatar_url', 'handle', 'is_public'];
    $sets = [];
    $vals = [];

    foreach ($allowed as $k) {
        if (!array_key_exists($k, $body)) continue;
        if ($k === 'display_name') {
            $body[$k] = clean_name($body[$k]);
            if ($body[$k] === '') api_err('invalid_name', 400);
            content_require_clean($body[$k]);
        }
        if ($k === 'bio') {
            $body[$k] = is_string($body[$k]) ? mb_substr(trim($body[$k]), 0, 300) : null;
            content_require_clean($body[$k]);
        }
        // Come foto solo una propria immagine già caricata, o nessuna.
        if ($k === 'avatar_url' && $body[$k] !== null) {
            $file = is_string($body[$k]) ? upload_name($body[$k]) : null;
            if ($file === null || !upload_is_mine($pdo, $jwt['sub'], $file)) api_err('invalid_media_url', 400);
        }
        if ($k === 'is_public') $body[$k] = empty($body[$k]) ? 0 : 1;
        if ($k === 'handle') {
            $handle = strtolower(trim((string) $body['handle']));
            if (!preg_match('/^[a-z0-9_]{3,24}$/', $handle)) {
                api_err('invalid_handle', 400);
            }
            content_require_clean($handle);
            $body['handle'] = $handle;
            $dup = $pdo->prepare('SELECT 1 FROM profiles WHERE handle = ? AND id != ?');
            $dup->execute([$handle, $jwt['sub']]);
            if ($dup->fetch()) api_err('handle_taken', 409);
            // Chi ha già un nome riservato può tenerlo.
            if (handle_reserved($handle) && $handle !== (fetch_profile($pdo, $jwt['sub'])['handle'] ?? null)) {
                api_err('handle_taken', 409);
            }
        }
        $sets[] = "`$k` = ?";
        $vals[] = $body[$k];
    }

    if ($sets) {
        $vals[] = $jwt['sub'];
        $pdo->prepare('UPDATE profiles SET ' . implode(', ', $sets) . ' WHERE id = ?')->execute($vals);
        if (isset($body['display_name'])) {
            $pdo->prepare('UPDATE users SET display_name = ? WHERE id = ?')
                ->execute([$body['display_name'], $jwt['sub']]);
        }
    }
    json_out(fetch_profile($pdo, $jwt['sub']) ?? ['ok' => true]);
}

// Esportazione dati (GDPR art. 20): tutto ciò che l'utente ha in Nerdubbio.
if ($action === 'export') {
    require_once __DIR__ . '/lib/library.php';
    $jwt = require_auth();
    $uid = $jwt['sub'];
    $rows = function (string $sql, array $args) use ($pdo): array {
        $s = $pdo->prepare($sql);
        $s->execute($args);
        return $s->fetchAll(PDO::FETCH_ASSOC);
    };
    header('Content-Disposition: attachment; filename="nerdubbio-export.json"');
    json_out([
        'exportedAt'      => date('c'),
        'profile'         => fetch_profile($pdo, $uid),
        'library'         => library_fetch_state($pdo, $uid),
        'comments'        => $rows('SELECT * FROM media_comments WHERE user_id = ?', [$uid]),
        'friendships'     => $rows('SELECT * FROM friendships WHERE user_id = ? OR friend_id = ?', [$uid, $uid]),
        'recommendations' => $rows('SELECT * FROM recommendations WHERE from_user = ? OR to_user = ?', [$uid, $uid]),
        'reminders'       => $rows('SELECT * FROM user_reminders WHERE user_id = ?', [$uid]),
        'groupVotes'      => $rows('SELECT * FROM nerdacolo_votes WHERE user_id = ?', [$uid]),
        'italianLanguage' => $rows('SELECT media_key, lang, updated_at FROM user_ita_lang WHERE user_id = ?', [$uid]),
        'blocked'         => $rows('SELECT p.handle, b.created_at FROM user_blocks b JOIN profiles p ON p.id = b.blocked_id WHERE b.blocker_id = ?', [$uid]),
        'reportsSent'     => $rows('SELECT kind, reason, note, created_at, resolved_at FROM content_reports WHERE reporter_id = ?', [$uid]),
        'uploads'         => $rows('SELECT name, created_at FROM uploads WHERE user_id = ?', [$uid]),
        'cinemas'         => $rows('SELECT c.id, c.city, c.name, uc.created_at FROM user_cinemas uc JOIN cinemas c ON c.id = uc.cinema_id WHERE uc.user_id = ?', [$uid]),
    ]);
}

// Eliminazione account (richiesta da Apple e dal GDPR). Irreversibile: il
// client chiede conferma esplicita e manda il token 'DELETE_MY_ACCOUNT'.
if ($action === 'delete_account') {
    $jwt = require_auth();
    $uid = $jwt['sub'];
    if (($body['confirm'] ?? '') !== 'DELETE_MY_ACCOUNT') api_err('confirm_required', 400);

    account_delete($pdo, $uid);
    json_out(['ok' => true]);
}

// Eliminazione dal web (Google Play): anche per chi non riesce a entrare o non ha più l'app.
if ($action === 'delete_request' || $action === 'forgot') {
    $email = body_email($body);
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) api_err('invalid_email', 400);
    throttle($pdo, $action, $email, 3, 60);
    throttle($pdo, "$action-ip", client_ip(), 10, 60);
    account_send_link($pdo, $email, $action === 'forgot' ? 'reset' : 'delete', (string) ($body['lang'] ?? 'it'));
    json_out(['ok' => true]);
}

if ($action === 'delete_confirm') {
    throttle($pdo, 'link-ip', client_ip(), 20, 60);
    account_delete($pdo, account_use_link($pdo, (string) ($body['token'] ?? ''), 'delete'));
    json_out(['ok' => true]);
}

if ($action === 'reset') {
    $pass = body_password($body);
    if (strlen($pass) < PASSWORD_MIN) api_err('password_too_short', 400);
    throttle($pdo, 'link-ip', client_ip(), 20, 60);
    $uid = account_use_link($pdo, (string) ($body['token'] ?? ''), 'reset');

    // Una password nuova chiude le sessioni aperte ovunque; il link arrivato per mail verifica l'indirizzo.
    $pdo->beginTransaction();
    $pdo->prepare('UPDATE users SET password_hash = ?, session_version = session_version + 1, email_verified_at = COALESCE(email_verified_at, NOW()) WHERE id = ?')
        ->execute([password_hash($pass, PASSWORD_BCRYPT), $uid]);

    $user = $pdo->prepare('SELECT email, suspended_at, session_version FROM users WHERE id = ?');
    $user->execute([$uid]);
    $row = $user->fetch();
    $pdo->commit();
    if ($row['suspended_at'] !== null) api_err('account_suspended', 403);
    throttle_clear($pdo, 'login-email', $row['email']);

    json_out(['token' => make_token($uid, $row['email'], (int) $row['session_version']), 'user' => fetch_profile($pdo, $uid)]);
}

api_err('invalid_action', 400);
