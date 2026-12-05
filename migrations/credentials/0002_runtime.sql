CREATE TABLE IF NOT EXISTS outbox (id uuid PRIMARY KEY,type text NOT NULL,payload jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),sent_at timestamptz);
CREATE INDEX IF NOT EXISTS outbox_pending ON outbox(created_at) WHERE sent_at IS NULL;
CREATE TABLE IF NOT EXISTS inbox (id uuid PRIMARY KEY,received_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE jobs (
 id uuid PRIMARY KEY,kind text NOT NULL,effect_key text NOT NULL,payload jsonb NOT NULL,
 priority integer NOT NULL DEFAULT 10,state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','running','done','dead')),
 attempts integer NOT NULL DEFAULT 0,max_attempts integer NOT NULL DEFAULT 5,
 available_at timestamptz NOT NULL DEFAULT now(),lease_token uuid,lease_until timestamptz,
 last_error text,trace_id text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(kind,effect_key)
);
CREATE INDEX jobs_claim ON jobs(kind,priority,available_at,created_at) WHERE state IN ('pending','running');
CREATE TABLE alerts(id uuid PRIMARY KEY,job_id uuid NOT NULL UNIQUE REFERENCES jobs(id),reason text NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE faults(kind text PRIMARY KEY,remaining integer NOT NULL,point text NOT NULL, hits integer NOT NULL DEFAULT 0,last_job uuid);
CREATE TABLE business_clock(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),frozen_at timestamptz);
INSERT INTO business_clock(singleton) VALUES(true);
CREATE FUNCTION immutable_record() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'immutable record'; END $$;
