<?php
/**
 * Canon e filler degli anime (Marco, 31/12/2026).
 *
 * TMDB non lo sa: il dato viene da AnimeFillerList, che per ogni puntata dà tipo e
 * data di uscita. I numeri delle due fonti non coincidono (speciali divisi in due,
 * stagioni che ripartono da 1), quindi le puntate si abbinano per data. La stessa
 * verifica dice se la scheda trovata per titolo è davvero quell'anime.
 * Il sito chiede 10 secondi fra una lettura e l'altra: si legge solo dal cron.
 */

require_once __DIR__ . '/ita.php';

const FILLER_SITE = 'https://www.animefillerlist.com';
const FILLER_PAUSE = 11;
const FILLER_TYPES = ['Manga Canon' => 'canon', 'Anime Canon' => 'canon', 'Filler' => 'filler', 'Mixed Canon/Filler' => 'mixed'];

/** Per la pagina: {source, episodes: {"S1E6": "filler"}} o null. */
function filler_get(PDO $pdo, string $key): ?array {
    $st = $pdo->prepare('SELECT source, data FROM media_filler WHERE media_key = ?');
    $st->execute([$key]);
    $row = $st->fetch();
    $episodes = $row && $row['data'] ? json_decode((string) $row['data'], true) : null;
    return $episodes ? ['source' => $row['source'], 'episodes' => $episodes] : null;
}

/** Una pagina del sito, rispettando la pausa richiesta. */
function filler_page(string $path): string {
    static $last = 0.0;
    $wait = $last + FILLER_PAUSE - microtime(true);
    if ($wait > 0) usleep((int) ($wait * 1e6));
    $ch = curl_init(FILLER_SITE . $path);
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 25, CURLOPT_USERAGENT => ITA_UA]);
    $html = (string) curl_exec($ch);
    $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    $last = microtime(true);
    if ($code !== 200 || $html === '') throw new RuntimeException("filler_unavailable $code $path");
    return $html;
}

/** «Bleach: Thousand-Year Blood War» → «bleach thousand year blood war». */
function filler_norm(string $s): string {
    return trim((string) preg_replace('/[^\p{L}\p{N}]+/u', ' ', mb_strtolower(str_replace('×', 'x', $s))));
}

/** L'elenco delle schede: [slug => nomi normalizzati]. Il nome è «Inglese (Originale)». */
function filler_index(string $html): array {
    preg_match_all('#<a href="/shows/([a-z0-9-]+)"[^>]*>([^<]+)</a>#', $html, $m, PREG_SET_ORDER);
    $out = [];
    foreach ($m as [, $slug, $label]) {
        $label = html_entity_decode($label, ENT_QUOTES | ENT_HTML5, 'UTF-8');
        $names = [$label, $slug];
        if (preg_match('/^(.+?)\s*\((.+)\)\s*$/u', $label, $p)) array_push($names, $p[1], $p[2]);
        $out[$slug] = array_values(array_unique(array_filter(array_map('filler_norm', $names))));
    }
    if (count($out) < 100) throw new RuntimeException('filler_index_changed');
    return $out;
}

/** Le puntate di una scheda: [[data, tipo], ...] in ordine. */
function filler_episodes(string $html): array {
    $start = strpos($html, 'class="EpisodeList"');
    if ($start === false) return [];
    preg_match_all('#<td class="Number">\d+</td>.*?<td class="Type"><span>([^<]*)</span></td>\s*<td class="Date">([^<]*)</td>#s', substr($html, $start), $m, PREG_SET_ORDER);
    if (!$m) throw new RuntimeException('filler_page_changed');
    return array_map(fn($x) => [trim($x[2]), FILLER_TYPES[trim($x[1])] ?? null], $m);
}

/**
 * Abbina le puntate della fonte a quelle di TMDB ([[chiave, data], ...] in ordine).
 * Prima per data; poi i buchi fra due puntate abbinate, se da una parte e dall'altra ne
 * mancano altrettante. Null se le date non dimostrano che è lo stesso anime.
 */
function filler_match(array $source, array $tmdb): ?array {
    if (!$source || !$tmdb) return null;
    $bySource = $byTmdb = [];
    foreach ($source as $i => [$date]) if ($date !== '') $bySource[$date][] = $i;
    foreach ($tmdb as $i => [, $date]) if ($date !== '') $byTmdb[$date][] = $i;

    $types = $pair = [];
    $matched = 0; // puntate della fonte ritrovate su TMDB
    foreach ($byTmdb as $date => $mine) {
        $theirs = $bySource[$date] ?? null;
        if (!$theirs) continue;
        $matched += count($theirs);
        if (count($theirs) === count($mine)) {
            foreach ($mine as $n => $i) { $pair[$i] = $theirs[$n]; $types[$i] = $source[$theirs[$n]][1]; }
        } elseif (count(array_unique(array_map(fn($n) => $source[$n][1], $theirs))) === 1) {
            // speciale di un'ora: una puntata di là, due di qua (o il contrario), stesso tipo
            foreach ($mine as $i) $types[$i] = $source[$theirs[0]][1];
        }
    }
    if ($matched < 0.8 * count($source)) {
        // Date di un'altra edizione: ci si fida solo se le puntate sono esattamente le stesse.
        if (count($source) !== count($tmdb) || count($source) < 3) return null;
        foreach ($source as $i => [, $type]) $types[$i] = $type;
    } else {
        ksort($pair);
        $prev = null;
        foreach ($pair as $i => $n) {
            if ($prev !== null && $i - $prev[0] > 1 && $i - $prev[0] === $n - $prev[1]) {
                for ($k = 1; $k < $i - $prev[0]; $k++) $types[$prev[0] + $k] ??= $source[$prev[1] + $k][1];
            }
            $prev = [$i, $n];
        }
    }
    $out = [];
    foreach ($types as $i => $type) if ($type !== null) $out[$tmdb[$i][0]] = $type;
    return $out ?: null;
}

/** Titoli e puntate di una serie su TMDB: {titles, episodes: [[chiave, data], ...], last}. */
function filler_tmdb(string $key): array {
    $id = (int) substr($key, 3);
    $d = ita_tmdb("tv/$id", ['append_to_response' => 'alternative_titles,translations']);
    if ($d === null) throw new RuntimeException('tmdb_unavailable');
    $titles = [$d['name'] ?? '', $d['original_name'] ?? ''];
    foreach ($d['alternative_titles']['results'] ?? [] as $x) $titles[] = $x['title'] ?? '';
    foreach ($d['translations']['translations'] ?? [] as $x) if (($x['iso_639_1'] ?? '') === 'en') $titles[] = $x['data']['name'] ?? '';
    $numbers = array_values(array_filter(array_map(fn($s) => (int) ($s['season_number'] ?? 0), $d['seasons'] ?? []), fn($n) => $n > 0));
    sort($numbers);
    return ['titles' => array_values(array_unique(array_filter(array_map('filler_norm', $titles)))), 'id' => $id,
        'seasons' => $numbers, 'last' => (string) ($d['last_air_date'] ?? '')];
}

/** Le puntate di tutte le stagioni in ordine, venti stagioni per lettura. */
function filler_tmdb_episodes(int $id, array $seasons): array {
    $out = [];
    foreach (array_chunk($seasons, 20) as $chunk) {
        $d = ita_tmdb("tv/$id", ['append_to_response' => implode(',', array_map(fn($n) => "season/$n", $chunk))]);
        if ($d === null) throw new RuntimeException('tmdb_unavailable');
        foreach ($chunk as $n) {
            foreach ($d["season/$n"]['episodes'] ?? [] as $e) $out[] = ["S{$n}E" . (int) $e['episode_number'], (string) ($e['air_date'] ?? '')];
        }
    }
    return $out;
}

/** Le schede da provare: stesso titolo, poi quelle che lo continuano («Bleach: Thousand-Year Blood War»). */
function filler_candidates(array $titles, array $index): array {
    $same = $longer = [];
    foreach ($index as $slug => $names) {
        if (array_intersect($names, $titles)) { $same[] = $slug; continue; }
        foreach ($titles as $t) {
            if (mb_strlen($t) < 5) continue;
            foreach ($names as $n) if (str_starts_with($n, "$t ")) { $longer[] = $slug; break 2; }
        }
    }
    return [array_slice($same, 0, 4), array_slice($longer, 0, 4)];
}

/** Legge e salva un anime. Vero se la fonte ce l'ha. Un guasto lascia il dato di prima (eccezione). */
function filler_refresh(PDO $pdo, string $key, array $index): bool {
    $show = filler_tmdb($key);
    [$same, $longer] = filler_candidates($show['titles'], $index);
    $types = [];
    $source = null;
    if ($same) {
        $episodes = filler_tmdb_episodes($show['id'], $show['seasons']);
        $today = ita_today();
        $missing = fn() => array_values(array_filter($episodes, fn($e) => !isset($types[$e[0]]) && $e[1] !== '' && $e[1] <= $today));
        foreach (array_merge($same, $longer) as $n => $slug) {
            // Le schede che continuano il titolo servono solo se manca una bella parte.
            if ($n >= count($same) && (!$types || count($missing()) < 6)) break;
            $found = filler_match(filler_episodes(filler_page("/shows/$slug")), $types ? $missing() : $episodes);
            if (!$found) continue;
            $types += $found;
            $source ??= FILLER_SITE . "/shows/$slug";
        }
    }
    // Chi sta uscendo si rilegge ogni settimana, il resto ogni due mesi.
    $days = $show['last'] >= date('Y-m-d', strtotime('-60 days')) ? 7 : 60;
    $pdo->prepare('REPLACE INTO media_filler (media_key, source, data, check_at, fetched_at) VALUES (?, ?, ?, NOW() + INTERVAL ? DAY, NOW())')
        ->execute([$key, $source, $types ? to_json($types) : null, $days]);
    return (bool) $types;
}
