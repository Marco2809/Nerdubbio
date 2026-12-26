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

$s123 = [[1, 1, $today], [1, 2, $today], [2, 1, $today], [2, 2, $today], [3, 1, $today], [3, 2, $today]];
$skipped = [
    'Stagione 2 saltata' => [2, $s123, [[1, 1], [1, 2], [3, 1], [3, 2]], 3, 2],
    'Episodio saltato nella stagione in corso' => [1, $s123, [[1, 1], [1, 2], [2, 2]], 2, 2],
    'Tutto visto' => [0, $s123, [[1, 1], [1, 2], [2, 1], [2, 2], [3, 1], [3, 2]], 3, 2],
    'Stagione 2 numerata da 13' => [0, $s123, [[1, 1], [1, 2], [2, 13], [2, 14]], 2, 14],
    'Speciali: non contano' => [0, $s123, [[0, 1], [1, 1], [1, 2]], 1, 2],
];
foreach ($skipped as $name => [$expected, $episodes, $watched, $season, $episode]) {
    if (library_skipped_episodes($episodes, $watched, $season, $episode) !== $expected) throw new RuntimeException($name);
    echo "OK  $name\n";
}
