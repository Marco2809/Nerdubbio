<?php

const UPLOAD_URL = '#^/api/uploads/([a-f0-9-]{36}\.(?:jpg|jpeg|png|webp|gif))$#iD';

/** Nome del file se l'indirizzo è una nostra immagine, altrimenti null. */
function upload_name(?string $url): ?string {
    return $url !== null && preg_match(UPLOAD_URL, $url, $m) ? $m[1] : null;
}

function upload_is_mine(PDO $pdo, string $userId, string $name): bool {
    $q = $pdo->prepare('SELECT 1 FROM uploads WHERE name = ? AND user_id = ?');
    $q->execute([$name, $userId]);
    return (bool) $q->fetch();
}

function upload_unlink(string $name): void {
    $file = dirname(__DIR__) . '/uploads/' . basename($name);
    if (is_file($file) && !unlink($file)) error_log("upload_unlink: non riesco a cancellare $name");
}

/**
 * Immagini di una persona, comprese quelle caricate prima che si segnasse il proprietario
 * (di queste solo le usate nei suoi commenti e in quelli di nessun altro).
 */
function upload_names_of(PDO $pdo, string $userId): array {
    $own = $pdo->prepare('SELECT name FROM uploads WHERE user_id = ?');
    $own->execute([$userId]);
    $names = array_column($own->fetchAll(), 'name');

    $old = $pdo->prepare(
        "SELECT DISTINCT c.media_url FROM media_comments c
         WHERE c.user_id = ? AND c.media_url LIKE '/api/uploads/%'
           AND NOT EXISTS (SELECT 1 FROM media_comments o WHERE o.media_url = c.media_url AND o.user_id <> c.user_id)
           AND NOT EXISTS (SELECT 1 FROM uploads u WHERE CONCAT('/api/uploads/', u.name) = c.media_url)"
    );
    $old->execute([$userId]);
    foreach ($old->fetchAll() as $r) $names[] = upload_name($r['media_url']);
    return array_values(array_unique(array_filter($names)));
}
