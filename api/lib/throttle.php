<?php

// Limite ai tentativi. Le chiavi (email, indirizzo) si salvano solo come impronta e per un giorno.

/**
 * Indirizzo di chi chiama. Dietro Cloudflare arriva in CF-Connecting-IP, che si può falsificare
 * chiamando il server direttamente: per questo ogni azione ha anche un tetto per email o account.
 */
function client_ip(): string {
    return (string) ($_SERVER['HTTP_CF_CONNECTING_IP'] ?? $_SERVER['REMOTE_ADDR'] ?? '');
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
