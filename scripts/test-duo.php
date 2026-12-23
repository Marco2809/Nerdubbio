<?php
// php scripts/test-duo.php — SQLite in memoria, nessuna configurazione di produzione.
require_once __DIR__ . '/../api/lib/duo.php';
$pdo = new PDO('sqlite::memory:', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$pdo->exec('CREATE TABLE nerdacolo_duo (owner_id TEXT PRIMARY KEY, invite TEXT UNIQUE, cards TEXT, host_votes TEXT, guest_hash TEXT, matches TEXT, expires_at INTEGER)');
function check(bool $ok, string $test): void {
    if (!$ok) throw new RuntimeException($test);
    echo "OK  $test\n";
}
function rejected(callable $fn, int $code): bool {
    try { $fn(); } catch (DomainException $e) { return $e->getCode() === $code; }
    return false;
}
$cards = array_map(fn($i) => [
    'key' => "movie-$i", 'title' => "Titolo $i", 'services' => ['RaiPlay'],
    'image' => 'https://example.org/pixel.jpg', 'becauseOf' => 'privato',
], range(1, 5));
$input = ['cards' => $cards, 'votes' => [1, 2, 0, 1, 2]];
check(rejected(fn() => duo_action($pdo, 'create', null, $input), 401), 'Creazione riservata');
check(rejected(fn() => duo_action($pdo, 'create', 'a', ['cards' => [$cards[0], $cards[0]], 'votes' => [1, 2]]), 400), 'Doppioni rifiutati');
$session = duo_action($pdo, 'create', 'a', $input)['session'];
check(rejected(fn() => duo_action($pdo, 'create', 'a', $input), 409), 'Una sola sessione per profilo');
check(duo_action($pdo, 'current', 'b', [])['session'] === null, 'Sessioni separate');
$guest = ['invite' => $session['invite'], 'receipt' => str_repeat('a', 48)];
$other = array_replace($guest, ['receipt' => str_repeat('b', 48)]);
duo_action($pdo, 'revoke', 'b', $guest);
$preview = duo_action($pdo, 'open', null, $other)['session'];
check(!isset($preview['cards'][0]['image']) && !isset($preview['cards'][0]['becauseOf']) &&
    !array_diff(array_keys($preview), ['invite', 'expires', 'cards', 'matches']), 'Nessuna libreria, voto privato o immagine esterna');
check(rejected(fn() => duo_action($pdo, 'vote', null, $guest + ['votes' => [2,0]]), 400), 'Voto incompleto rifiutato');
check(rejected(fn() => duo_action($pdo, 'vote', null, $guest + ['votes' => [1,2,3,1,1]]), 400), 'Voto non valido rifiutato');
$result = duo_action($pdo, 'vote', null, $guest + ['votes' => [2, 2, 2, 1, 1]])['session'];
check($result['matches'] === [1, 0, 4], 'Anteprima non prenota, massimo tre sì condivisi ordinati');
check(duo_action($pdo, 'current', 'a', [])['session'] === $result, 'Verdetto identico per entrambi');
check(duo_action($pdo, 'vote', null, $guest + ['votes' => [0,0,0,0,0]])['session'] === $result, 'Conferma idempotente');
check(rejected(fn() => duo_action($pdo, 'vote', null, $other + ['votes' => [2,1,0,0,1]]), 410), 'Secondo ospite respinto');
duo_action($pdo, 'revoke', 'a', $guest);
check(rejected(fn() => duo_action($pdo, 'open', null, $guest), 410), 'Revoca immediata');
$guest['invite'] = duo_action($pdo, 'create', 'a', $input)['session']['invite'];
check(duo_action($pdo, 'vote', null, $guest + ['votes' => [0,0,2,0,0]])['session']['matches'] === [], 'Rispetto di tutti i veti');
$pdo->exec('UPDATE nerdacolo_duo SET expires_at = 0');
check(rejected(fn() => duo_action($pdo, 'open', null, $guest), 410), 'Link scaduto respinto');
check(duo_action($pdo, 'create', 'a', $input)['session']['invite'] !== $guest['invite'], 'Nuovo invito dopo la scadenza');
