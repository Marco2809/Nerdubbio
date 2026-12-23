-- Una sola serata attiva per chi invita. Applicare nel database dell'app.
CREATE TABLE IF NOT EXISTS nerdacolo_duo (
    owner_id CHAR(36) NOT NULL PRIMARY KEY,
    invite CHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    cards TEXT NOT NULL,
    host_votes VARCHAR(32) NULL,
    guest_hash CHAR(64) NULL,
    matches VARCHAR(32) NULL,
    expires_at BIGINT NOT NULL,
    KEY idx_duo_expiry (expires_at),
    CONSTRAINT fk_duo_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;
