<?php

// Filtro prima della pubblicazione: vale per ogni testo che un'altra persona può leggere.

/** Minuscole, senza accenti, con cifre e simboli usati come lettere riportati alla lettera. */
function content_plain(string $text): string {
    $s = Normalizer::normalize(mb_strtolower($text), Normalizer::FORM_D) ?: mb_strtolower($text);
    $s = preg_replace('/[\p{Mn}\p{Cf}]+/u', '', $s) ?? '';
    $s = strtr($s, ['ß' => 'ss', '0' => 'o', '1' => 'i', '3' => 'e', '4' => 'a', '5' => 's', '@' => 'a', '$' => 's']);
    return trim(preg_replace('/[^\p{L}]+/u', ' ', $s) ?? '');
}

function content_forbidden(string $text): bool {
    static $words = null;
    $words ??= array_filter(
        file(dirname(__DIR__) . '/data/parole-vietate.txt', FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [],
        fn ($w) => $w[0] !== '#',
    );
    if (!$words) error_log('content_forbidden: elenco delle parole vietate vuoto o mancante');
    $plain = ' ' . content_plain($text) . ' ';
    // «paroooola»: la lettera allungata può valere una o due.
    $forms = array_unique([$plain, preg_replace('/(\p{L})\1{2,}/u', '$1', $plain), preg_replace('/(\p{L})\1{2,}/u', '$1$1', $plain)]);
    foreach ($words as $w) {
        foreach ($forms as $form) {
            if (str_contains($form, " $w ")) return true;
        }
    }
    return false;
}

function content_require_clean(?string ...$texts): void {
    foreach ($texts as $t) {
        if ($t !== null && $t !== '' && content_forbidden($t)) api_err('content_not_allowed', 422);
    }
}

/**
 * Voti, stati e gusti di una persona li vede lei, chi è suo amico e, se il profilo è pubblico, tutti;
 * mai chi l'ha bloccata o ne è bloccato. Vuole cinque volte l'id di chi guarda: tastes_viewer().
 */
function tastes_visible(string $id): string {
    return "($id = ? OR (
        (EXISTS (SELECT 1 FROM profiles tp WHERE tp.id = $id AND tp.is_public = 1)
         OR EXISTS (SELECT 1 FROM friendships tf WHERE tf.status = 'accepted'
                    AND ((tf.user_id = ? AND tf.friend_id = $id) OR (tf.friend_id = ? AND tf.user_id = $id))))
        AND NOT EXISTS (SELECT 1 FROM user_blocks tb WHERE (tb.blocker_id = ? AND tb.blocked_id = $id)
                                                        OR (tb.blocked_id = ? AND tb.blocker_id = $id))))";
}

function tastes_viewer(string $viewerId): array {
    return array_fill(0, 5, $viewerId);
}
