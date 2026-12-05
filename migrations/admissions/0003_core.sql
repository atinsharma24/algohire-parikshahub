ALTER TABLE candidates ADD COLUMN dob date NOT NULL DEFAULT '2000-01-01';
ALTER TABLE candidates ADD COLUMN photo_version integer NOT NULL DEFAULT 1;
ALTER TABLE candidates ADD COLUMN waived boolean NOT NULL DEFAULT false;
CREATE TABLE payment_evidence(id uuid PRIMARY KEY,provider_key text NOT NULL REFERENCES payments(provider_key),source text NOT NULL,status text NOT NULL,observed_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE allocation_runs(id uuid PRIMARY KEY,input_hash text NOT NULL UNIQUE,output_hash text NOT NULL,policy text NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
