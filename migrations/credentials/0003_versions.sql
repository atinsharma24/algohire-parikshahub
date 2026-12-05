CREATE TABLE card_versions(id uuid PRIMARY KEY,candidate_id text NOT NULL,version integer NOT NULL,seat jsonb NOT NULL,photo_version integer NOT NULL,object_key text,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(candidate_id,version));
CREATE TABLE card_heads(candidate_id text PRIMARY KEY,version integer NOT NULL,active_id uuid REFERENCES card_versions(id));
