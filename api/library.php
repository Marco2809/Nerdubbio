<?php
require_once __DIR__ . '/lib/helpers.php';
require_once __DIR__ . '/lib/db.php';
require_once __DIR__ . '/lib/auth.php';
require_once __DIR__ . '/lib/library.php';
cors();

$action = $_GET['action'] ?? '';
$body   = body();
$jwt    = require_auth();
$userId = (string) $jwt['sub'];

function body_media_key(array $body): string {
    $id = $body['id'] ?? '';
    if ($id === '') api_err('missing_id', 400);
    if (!library_valid_media_key($id)) api_err('invalid_media', 400);
    return $id;
}

function body_status(mixed $status): string {
    if (!in_array($status, LIBRARY_STATUSES, true)) api_err('invalid_action', 400);
    return $status;
}

/** @return array{int, int} stagione ed episodio */
function body_episode(array $body): array {
    $season = (int) ($body['season'] ?? 0);
    $episode = (int) ($body['episode'] ?? 0);
    if (!library_valid_episode($season, $episode)) api_err('invalid_media', 400);
    return [$season, $episode];
}

if ($action === 'get') {
    json_out(library_fetch_state($pdo, $userId));
}

if ($action === 'patch_settings') {
    json_out(library_patch_settings($pdo, $userId, $body));
}

if ($action === 'add_to_list') {
    $id = body_media_key($body);
    $status = body_status($body['status'] ?? 'plan_to_watch');
    json_out(library_add_to_list($pdo, $userId, $id, $status, library_clean_meta($body['meta'] ?? null)));
}

if ($action === 'set_status') {
    $id = body_media_key($body);
    $status = body_status($body['status'] ?? 'plan_to_watch');
    json_out(library_set_status($pdo, $userId, $id, $status, library_clean_meta($body['meta'] ?? null)));
}

if ($action === 'set_favorite') {
    $id = body_media_key($body);
    json_out(library_set_favorite(
        $pdo,
        $userId,
        $id,
        !empty($body['favorite']),
        library_clean_meta($body['meta'] ?? null),
    ));
}

if ($action === 'remove_from_list') {
    $id = body_media_key($body);
    json_out(library_remove_from_list($pdo, $userId, $id));
}

if ($action === 'dismiss') {
    $id = body_media_key($body);
    json_out(library_dismiss($pdo, $userId, $id));
}

if ($action === 'toggle_episode') {
    $id = body_media_key($body);
    [$season, $episode] = body_episode($body);
    json_out(library_toggle_episode(
        $pdo,
        $userId,
        $id,
        $season,
        $episode,
        (int) ($body['episodesPerSeason'] ?? 1),
        (int) ($body['totalSeasons'] ?? 1),
        library_clean_meta($body['meta'] ?? null),
        !empty($body['unwatch']),
    ));
}

if ($action === 'log_movie_watch') {
    $id = body_media_key($body);
    json_out(library_log_movie_watch(
        $pdo,
        $userId,
        $id,
        library_clean_meta($body['meta'] ?? null),
    ));
}

if ($action === 'mark_all_watched') {
    $id = body_media_key($body);
    json_out(library_mark_all_watched(
        $pdo,
        $userId,
        $id,
        is_array($body['seasons'] ?? null) ? $body['seasons'] : [],
        !empty($body['onlyAired']),
        library_clean_meta($body['meta'] ?? null),
        !array_key_exists('complete', $body) || !empty($body['complete']),
    ));
}

if ($action === 'unwatch_episodes') {
    $id = body_media_key($body);
    [$season] = body_episode(['episode' => 1] + $body);
    json_out(library_unwatch_episodes(
        $pdo,
        $userId,
        $id,
        $season,
        is_array($body['episodes'] ?? null) ? $body['episodes'] : [],
        (int) ($body['episodesPerSeason'] ?? 0),
    ));
}

if ($action === 'clear_watched') {
    $id = body_media_key($body);
    $restore = isset($body['restoreStatus']) ? body_status($body['restoreStatus']) : null;
    json_out(library_clear_watched($pdo, $userId, $id, $restore));
}

if ($action === 'set_rating') {
    $id = body_media_key($body);
    // Voto 0.5–10 arrotondato al mezzo punto.
    $rating = null;
    if (array_key_exists('rating', $body) && $body['rating'] !== null) {
        $r = round(((float) $body['rating']) * 2) / 2;
        $rating = max(0.5, min(10.0, $r));
    }
    json_out(library_set_rating($pdo, $userId, $id, $rating));
}

if ($action === 'set_notes') {
    $id = body_media_key($body);
    json_out(library_set_notes($pdo, $userId, $id, (string) ($body['notes'] ?? '')));
}

if ($action === 'set_reaction') {
    $id = body_media_key($body);
    [$season, $episode] = body_episode($body);
    json_out(library_set_reaction(
        $pdo,
        $userId,
        $id,
        $season,
        $episode,
        isset($body['emoji']) ? (string) $body['emoji'] : null,
    ));
}

if ($action === 'bulk_import') {
    $entries = is_array($body['entries'] ?? null) ? $body['entries'] : [];
    $importPending = array_key_exists('importPending', $body) && is_array($body['importPending'])
        ? $body['importPending']
        : null;
    $withXp = !array_key_exists('withXp', $body) || $body['withXp'] !== false;
    $replaceEpisodes = !empty($body['replaceEpisodes']);
    $mergeImport = !empty($body['mergeImport']);
    json_out(library_bulk_import($pdo, $userId, $entries, $withXp, $importPending, $replaceEpisodes, $mergeImport));
}

if ($action === 'repair_cleanup') {
    $keepIds = is_array($body['keepIds'] ?? null) ? $body['keepIds'] : [];
    $removed = library_repair_cleanup($pdo, $userId, $keepIds);
    $state = library_fetch_state($pdo, $userId);
    $state['repairRemoved'] = $removed;
    json_out($state);
}

if ($action === 'import_local') {
    json_out(library_import_local($pdo, $userId, $body));
}

if ($action === 'skip_local_migration') {
    json_out(library_skip_local_migration($pdo, $userId));
}

if ($action === 'watch_stats') {
    json_out(library_fetch_watch_stats($pdo, $userId));
}

api_err('invalid_action', 400);
