<?php
// Canon e filler degli anime in lista, a rate (fonte: AnimeFillerList, 11 secondi fra le pagine).
//   25 * * * * flock -n /tmp/nb_filler.lock php /var/www/demos/nerdubbio/scripts/filler-cron.php >> /var/log/nerdubbio-filler.log 2>&1
//
// Prima gli anime mai letti, poi quelli da rileggere. Se non c'è niente da fare non apre
// nemmeno il sito. FILLER_ONLY=tv-123 legge solo quello.

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit('cli only');
}

require_once __DIR__ . '/../api/lib/helpers.php';
require_once __DIR__ . '/../api/lib/db.php';
require_once __DIR__ . '/../api/lib/filler.php';

const FILLER_SECONDS = 45 * 60;

$only = (string) getenv('FILLER_ONLY');
if ($only !== '' && !preg_match('/^tv-\d{1,9}$/D', $only)) exit("chiave non valida\n");
$todo = $only !== '' ? [$only] : $pdo->query("SELECT um.media_key FROM user_media um
    LEFT JOIN media_kind k ON k.media_key = um.media_key
    LEFT JOIN media_filler f ON f.media_key = um.media_key
    WHERE um.media_key REGEXP '^tv-[0-9]+$' AND (k.kind IS NULL OR k.kind = 'anime') AND (f.media_key IS NULL OR f.check_at < NOW())
    GROUP BY um.media_key
    ORDER BY MAX(f.media_key IS NULL) DESC, MAX(um.status = 'watching') DESC, COUNT(*) DESC, um.media_key")->fetchAll(PDO::FETCH_COLUMN);
if (!$todo) exit;

$start = time();
$index = null;
$read = $found = $errors = 0;
foreach ($todo as $key) {
    if (time() - $start > FILLER_SECONDS) break;
    try {
        $st = $pdo->prepare('SELECT kind FROM media_kind WHERE media_key = ?');
        $st->execute([$key]);
        if (($st->fetchColumn() ?: ita_kind($pdo, (string) $key)) !== 'anime') continue;
        $index ??= filler_index(filler_page('/shows'));
        if (filler_refresh($pdo, (string) $key, $index)) $found++;
        $read++;
        $errors = 0;
    } catch (RuntimeException $e) {
        echo date('Y-m-d H:i') . " filler $key: " . $e->getMessage() . "\n";
        // La fonte non risponde o ha cambiato forma: si riprova al giro dopo.
        if ($index === null || ++$errors >= 3) break;
    }
}
echo date('Y-m-d H:i') . " filler: letti $read, trovati $found, da leggere " . count($todo) . "\n";
