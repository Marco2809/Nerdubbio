<?php
require_once __DIR__ . '/lib/helpers.php';
require_once __DIR__ . '/lib/db.php';
require_once __DIR__ . '/lib/auth.php';
require_once __DIR__ . '/lib/bootstrap.php';
require_once __DIR__ . '/lib/throttle.php';
require_once __DIR__ . '/lib/moderation.php';
cors();

$action = $_GET['action'] ?? '';
$body   = body();
$userId = (string) require_auth()['sub'];

if ($action === 'accept_terms') {
    $pdo->prepare('UPDATE users SET terms_accepted_at = COALESCE(terms_accepted_at, NOW()) WHERE id = ?')->execute([$userId]);
    json_out(['ok' => true]);
}
if ($action === 'report')  json_out(report_content($pdo, $userId, $body));
if ($action === 'blocks')  json_out(blocks_list($pdo, $userId));
if ($action === 'block')   json_out(block_user($pdo, $userId, (string) ($body['handle'] ?? '')));
if ($action === 'unblock') json_out(unblock_user($pdo, $userId, (string) ($body['handle'] ?? '')));

if (in_array($action, ['queue', 'resolve', 'restore'], true)) {
    if (!has_role($pdo, $userId, 'admin')) api_err('permission_denied', 403);
    if ($action === 'queue')   json_out(moderation_queue($pdo));
    if ($action === 'resolve') json_out(moderation_resolve($pdo, $body));
    json_out(moderation_restore($pdo, (string) ($body['handle'] ?? '')));
}

api_err('invalid_action', 400);
