<?php

// Limite ai tentativi. Le chiavi (email, indirizzo) si salvano solo come impronta e per un giorno.

// Da https://www.cloudflare.com/ips/ (24/12/2026). Se cambiano, chi passa da un intervallo nuovo viene
// contato insieme agli altri di quel nodo: il limite diventa più severo, mai aggirabile.
const CLOUDFLARE_NETS = [
    '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18',
    '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17',
    '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
    '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32',
    '2a06:98c0::/29', '2c0f:f248::/32',
];

function ip_in_net(string $ip, string $net): bool {
    [$base, $bits] = explode('/', $net);
    $a = inet_pton($ip);
    $b = inet_pton($base);
    if ($a === false || strlen($a) !== strlen($b)) return false;
    $bytes = intdiv((int) $bits, 8);
    $rest  = (int) $bits % 8;
    if (substr($a, 0, $bytes) !== substr($b, 0, $bytes)) return false;
    $mask = 0xff << (8 - $rest) & 0xff;
    return $rest === 0 || (ord($a[$bytes]) & $mask) === (ord($b[$bytes]) & $mask);
}

/**
 * Indirizzo di chi chiama. CF-Connecting-IP vale solo se la richiesta arriva davvero da Cloudflare (o da
 * questo stesso computer): chi chiama il server direttamente potrebbe scriverci qualunque cosa.
 */
function client_ip(): string {
    $peer = (string) ($_SERVER['REMOTE_ADDR'] ?? '');
    $said = (string) ($_SERVER['HTTP_CF_CONNECTING_IP'] ?? '');
    if (!filter_var($peer, FILTER_VALIDATE_IP) || !filter_var($said, FILTER_VALIDATE_IP)) return $peer;
    foreach (['127.0.0.0/8', '::1/128', ...CLOUDFLARE_NETS] as $net) {
        if (ip_in_net($peer, $net)) return $said;
    }
    return $peer;
}

function throttle_bucket(string $what, string $who): string {
    return hash_hmac('sha256', "$what|$who", jwt_secret());
}

function throttle_check(PDO $pdo, string $what, string $who, int $max, int $minutes): void {
    $q = $pdo->prepare('SELECT COUNT(*) FROM auth_attempts WHERE bucket = ? AND created_at > DATE_SUB(NOW(), INTERVAL ? MINUTE)');
    $q->execute([throttle_bucket($what, $who), $minutes]);
    if ((int) $q->fetchColumn() >= $max) api_err('too_many_attempts', 429, ['minutes' => $minutes]);
}

function throttle_hit(PDO $pdo, string $what, string $who): void {
    $pdo->prepare('INSERT INTO auth_attempts (bucket) VALUES (?)')->execute([throttle_bucket($what, $who)]);
    $pdo->exec('DELETE FROM auth_attempts WHERE created_at < DATE_SUB(NOW(), INTERVAL 1 DAY)');
}

/** Controlla e conta in un colpo solo: per le azioni in cui ogni richiesta pesa. */
function throttle(PDO $pdo, string $what, string $who, int $max, int $minutes): void {
    throttle_check($pdo, $what, $who, $max, $minutes);
    throttle_hit($pdo, $what, $who);
}

function throttle_clear(PDO $pdo, string $what, string $who): void {
    $pdo->prepare('DELETE FROM auth_attempts WHERE bucket = ?')->execute([throttle_bucket($what, $who)]);
}
