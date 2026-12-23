<?php
// I voti per posizione sono 0 (passo), 1 (sì), 2 (preferito).
function duo_votes(mixed $votes, int $count): array {
    if (!is_array($votes) || !array_is_list($votes) || count($votes) !== $count) {
        throw new DomainException('invalid_votes', 400);
    }
    foreach ($votes as $v) {
        if (!in_array($v, [0, 1, 2], true)) throw new DomainException('invalid_votes', 400);
    }
    return $votes;
}

function duo_matches(array $host, array $guest): array {
    $scores = [];
    foreach ($host as $i => $vote) {
        if ($vote && $guest[$i]) $scores[$i] = $vote + $guest[$i];
    }
    // A parità di consensi resta l'ordine del Nerdacolo (ordinamento stabile da PHP 8).
    arsort($scores, SORT_NUMERIC);
    return array_slice(array_keys($scores), 0, 3);
}

function duo_text(mixed $value, int $limit): string {
    if (!is_string($value)) throw new DomainException('invalid_card', 400);
    return mb_substr(trim($value), 0, $limit);
}

function duo_cards(mixed $cards, int $max = 5): array {
    if (!is_array($cards) || !array_is_list($cards) || !count($cards) || count($cards) > $max) {
        throw new DomainException('invalid_cards', 400);
    }
    $clean = [];
    foreach ($cards as $c) {
        if (!is_array($c)) throw new DomainException('invalid_card', 400);
        $key = duo_text($c['key'] ?? null, 32);
        $title = duo_text($c['title'] ?? null, 200);
        $services = $c['services'] ?? null;
        if (!preg_match('/^(movie|tv)-[1-9][0-9]{0,9}$/D', $key) || isset($clean[$key])
            || !$title || !is_array($services) || !array_is_list($services) || !$services) {
            throw new DomainException('invalid_card', 400);
        }
        $image = $c['image'] ?? '';
        // Mai esporre i dati del profilo o URL di tracciamento scelti dal mittente.
        $clean[$key] = [
            'key' => $key,
            'title' => $title,
            'overview' => duo_text($c['overview'] ?? '', 420),
            'year' => is_int($c['year'] ?? null) ? $c['year'] : null,
            'minutes' => is_int($c['minutes'] ?? null) ? $c['minutes'] : null,
            'image' => is_string($image) && preg_match('~^https://image\.tmdb\.org/t/p/(?:w[0-9]+|original)/[A-Za-z0-9_-]+\.(?:jpg|png|webp)$~D', $image) ? $image : null,
            'services' => array_map(fn($s) => duo_text($s, 60), array_slice($services, 0, 5)),
        ];
    }
    return array_values($clean);
}

function duo_action(PDO $pdo, string $action, ?string $owner, array $data): array {
    $now = time();
    $guest = in_array($action, ['open', 'vote'], true);
    if (!$guest && !$owner) throw new DomainException('not_authenticated', 401);
    $invite = $data['invite'] ?? '';
    if ($action === 'create') {
        $cards = duo_cards($data['cards'] ?? null);
        $votes = duo_votes($data['votes'] ?? null, count($cards));
        if (!array_sum($votes)) throw new DomainException('empty_ballot', 400);
        $pdo->prepare('DELETE FROM nerdacolo_duo WHERE expires_at <= ?')->execute([$now]);
        $invite = bin2hex(random_bytes(24));
        $expires = $now + 7200;
        try {
            $pdo->prepare('INSERT INTO nerdacolo_duo (owner_id, invite, cards, host_votes, expires_at) VALUES (?,?,?,?,?)')
                ->execute([$owner, $invite, json_encode($cards, JSON_UNESCAPED_UNICODE), json_encode($votes), $expires]);
        } catch (PDOException $e) {
            if ($e->getCode() === '23000') throw new DomainException('already_active', 409);
            throw $e;
        }
        return ['session' => ['invite' => $invite, 'expires' => $expires, 'cards' => $cards, 'matches' => null]];
    }
    if ($action !== 'current' && (!is_string($invite) || !preg_match('/^[0-9a-f]{48}$/D', $invite))) {
        throw new DomainException('unavailable', 410);
    }
    if ($action === 'revoke') {
        $pdo->prepare('DELETE FROM nerdacolo_duo WHERE owner_id = ? AND invite = ?')->execute([$owner, $invite]);
        return ['session' => null];
    }
    if (!$guest && $action !== 'current') throw new DomainException('unknown_action', 400);
    $q = $pdo->prepare('SELECT * FROM nerdacolo_duo WHERE ' . ($guest ? 'invite' : 'owner_id') . ' = ? AND expires_at > ?');
    $q->execute([$guest ? $invite : $owner, $now]);
    $row = $q->fetch(PDO::FETCH_ASSOC);
    if (!$row) {
        if ($guest) throw new DomainException('unavailable', 410);
        return ['session' => null];
    }
    $cards = json_decode($row['cards'], true);
    $matches = $row['matches'] === null ? null : json_decode($row['matches'], true);
    if ($guest) {
        $receipt = $data['receipt'] ?? null;
        if (!is_string($receipt) || !preg_match('/^[0-9a-f]{48}$/D', $receipt)) throw new DomainException('unavailable', 410);
        $hash = hash('sha256', $receipt);
        if ($matches !== null) {
            if (!hash_equals($row['guest_hash'], $hash)) throw new DomainException('unavailable', 410);
        } elseif ($action === 'vote') {
            $votes = duo_votes($data['votes'] ?? null, count($cards));
            $matches = duo_matches(json_decode($row['host_votes'], true), $votes);
            // Solo la conferma prende il posto. Anteprime e letture non lo occupano.
            $write = $pdo->prepare('UPDATE nerdacolo_duo SET guest_hash = ?, matches = ?, host_votes = NULL
                WHERE invite = ? AND guest_hash IS NULL AND expires_at > ?');
            $write->execute([$hash, json_encode($matches), $invite, time()]);
            if (!$write->rowCount()) return duo_action($pdo, 'open', null, $data);
        }
    }
    return ['session' => ['invite' => $row['invite'], 'expires' => (int)$row['expires_at'], 'cards' => $cards, 'matches' => $matches]];
}
