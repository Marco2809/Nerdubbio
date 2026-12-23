-- ============================================================
-- Nerdubbio – Fase 22: la prossima puntata
-- ============================================================
-- La prossima puntata in calendario di ogni serie in lista, letta di notte da TMDB
-- insieme a «in arrivo» (scripts/ita-cron.php): la pagina In arrivo non chiama TMDB.

USE nerdubbio;

ALTER TABLE media_kind
  ADD COLUMN IF NOT EXISTS next_ep TEXT DEFAULT NULL AFTER arriving;
