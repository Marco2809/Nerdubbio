-- ============================================================
-- Nerdubbio – Fase 25: canon e filler degli anime
-- ============================================================
-- Per ogni anime in lista: quali puntate seguono il manga e quali no.
-- Dati da AnimeFillerList (api/lib/filler.php), condivisi fra gli utenti,
-- letti a rate dal cron scripts/filler-cron.php.
-- data NULL = l'anime non è nella fonte: si riprova alla data di check_at.

USE nerdubbio;

CREATE TABLE IF NOT EXISTS media_filler (
  media_key  VARCHAR(32)  NOT NULL,
  source     VARCHAR(255) NULL,
  data       MEDIUMTEXT   NULL,
  check_at   DATETIME     NOT NULL,
  fetched_at DATETIME     NOT NULL,
  PRIMARY KEY (media_key),
  KEY idx_mf_check (check_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
