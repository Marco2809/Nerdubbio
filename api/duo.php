<?php
require_once __DIR__ . '/lib/helpers.php';
require_once __DIR__ . '/lib/db.php';
require_once __DIR__ . '/lib/auth.php';
require_once __DIR__ . '/lib/duo.php';

cors();
header('Cache-Control: no-store');
if ($_SERVER['REQUEST_METHOD'] !== 'POST') api_err('method_not_allowed', 405);
$action = $_GET['action'] ?? '';
if (!is_string($action)) api_err('unknown_action');
$owner = in_array($action, ['open', 'vote'], true) ? null : require_auth()['sub'];
$raw = file_get_contents('php://input', false, null, 0, 49153);
if (!$raw || strlen($raw) > 49152) api_err('invalid_payload');
$input = json_decode($raw, true, 8);
if (!is_array($input)) api_err('invalid_payload');

try {
    json_out(duo_action($pdo, $action, $owner, $input));
} catch (DomainException $e) {
    api_err($e->getMessage(), $e->getCode());
}
