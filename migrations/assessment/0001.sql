-- Reserved owner. No scoring or publication endpoint is exposed in the foundation.
CREATE TABLE workflow_audit (id uuid PRIMARY KEY, trace_id text NOT NULL, kind text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
