-- Supervisor-only additive provisioning for an existing local project volume.
-- No existing owner/data is changed. psql must use ON_ERROR_STOP=1.
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='serving') THEN
  CREATE ROLE serving LOGIN PASSWORD 'local-serving';
 END IF;
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='serving' AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls)) THEN
  RAISE EXCEPTION 'Unexpected privileged serving role; inspect manually';
 END IF;
END $$;
SELECT 'CREATE DATABASE serving OWNER serving' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname='serving') \gexec
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_database d JOIN pg_roles r ON r.oid=d.datdba WHERE d.datname='serving' AND r.rolname='serving') THEN
  RAISE EXCEPTION 'Existing serving database has unexpected owner';
 END IF;
END $$;
REVOKE CONNECT ON DATABASE serving FROM PUBLIC;
GRANT CONNECT ON DATABASE serving TO serving;
