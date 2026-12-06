-- A committed row is a complete, prepared visibility schedule, never a partial head.
-- Eligibility is decided with one database statement timestamp, not a timer worker.
CREATE TABLE result_revisions (
 revision integer PRIMARY KEY CHECK(revision>0),previous_revision integer REFERENCES result_revisions(revision),
 workflow_id uuid NOT NULL UNIQUE,key_version integer NOT NULL CHECK(key_version>0),
 publish_at timestamptz NOT NULL UNIQUE,reason text NOT NULL,
 count integer NOT NULL CHECK(count>0),identity_digest text NOT NULL,
 normalisation_digest text NOT NULL,snapshot_digest text NOT NULL UNIQUE,object_key text NOT NULL,
 prepared_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(previous_revision IS NOT DISTINCT FROM CASE WHEN revision=1 THEN NULL ELSE revision-1 END)
);
CREATE INDEX result_release ON result_revisions(revision DESC,publish_at);
CREATE TABLE candidate_results (
 revision integer NOT NULL REFERENCES result_revisions(revision),candidate_id text NOT NULL,
 result jsonb NOT NULL,PRIMARY KEY(revision,candidate_id)
);
CREATE TRIGGER revision_immutable BEFORE UPDATE OR DELETE ON result_revisions FOR EACH ROW EXECUTE FUNCTION immutable_record();
CREATE TRIGGER result_immutable BEFORE UPDATE OR DELETE ON candidate_results FOR EACH ROW EXECUTE FUNCTION immutable_record();
