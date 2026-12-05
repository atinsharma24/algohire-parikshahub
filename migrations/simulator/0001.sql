CREATE TABLE charges (idempotency_key text PRIMARY KEY, candidate_id text NOT NULL UNIQUE, amount integer NOT NULL CHECK(amount=50000), status text NOT NULL CHECK(status='success'));
