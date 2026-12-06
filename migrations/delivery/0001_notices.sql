CREATE TABLE business_clock (singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), frozen_at timestamptz);
INSERT INTO business_clock(singleton) VALUES(true);
CREATE TABLE inbox (id uuid PRIMARY KEY, received_at timestamptz NOT NULL DEFAULT clock_timestamp());

CREATE TABLE notice_releases (
 revision integer PRIMARY KEY CHECK (revision > 0),
 publish_at timestamptz NOT NULL,
 expected_count integer NOT NULL CHECK (expected_count > 0),
 identity_digest text NOT NULL
);
CREATE TABLE notice_contacts (
 candidate_id text NOT NULL,
 channel text NOT NULL CHECK (channel IN ('sms','whatsapp')),
 eligible boolean NOT NULL,
 consent boolean NOT NULL,
 PRIMARY KEY (candidate_id,channel)
);
CREATE TABLE notice_intents (
 revision integer NOT NULL REFERENCES notice_releases(revision),
 candidate_id text NOT NULL,
 trace_id text NOT NULL,
 created_at timestamptz NOT NULL,
 planned_at timestamptz,
 route_reason text,
 PRIMARY KEY (revision,candidate_id)
);
CREATE INDEX notice_unplanned ON notice_intents(revision,candidate_id) WHERE planned_at IS NULL;
CREATE TABLE notice_operations (
 provider_key text PRIMARY KEY,
 revision integer NOT NULL,
 candidate_id text NOT NULL,
 channel text NOT NULL CHECK (channel IN ('sms','whatsapp')),
 created_at timestamptz NOT NULL,
 available_at timestamptz NOT NULL,
 state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','sending','accepted','confirmed','failed','cancelled')),
 tries integer NOT NULL DEFAULT 0 CHECK (tries BETWEEN 0 AND 5),
 lease_token uuid,
 lease_until timestamptz,
 accepted_at timestamptz,
 receipt_due_at timestamptz,
 fallback_decided_at timestamptz,
 closed_at timestamptz,
 last_reason text,
 FOREIGN KEY (revision,candidate_id) REFERENCES notice_intents(revision,candidate_id),
 UNIQUE (revision,candidate_id,channel),
 CHECK ((state='sending') = (lease_token IS NOT NULL AND lease_until IS NOT NULL))
);
CREATE INDEX notice_send_jobs ON notice_operations(available_at,revision,candidate_id) WHERE state IN ('queued','sending');
CREATE INDEX notice_fallback ON notice_operations(receipt_due_at,revision,candidate_id)
 WHERE channel='sms' AND fallback_decided_at IS NULL AND state IN ('accepted','failed','cancelled');
CREATE TABLE notice_attempts (
 id uuid PRIMARY KEY,
 provider_key text NOT NULL REFERENCES notice_operations(provider_key),
 started_at timestamptz NOT NULL,
 finished_at timestamptz,
 outcome text
);
CREATE INDEX notice_attempts_operation ON notice_attempts(provider_key,started_at);
CREATE TABLE notice_receipts (
 id uuid PRIMARY KEY,
 provider_key text NOT NULL REFERENCES notice_operations(provider_key),
 delivered_at timestamptz NOT NULL,
 observed_at timestamptz NOT NULL
);
CREATE INDEX notice_receipts_operation ON notice_receipts(provider_key,observed_at);
CREATE TABLE notice_throttle (channel text PRIMARY KEY, retry_at timestamptz NOT NULL DEFAULT '-infinity');
INSERT INTO notice_throttle(channel) VALUES('sms'),('whatsapp');
CREATE TABLE notice_worker_cut (provider_key text PRIMARY KEY, hit_at timestamptz, attempt_id uuid REFERENCES notice_attempts(id));
