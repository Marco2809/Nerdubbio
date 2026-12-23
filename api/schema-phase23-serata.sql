-- Serata sulla TV: una stanza per chi invita, valida poche ore. Applicare nel database dell'app.
CREATE TABLE IF NOT EXISTS nerdacolo_room (
    owner_id CHAR(36) NOT NULL PRIMARY KEY,
    code CHAR(7) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    state MEDIUMTEXT NOT NULL,
    version INT UNSIGNED NOT NULL DEFAULT 0,
    expires_at BIGINT NOT NULL,
    KEY idx_room_expiry (expires_at),
    CONSTRAINT fk_room_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;
-- La prima versione aveva codici di cinque lettere, troppo facili da indovinare.
ALTER TABLE nerdacolo_room MODIFY code CHAR(7) CHARACTER SET ascii COLLATE ascii_bin NOT NULL;
