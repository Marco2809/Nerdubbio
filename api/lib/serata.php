<?php
// Serata sulla TV: si entra, ognuno gioca una carta dalla sua mano, poi si vota.
require_once __DIR__ . '/duo.php';
require_once __DIR__ . '/content.php';

const ROOM_SECONDS = 4 * 3600;
const ROOM_PLAYERS = 8;
const ROOM_CARDS = 24;

function room_code(mixed $code): string {
    // Senza I, L e O: dal divano si confondono con 1 e 0. Sette lettere sono 3,4 miliardi di codici:
    // chi non vede la TV non ne trova uno per tentativi nelle poche ore in cui vale.
    if (!is_string($code) || !preg_match('/^[A-HJKMNP-Z]{7}$/D', $code)) {
        throw new DomainException('invalid_code', 400);
    }
    return $code;
}

function room_receipt(mixed $receipt): string {
    if (!is_string($receipt) || !preg_match('/^[0-9a-f]{48}$/D', $receipt)) {
        throw new DomainException('invalid_receipt', 400);
    }
    return hash('sha256', $receipt);
}

function room_name(mixed $name, array $players = []): string {
    $clean = is_string($name) ? preg_replace(['/\p{C}+/u', '/\s+/u'], ['', ' '], $name) : null;
    $clean = mb_substr(trim($clean ?? ''), 0, 14);
    if ($clean === '' || content_forbidden($clean)) throw new DomainException('invalid_name', 400);
    foreach ($players as $p) {
        if (mb_strtolower($p['name']) === mb_strtolower($clean)) throw new DomainException('name_taken', 409);
    }
    return $clean;
}

function room_find(PDO $pdo, string $code): ?array {
    $q = $pdo->prepare('SELECT * FROM nerdacolo_room WHERE code = ? AND expires_at > ?');
    $q->execute([$code, time()]);
    $row = $q->fetch(PDO::FETCH_ASSOC);
    return $row ? array_replace($row, ['state' => json_decode($row['state'], true)]) : null;
}

/** Scrive solo se nel frattempo non ha scritto un altro telefono, altrimenti rilegge e riprova. */
function room_change(PDO $pdo, string $code, ?string $owner, callable $change): array {
    for ($try = 0; $try < 12; $try++) {
        $row = room_find($pdo, $code);
        if (!$row) throw new DomainException('unavailable', 410);
        if ($owner !== null && $row['owner_id'] !== $owner) throw new DomainException('forbidden', 403);
        $next = $change($row['state']);
        if ($next === $row['state']) return $row;
        $write = $pdo->prepare('UPDATE nerdacolo_room SET state = ?, version = version + 1 WHERE code = ? AND version = ?');
        $write->execute([json_encode($next, JSON_UNESCAPED_UNICODE), $code, $row['version']]);
        if ($write->rowCount()) return array_replace($row, ['state' => $next]);
        usleep(random_int(2000, 20000));
    }
    throw new DomainException('busy', 503);
}

function room_me(array $state, string $hash): ?int {
    $i = array_search($hash, array_column($state['players'], 'hash'), true);
    return $i === false ? null : $i;
}

/** Vince la carta con meno «passo», poi quella con più consensi; a parità, la prima giocata. */
function room_result(array $state): array {
    $ballots = array_values(array_filter(array_column($state['players'], 'votes')));
    $tally = [];
    foreach (array_keys($state['table']) as $i) {
        $row = [0, 0, 0];
        foreach ($ballots as $b) $row[$b[$i]]++;
        $tally[] = $row;
    }
    $order = array_keys($tally);
    usort($order, fn($a, $b) => [$tally[$a][0], $tally[$b][1] + 2 * $tally[$b][2], $a]
        <=> [$tally[$b][0], $tally[$a][1] + 2 * $tally[$a][2], $b]);
    return ['order' => $order, 'tally' => $tally, 'win' => $tally[$order[0]][0] < count($ballots)];
}

function room_deal(array $state, mixed $cards): array {
    $people = count($state['players']);
    if ($people < 2) throw new DomainException('few_players', 409);
    $cards = duo_cards($cards, ROOM_CARDS);
    $hand = min(4, intdiv(count($cards), $people));
    if ($hand < 2) throw new DomainException('few_cards', 409);
    $deck = array_keys($cards);
    shuffle($deck);
    // In due o in tre si giocano due carte a testa, così sul tavolo c'è qualcosa da votare.
    $plays = $people <= 3 && $hand > 2 ? 2 : 1;
    foreach ($state['players'] as $i => $p) {
        $state['players'][$i] = array_replace($p, ['hand' => array_slice($deck, $i * $hand, $hand), 'left' => $plays, 'votes' => null]);
    }
    return array_replace($state, ['phase' => 'hand', 'cards' => $cards, 'plays' => $plays, 'table' => [], 'result' => null]);
}

/** Chi invita può non aspettare un telefono spento. $from evita di saltare due passi con un doppio tocco. */
function room_next(array $state, mixed $from): array {
    if ($state['phase'] !== $from) return $state;
    if ($from === 'hand') {
        if (count($state['table']) < 2) throw new DomainException('few_cards', 409);
        return array_replace($state, ['phase' => 'vote']);
    }
    if ($from === 'vote') {
        if (!array_filter(array_column($state['players'], 'votes'))) throw new DomainException('no_votes', 409);
        return array_replace($state, ['phase' => 'end', 'result' => room_result($state)]);
    }
    if ($from !== 'end') throw new DomainException('invalid_payload', 400);
    foreach ($state['players'] as $i => $p) {
        $state['players'][$i] = array_replace($p, ['hand' => [], 'left' => 0, 'votes' => null]);
    }
    return array_replace($state, ['phase' => 'lobby', 'round' => $state['round'] + 1, 'cards' => [], 'table' => [], 'result' => null]);
}

/** Quello che si può vedere: sulla TV mai le mani né chi ha votato cosa; ogni telefono ha solo la sua mano. */
function room_view(array $row, ?string $hash): array {
    $s = $row['state'];
    $i = $hash === null ? null : room_me($s, $hash);
    $me = $i === null ? null : $s['players'][$i];
    $done = fn($p) => match ($s['phase']) { 'hand' => !$p['left'], 'vote' => $p['votes'] !== null, default => false };
    $names = array_column($s['players'], 'name', 'id');
    return [
        'code' => $row['code'],
        'expires' => (int) $row['expires_at'],
        'phase' => $s['phase'],
        'round' => $s['round'],
        'plays' => $s['plays'],
        'tv' => $s['tv'],
        'players' => array_map(fn($p) => ['id' => $p['id'], 'name' => $p['name'], 'done' => $done($p)], $s['players']),
        'table' => array_map(fn($t) => $s['cards'][$t['card']] + ['by' => $names[$t['by']] ?? ''], $s['table']),
        'result' => $s['result'],
        'me' => $me === null ? null : [
            'id' => $me['id'],
            'left' => $me['left'],
            'done' => $done($me),
            'hand' => $s['phase'] === 'hand' ? array_map(fn($c) => $s['cards'][$c], $me['hand']) : [],
        ],
    ];
}

function room_open(PDO $pdo, string $owner, string $code, string $hash, mixed $name): array {
    $pdo->prepare('DELETE FROM nerdacolo_room WHERE expires_at <= ?')->execute([time()]);
    $row = room_find($pdo, $code);
    if ($row) {
        if ($row['owner_id'] !== $owner) throw new DomainException('taken', 409);
        return $row;
    }
    $state = ['phase' => 'lobby', 'round' => 1, 'plays' => 1, 'seq' => 1, 'tv' => false, 'cards' => [], 'table' => [], 'result' => null,
        'players' => [['id' => 0, 'name' => room_name($name), 'hash' => $hash, 'hand' => [], 'left' => 0, 'votes' => null]]];
    $expires = time() + ROOM_SECONDS;
    // Una serata per profilo: aprirne un'altra chiude quella di prima.
    $pdo->prepare('DELETE FROM nerdacolo_room WHERE owner_id = ?')->execute([$owner]);
    try {
        $pdo->prepare('INSERT INTO nerdacolo_room (owner_id, code, state, version, expires_at) VALUES (?,?,?,0,?)')
            ->execute([$owner, $code, json_encode($state, JSON_UNESCAPED_UNICODE), $expires]);
    } catch (PDOException $e) {
        if ($e->getCode() === '23000') throw new DomainException('taken', 409);
        throw $e;
    }
    return ['owner_id' => $owner, 'code' => $code, 'state' => $state, 'expires_at' => $expires];
}

function room_action(PDO $pdo, string $action, ?string $owner, array $data): ?array {
    $code = room_code($data['code'] ?? null);
    if (in_array($action, ['open', 'deal', 'next', 'kick', 'close'], true) && !$owner) {
        throw new DomainException('not_authenticated', 401);
    }
    if ($action === 'close') {
        $pdo->prepare('DELETE FROM nerdacolo_room WHERE owner_id = ? AND code = ?')->execute([$owner, $code]);
        return null;
    }
    $hash = isset($data['receipt']) ? room_receipt($data['receipt']) : null;
    if ($action === 'state') {
        // La TV mostra il codice prima che la stanza esista: qui nessuno scrive finché non la apre un account.
        $row = room_find($pdo, $code);
        // La prima volta che un televisore mostra la stanza: se non succede mai, il codice era sbagliato.
        if ($row && !$row['state']['tv'] && ($data['tv'] ?? null) === true) {
            $row = room_change($pdo, $code, null, fn(array $s): array => array_replace($s, ['tv' => true]));
        }
        return $row ? room_view($row, $hash) : null;
    }
    if ($hash === null) throw new DomainException('invalid_receipt', 400);
    if ($action === 'open') return room_view(room_open($pdo, $owner, $code, $hash, $data['name'] ?? null), $hash);

    $row = room_change($pdo, $code, $owner, function (array $s) use ($action, $data, $hash): array {
        $i = room_me($s, $hash);
        switch ($action) {
            case 'join':
                if ($i !== null) return $s;
                if ($s['phase'] !== 'lobby') throw new DomainException('started', 409);
                if (count($s['players']) >= ROOM_PLAYERS) throw new DomainException('full', 409);
                $s['players'][] = ['id' => $s['seq']++, 'name' => room_name($data['name'] ?? null, $s['players']),
                    'hash' => $hash, 'hand' => [], 'left' => 0, 'votes' => null];
                return $s;
            case 'kick':
                if ($s['phase'] !== 'lobby') throw new DomainException('started', 409);
                $id = $data['player'] ?? null;
                $s['players'] = array_values(array_filter($s['players'], fn($p) => $p['id'] === 0 || $p['id'] !== $id));
                return $s;
            case 'deal':
                return $s['phase'] === 'lobby' ? room_deal($s, $data['cards'] ?? null) : $s;
            case 'next':
                return room_next($s, $data['from'] ?? null);
            case 'play':
                if ($i === null) throw new DomainException('forbidden', 403);
                $me = $s['players'][$i];
                $keys = array_map(fn($c) => $s['cards'][$c]['key'], $me['hand']);
                $at = array_search($data['card'] ?? null, $keys, true);
                // Un invio ripetuto trova la carta già sul tavolo: non è un errore.
                if ($s['phase'] !== 'hand' || !$me['left'] || $at === false) return $s;
                $s['table'][] = ['card' => $me['hand'][$at], 'by' => $me['id']];
                array_splice($s['players'][$i]['hand'], $at, 1);
                $s['players'][$i]['left']--;
                if (!array_sum(array_column($s['players'], 'left'))) $s['phase'] = 'vote';
                return $s;
            case 'vote':
                if ($i === null) throw new DomainException('forbidden', 403);
                if ($s['phase'] !== 'vote' || $s['players'][$i]['votes'] !== null) return $s;
                $s['players'][$i]['votes'] = duo_votes($data['votes'] ?? null, count($s['table']));
                return in_array(null, array_column($s['players'], 'votes'), true) ? $s : room_next($s, 'vote');
        }
        throw new DomainException('unknown_action', 400);
    });
    return room_view($row, $hash);
}
