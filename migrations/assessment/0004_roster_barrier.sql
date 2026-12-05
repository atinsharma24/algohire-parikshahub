-- A count alone cannot prove a complete cross-service roster. Compare the exact
-- sorted identity digest emitted only after allocation activation commits.
CREATE TABLE allocation_manifests(allocation_id text PRIMARY KEY,expected_count integer NOT NULL CHECK(expected_count>=0),identity_digest text NOT NULL);
