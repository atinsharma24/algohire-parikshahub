-- Scheduling is an explicit final-key declaration, separate from calculation ready.
CREATE TABLE publications (
 revision integer PRIMARY KEY CHECK(revision>0),previous_revision integer REFERENCES publications(revision),
 workflow_id uuid NOT NULL UNIQUE REFERENCES normalisations(workflow_id),
 publish_at timestamptz NOT NULL UNIQUE,reason text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(previous_revision IS NOT DISTINCT FROM CASE WHEN revision=1 THEN NULL ELSE revision-1 END)
);
CREATE TRIGGER publication_immutable BEFORE UPDATE OR DELETE ON publications FOR EACH ROW EXECUTE FUNCTION immutable_record();
