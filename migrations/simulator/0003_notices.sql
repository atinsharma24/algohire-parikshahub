CREATE TABLE notice_sim_clock (singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), frozen_at timestamptz);
INSERT INTO notice_sim_clock(singleton) VALUES(true);
CREATE TABLE notice_vendor_limits (
 channel text PRIMARY KEY CHECK (channel IN ('sms','whatsapp')),
 per_second integer NOT NULL CHECK (per_second BETWEEN 1 AND 10000),
 CHECK (channel <> 'sms' OR per_second <= 100)
);
INSERT INTO notice_vendor_limits VALUES ('sms',100),('whatsapp',500);
CREATE TABLE notice_vendor_fixtures (
 provider_key text PRIMARY KEY,
 outcome text NOT NULL CHECK (outcome IN ('delivered','dropped','rejected')),
 delay_ms integer NOT NULL CHECK (delay_ms BETWEEN 0 AND 3600000),
 first_ack text NOT NULL CHECK (first_ack IN ('normal','lost','slow'))
);
CREATE TABLE notice_vendor_operations (
 provider_key text PRIMARY KEY,
 channel text NOT NULL REFERENCES notice_vendor_limits(channel),
 revision integer NOT NULL CHECK (revision > 0),
 candidate_id text NOT NULL,
 accepted_at timestamptz,
 outcome text NOT NULL CHECK (outcome IN ('delivered','dropped','rejected')),
 submits integer NOT NULL DEFAULT 1,
 UNIQUE (revision,candidate_id,channel),
 CHECK ((accepted_at IS NULL) = (outcome='rejected'))
);
CREATE INDEX notice_vendor_admissions ON notice_vendor_operations(channel,accepted_at) WHERE accepted_at IS NOT NULL;
CREATE TABLE notice_vendor_receipts (
 id uuid PRIMARY KEY,
 provider_key text NOT NULL UNIQUE REFERENCES notice_vendor_operations(provider_key),
 delivered_at timestamptz NOT NULL,
 due_at timestamptz NOT NULL,
 copies_left integer NOT NULL DEFAULT 2 CHECK (copies_left BETWEEN 0 AND 2),
 retry_after timestamptz NOT NULL DEFAULT '-infinity'
);
CREATE INDEX notice_vendor_pending ON notice_vendor_receipts(due_at) WHERE copies_left > 0;
