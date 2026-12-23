-- Requisiti degli store: sessioni revocabili, limite ai tentativi, regole accettate,
-- segnalazioni, blocchi, immagini in verifica, profilo pubblico solo per scelta.
-- Si può rieseguire: ogni passo controlla se è già stato fatto.
USE nerdubbio;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS session_version INT UNSIGNED NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS email_verified_at DATETIME NULL,
  ADD COLUMN IF NOT EXISTS terms_accepted_at DATETIME NULL,
  ADD COLUMN IF NOT EXISTS suspended_at DATETIME NULL;

-- Chi c'era già resta pubblico com'era; i nuovi account nascono privati.
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS is_public TINYINT(1) NOT NULL DEFAULT 1;
ALTER TABLE profiles ALTER COLUMN is_public SET DEFAULT 0;

ALTER TABLE password_reset_tokens
  ADD COLUMN IF NOT EXISTS purpose ENUM('reset','delete') NOT NULL DEFAULT 'reset';

ALTER TABLE media_comments
  ADD COLUMN IF NOT EXISTS hidden_at DATETIME NULL,
  ADD COLUMN IF NOT EXISTS image_pending TINYINT(1) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS auth_attempts (
  bucket     CHAR(64) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_attempts (bucket, created_at),
  KEY idx_attempts_old (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_blocks (
  blocker_id CHAR(36) NOT NULL,
  blocked_id CHAR(36) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (blocker_id, blocked_id),
  KEY idx_blocks_blocked (blocked_id),
  CONSTRAINT fk_blocks_blocker FOREIGN KEY (blocker_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_blocks_blocked FOREIGN KEY (blocked_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS content_reports (
  id             CHAR(36) NOT NULL,
  reporter_id    CHAR(36) DEFAULT NULL,
  kind           ENUM('comment','profile') NOT NULL,
  target_id      CHAR(36) NOT NULL,
  target_user_id CHAR(36) NOT NULL,
  reason         VARCHAR(20) NOT NULL,
  note           VARCHAR(500) DEFAULT NULL,
  snapshot       TEXT DEFAULT NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_at    DATETIME DEFAULT NULL,
  resolution     VARCHAR(20) DEFAULT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_report (reporter_id, kind, target_id),
  KEY idx_reports_open (resolved_at, created_at),
  KEY idx_reports_target (kind, target_id),
  CONSTRAINT fk_reports_reporter FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_reports_target FOREIGN KEY (target_user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Di chi è ogni immagine caricata: serve a usarla solo se è propria e a cancellarla con l'account.
CREATE TABLE IF NOT EXISTS uploads (
  name       VARCHAR(48) NOT NULL,
  user_id    CHAR(36) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (name),
  KEY idx_uploads_user (user_id, created_at),
  CONSTRAINT fk_uploads_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
