CREATE TABLE inbox (id uuid PRIMARY KEY, received_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE cards (
 candidate_id text PRIMARY KEY, id uuid NOT NULL UNIQUE, seat jsonb NOT NULL,
 version integer NOT NULL DEFAULT 1 CHECK(version>0), state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','ready','failed')),
 object_key text UNIQUE, attempts integer NOT NULL DEFAULT 0, lease_until timestamptz,
 lease_token uuid, available_at timestamptz NOT NULL DEFAULT now(), last_error text, trace_id text NOT NULL
);
CREATE INDEX card_work ON cards(available_at) WHERE state='pending';
