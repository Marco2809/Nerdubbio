<?php
require_once __DIR__ . '/lib/helpers.php';
require_once __DIR__ . '/lib/db.php';
require_once __DIR__ . '/lib/auth.php';
require_once __DIR__ . '/lib/throttle.php';
cors();

$userId = (string) require_auth()['sub'];
throttle($pdo, 'upload', $userId, 20, 60);

const UPLOAD_MAX_BYTES = 5242880; // 5 MB
const UPLOAD_TYPES = [
    'image/jpeg' => 'jpg',
    'image/png'  => 'png',
    'image/gif'  => 'gif',
    'image/webp' => 'webp',
];

$file = $_FILES['file'] ?? null;
if (!is_array($file) || ($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
    api_err('upload_failed', 400);
}
if (($file['size'] ?? 0) > UPLOAD_MAX_BYTES) {
    api_err('upload_too_large', 400, ['max' => UPLOAD_MAX_BYTES]);
}

$finfo = new finfo(FILEINFO_MIME_TYPE);
$mime  = $finfo->file($file['tmp_name']);
if (!isset(UPLOAD_TYPES[$mime])) {
    api_err('upload_bad_type', 400);
}

/**
 * Riscrive la foto: spariscono posizione e dati della fotocamera, il lato lungo scende a 1600 px.
 * Le GIF restano com'erano, altrimenti si fermerebbero.
 */
function upload_clean_image(string $file, string $mime): bool {
    if ($mime === 'image/gif') return true;
    $size = getimagesize($file);
    if (!$size || $size[0] * $size[1] > 50_000_000) return false;
    ini_set('memory_limit', '384M');
    $exif = $mime === 'image/jpeg' && function_exists('exif_read_data') ? @exif_read_data($file) : false;
    $img = match ($mime) {
        'image/jpeg' => @imagecreatefromjpeg($file),
        'image/png'  => @imagecreatefrompng($file),
        'image/webp' => @imagecreatefromwebp($file),
    };
    if (!$img) return false;
    $longest = max($size[0], $size[1]);
    if ($longest > 1600) {
        $img = imagescale($img, (int) round($size[0] * 1600 / $longest), (int) round($size[1] * 1600 / $longest));
        if (!$img) return false;
    }
    // Senza i dati della fotocamera l'orientamento va applicato ai punti.
    $turn = [3 => 180, 6 => -90, 8 => 90][$exif['Orientation'] ?? 1] ?? 0;
    if ($turn) $img = imagerotate($img, $turn, 0);
    imagesavealpha($img, true);
    return match ($mime) {
        'image/jpeg' => imagejpeg($img, $file, 85),
        'image/png'  => imagepng($img, $file),
        'image/webp' => imagewebp($img, $file, 85),
    };
}

if (!upload_clean_image($file['tmp_name'], $mime)) api_err('upload_failed', 400);

$dir = __DIR__ . '/uploads';
if (!is_dir($dir)) @mkdir($dir, 0775, true);
if (!is_dir($dir) || !is_writable($dir)) {
    api_err('upload_dir_unavailable', 500);
}

$name = uuid() . '.' . UPLOAD_TYPES[$mime];
if (!move_uploaded_file($file['tmp_name'], "$dir/$name")) {
    api_err('upload_failed', 500);
}
@chmod("$dir/$name", 0644);
$pdo->prepare('INSERT INTO uploads (name, user_id) VALUES (?, ?)')->execute([$name, $userId]);

json_out(['url' => '/api/uploads/' . $name]);
