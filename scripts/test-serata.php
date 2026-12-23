<?php
// php scripts/test-serata.php — SQLite in memoria, nessuna configurazione di produzione.
require_once __DIR__ . '/../api/lib/serata.php';
$pdo = new PDO('sqlite::memory:', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$pdo->exec('CREATE TABLE nerdacolo_room (owner_id TEXT PRIMARY KEY, code TEXT UNIQUE, state TEXT, version INTEGER, expires_at INTEGER)');
function check(bool $ok, string $test): void {
    if (!$ok) throw new RuntimeException($test);
    echo "OK  $test\n";
}
function rejected(callable $fn, int $code): bool {
    try { $fn(); } catch (DomainException $e) { return $e->getCode() === $code; }
    return false;
}
$do = fn(string $action, array $data = [], ?string $owner = null, mixed $code = 'ABCDEFG') => room_action($pdo, $action, $owner, $data + ['code' => $code]);
$cards = fn(int $n) => array_map(fn($i) => ['key' => "movie-$i", 'title' => "Titolo $i", 'services' => ['RaiPlay'],
    'image' => 'https://example.org/pixel.jpg', 'becauseOf' => 'privato'], range(1, $n));
$r = fn(string $c) => ['receipt' => str_repeat($c, 48)];

check($do('state') === null && !$pdo->query('SELECT COUNT(*) FROM nerdacolo_room')->fetchColumn(), 'La TV guarda senza scrivere nulla');
check(rejected(fn() => $do('open', $r('a') + ['name' => 'Ada']), 401), 'Solo un account apre la serata');
foreach (['abcdefg', 'ABCDEFO', 'ABCDE', "ABCDEFG\n", ['A']] as $bad) check(rejected(fn() => $do('state', [], null, $bad) ?? 0, 400), 'Codice non valido: ' . json_encode($bad));
$do('open', $r('a') + ['name' => "  Ada\u{202E}  "], 'u1');
check($do('state')['players'][0]['name'] === 'Ada', 'Nome ripulito');
check(rejected(fn() => $do('open', $r('b') + ['name' => 'Bo'], 'u2'), 409), 'Codice occupato: nessuno ruba la serata');
check(count($do('open', $r('a') + ['name' => 'Ada'], 'u1')['players']) === 1, 'Riaprire non duplica');
check(rejected(fn() => $do('deal', $r('a') + ['cards' => $cards(8)], 'u1'), 409), 'Da soli non si gioca');
check(rejected(fn() => $do('join', $r('b') + ['name' => 'ada']), 409), 'Nome già preso');
check(rejected(fn() => $do('join', $r('b') + ['name' => " \n "]), 400), 'Nome vuoto');
$do('join', $r('b') + ['name' => 'Bo']);
check(count($do('join', $r('b') + ['name' => 'Bo'])['players']) === 2, 'Entrare due volte non duplica');
foreach (['deal' => ['cards' => $cards(8)], 'next' => ['from' => 'lobby'], 'kick' => ['player' => 1]] as $a => $d) {
    check(rejected(fn() => $do($a, $r('b') + $d, 'u2'), 403), "Un altro account non comanda: $a");
    check(rejected(fn() => $do($a, $r('b') + $d), 401), "Un ospite non comanda: $a");
}
$do('close', [], 'u2');
check($do('state') !== null, 'Un altro account non chiude la serata');
$do('join', $r('c') + ['name' => 'Ciro']);
check(count($do('kick', $r('a') + ['player' => 2], 'u1')['players']) === 2 && $do('state', $r('c'))['me'] === null, 'Chi invita toglie una persona');
check(count($do('kick', $r('a') + ['player' => 0], 'u1')['players']) === 2, 'Chi invita non si toglie da solo');
check(rejected(fn() => $do('deal', $r('a') + ['cards' => $cards(3)], 'u1'), 409), 'Troppo poche carte');
check(rejected(fn() => $do('deal', $r('a') + ['cards' => $cards(25)], 'u1'), 400), 'Troppe carte');

$a = $do('deal', $r('a') + ['cards' => $cards(12)], 'u1');
$b = $do('state', $r('b'));
$tv = $do('state');
$keys = fn($v) => array_column($v['me']['hand'], 'key');
check(count($keys($a)) === 4 && !array_intersect($keys($a), $keys($b)) && $a['plays'] === 2, 'Quattro carte a testa, tutte diverse');
check($tv['me'] === null && !str_contains(json_encode($tv), 'movie-') && !str_contains(json_encode([$tv, $a]), 'hash'), 'La TV non vede le mani');
check(!isset($a['me']['hand'][0]['image']) && !isset($a['me']['hand'][0]['becauseOf']), 'Niente immagini esterne né dati del profilo');
check(rejected(fn() => $do('join', $r('d') + ['name' => 'Dino']), 409), 'A partita iniziata non si entra');
check(rejected(fn() => $do('play', $r('d') + ['card' => $keys($a)[0]]), 403), 'Chi non è entrato non gioca');
$do('play', $r('b') + ['card' => $keys($a)[0]]);
check($do('state')['table'] === [], 'Non si gioca la carta di un altro');
$do('play', $r('a') + ['card' => $keys($a)[0]]);
$do('play', $r('a') + ['card' => $keys($a)[0]]);
check(count($do('state')['table']) === 1 && $do('state')['table'][0]['by'] === 'Ada', 'Invio ripetuto: una carta sola');
check(rejected(fn() => $do('next', $r('a') + ['from' => 'hand'], 'u1'), 409), 'Con una carta non si vota');
$do('play', $r('a') + ['card' => $keys($a)[1]]);
$do('play', $r('a') + ['card' => $keys($a)[2]]);
check(count($do('state')['table']) === 2, 'Due carte a testa, non tre');
$do('play', $r('b') + ['card' => $keys($b)[0]]);
check($do('play', $r('b') + ['card' => $keys($b)[1]])['phase'] === 'vote', 'Giocate tutte, si vota');
check(rejected(fn() => $do('vote', $r('a') + ['votes' => [1, 1]]), 400) && rejected(fn() => $do('vote', $r('a') + ['votes' => [1, 1, 3, 0]]), 400), 'Voti non validi');
$v = $do('vote', $r('a') + ['votes' => [2, 1, 1, 0]]);
check($v['phase'] === 'vote' && !str_contains(json_encode($do('state', $r('b'))), 'votes'), 'I voti restano segreti');
$do('vote', $r('a') + ['votes' => [0, 0, 0, 2]]);
$end = $do('vote', $r('b') + ['votes' => [0, 1, 2, 0]]);
check($end['phase'] === 'end' && $end['result']['order'] === [2, 1, 0, 3] && $end['result']['win'], 'Prima chi scontenta meno, poi più consensi; il voto non si cambia');
check($do('next', $r('a') + ['from' => 'vote'], 'u1')['phase'] === 'end', 'Doppio tocco: non salta un passo');
$l = $do('next', $r('a') + ['from' => 'end'], 'u1');
check($l['phase'] === 'lobby' && $l['round'] === 2 && count($l['players']) === 2 && !$l['table'], 'Un’altra mano, stesse persone');

for ($i = 0; $i < 6; $i++) $do('join', $r((string) $i) + ['name' => "P$i"]);
check(rejected(fn() => $do('join', $r('e') + ['name' => 'Nono']), 409), 'Al massimo in otto');
check(count($keys($do('deal', $r('a') + ['cards' => $cards(24)], 'u1'))) === 3 && $do('state')['plays'] === 1, 'In otto: tre carte, se ne gioca una');
foreach (['a', 'b', '0'] as $p) $do('play', $r($p) + ['card' => $keys($do('state', $r($p)))[0]]);
check($do('next', $r('a') + ['from' => 'hand'], 'u1')['phase'] === 'vote', 'Avanti senza aspettare');
check(rejected(fn() => $do('next', $r('a') + ['from' => 'vote'], 'u1'), 409), 'Senza voti non si svela');
$do('vote', $r('0') + ['votes' => [0, 0, 0]]);
check($do('next', $r('a') + ['from' => 'vote'], 'u1')['result']['win'] === false, 'Tutti «passo»: nessuna carta');

$do('open', $r('a') + ['name' => 'Ada'], 'u1', 'FGHJKMN');
check(!$do('state', $r('a'), null, 'FGHJKMN')['tv'] && $do('state', ['tv' => true], null, 'FGHJKMN')['tv'] && $do('state', $r('a'), null, 'FGHJKMN')['tv'], 'Si sa se una TV mostra il codice');
check($do('state') === null && $do('state', [], null, 'FGHJKMN') !== null, 'Una serata per profilo');
$pdo->exec('UPDATE nerdacolo_room SET expires_at = 0');
check($do('state', [], null, 'FGHJKMN') === null && rejected(fn() => $do('join', $r('b') + ['name' => 'Bo'], null, 'FGHJKMN'), 410), 'Serata scaduta');
