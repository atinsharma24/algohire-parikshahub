-- Existing baseline runs are active. Blocked plans never populate allocations.
ALTER TABLE allocation_runs ADD COLUMN status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','blocked'));
ALTER TABLE allocation_runs ADD COLUMN deficit jsonb;
ALTER TABLE allocation_runs ADD COLUMN plan jsonb;
CREATE UNIQUE INDEX allocation_one_active ON allocation_runs(status) WHERE status='active';
