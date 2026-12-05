CREATE TABLE candidates (
 id text PRIMARY KEY, token text NOT NULL UNIQUE, applied_at timestamptz NOT NULL,
 preferences jsonb NOT NULL CHECK (jsonb_array_length(preferences)=3),
 ground boolean NOT NULL DEFAULT false, scribe boolean NOT NULL DEFAULT false
);
CREATE TABLE payments (
 candidate_id text PRIMARY KEY REFERENCES candidates(id), provider_key text NOT NULL UNIQUE,
 state text NOT NULL CHECK (state IN ('pending','paid','review')), amount integer NOT NULL CHECK(amount=50000)
);
CREATE TABLE seats (id text PRIMARY KEY, centre text NOT NULL, shift text NOT NULL, district text NOT NULL, ground boolean NOT NULL, scribe boolean NOT NULL);
CREATE TABLE allocations (candidate_id text PRIMARY KEY REFERENCES candidates(id), seat_id text NOT NULL UNIQUE REFERENCES seats(id));
CREATE TABLE outbox (id uuid PRIMARY KEY, type text NOT NULL, payload jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), sent_at timestamptz);
CREATE INDEX outbox_pending ON outbox(created_at) WHERE sent_at IS NULL;
