<?php

function jwt_secret(): string {
    return (string) app_config('jwt_secret');
}

function base64url(string $data): string {
    return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
}

function jwt_create(array $payload): string {
    $header = base64url(json_encode(['typ' => 'JWT', 'alg' => 'HS256']));
    $body   = base64url(json_encode($payload));
    $sig    = base64url(hash_hmac('sha256', "$header.$body", jwt_secret(), true));
    return "$header.$body.$sig";
}

function jwt_verify(string $token): ?array {
    $parts = explode('.', $token);
    if (count($parts) !== 3) return null;
    [$h, $b, $sig] = $parts;
    $expected = base64url(hash_hmac('sha256', "$h.$b", jwt_secret(), true));
    if (!hash_equals($expected, $sig)) return null;
    $payload = json_decode(base64_decode(strtr($b, '-_', '+/')), true);
    if (!$payload || (isset($payload['exp']) && $payload['exp'] < time())) return null;
    return $payload;
}

/**
 * Chi sta chiamando, o null. Il token da solo non basta: l'account deve esistere ancora, non essere
 * sospeso ed essere ancora alla stessa versione delle sessioni: un cambio password la alza e chiude le altre.
 */
function current_auth(): ?array {
    global $pdo;
    $h = $_SERVER['HTTP_AUTHORIZATION'] ?? '';
    $token = str_starts_with($h, 'Bearer ') ? substr($h, 7) : '';
    $payload = $token ? jwt_verify($token) : null;
    if (!$payload) return null;

    $q = $pdo->prepare('SELECT session_version, suspended_at FROM users WHERE id = ?');
    $q->execute([(string) ($payload['sub'] ?? '')]);
    $account = $q->fetch();
    if (!$account || $account['suspended_at'] !== null) return null;
    // I token creati prima che esistesse la versione valgono come versione zero.
    return (int) ($payload['sv'] ?? 0) === (int) $account['session_version'] ? $payload : null;
}

function require_auth(): array {
    $payload = current_auth();
    if (!$payload) {
        http_response_code(401);
        die(json_encode(['error' => 'not_authenticated']));
    }
    return $payload;
}

/**
 * La versione delle sessioni è quella letta insieme alla password (o scritta con lei), mai riletta qui:
 * altrimenti chi entra con la vecchia password mentre cambia avrebbe un token buono anche dopo.
 */
function make_token(string $userId, string $email, int $sessionVersion): string {
    return jwt_create([
        'sub'   => $userId,
        'email' => $email,
        'sv'    => $sessionVersion,
        'iat'   => time(),
        'exp'   => time() + 86400 * 30,
    ]);
}
