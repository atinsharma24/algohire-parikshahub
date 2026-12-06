CREATE TABLE allocation_verifications(
 id uuid PRIMARY KEY,job_id uuid NOT NULL UNIQUE REFERENCES jobs(id),run_id uuid REFERENCES allocation_runs(id),
 input_hash text NOT NULL,recomputed_hash text,reversed_hash text,stored_hash text,table_hash text NOT NULL,
 matches boolean NOT NULL,error text,created_at timestamptz NOT NULL DEFAULT now()
);
