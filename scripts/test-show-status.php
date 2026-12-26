<?php
// php scripts/test-show-status.php — quando una serie vista torna «in corso». Nessun database.
require_once __DIR__ . '/../api/lib/library.php';
$today = '2026-12-26';
$s1 = [[1, 1, '2026-01-01'], [1, 2, '2026-01-08']];
$cases = [
    'Stagione nuova solo annunciata: non si continua' => [false, [...$s1, [2, 1, '2027-01-07'], [2, 2, '2027-01-14']], 1, 2],
    'Primo episodio uscito oggi: si continua' => [true, [...$s1, [2, 1, $today], [2, 2, '2027-01-02']], 1, 2],
    'Stagione che sta uscendo, in pari: resta in corso' => [true, [...$s1, [2, 1, '2026-12-20'], [2, 2, '2027-01-02']], 2, 1],
    'Episodio già uscito da vedere' => [true, $s1, 1, 1],
    'Visto tutto' => [false, $s1, 1, 2],
    'Episodio senza data' => [false, [...$s1, [1, 3, null]], 1, 2],
    'Buco in una stagione vecchia: non conta' => [false, [...$s1, [2, 1, '2026-06-01']], 2, 1],
];
foreach ($cases as $name => [$expected, $episodes, $season, $episode]) {
    if (library_has_more_to_watch($episodes, $season, $episode, $today) !== $expected) throw new RuntimeException($name);
    echo "OK  $name\n";
}
