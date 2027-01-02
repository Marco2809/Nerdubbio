<?php

function library_default_filters(): array {
    return ['newSeries' => true, 'seasonPremieres' => true, 'includeMovies' => true];
}

function library_level_from_xp(int $xp): int {
    return max(1, (int) floor($xp / 400) + 1);
}

function library_today(): string {
    return date('Y-m-d');
}

function library_bump_streak(array $stats): array {
    $t = library_today();
    if (($stats['last_active_day'] ?? null) === $t) {
        return ['streak_days' => (int) $stats['streak_days'], 'last_active_day' => $t];
    }
    $y = date('Y-m-d', strtotime('-1 day'));
    $streak = (($stats['last_active_day'] ?? null) === $y) ? ((int) $stats['streak_days'] + 1) : 1;
    return ['streak_days' => $streak, 'last_active_day' => $t];
}

function library_parse_media_key(string $key): ?array {
    if (preg_match('/^(tv|movie)-(\d+)$/', $key, $m)) {
        return ['type' => $m[1], 'tmdb_id' => (int) $m[2]];
    }
    return null;
}

/** Tetto di episodi segnati con una sola richiesta. */
const LIBRARY_MAX_BULK_EPISODES = 20000;

const LIBRARY_STATUSES = ['plan_to_watch', 'watching', 'completed', 'paused', 'dropped'];

function library_valid_media_key(mixed $key): bool {
    return is_string($key) && preg_match('/^(tv|movie)-\d{1,9}$/D', $key) === 1;
}

/** Alcune serie usano l'anno come numero di stagione. */
function library_valid_episode(int $season, int $episode): bool {
    return (($season >= 0 && $season <= 100) || ($season >= 1900 && $season <= 2100))
        && $episode >= 1 && $episode <= 9999;
}

/** Titolo, locandina e anno arrivano dal client e li vedono anche gli altri: solo valori che stanno in tabella. */
function library_clean_meta(mixed $meta): ?array {
    if (!is_array($meta)) return null;
    foreach (['posterUrl', 'backdropUrl'] as $k) {
        if (!isset($meta[$k])) continue;
        $ok = is_string($meta[$k]) && strlen($meta[$k]) <= 1000 && str_starts_with($meta[$k], 'https://image.tmdb.org/');
        if (!$ok) $meta[$k] = null;
    }
    if (isset($meta['title'])) $meta['title'] = is_string($meta['title']) ? mb_substr($meta['title'], 0, 255) : null;
    if (isset($meta['type']) && !in_array($meta['type'], ['tv', 'movie'], true)) $meta['type'] = null;
    if (isset($meta['year'])) $meta['year'] = is_numeric($meta['year']) ? max(0, min(9999, (int) $meta['year'])) : null;
    return $meta;
}

function library_episode_key(int $season, int $episode): string {
    return "S{$season}E{$episode}";
}

/** True se tutti gli episodi 1..N della stagione risultano visti. */
function library_is_season_complete(array $watchedMap, int $season, int $episodesPerSeason): bool {
    if ($episodesPerSeason <= 0) return false;
    for ($i = 1; $i <= $episodesPerSeason; $i++) {
        if (!isset($watchedMap[library_episode_key($season, $i)])) return false;
    }
    return true;
}

function library_ensure_stats(PDO $pdo, string $userId): void {
    $stmt = $pdo->prepare('SELECT user_id FROM user_stats WHERE user_id = ?');
    $stmt->execute([$userId]);
    if ($stmt->fetch()) return;

    $pdo->prepare(
        'INSERT INTO user_stats (user_id, upcoming_filters, dismissed, achievements)
         VALUES (?, ?, ?, ?)'
    )->execute([
        $userId,
        to_json(library_default_filters()),
        to_json([]),
        to_json([]),
    ]);
}

function library_fetch_stats(PDO $pdo, string $userId): array {
    library_ensure_stats($pdo, $userId);
    $stmt = $pdo->prepare('SELECT * FROM user_stats WHERE user_id = ?');
    $stmt->execute([$userId]);
    return $stmt->fetch() ?: [];
}

function library_save_stats(PDO $pdo, string $userId, array $patch): void {
    $allowed = [
        'xp', 'level', 'streak_days', 'last_active_day', 'onboarding_done', 'language',
        'favorite_genres', 'mood_profile', 'platforms', 'upcoming_filters', 'dismissed', 'achievements', 'local_migrated',
        'import_pending', 'nerdacolo_bias',
    ];
    $sets = [];
    $vals = [];
    foreach ($allowed as $k) {
        if (!array_key_exists($k, $patch)) continue;
        $v = $patch[$k];
        if (in_array($k, ['favorite_genres', 'mood_profile', 'platforms', 'upcoming_filters', 'dismissed', 'achievements', 'import_pending', 'nerdacolo_bias'], true)) {
            $v = to_json($v);
        }
        if ($k === 'onboarding_done' || $k === 'local_migrated') {
            $v = $v ? 1 : 0;
        }
        $sets[] = "`$k` = ?";
        $vals[] = $v;
    }
    if (!$sets) return;
    $vals[] = $userId;
    $pdo->prepare('UPDATE user_stats SET ' . implode(', ', $sets) . ' WHERE user_id = ?')->execute($vals);
}

function library_row_to_entry(array $row, array $episodes): array {
    $watched = [];
    $reactions = parse_json($row['reactions'] ?? null, []);
    $episodeDates = [];
    $episodeWatchCounts = [];
    $lastFromEps = null;
    foreach ($episodes as $ep) {
        $key = library_episode_key((int) $ep['season'], (int) $ep['episode']);
        $watched[] = $key;
        $count = max(1, (int) ($ep['watch_count'] ?? 1));
        $episodeWatchCounts[$key] = $count;
        if (!empty($ep['watched_at'])) {
            $t = date('c', strtotime($ep['watched_at']));
            $episodeDates[$key] = $t;
            if (!$lastFromEps || $t > $lastFromEps) $lastFromEps = $t;
        }
    }

    $lastWatched = $row['last_watched_at'] ? date('c', strtotime($row['last_watched_at'])) : null;
    if ($lastFromEps && (!$lastWatched || $lastFromEps > $lastWatched)) {
        $lastWatched = $lastFromEps;
    }

    $movieWatchCount = (int) ($row['watch_count'] ?? 0);

    return [
        'id'              => $row['media_key'],
        'status'          => $row['status'],
        'favorite'        => (int) ($row['is_favorite'] ?? 0) === 1,
        'rating'          => $row['rating'] !== null ? (float) $row['rating'] : null,
        'currentSeason'   => $row['current_season'] !== null ? (int) $row['current_season'] : null,
        'currentEpisode'  => $row['current_episode'] !== null ? (int) $row['current_episode'] : null,
        'watchedEpisodes' => $watched,
        'episodeDates'    => $episodeDates ?: null,
        'episodeWatchCounts' => $episodeWatchCounts ?: null,
        'watchCount'      => $movieWatchCount > 0 ? $movieWatchCount : null,
        'reactions'       => is_array($reactions) ? $reactions : [],
        'notes'           => $row['notes'] ?? null,
        'addedAt'         => date('c', strtotime($row['added_at'])),
        'updatedAt'       => date('c', strtotime($row['updated_at'])),
        'lastWatchedAt'   => $lastWatched,
        'source'          => $row['source'] ?? 'manual',
        'title'           => $row['title'] ?? null,
        'posterUrl'       => $row['poster_url'] ?? null,
        'backdropUrl'     => $row['backdrop_url'] ?? null,
        'type'            => $row['media_type'] ?? null,
        'year'            => $row['year'] !== null ? (int) $row['year'] : null,
    ];
}

function library_fetch_state(PDO $pdo, string $userId): array {
    $stats = library_fetch_stats($pdo, $userId);

    $mediaStmt = $pdo->prepare('SELECT * FROM user_media WHERE user_id = ? ORDER BY updated_at DESC');
    $mediaStmt->execute([$userId]);
    $mediaRows = $mediaStmt->fetchAll();

    $epStmt = $pdo->prepare(
        'SELECT media_key, season, episode, watched_at, watch_count FROM user_episodes WHERE user_id = ? ORDER BY season, episode'
    );
    $epStmt->execute([$userId]);
    $epRows = $epStmt->fetchAll();

    $epsByMedia = [];
    foreach ($epRows as $ep) {
        $epsByMedia[$ep['media_key']][] = $ep;
    }

    $media = [];
    foreach ($mediaRows as $row) {
        $media[$row['media_key']] = library_row_to_entry($row, $epsByMedia[$row['media_key']] ?? []);
    }

    $filters = parse_json($stats['upcoming_filters'] ?? null, library_default_filters());
    if (!is_array($filters)) $filters = library_default_filters();

    return [
        'xp'               => (int) ($stats['xp'] ?? 0),
        'level'            => (int) ($stats['level'] ?? 1),
        'streak'           => (int) ($stats['streak_days'] ?? 0),
        'lastActiveDay'    => $stats['last_active_day'] ?? null,
        'media'            => $media,
        'dismissed'        => parse_json($stats['dismissed'] ?? null, []),
        'achievements'     => parse_json($stats['achievements'] ?? null, []),
        'onboardingDone'   => !empty($stats['onboarding_done']),
        'language'         => normalize_locale($stats['language'] ?? 'it'),
        'favoriteGenres'   => parse_json($stats['favorite_genres'] ?? null, []),
        'moodProfile'      => parse_json($stats['mood_profile'] ?? null, null),
        'platforms'        => parse_json($stats['platforms'] ?? null, []),
        'upcomingFilters'  => $filters,
        'localMigrated'    => !empty($stats['local_migrated']),
        'importPending'    => parse_json($stats['import_pending'] ?? null, []),
        'nerdacoloBias'    => parse_json($stats['nerdacolo_bias'] ?? null, null),
    ];
}

/**
 * Risposta LEGGERA per il toggle episodio: solo la serie toccata + gli stat,
 * non l'intera libreria. Su librerie grandi (migliaia di serie / decine di
 * migliaia di episodi) rimandare tutto lo stato a ogni spunta costava MB e
 * centinaia di ms. Il client fonde questa entry nella cache.
 */
function library_toggle_result(PDO $pdo, string $userId, string $mediaKey): array {
    $stats = library_fetch_stats($pdo, $userId);
    $rowStmt = $pdo->prepare('SELECT * FROM user_media WHERE user_id = ? AND media_key = ?');
    $rowStmt->execute([$userId, $mediaKey]);
    $mediaRow = $rowStmt->fetch();

    $entry = null;
    if ($mediaRow) {
        $epStmt = $pdo->prepare(
            'SELECT media_key, season, episode, watched_at, watch_count FROM user_episodes WHERE user_id = ? AND media_key = ? ORDER BY season, episode'
        );
        $epStmt->execute([$userId, $mediaKey]);
        $entry = library_row_to_entry($mediaRow, $epStmt->fetchAll());
    }

    return [
        'patch'         => true,
        'mediaKey'      => $mediaKey,
        'entry'         => $entry,
        'xp'            => (int) ($stats['xp'] ?? 0),
        'level'         => (int) ($stats['level'] ?? 1),
        'streak'        => (int) ($stats['streak_days'] ?? 0),
        'lastActiveDay' => $stats['last_active_day'] ?? null,
    ];
}

function library_upsert_media(PDO $pdo, string $userId, string $mediaKey, array $entry): void {
    $parsed = library_parse_media_key($mediaKey);
    $type = $entry['type'] ?? ($parsed['type'] ?? null);
    $tmdbId = $parsed['tmdb_id'] ?? null;

    // is_favorite: aggiornato solo se il chiamante lo passa esplicitamente
    // (COALESCE preserva il flag durante import/toggle episodio/cambio stato).
    $favorite = array_key_exists('favorite', $entry) && $entry['favorite'] !== null
        ? ((int) (bool) $entry['favorite'])
        : null;

    $pdo->prepare(
        'INSERT INTO user_media
         (user_id, media_key, tmdb_id, media_type, status, rating, current_season, current_episode,
          reactions, notes, title, poster_url, backdrop_url, year, source, is_favorite, added_at, last_watched_at, watch_count)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, 0), COALESCE(?, NOW()), ?, ?)
         ON DUPLICATE KEY UPDATE
           status = VALUES(status),
           rating = COALESCE(VALUES(rating), rating),
           current_season = COALESCE(VALUES(current_season), current_season),
           current_episode = COALESCE(VALUES(current_episode), current_episode),
           reactions = COALESCE(VALUES(reactions), reactions),
           notes = COALESCE(VALUES(notes), notes),
           title = COALESCE(VALUES(title), title),
           poster_url = COALESCE(VALUES(poster_url), poster_url),
           backdrop_url = COALESCE(VALUES(backdrop_url), backdrop_url),
           year = COALESCE(VALUES(year), year),
           source = COALESCE(VALUES(source), source),
           is_favorite = COALESCE(?, is_favorite),
           last_watched_at = COALESCE(VALUES(last_watched_at), last_watched_at),
           watch_count = GREATEST(watch_count, VALUES(watch_count)),
           updated_at = NOW()'
    )->execute([
        $userId,
        $mediaKey,
        $tmdbId,
        $type,
        $entry['status'] ?? 'plan_to_watch',
        $entry['rating'] ?? null,
        $entry['currentSeason'] ?? null,
        $entry['currentEpisode'] ?? null,
        isset($entry['reactions']) ? to_json($entry['reactions']) : null,
        $entry['notes'] ?? null,
        $entry['title'] ?? null,
        $entry['posterUrl'] ?? null,
        $entry['backdropUrl'] ?? null,
        $entry['year'] ?? null,
        $entry['source'] ?? 'manual',
        $favorite,
        normalize_datetime($entry['addedAt'] ?? null),
        isset($entry['lastWatchedAt']) ? normalize_datetime($entry['lastWatchedAt']) : null,
        isset($entry['watchCount']) ? max(0, (int) $entry['watchCount']) : 0,
        $favorite,
    ]);
}

function library_entry_episode_dates(array $entry): ?array {
    $dates = $entry['episodeDates'] ?? null;
    return is_array($dates) && $dates ? $dates : null;
}

/**
 * C'è qualcosa da continuare dopo l'ultimo episodio visto: un episodio già uscito, o il
 * prossimo della stagione che sta uscendo. Una stagione nuova solo annunciata non basta.
 * Stessa regola di hasMoreToWatch in src/lib/next-episode.ts.
 * $episodes = [[stagione, episodio, data|null], ...]
 */
function library_has_more_to_watch(array $episodes, int $season, int $episode, string $today): bool {
    foreach ($episodes as [$s, $e, $air]) {
        if ($air === null || $s < $season || ($s === $season && $e <= $episode)) continue;
        if ($air <= $today || $s === $season) return true;
    }
    return false;
}

/**
 * Quanti episodi non segnati ci sono prima dell'ultimo visto. Si contano, senza guardare i numeri:
 * in certe serie la stagione 2 riparte da 13. Stessa regola di skippedEpisodes in tmdb.functions.ts.
 * $watched = [[stagione, episodio], ...]
 */
function library_skipped_episodes(array $episodes, array $watched, int $season, int $episode): int {
    $total = array_count_values(array_column($episodes, 0));
    $seen = array_count_values(array_column($watched, 0));
    $skipped = 0;
    foreach ($total as $s => $count) {
        if ($s > $season) continue;
        $due = $s === $season ? min($episode, $count) : $count;
        $skipped += max(0, $due - ($seen[$s] ?? 0));
    }
    return $skipped;
}

function library_merge_status(array $existing, array $incoming): ?string {
    if (!isset($incoming['status'])) return null;
    $inc = (string) $incoming['status'];
    $cur = (string) ($existing['status'] ?? 'plan_to_watch');
    $source = (string) ($incoming['source'] ?? '');

    if (in_array($cur, ['favorite', 'paused', 'dropped'], true) && $source !== 'status_sync') {
        return null;
    }
    if ($source === 'tvtime') {
        // Il CSV di TV Time è una foto vecchia: l'import può impostare lo stato
        // solo su entry nuove o "da vedere", mai retrocedere watching/completed
        // attuali (un re-import azzerava centinaia di stati reali).
        return $cur === 'plan_to_watch' ? $inc : null;
    }
    if ($cur === 'completed' && $inc === 'watching' && $source !== 'tvtime') {
        return null;
    }
    if ($source === 'status_sync' || $source === 'tvtime' || $inc === 'completed') {
        return $inc;
    }
    $rank = ['favorite' => 5, 'watching' => 4, 'completed' => 3, 'plan_to_watch' => 2, 'paused' => 1, 'dropped' => 0];
    $inR = $rank[$inc] ?? -1;
    $exR = $rank[$cur] ?? -1;
    return $inR >= $exR ? $inc : null;
}

function library_entry_episode_watch_counts(array $entry): ?array {
    $counts = $entry['episodeWatchCounts'] ?? null;
    if (!is_array($counts) || !$counts) return null;
    return $counts;
}

/**
 * Vecchi import da TV Time: sposta le puntate salvate con un numero che non esiste sul
 * numero giusto ($map: numero vecchio => nuovo), tenendo data più recente e volte più alte.
 */
function library_move_episodes(array $entry, mixed $map): array {
    if (!is_array($map)) return $entry;
    $watched = [];
    $dates = [];
    $counts = [];
    foreach ($entry['watchedEpisodes'] ?? [] as $key) {
        $to = $map[$key] ?? $key;
        if (!is_string($to) || !preg_match('/^S\d{1,4}E\d{1,4}$/', $to)) $to = $key;
        $watched[$to] = true;
        $date = $entry['episodeDates'][$key] ?? null;
        if ($date && (!isset($dates[$to]) || normalize_datetime($date) > normalize_datetime($dates[$to]))) $dates[$to] = $date;
        $counts[$to] = max($counts[$to] ?? 1, (int) ($entry['episodeWatchCounts'][$key] ?? 1));
    }
    return array_merge($entry, ['watchedEpisodes' => array_keys($watched), 'episodeDates' => $dates, 'episodeWatchCounts' => $counts]);
}

/** Unisce episodi, conteggi rivisioni e date senza duplicare. */
function library_merge_episode_fields(array $existing, array $incoming): array {
    $wExisting = is_array($existing['watchedEpisodes'] ?? null) ? $existing['watchedEpisodes'] : [];
    $wNew = is_array($incoming['watchedEpisodes'] ?? null) ? $incoming['watchedEpisodes'] : [];
    $watched = array_values(array_unique(array_merge($wExisting, $wNew)));

    $countsExisting = is_array($existing['episodeWatchCounts'] ?? null) ? $existing['episodeWatchCounts'] : [];
    $countsNew = is_array($incoming['episodeWatchCounts'] ?? null) ? $incoming['episodeWatchCounts'] : [];
    $counts = [];
    foreach ($watched as $key) {
        $a = (int) ($countsExisting[$key] ?? 0);
        $b = (int) ($countsNew[$key] ?? 0);
        $counts[$key] = max($a, $b, 1);
    }

    $datesExisting = is_array($existing['episodeDates'] ?? null) ? $existing['episodeDates'] : [];
    $datesNew = is_array($incoming['episodeDates'] ?? null) ? $incoming['episodeDates'] : [];
    $dates = $datesExisting;
    foreach ($datesNew as $k => $d) {
        if (!isset($dates[$k]) || normalize_datetime($d) > normalize_datetime($dates[$k])) {
            $dates[$k] = $d;
        }
    }

    $maxS = 0;
    $maxE = 0;
    foreach ($watched as $k) {
        if (!preg_match('/^S(\d+)E(\d+)$/', $k, $m)) continue;
        $sN = (int) $m[1];
        $eN = (int) $m[2];
        if ($sN > $maxS || ($sN === $maxS && $eN > $maxE)) {
            $maxS = $sN;
            $maxE = $eN;
        }
    }

    return [
        'watchedEpisodes'      => $watched,
        'episodeWatchCounts'   => $counts ?: null,
        'episodeDates'         => $dates ?: null,
        'currentSeason'        => $maxS ?: ($existing['currentSeason'] ?? ($incoming['currentSeason'] ?? null)),
        'currentEpisode'       => $maxE ?: ($existing['currentEpisode'] ?? ($incoming['currentEpisode'] ?? null)),
    ];
}

function library_sync_episodes(PDO $pdo, string $userId, string $mediaKey, array $watchedKeys, ?array $episodeDates = null, ?array $watchCounts = null): void {
    // Le date già note vanno conservate: qui si cancella e si reinserisce, e
    // ristampare date('now') su episodi visti anni fa li faceva risultare
    // "visti adesso" (un re-import mandava in cima alla home serie in pari,
    // svuotando i prossimi episodi).
    $prev = [];
    $prevStmt = $pdo->prepare('SELECT season, episode, watched_at FROM user_episodes WHERE user_id = ? AND media_key = ?');
    $prevStmt->execute([$userId, $mediaKey]);
    foreach ($prevStmt->fetchAll() as $row) {
        $prev['S' . (int) $row['season'] . 'E' . (int) $row['episode']] = $row['watched_at'];
    }

    $rows = [];
    foreach ($watchedKeys as $key) {
        if (!is_string($key) || !preg_match('/^S(\d{1,4})E(\d{1,4})$/', $key, $m)) continue;
        $watchedAt = null;
        if (is_array($episodeDates) && isset($episodeDates[$key])) {
            $watchedAt = normalize_datetime($episodeDates[$key]);
        }
        $count = 1;
        if (is_array($watchCounts) && isset($watchCounts[$key])) {
            $count = max(1, (int) $watchCounts[$key]);
        }
        // Priorità: data esplicita > data già registrata > adesso (episodio nuovo).
        $rows[] = [
            $userId,
            $mediaKey,
            (int) $m[1],
            (int) $m[2],
            $watchedAt ?? $prev[$key] ?? date('Y-m-d H:i:s'),
            $count,
        ];
    }

    // Tutto insieme: un'interruzione a metà non deve lasciare la serie senza episodi.
    $own = !$pdo->inTransaction();
    if ($own) $pdo->beginTransaction();
    try {
        $pdo->prepare('DELETE FROM user_episodes WHERE user_id = ? AND media_key = ?')->execute([$userId, $mediaKey]);
        foreach (array_chunk($rows, 500) as $chunk) {
            $pdo->prepare('INSERT INTO user_episodes (user_id, media_key, season, episode, watched_at, watch_count) VALUES '
                . implode(', ', array_fill(0, count($chunk), '(?, ?, ?, ?, ?, ?)')))->execute(array_merge(...$chunk));
        }
        if ($own) $pdo->commit();
    } catch (Throwable $e) {
        if ($own) $pdo->rollBack();
        throw $e;
    }
}

function library_sync_entry_episodes(PDO $pdo, string $userId, string $mediaKey, array $entry): void {
    library_sync_episodes(
        $pdo,
        $userId,
        $mediaKey,
        $entry['watchedEpisodes'] ?? [],
        library_entry_episode_dates($entry),
        library_entry_episode_watch_counts($entry)
    );
}

function library_get_entry(PDO $pdo, string $userId, string $mediaKey): array {
    $stmt = $pdo->prepare('SELECT * FROM user_media WHERE user_id = ? AND media_key = ?');
    $stmt->execute([$userId, $mediaKey]);
    $row = $stmt->fetch();

    $epStmt = $pdo->prepare(
        'SELECT season, episode, watched_at, watch_count FROM user_episodes WHERE user_id = ? AND media_key = ?'
    );
    $epStmt->execute([$userId, $mediaKey]);
    $eps = $epStmt->fetchAll();

    if (!$row) {
        return [
            'id' => $mediaKey,
            'status' => 'watching',
            'addedAt' => date('c'),
            'watchedEpisodes' => [],
            'reactions' => [],
        ];
    }
    return library_row_to_entry($row, $eps);
}

function library_apply_xp(PDO $pdo, string $userId, int $delta, bool $bumpStreak): array {
    $stats = library_fetch_stats($pdo, $userId);
    $xp = max(0, (int) $stats['xp'] + $delta);
    $patch = ['xp' => $xp, 'level' => library_level_from_xp($xp)];
    if ($bumpStreak) {
        $patch = array_merge($patch, library_bump_streak($stats));
    }
    library_save_stats($pdo, $userId, $patch);
    return $patch;
}

function library_add_to_list(PDO $pdo, string $userId, string $id, string $status, ?array $meta): array {
    $entry = library_get_entry($pdo, $userId, $id);
    if (empty($entry['addedAt']) || !isset($entry['status'])) {
        $entry['addedAt'] = date('c');
    }
    $entry['status'] = $status;
    if ($meta) {
        foreach (['title', 'posterUrl', 'backdropUrl', 'type', 'year'] as $k) {
            if (array_key_exists($k, $meta) && $meta[$k] !== null) $entry[$k] = $meta[$k];
        }
    }
    $isMovie = ($entry['type'] ?? '') === 'movie' || str_starts_with($id, 'movie-');
    if ($isMovie && $status === 'completed' && max(0, (int) ($entry['watchCount'] ?? 0)) < 1) {
        $entry['watchCount'] = 1;
        $entry['lastWatchedAt'] = date('c');
    }
    library_upsert_media($pdo, $userId, $id, $entry);
    if (!empty($entry['watchedEpisodes'])) {
        library_sync_entry_episodes($pdo, $userId, $id, $entry);
    }
    library_apply_xp($pdo, $userId, 10, false);
    return library_toggle_result($pdo, $userId, $id);
}

function library_set_status(PDO $pdo, string $userId, string $id, string $status, ?array $meta): array {
    $exists = $pdo->prepare('SELECT 1 FROM user_media WHERE user_id = ? AND media_key = ? LIMIT 1');
    $exists->execute([$userId, $id]);
    if (!$exists->fetchColumn()) {
        return library_add_to_list($pdo, $userId, $id, $status, $meta);
    }

    $parsed = library_parse_media_key($id);
    $sets = ['status = ?', 'updated_at = NOW()'];
    $vals = [$status];

    if ($meta) {
        $map = [
            'title'       => 'title',
            'posterUrl'   => 'poster_url',
            'backdropUrl' => 'backdrop_url',
            'type'        => 'media_type',
            'year'        => 'year',
        ];
        foreach ($map as $client => $db) {
            if (!array_key_exists($client, $meta) || $meta[$client] === null) continue;
            $sets[] = "$db = COALESCE($db, ?)";
            $vals[] = $meta[$client];
        }
    }

    $type = is_array($meta) ? ($meta['type'] ?? null) : null;
    $isMovie = $type === 'movie' || ($parsed['type'] ?? '') === 'movie' || str_starts_with($id, 'movie-');
    if ($isMovie && $status === 'completed') {
        $sets[] = 'watch_count = GREATEST(watch_count, 1)';
        $sets[] = 'last_watched_at = COALESCE(last_watched_at, NOW())';
    }

    $vals[] = $userId;
    $vals[] = $id;
    $pdo->prepare(
        'UPDATE user_media SET ' . implode(', ', $sets) . ' WHERE user_id = ? AND media_key = ?'
    )->execute($vals);

    return library_toggle_result($pdo, $userId, $id);
}

/** Preferito come flag indipendente: NON tocca lo stato. Crea l'entry se manca. */
function library_set_favorite(PDO $pdo, string $userId, string $id, bool $favorite, ?array $meta): array {
    $exists = $pdo->prepare('SELECT 1 FROM user_media WHERE user_id = ? AND media_key = ? LIMIT 1');
    $exists->execute([$userId, $id]);

    if (!$exists->fetchColumn()) {
        // Preferito su un titolo non ancora in libreria: entry minima "da vedere".
        $entry = ['status' => 'plan_to_watch', 'favorite' => $favorite, 'addedAt' => date('c')];
        if ($meta) {
            foreach (['title', 'posterUrl', 'backdropUrl', 'type', 'year'] as $k) {
                if (array_key_exists($k, $meta) && $meta[$k] !== null) $entry[$k] = $meta[$k];
            }
        }
        library_upsert_media($pdo, $userId, $id, $entry);
        return library_toggle_result($pdo, $userId, $id);
    }

    $pdo->prepare(
        'UPDATE user_media SET is_favorite = ?, updated_at = NOW() WHERE user_id = ? AND media_key = ?'
    )->execute([$favorite ? 1 : 0, $userId, $id]);

    return library_toggle_result($pdo, $userId, $id);
}

function library_remove_from_list(PDO $pdo, string $userId, string $id): array {
    // Simmetria XP: togliere dalla lista restituisce gli XP guadagnati
    // (episodi 15/ep, +10 dell'aggiunta, +15 se film già visto).
    $entry = library_get_entry($pdo, $userId, $id);
    $eps = count($entry['watchedEpisodes'] ?? []);
    $wasInList = !empty($entry['status']) || !empty($entry['addedAt']);
    $movieWatched = (($entry['type'] ?? '') === 'movie' || str_starts_with($id, 'movie-'))
        && ($entry['status'] ?? '') === 'completed';
    $xpBack = $eps * 15 + ($wasInList ? 10 : 0) + ($movieWatched ? 15 : 0);

    $pdo->prepare('DELETE FROM user_episodes WHERE user_id = ? AND media_key = ?')->execute([$userId, $id]);
    $pdo->prepare('DELETE FROM user_media WHERE user_id = ? AND media_key = ?')->execute([$userId, $id]);
    if ($xpBack > 0) library_apply_xp($pdo, $userId, -$xpBack, false);
    return library_toggle_result($pdo, $userId, $id);
}

function library_dismiss(PDO $pdo, string $userId, string $id): array {
    $stats = library_fetch_stats($pdo, $userId);
    $dismissed = parse_json($stats['dismissed'] ?? null, []);
    if (!is_array($dismissed)) $dismissed = [];
    $dismissed[] = $id;
    $dismissed = array_values(array_unique($dismissed));
    library_save_stats($pdo, $userId, ['dismissed' => $dismissed]);
    return library_fetch_state($pdo, $userId);
}

function library_toggle_episode(
    PDO $pdo,
    string $userId,
    string $id,
    int $season,
    int $episode,
    int $episodesPerSeason,
    int $totalSeasons,
    ?array $meta = null,
    bool $unwatch = false,
): array {
    $entry = library_get_entry($pdo, $userId, $id);
    // Backfill: se la entry nasce dal toggle (serie mai aggiunta) salva titolo/poster.
    if ($meta) {
        foreach (['title', 'posterUrl', 'backdropUrl', 'type', 'year'] as $k) {
            if (array_key_exists($k, $meta) && $meta[$k] !== null && ($entry[$k] ?? null) === null) {
                $entry[$k] = $meta[$k];
            }
        }
    }
    $key = library_episode_key($season, $episode);
    $watched = array_fill_keys($entry['watchedEpisodes'] ?? [], true);
    $counts = is_array($entry['episodeWatchCounts'] ?? null) ? $entry['episodeWatchCounts'] : [];
    foreach (array_keys($watched) as $k) {
        if (!isset($counts[$k])) $counts[$k] = 1;
    }
    $wasWatched = isset($watched[$key]);
    $seasonWasComplete = library_is_season_complete($watched, $season, $episodesPerSeason);

    if ($unwatch) {
        if (!$wasWatched) return library_toggle_result($pdo, $userId, $id);
        $currentCount = max(1, (int) ($counts[$key] ?? 1));
        if ($currentCount > 1) {
            $counts[$key] = $currentCount - 1;
            $xpDelta = -15;
            $bumpStreak = false;
        } else {
            unset($watched[$key], $counts[$key]);
            $xpDelta = -15;
            $bumpStreak = false;
            // Stagione era completa e ora no → togli anche il bonus una tantum.
            if ($seasonWasComplete && !library_is_season_complete($watched, $season, $episodesPerSeason)) {
                $xpDelta -= 50;
            }
        }
    } else {
        if ($wasWatched) {
            $counts[$key] = max(1, (int) ($counts[$key] ?? 1)) + 1;
            $xpDelta = 15;
            $bumpStreak = true;
        } else {
            $watched[$key] = true;
            $counts[$key] = 1;
            $xpDelta = 15;
            $bumpStreak = true;
            // Bonus stagione solo la prima volta che la stagione si completa.
            if (!$seasonWasComplete && library_is_season_complete($watched, $season, $episodesPerSeason)) {
                $xpDelta += 50;
            }
        }
        $entry['lastWatchedAt'] = date('c');
    }

    $maxS = 0; $maxE = 0;
    foreach (array_keys($watched) as $k) {
        if (!preg_match('/^S(\d+)E(\d+)$/', $k, $m)) continue;
        $sN = (int) $m[1]; $eN = (int) $m[2];
        if ($sN > $maxS || ($sN === $maxS && $eN > $maxE)) { $maxS = $sN; $maxE = $eN; }
    }

    $watchedList = array_keys($watched);

    $entry['watchedEpisodes'] = $watchedList;
    $entry['episodeWatchCounts'] = $counts ?: null;
    $entry['currentSeason'] = $maxS ?: null;
    $entry['currentEpisode'] = $maxE ?: null;
    // Non segnare "completed" col toggle: il calcolo totalSeasons×epsPerSeason è inaffidabile.
    // Lo stato "visto" si imposta manualmente o con mark_all_watched / sync TMDB.
    // Togliere una spunta non riprende una serie in pausa: la riprende solo segnare una puntata.
    $keepPaused = $unwatch && $entry['status'] === 'paused';
    if (!$keepPaused && $entry['status'] !== 'completed' && $entry['status'] !== 'favorite' && $entry['status'] !== 'dropped') {
        $entry['status'] = count($watched) > 0 ? 'watching' : ($entry['status'] ?? 'plan_to_watch');
    }

    library_upsert_media($pdo, $userId, $id, $entry);
    library_sync_entry_episodes($pdo, $userId, $id, $entry);
    library_apply_xp($pdo, $userId, $xpDelta, $bumpStreak);
    return library_toggle_result($pdo, $userId, $id);
}

/** L'episodio più avanti fra le chiavi «S1E2»: [stagione, episodio], zeri se non ce ne sono. */
function library_last_episode(array $keys): array {
    $last = [0, 0];
    foreach ($keys as $k) {
        if (preg_match('/^S(\d+)E(\d+)$/', (string) $k, $m)) $last = max($last, [(int) $m[1], (int) $m[2]]);
    }
    return $last;
}

function library_mark_all_watched(PDO $pdo, string $userId, string $id, array $seasons, bool $onlyAired, ?array $meta, bool $complete = true): array {
    $entry = library_get_entry($pdo, $userId, $id);
    $watched = array_fill_keys($entry['watchedEpisodes'] ?? [], true);
    $today = library_today();
    $added = 0;
    $total = 0;

    foreach ($seasons as $se) {
        if (!is_array($se)) continue;
        $sn = (int) ($se['seasonNumber'] ?? 0);
        $air = $se['airDate'] ?? null;
        if ($sn < 1 || !library_valid_episode($sn, 1)) continue;
        if ($onlyAired && $air && $air > $today) continue;
        // I numeri veri, quando ci sono: in One Piece la stagione 2 va da 62 a 77, e 1..N
        // creerebbe episodi inesistenti. episodeCount resta per le app non ancora aggiornate.
        $numbers = is_array($se['episodes'] ?? null)
            ? array_unique(array_map('intval', array_filter($se['episodes'], 'is_numeric')))
            : ((int) ($se['episodeCount'] ?? 0) > 0 ? range(1, min(9999, (int) $se['episodeCount'])) : []);
        $total += count($numbers);
        if ($total > LIBRARY_MAX_BULK_EPISODES) api_err('invalid_media', 400);
        foreach ($numbers as $ep) {
            if (!library_valid_episode($sn, $ep)) continue;
            $k = library_episode_key($sn, $ep);
            if (!isset($watched[$k])) { $watched[$k] = true; $added++; }
        }
    }

    $watchedList = array_keys($watched);
    [$maxS, $maxE] = library_last_episode($watchedList);
    $counts = is_array($entry['episodeWatchCounts'] ?? null) ? $entry['episodeWatchCounts'] : [];
    foreach ($watchedList as $k) {
        if (!isset($counts[$k])) $counts[$k] = 1;
    }
    $entry['watchedEpisodes'] = $watchedList;
    $entry['episodeWatchCounts'] = $counts ?: null;
    $entry['currentSeason'] = $maxS ?: ($entry['currentSeason'] ?? null);
    $entry['currentEpisode'] = $maxE ?: ($entry['currentEpisode'] ?? null);
    // Con $complete=false (segna una singola stagione) non si conclude l'intera
    // serie: resta "in corso" e sarà il sync TMDB a completarla se è finita.
    if ($complete) {
        $entry['status'] = 'completed';
    } elseif (!in_array($entry['status'] ?? '', ['completed', 'favorite', 'dropped', 'paused'], true)) {
        $entry['status'] = 'watching';
    }
    if ($meta) {
        foreach (['title', 'posterUrl', 'backdropUrl', 'type', 'year'] as $k) {
            if (array_key_exists($k, $meta) && $meta[$k] !== null) $entry[$k] = $meta[$k];
        }
    }
    if ($added > 0) $entry['lastWatchedAt'] = date('c');

    library_upsert_media($pdo, $userId, $id, $entry);
    library_sync_entry_episodes($pdo, $userId, $id, $entry);
    if ($added > 0) {
        library_apply_xp($pdo, $userId, $added * 15 + 100, true);
    }
    return library_toggle_result($pdo, $userId, $id);
}

/**
 * Toglie una visione a ciascuno degli episodi indicati, con una sola richiesta.
 * Come il tocco singolo: chi l'ha visto due volte resta con una.
 */
function library_unwatch_episodes(PDO $pdo, string $userId, string $id, int $season, array $episodes, int $episodesPerSeason): array {
    if (count($episodes) > LIBRARY_MAX_BULK_EPISODES) api_err('invalid_media', 400);
    $entry = library_get_entry($pdo, $userId, $id);
    $watched = array_fill_keys($entry['watchedEpisodes'] ?? [], true);
    $counts = is_array($entry['episodeWatchCounts'] ?? null) ? $entry['episodeWatchCounts'] : [];
    $wasComplete = library_is_season_complete($watched, $season, $episodesPerSeason);
    $removed = 0;
    foreach (array_unique(array_map('intval', array_filter($episodes, 'is_numeric'))) as $ep) {
        $k = library_episode_key($season, $ep);
        if (!isset($watched[$k])) continue;
        $removed++;
        $n = max(1, (int) ($counts[$k] ?? 1));
        if ($n > 1) $counts[$k] = $n - 1;
        else unset($watched[$k], $counts[$k]);
    }
    if ($removed === 0) return library_toggle_result($pdo, $userId, $id);

    $entry['watchedEpisodes'] = array_keys($watched);
    [$maxS, $maxE] = library_last_episode($entry['watchedEpisodes']);
    $entry['episodeWatchCounts'] = $counts ?: null;
    $entry['currentSeason'] = $maxS ?: null;
    $entry['currentEpisode'] = $maxE ?: null;
    library_upsert_media($pdo, $userId, $id, $entry);
    library_sync_entry_episodes($pdo, $userId, $id, $entry);
    $lostSeason = $wasComplete && !library_is_season_complete($watched, $season, $episodesPerSeason);
    library_apply_xp($pdo, $userId, -($removed * 15) - ($lostSeason ? 50 : 0), false);
    return library_toggle_result($pdo, $userId, $id);
}

function library_clear_watched(PDO $pdo, string $userId, string $id, ?string $restoreStatus): array {
    $entry = library_get_entry($pdo, $userId, $id);
    // Simmetria XP: rimuovere gli episodi restituisce gli XP guadagnati (15/ep),
    // così non si può barare con "segna tutto" → cancella.
    $removed = count($entry['watchedEpisodes'] ?? []);
    $entry['watchedEpisodes'] = [];
    $entry['episodeWatchCounts'] = null;
    $entry['currentSeason'] = null;
    $entry['currentEpisode'] = null;
    $entry['status'] = $restoreStatus ?? ($entry['status'] ?? 'watching');
    library_upsert_media($pdo, $userId, $id, $entry);
    library_sync_entry_episodes($pdo, $userId, $id, $entry);
    if ($removed > 0) library_apply_xp($pdo, $userId, -($removed * 15), false);
    return library_toggle_result($pdo, $userId, $id);
}

function library_set_rating(PDO $pdo, string $userId, string $id, ?float $rating): array {
    $entry = library_get_entry($pdo, $userId, $id);
    $entry['rating'] = $rating;
    if (empty($entry['status'])) $entry['status'] = 'plan_to_watch';
    library_upsert_media($pdo, $userId, $id, $entry);
    library_sync_entry_episodes($pdo, $userId, $id, $entry);
    return library_toggle_result($pdo, $userId, $id);
}

function library_set_notes(PDO $pdo, string $userId, string $id, string $notes): array {
    $entry = library_get_entry($pdo, $userId, $id);
    // L'upsert usa COALESCE su notes: per svuotare va salvata stringa vuota,
    // non null (null preserverebbe il valore precedente).
    $entry['notes'] = mb_substr($notes, 0, 1000);
    if (empty($entry['status'])) $entry['status'] = 'plan_to_watch';
    library_upsert_media($pdo, $userId, $id, $entry);
    return library_toggle_result($pdo, $userId, $id);
}

function library_log_movie_watch(PDO $pdo, string $userId, string $id, ?array $meta = null): array {
    $entry = library_get_entry($pdo, $userId, $id);
    if ($meta) {
        foreach (['title', 'posterUrl', 'backdropUrl', 'type', 'year'] as $k) {
            if (array_key_exists($k, $meta) && $meta[$k] !== null && ($entry[$k] ?? null) === null) {
                $entry[$k] = $meta[$k];
            }
        }
    }
    $count = max(0, (int) ($entry['watchCount'] ?? 0));
    if ($count === 0) {
        $count = 1;
        if (($entry['status'] ?? '') !== 'completed' && ($entry['status'] ?? '') !== 'favorite') {
            $entry['status'] = 'completed';
        }
    } else {
        $count++;
    }
    $entry['watchCount'] = $count;
    $entry['lastWatchedAt'] = date('c');
    library_upsert_media($pdo, $userId, $id, $entry);
    library_apply_xp($pdo, $userId, 15, true);
    return library_toggle_result($pdo, $userId, $id);
}

function library_set_reaction(PDO $pdo, string $userId, string $id, int $season, int $episode, ?string $emoji): array {
    $entry = library_get_entry($pdo, $userId, $id);
    $reactions = is_array($entry['reactions'] ?? null) ? $entry['reactions'] : [];
    $key = library_episode_key($season, $episode);
    if ($emoji) $reactions[$key] = $emoji; else unset($reactions[$key]);
    $entry['reactions'] = $reactions;
    library_upsert_media($pdo, $userId, $id, $entry);
    library_sync_entry_episodes($pdo, $userId, $id, $entry);
    return library_toggle_result($pdo, $userId, $id);
}

/**
 * Episodi segnati in-app DOPO l'import originale (watched_at > added_at + 10').
 * Il margine di 10 minuti copre gli import vecchi che scrivevano watched_at
 * qualche secondo dopo added_at; i nuovi import usano le date storiche TV Time.
 */
function library_post_import_episode_keys(PDO $pdo, string $userId, string $mediaKey): array {
    $stmt = $pdo->prepare(
        'SELECT ue.season, ue.episode
         FROM user_episodes ue
         JOIN user_media um ON um.user_id = ue.user_id AND um.media_key = ue.media_key
         WHERE ue.user_id = ? AND ue.media_key = ?
           AND ue.watched_at > DATE_ADD(um.added_at, INTERVAL 10 MINUTE)'
    );
    $stmt->execute([$userId, $mediaKey]);
    $keys = [];
    foreach ($stmt->fetchAll() as $r) {
        $keys[] = library_episode_key((int) $r['season'], (int) $r['episode']);
    }
    return $keys;
}

/**
 * Rimuove le serie "fantasma" di un vecchio import TV Time (match sbagliati):
 * source tvtime, non presenti nel re-import corretto, mai toccate dopo
 * l'import (nessun episodio post-import, entry mai aggiornata). Solo serie TV.
 */
function library_repair_cleanup(PDO $pdo, string $userId, array $keepIds): int {
    $stmt = $pdo->prepare(
        "SELECT media_key FROM user_media
         WHERE user_id = ? AND source = 'tvtime' AND media_key LIKE 'tv-%'
           AND updated_at < DATE_ADD(added_at, INTERVAL 10 MINUTE)
           AND NOT EXISTS (
             SELECT 1 FROM user_episodes ue
             WHERE ue.user_id = user_media.user_id AND ue.media_key = user_media.media_key
               AND ue.watched_at > DATE_ADD(user_media.added_at, INTERVAL 10 MINUTE)
           )"
    );
    $stmt->execute([$userId]);
    $keep = array_fill_keys(array_map('strval', $keepIds), true);
    $removed = 0;
    foreach ($stmt->fetchAll() as $r) {
        $key = (string) $r['media_key'];
        if (isset($keep[$key])) continue;
        $pdo->prepare('DELETE FROM user_episodes WHERE user_id = ? AND media_key = ?')->execute([$userId, $key]);
        $pdo->prepare('DELETE FROM user_media WHERE user_id = ? AND media_key = ?')->execute([$userId, $key]);
        $removed++;
    }
    return $removed;
}

function library_bulk_import(PDO $pdo, string $userId, array $entries, bool $withXp, ?array $importPending = null, bool $replaceEpisodes = false, bool $mergeImport = false): array {
    $added = 0;
    foreach ($entries as $e) {
        if (!is_array($e) || !library_valid_media_key($e['id'] ?? null)) continue;
        $e = library_clean_meta($e);
        if (!in_array($e['status'] ?? null, [...LIBRARY_STATUSES, 'favorite'], true)) unset($e['status']);
        $existing = library_get_entry($pdo, $userId, $e['id']);
        $merged = array_merge($existing, $e);
        if (!empty($existing['addedAt'])) $merged['addedAt'] = $existing['addedAt'];
        $statusMerged = library_merge_status($existing, $e);
        if ($statusMerged !== null) $merged['status'] = $statusMerged;

        if ($mergeImport) {
            foreach (['title', 'posterUrl', 'backdropUrl', 'year'] as $k) {
                if (!empty($existing[$k])) $merged[$k] = $existing[$k];
            }
            $merged = array_merge($merged, library_merge_episode_fields(library_move_episodes($existing, $e['renumbered'] ?? null), $e));
            if (isset($e['rating']) && $e['rating'] !== null) {
                $merged['rating'] = max((int) ($existing['rating'] ?? 0), (int) $e['rating']) ?: null;
            }
            if (isset($e['watchCount']) && (int) $e['watchCount'] > 0) {
                $merged['watchCount'] = max((int) ($existing['watchCount'] ?? 0), (int) $e['watchCount']);
            }
        } else {
            $epDates = library_entry_episode_dates($merged);
            if ($epDates) {
                $maxWatch = null;
                foreach ($epDates as $d) {
                    $n = normalize_datetime($d);
                    if (!$maxWatch || $n > $maxWatch) $maxWatch = $n;
                }
                if ($maxWatch) {
                    $cur = isset($merged['lastWatchedAt']) ? normalize_datetime($merged['lastWatchedAt']) : null;
                    if (!$cur || $maxWatch > $cur) $merged['lastWatchedAt'] = date('c', strtotime($maxWatch));
                }
            }
            $wExisting = is_array($existing['watchedEpisodes'] ?? null) ? $existing['watchedEpisodes'] : [];
            $wNew = is_array($e['watchedEpisodes'] ?? null) ? $e['watchedEpisodes'] : [];
            if ($replaceEpisodes && ($e['source'] ?? '') === 'tvtime') {
                $isTv = ($e['type'] ?? '') === 'tv' || str_starts_with((string) $e['id'], 'tv-');
                if ($isTv) {
                    // Sostituisci i dati del vecchio import ma conserva SEMPRE
                    // gli episodi segnati manualmente dopo l'import.
                    $manual = library_post_import_episode_keys($pdo, $userId, (string) $e['id']);
                    $manual = library_move_episodes(['watchedEpisodes' => $manual], $e['renumbered'] ?? null)['watchedEpisodes'];
                    $merged['watchedEpisodes'] = array_values(array_unique(array_merge($wNew, $manual)));
                    $countsNew = is_array($e['episodeWatchCounts'] ?? null) ? $e['episodeWatchCounts'] : [];
                    $merged['episodeWatchCounts'] = $countsNew ?: null;
                }
            } elseif (count($wNew) > 0) {
                $merged['watchedEpisodes'] = array_values(array_unique($wNew));
                $countsNew = is_array($e['episodeWatchCounts'] ?? null) ? $e['episodeWatchCounts'] : [];
                if ($countsNew) $merged['episodeWatchCounts'] = $countsNew;
            } elseif ($wExisting || $wNew) {
                $merged['watchedEpisodes'] = array_values(array_unique(array_merge($wExisting, $wNew)));
            }
            $countsExisting = is_array($existing['episodeWatchCounts'] ?? null) ? $existing['episodeWatchCounts'] : [];
            $countsIncoming = is_array($e['episodeWatchCounts'] ?? null) ? $e['episodeWatchCounts'] : [];
            if ($countsIncoming && !($replaceEpisodes && ($e['source'] ?? '') === 'tvtime')) {
                $mergedCounts = $countsExisting;
                foreach ($countsIncoming as $k => $v) {
                    $mergedCounts[$k] = max((int) ($mergedCounts[$k] ?? 0), max(1, (int) $v));
                }
                $merged['episodeWatchCounts'] = $mergedCounts ?: null;
            }
            if (isset($e['watchCount']) && (int) $e['watchCount'] > 0) {
                $merged['watchCount'] = max((int) ($existing['watchCount'] ?? 0), (int) $e['watchCount']);
            }
        }

        $epDates = library_entry_episode_dates($merged);
        if ($epDates) {
            $maxWatch = null;
            foreach ($epDates as $d) {
                $n = normalize_datetime($d);
                if (!$maxWatch || $n > $maxWatch) $maxWatch = $n;
            }
            if ($maxWatch) {
                $cur = isset($merged['lastWatchedAt']) ? normalize_datetime($merged['lastWatchedAt']) : null;
                if (!$cur || $maxWatch > $cur) $merged['lastWatchedAt'] = date('c', strtotime($maxWatch));
            }
        }

        library_upsert_media($pdo, $userId, $e['id'], $merged);
        library_sync_entry_episodes($pdo, $userId, $e['id'], $merged);
        if (!$mergeImport && (empty($existing['status']) || $existing['status'] === 'watching' && count($existing['watchedEpisodes'] ?? []) === 0)) {
            $added++;
        }
    }
    if ($importPending !== null) {
        library_save_stats($pdo, $userId, ['import_pending' => $importPending]);
    }
    if ($withXp && $added > 0) {
        library_apply_xp($pdo, $userId, $added * 5, false);
    }
    return library_fetch_state($pdo, $userId);
}

function library_import_local(PDO $pdo, string $userId, array $localState): array {
    $statsPatch = [
        'xp'              => (int) ($localState['xp'] ?? 0),
        'level'           => library_level_from_xp((int) ($localState['xp'] ?? 0)),
        'streak_days'     => (int) ($localState['streak'] ?? 0),
        'last_active_day' => $localState['lastActiveDay'] ?? null,
        'onboarding_done' => !empty($localState['onboardingDone']),
        'language'        => normalize_locale($localState['language'] ?? 'it'),
        'favorite_genres' => $localState['favoriteGenres'] ?? [],
        'mood_profile'    => $localState['moodProfile'] ?? null,
        'upcoming_filters'=> $localState['upcomingFilters'] ?? library_default_filters(),
        'dismissed'       => $localState['dismissed'] ?? [],
        'achievements'    => $localState['achievements'] ?? [],
        'local_migrated'  => 1,
    ];
    library_ensure_stats($pdo, $userId);
    library_save_stats($pdo, $userId, $statsPatch);

    $entries = [];
    foreach (($localState['media'] ?? []) as $entry) {
        if (is_array($entry) && !empty($entry['id'])) $entries[] = $entry;
    }
    library_bulk_import($pdo, $userId, $entries, false);
    library_save_stats($pdo, $userId, [
        'xp'    => (int) ($localState['xp'] ?? 0),
        'level' => library_level_from_xp((int) ($localState['xp'] ?? 0)),
    ]);
    return library_fetch_state($pdo, $userId);
}

function library_patch_settings(PDO $pdo, string $userId, array $patch): array {
    $map = [
        'onboardingDone'  => 'onboarding_done',
        'language'        => 'language',
        'favoriteGenres'  => 'favorite_genres',
        'moodProfile'     => 'mood_profile',
        'platforms'       => 'platforms',
        'upcomingFilters' => 'upcoming_filters',
        'dismissed'       => 'dismissed',
        'achievements'    => 'achievements',
        'xp'              => 'xp',
        'level'           => 'level',
        'streak'          => 'streak_days',
        'lastActiveDay'   => 'last_active_day',
        'localMigrated'   => 'local_migrated',
        'importPending'   => 'import_pending',
        'nerdacoloBias'   => 'nerdacolo_bias',
    ];
    $dbPatch = [];
    foreach ($map as $client => $db) {
        if (array_key_exists($client, $patch)) $dbPatch[$db] = $patch[$client];
    }
    if (isset($patch['xp']) && !isset($patch['level'])) {
        $dbPatch['level'] = library_level_from_xp((int) $patch['xp']);
    }
    // Bias del Nerdacolo: solo i 5 assi noti, interi 0–3.
    if (array_key_exists('nerdacolo_bias', $dbPatch)) {
        $in = is_array($dbPatch['nerdacolo_bias']) ? $dbPatch['nerdacolo_bias'] : [];
        $clean = [];
        foreach (['lighter', 'heavier', 'shorter', 'action', 'niche'] as $k) {
            $clean[$k] = max(0, min(3, (int) ($in[$k] ?? 0)));
        }
        $dbPatch['nerdacolo_bias'] = $clean;
    }
    library_save_stats($pdo, $userId, $dbPatch);
    return library_fetch_state($pdo, $userId);
}

function library_skip_local_migration(PDO $pdo, string $userId): array {
    library_save_stats($pdo, $userId, ['local_migrated' => 1]);
    return library_fetch_state($pdo, $userId);
}

/** Statistiche di visione aggregate (episodi/mese, top binge). */
function library_fetch_watch_stats(PDO $pdo, string $userId): array {
    $monthStmt = $pdo->prepare(
        'SELECT DATE_FORMAT(watched_at, "%Y-%m") AS ym, SUM(watch_count) AS cnt
         FROM user_episodes WHERE user_id = ? GROUP BY ym ORDER BY ym ASC'
    );
    $monthStmt->execute([$userId]);
    $byMonth = [];
    foreach ($monthStmt->fetchAll() as $row) {
        $byMonth[] = ['month' => $row['ym'], 'episodes' => (int) $row['cnt']];
    }

    $topStmt = $pdo->prepare(
        'SELECT um.title, um.media_key, SUM(ue.watch_count) AS ep_count
         FROM user_episodes ue
         JOIN user_media um ON um.user_id = ue.user_id AND um.media_key = ue.media_key
         WHERE ue.user_id = ?
         GROUP BY ue.media_key, um.title
         ORDER BY ep_count DESC
         LIMIT 10'
    );
    $topStmt->execute([$userId]);
    $topShows = [];
    foreach ($topStmt->fetchAll() as $row) {
        $topShows[] = [
            'title'    => $row['title'] ?? $row['media_key'],
            'mediaKey' => $row['media_key'],
            'episodes' => (int) $row['ep_count'],
        ];
    }

    $totStmt = $pdo->prepare('SELECT COALESCE(SUM(watch_count), 0) FROM user_episodes WHERE user_id = ?');
    $totStmt->execute([$userId]);
    $totalEpisodes = (int) $totStmt->fetchColumn();

    return [
        'totalEpisodes' => $totalEpisodes,
        'hoursEstimate' => (int) round($totalEpisodes * 45 / 60),
        'byMonth'       => $byMonth,
        'topShows'      => $topShows,
        'year'          => library_fetch_year($pdo, $userId),
    ];
}

/**
 * «Il tuo anno»: i numeri del trailer in Statistiche. A gennaio racconta ancora l'anno appena finito.
 *
 * Contano solo gli episodi segnati man mano. Gli import e «segna tutta la stagione» scrivono molti
 * episodi con la stessa data: più di 3 nello stesso secondo o più di 30 nello stesso giorno non sono
 * visioni di quel giorno e restano fuori, altrimenti i record sarebbero inventati.
 */
function library_fetch_year(PDO $pdo, string $userId, ?int $year = null): ?array {
    $year = $year ?? (int) date('Y') - ((int) date('n') === 1 ? 1 : 0);
    $range = [$year . '-01-01 00:00:00', ($year + 1) . '-01-01 00:00:00'];

    $stmt = $pdo->prepare(
        'SELECT x.media_key, x.day, mk.kind FROM (
           SELECT media_key, DATE(watched_at) AS day, watched_at,
                  COUNT(*) OVER (PARTITION BY watched_at) AS same_second,
                  COUNT(*) OVER (PARTITION BY DATE(watched_at)) AS same_day
           FROM user_episodes WHERE user_id = ? AND watched_at >= ? AND watched_at < ?
         ) x LEFT JOIN media_kind mk ON mk.media_key = x.media_key
         WHERE x.same_second <= 3 AND x.same_day <= 30
         ORDER BY x.watched_at'
    );
    $stmt->execute([$userId, ...$range]);

    $days = array_fill(0, (int) date('z', strtotime("$year-12-31")) + 1, 0);
    $byShow = [];   // media_key => [giorno dell'anno => episodi]
    $minutes = 0;
    $episodes = 0;
    foreach ($stmt->fetchAll() as $r) {
        $d = (int) date('z', strtotime($r['day']));
        $days[$d]++;
        $byShow[$r['media_key']][$d] = ($byShow[$r['media_key']][$d] ?? 0) + 1;
        $minutes += $r['kind'] === 'anime' ? 24 : 45;
        $episodes++;
    }

    $stmt = $pdo->prepare('SELECT media_key, title, poster_url, backdrop_url, status, rating FROM user_media WHERE user_id = ? AND media_key LIKE \'tv-%\'');
    $stmt->execute([$userId]);
    $media = [];
    foreach ($stmt->fetchAll() as $r) if (isset($byShow[$r['media_key']]) && $r['title']) $media[$r['media_key']] = $r;
    $byShow = array_intersect_key($byShow, $media);
    // Con troppo poco materiale non c'è un anno da raccontare.
    if ($episodes < 20 || count($byShow) < 3) return null;

    $stmt = $pdo->prepare(
        'SELECT media_key, title, poster_url, backdrop_url, rating FROM (
           SELECT *, COUNT(*) OVER (PARTITION BY last_watched_at) AS same_second
           FROM user_media WHERE user_id = ? AND media_key LIKE \'movie-%\' AND status = \'completed\'
             AND last_watched_at >= ? AND last_watched_at < ?
         ) x WHERE x.same_second <= 3'
    );
    $stmt->execute([$userId, ...$range]);
    $films = $stmt->fetchAll();
    $minutes += count($films) * 110;

    $totals = array_map('array_sum', $byShow);
    arsort($totals);
    $item = static fn(array $m, array $extra): array => [
        'mediaKey' => $m['media_key'], 'title' => $m['title'], 'poster' => $m['poster_url'], 'backdrop' => $m['backdrop_url'],
    ] + $extra;

    // La giornata record e la serie che l'ha riempita.
    $recordDay = (int) array_search(max($days), $days, true);
    $recordKey = null;
    foreach ($byShow as $k => $d) if (($d[$recordDay] ?? 0) > ($recordKey ? $byShow[$recordKey][$recordDay] : 0)) $recordKey = $k;

    // La serie divorata: più episodi in tre giorni di fila, se si può diversa da quella del record.
    $binge = null;
    foreach ($byShow as $k => $d) {
        foreach (array_keys($d) as $from) {
            $in = array_filter([$d[$from], $d[$from + 1] ?? 0, $d[$from + 2] ?? 0]);
            $n = array_sum($in);
            $span = isset($d[$from + 2]) ? 3 : (isset($d[$from + 1]) ? 2 : 1);
            $better = !$binge || [$k !== $recordKey, $n, -$span] > [$binge['key'] !== $recordKey, $binge['n'], -$binge['span']];
            if ($n >= 6 && $better) $binge = ['key' => $k, 'n' => $n, 'span' => $span];
        }
    }

    $dropped = null;
    foreach ($totals as $k => $n) if ($media[$k]['status'] === 'dropped') { $dropped = $item($media[$k], ['episodes' => $n]); break; }

    $rated = array_filter([...array_values($media), ...$films], static fn(array $m): bool => $m['rating'] !== null && (float) $m['rating'] <= 6);
    usort($rated, static fn(array $a, array $b): int => $a['rating'] <=> $b['rating']);
    $rated = array_values(array_filter($rated, static fn(array $m): bool => $m['media_key'] !== ($dropped['mediaKey'] ?? null)));

    $top = [];
    foreach (array_slice($totals, 0, 9, true) as $k => $n) $top[] = $item($media[$k], ['episodes' => $n]);

    return [
        'year'          => $year,
        'episodes'      => $episodes,
        'films'         => count($films),
        'hoursEstimate' => (int) round($minutes / 60),
        'days'          => $days,
        'topShows'      => $top,
        'record'        => $recordKey ? $item($media[$recordKey], ['day' => $recordDay, 'episodes' => $days[$recordDay]]) : null,
        'binge'         => $binge ? $item($media[$binge['key']], ['episodes' => $binge['n'], 'days' => $binge['span']]) : null,
        'dropped'       => $dropped,
        'worst'         => $rated ? $item($rated[0], ['rating' => (float) $rated[0]['rating']]) : null,
    ];
}
