CREATE TABLE result_notice_dispatch (
 revision integer PRIMARY KEY REFERENCES result_revisions(revision),
 after_candidate text,
 emitted_count integer NOT NULL DEFAULT 0 CHECK (emitted_count >= 0),
 trace_id text NOT NULL,
 completed boolean NOT NULL DEFAULT false
);
