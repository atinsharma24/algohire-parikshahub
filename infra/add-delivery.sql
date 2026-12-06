-- Supervisor-only provisioning for retained local volumes, using psql ON_ERROR_STOP=1.
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='delivery') THEN
  CREATE ROLE delivery LOGIN PASSWORD 'local-delivery';
 END IF;
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='delivery' AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls)) THEN
  RAISE EXCEPTION 'Unexpected privileged delivery role';
 END IF;
END $$;
SELECT 'CREATE DATABASE delivery OWNER delivery' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname='delivery') \gexec
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_database d JOIN pg_roles r ON r.oid=d.datdba WHERE d.datname='delivery' AND r.rolname='delivery') THEN
  RAISE EXCEPTION 'Existing delivery database has unexpected owner';
 END IF;
END $$;
REVOKE CONNECT ON DATABASE delivery FROM PUBLIC;
GRANT CONNECT ON DATABASE delivery TO delivery;
