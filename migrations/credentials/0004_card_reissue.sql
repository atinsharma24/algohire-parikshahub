ALTER TABLE card_heads
 ADD COLUMN min_valid_version integer NOT NULL DEFAULT 1 CHECK (min_valid_version > 0);

ALTER TABLE card_versions
 ADD COLUMN seat_revision integer NOT NULL DEFAULT 1 CHECK (seat_revision > 0),
 ADD COLUMN photo_key text,
 ADD COLUMN photo_sha256 text,
 ADD CONSTRAINT card_photo_identity CHECK ((photo_key IS NULL) = (photo_sha256 IS NULL));

CREATE TABLE card_reissue_requests (
 candidate_id text NOT NULL,
 request_id uuid NOT NULL,
 kind text NOT NULL CHECK (kind IN ('photo', 'reprint')),
 version integer NOT NULL,
 PRIMARY KEY (candidate_id, request_id),
 FOREIGN KEY (candidate_id, version) REFERENCES card_versions(candidate_id, version)
);
