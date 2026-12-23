<?php
require_once __DIR__ . '/lib/helpers.php';
require_once __DIR__ . '/lib/db.php';
require_once __DIR__ . '/lib/auth.php';
require_once __DIR__ . '/lib/recap.php';
cors();

$action = $_GET['action'] ?? 'get';
$body   = body();
$jwt    = require_auth();
$userId = (string) $jwt['sub'];

if ($action === 'get') {
    json_out(recap_get_or_generate($pdo, $body, $userId));
}

// Racconto scritto della stagione, già pronto in api/data/recaps: nessuna chiamata AI.
if ($action === 'story') {
    json_out(['story' => recap_story($body)]);
}

// «Dove eravamo rimasti»: due frasi per ognuno degli episodi già visti che il client chiede.
if ($action === 'episodes') {
    json_out(recap_episodes($body));
}

api_err('invalid_action', 400);
