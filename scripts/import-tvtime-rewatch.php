<?php
// Recupera i rewatch (quante volte un film o un episodio è stato visto) da un
// export TV Time, già ridotto a JSON da extract-rewatch.cjs.
//
//   php scripts/import-tvtime-rewatch.php <handle> <rewatch.json>            # prova, nessuna scrittura
//   php scripts/import-tvtime-rewatch.php <handle> <rewatch.json> --apply
//
// Abbinamento: episodi tramite l'ID episodio TVDB (TMDB /find, esatto); film
// tramite titolo + anno (TMDB /search). Aggiorna SOLO il numero di visioni di
// titoli già presenti nella libreria, e solo verso l'alto:
// visioni = max(attuali, 1 + rewatch). Non tocca stati, date né XP.

if (PHP_SAPI !== 'cli') { http_response_code(403); exit('cli only'); }
require_once __DIR__ . '/../api/lib/helpers.php';
require_once __DIR__ . '/../api/lib/db.php';
/** @var PDO $pdo  definita da api/lib/db.php */

$apply = in_array('--apply', $argv, true);
$a = array_values(array_filter(array_slice($argv, 1), fn($x) => $x !== '--apply'));
[$handle, $file] = [$a[0] ?? '', $a[1] ?? ''];
if ($handle === '' || !is_file($file)) exit("Uso: <handle> <rewatch.json> [--apply]\n");

$data = json_decode(file_get_contents($file), true);
if (!is_array($data)) exit("JSON non valido\n");

$u = $pdo->prepare('SELECT id FROM profiles WHERE handle = ?');
$u->execute([$handle]);
$userId = $u->fetchColumn();
if (!$userId) exit("Utente @$handle non trovato\n");

$tmdbKey = app_config('tmdb_api_key');
// Cache su file: la prova e l'applicazione fanno le stesse richieste TMDB.
$cacheFile = sys_get_temp_dir() . '/nb-rewatch-tmdb-cache.json';
$cache = is_file($cacheFile) ? (json_decode(file_get_contents($cacheFile), true) ?: []) : [];

function tmdb_cached(string $path, array $params): ?array {
    global $tmdbKey, $cache;
    $url = "https://api.themoviedb.org/3$path?" . http_build_query($params + ['api_key' => $tmdbKey]);
    $key = $path . '?' . http_build_query($params);
    if (array_key_exists($key, $cache)) return $cache[$key];
    for ($i = 0; $i < 3; $i++) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 15]);
        $raw = curl_exec($ch);
        $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        if ($code === 429) { sleep(2); continue; }
        usleep(40000);
        return $cache[$key] = ($code === 200 && $raw ? json_decode($raw, true) : null);
    }
    return null;
}

$norm = fn(string $s) => preg_replace('/[^a-z0-9]/', '', mb_strtolower($s));

// --- Episodi ---------------------------------------------------------------
$epStmt = $pdo->prepare('SELECT watch_count FROM user_episodes WHERE user_id = ? AND media_key = ? AND season = ? AND episode = ?');
$epUpd  = $pdo->prepare('UPDATE user_episodes SET watch_count = ? WHERE user_id = ? AND media_key = ? AND season = ? AND episode = ?');
$ep = ['totali' => 0, 'aggiornati' => 0, 'gia_ok' => 0, 'non_in_libreria' => 0, 'non_trovati_tmdb' => 0];
$epNotInLib = []; $epSample = [];
foreach ($data['episodes'] ?? [] as $r) {
    $ep['totali']++;
    $f = tmdb_cached('/find/' . (int) $r['tvdb'], ['external_source' => 'tvdb_id']);
    $hit = $f['tv_episode_results'][0] ?? null;
    $cur = false;
    $key = ''; $s = 0; $e = 0;
    if ($hit) {
        $key = 'tv-' . (int) $hit['show_id'];
        $s = (int) $hit['season_number']; $e = (int) $hit['episode_number'];
        $epStmt->execute([$userId, $key, $s, $e]);
        $cur = $epStmt->fetchColumn();
    }
    // Secondo tentativo: serie cercata per nome + stagione/episodio dell'export,
    // valido solo se quell'episodio è già nella libreria (numerazioni diverse,
    // ID TVDB assenti su TMDB).
    if ($cur === false && !empty($r['s']) && !empty($r['e']) && $r['show'] !== '') {
        $found = tmdb_cached('/search/tv', ['query' => $r['show'], 'language' => 'en-US'])['results'][0] ?? null;
        if ($found) {
            $key = 'tv-' . (int) $found['id'];
            $s = (int) $r['s']; $e = (int) $r['e'];
            $epStmt->execute([$userId, $key, $s, $e]);
            $cur = $epStmt->fetchColumn();
        }
    }
    if ($cur === false) {
        $hit ? $ep['non_in_libreria']++ : $ep['non_trovati_tmdb']++;
        $epNotInLib[$r['show']] = ($epNotInLib[$r['show']] ?? 0) + 1;
        continue;
    }
    $target = 1 + (int) $r['n'];
    if ((int) $cur >= $target) { $ep['gia_ok']++; continue; }
    $ep['aggiornati']++;
    if (count($epSample) < 8) $epSample[] = "{$r['show']} S{$s}E{$e}: $cur -> $target";
    if ($apply) $epUpd->execute([$target, $userId, $key, $s, $e]);
}

// --- Film ------------------------------------------------------------------
$mvStmt = $pdo->prepare('SELECT watch_count, title FROM user_media WHERE user_id = ? AND media_key = ?');
$mvUpd  = $pdo->prepare('UPDATE user_media SET watch_count = ? WHERE user_id = ? AND media_key = ?');
$mv = ['totali' => 0, 'aggiornati' => 0, 'gia_ok' => 0, 'non_in_libreria' => 0, 'non_trovati_tmdb' => 0];
$mvMiss = []; $mvSample = [];
foreach ($data['movies'] ?? [] as $r) {
    $mv['totali']++;
    $params = ['query' => $r['name'], 'language' => 'en-US', 'include_adult' => 'false'];
    // L'export ha anni segnaposto ("1", "1970"): usati come filtro escludono il film giusto.
    $year = (int) ($r['year'] ?? 0);
    if ($year > 1900 && $year !== 1970) $params['year'] = $year;
    $res = tmdb_cached('/search/movie', $params)['results'] ?? [];
    // Preferisci il titolo identico; altrimenti il primo risultato con l'anno giusto.
    $pick = null;
    foreach ($res as $c) {
        if ($norm($c['title'] ?? '') === $norm($r['name']) || $norm($c['original_title'] ?? '') === $norm($r['name'])) { $pick = $c; break; }
    }
    $pick ??= $res[0] ?? null;
    if (!$pick) { $mv['non_trovati_tmdb']++; $mvMiss[] = "{$r['name']} ({$r['year']}) [TMDB]"; continue; }
    $key = 'movie-' . (int) $pick['id'];
    $mvStmt->execute([$userId, $key]);
    $row = $mvStmt->fetch();
    if (!$row) { $mv['non_in_libreria']++; $mvMiss[] = "{$r['name']} ({$r['year']}) [non in libreria]"; continue; }
    $target = 1 + (int) $r['n'];
    if ((int) $row['watch_count'] >= $target) { $mv['gia_ok']++; continue; }
    $mv['aggiornati']++;
    if (count($mvSample) < 8) $mvSample[] = "{$row['title']}: " . (int) $row['watch_count'] . " -> $target";
    if ($apply) $mvUpd->execute([$target, $userId, $key]);
}

file_put_contents($cacheFile, json_encode($cache));

echo ($apply ? "== APPLY ==" : "== PROVA (nessuna scrittura) ==") . " @$handle\n\n";
echo "EPISODI: " . json_encode($ep) . "\n";
foreach ($epSample as $l) echo "  $l\n";
if ($epNotInLib) { arsort($epNotInLib); echo "  episodi non abbinati, per serie: " . implode(', ', array_map(fn($k, $v) => "$k ($v)", array_keys($epNotInLib), $epNotInLib)) . "\n"; }
echo "\nFILM: " . json_encode($mv) . "\n";
foreach ($mvSample as $l) echo "  $l\n";
if ($mvMiss) echo "  non abbinati: " . implode('; ', $mvMiss) . "\n";
