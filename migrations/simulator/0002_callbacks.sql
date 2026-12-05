CREATE TABLE callbacks(id uuid PRIMARY KEY,provider_key text NOT NULL REFERENCES charges(idempotency_key),due_at timestamptz NOT NULL,delivered boolean NOT NULL DEFAULT false);
CREATE TABLE simulator_clock(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),offset_seconds integer NOT NULL DEFAULT 0);
INSERT INTO simulator_clock VALUES(true,0);
