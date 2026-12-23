<?php
require_once __DIR__ . '/uploads.php';

/** Cancella la persona e tutto ciò che la riguarda, file compresi. Irreversibile. */
function account_delete(PDO $pdo, string $uid): void {
    $files = upload_names_of($pdo, $uid);

    $pdo->beginTransaction();
    try {
        // Tabelle senza vincolo a cascata verso users:
        $pdo->prepare('DELETE FROM recommendations WHERE from_user = ? OR to_user = ?')->execute([$uid, $uid]);
        $pdo->prepare('DELETE FROM push_airing_log WHERE user_id = ?')->execute([$uid]);
        // I recap sono una cache condivisa: si tengono, ma senza autore.
        $pdo->prepare('UPDATE recap_storyboard SET created_by = NULL WHERE created_by = ?')->execute([$uid]);
        // Tutto il resto (profilo, libreria, episodi, commenti, amicizie,
        // gruppi, push, promemoria, statistiche, blocchi) va via a cascata.
        $pdo->prepare('DELETE FROM users WHERE id = ?')->execute([$uid]);
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        error_log('account_delete: ' . $e->getMessage());
        api_err('delete_failed', 500);
    }
    array_map('upload_unlink', $files);
}

const ACCOUNT_MAIL = [
    'it' => [
        'reset'  => ['Nuova password per Nerdubbio', 'Hai chiesto una nuova password. Aprendo questo link la scegli:', 'Vale un\'ora. Se non l\'hai chiesta tu, ignora questa mail: non cambia niente.'],
        'delete' => ['Eliminare il tuo account Nerdubbio', 'Hai chiesto di eliminare il tuo account. Apri questo link per confermare:', 'Vale un\'ora. Finché non confermi non viene cancellato niente. Se non l\'hai chiesto tu, ignora questa mail.'],
    ],
    'en' => [
        'reset'  => ['A new password for Nerdubbio', 'You asked for a new password. Open this link to choose it:', 'It works for one hour. If you didn\'t ask for it, ignore this email: nothing changes.'],
        'delete' => ['Deleting your Nerdubbio account', 'You asked to delete your account. Open this link to confirm:', 'It works for one hour. Nothing is deleted until you confirm. If you didn\'t ask for this, ignore this email.'],
    ],
    'de' => [
        'reset'  => ['Neues Passwort für Nerdubbio', 'Du hast ein neues Passwort angefordert. Über diesen Link legst du es fest:', 'Der Link gilt eine Stunde. Wenn die Anfrage nicht von dir kam, ignoriere diese E-Mail: Es ändert sich nichts.'],
        'delete' => ['Dein Nerdubbio-Konto löschen', 'Du möchtest dein Konto löschen. Öffne diesen Link, um es zu bestätigen:', 'Der Link gilt eine Stunde. Ohne Bestätigung wird nichts gelöscht. Wenn die Anfrage nicht von dir kam, ignoriere diese E-Mail.'],
    ],
    'es' => [
        'reset'  => ['Nueva contraseña para Nerdubbio', 'Has pedido una contraseña nueva. Abre este enlace para elegirla:', 'Vale una hora. Si no la has pedido tú, ignora este correo: no cambia nada.'],
        'delete' => ['Eliminar tu cuenta de Nerdubbio', 'Has pedido eliminar tu cuenta. Abre este enlace para confirmarlo:', 'Vale una hora. No se borra nada hasta que confirmes. Si no lo has pedido tú, ignora este correo.'],
    ],
    'fr' => [
        'reset'  => ['Nouveau mot de passe pour Nerdubbio', 'Tu as demandé un nouveau mot de passe. Ouvre ce lien pour le choisir :', 'Il est valable une heure. Si la demande ne vient pas de toi, ignore cet e-mail : rien ne change.'],
        'delete' => ['Supprimer ton compte Nerdubbio', 'Tu as demandé la suppression de ton compte. Ouvre ce lien pour confirmer :', 'Il est valable une heure. Rien n\'est supprimé sans ta confirmation. Si la demande ne vient pas de toi, ignore cet e-mail.'],
    ],
];

/**
 * L'account con esattamente quell'indirizzo. Per il database «josé» e «jose» sono uguali: senza questo
 * confronto basterebbe cambiare un accento per aggirare i limiti ai tentativi, che contano per indirizzo.
 */
function account_by_email(PDO $pdo, string $email): ?array {
    $q = $pdo->prepare('SELECT * FROM users WHERE email = ?');
    $q->execute([$email]);
    $user = $q->fetch();
    return $user && strtolower($user['email']) === $email ? $user : null;
}

/**
 * Manda a quell'indirizzo un link valido un'ora, se c'è un account. La risposta è sempre la stessa:
 * chi prova indirizzi a caso non scopre chi è registrato. Nel database resta solo l'impronta del codice.
 */
function account_send_link(PDO $pdo, string $email, string $purpose, string $lang): void {
    if ((string) app_config('smtp_host') === '') api_err('mail_unavailable', 503);
    $user = account_by_email($pdo, $email);
    if (!$user) return;
    $uid = $user['id'];

    $token = bin2hex(random_bytes(32));
    $pdo->prepare('DELETE FROM password_reset_tokens WHERE user_id = ? AND purpose = ?')->execute([$uid, $purpose]);
    $pdo->prepare(
        'INSERT INTO password_reset_tokens (token, user_id, purpose, expires_at) VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL 1 HOUR))'
    )->execute([hash('sha256', $token), $uid, $purpose]);

    $page = $purpose === 'delete' ? 'elimina-account' : 'reset-password';
    $link = rtrim((string) app_config('app_url'), '/') . "/$page?token=$token";
    [$subject, $lead, $foot] = ACCOUNT_MAIL[normalize_locale($lang)][$purpose];
    if (!send_mail($user['email'], $subject, "<p>$lead</p><p><a href=\"$link\">$link</a></p><p>$foot</p>")) {
        error_log("account_send_link: mail «{$purpose}» non partita");
    }
}

/** Di chi è il codice ricevuto per mail, se è ancora buono. Si consuma al primo uso. */
function account_use_link(PDO $pdo, string $token, string $purpose): string {
    if ($token === '') api_err('token_missing', 400);
    $hash = hash('sha256', $token);
    $stmt = $pdo->prepare('SELECT user_id FROM password_reset_tokens WHERE token = ? AND purpose = ? AND expires_at > NOW()');
    $stmt->execute([$hash, $purpose]);
    $uid = $stmt->fetchColumn();
    $used = $pdo->prepare('DELETE FROM password_reset_tokens WHERE token = ? AND purpose = ?');
    $used->execute([$hash, $purpose]);
    if (!$uid || $used->rowCount() !== 1) api_err('reset_link_invalid', 400);
    return (string) $uid;
}
