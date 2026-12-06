CREATE ROLE admissions LOGIN PASSWORD 'local-admissions';
CREATE ROLE credentials LOGIN PASSWORD 'local-credentials';
CREATE ROLE assessment LOGIN PASSWORD 'local-assessment';
CREATE ROLE simulator LOGIN PASSWORD 'local-simulator';
CREATE DATABASE admissions OWNER admissions;
CREATE DATABASE credentials OWNER credentials;
CREATE DATABASE assessment OWNER assessment;
CREATE DATABASE simulator OWNER simulator;
REVOKE CONNECT ON DATABASE admissions FROM PUBLIC;
REVOKE CONNECT ON DATABASE credentials FROM PUBLIC;
REVOKE CONNECT ON DATABASE assessment FROM PUBLIC;
REVOKE CONNECT ON DATABASE simulator FROM PUBLIC;
GRANT CONNECT ON DATABASE admissions TO admissions;
GRANT CONNECT ON DATABASE credentials TO credentials;
GRANT CONNECT ON DATABASE assessment TO assessment;
GRANT CONNECT ON DATABASE simulator TO simulator;

-- Independent result read owner; fresh volumes only. Retained volumes use add-serving.sql.
CREATE ROLE serving LOGIN PASSWORD 'local-serving';
CREATE DATABASE serving OWNER serving;
REVOKE CONNECT ON DATABASE serving FROM PUBLIC;
GRANT CONNECT ON DATABASE serving TO serving;

-- Isolated local notification owner.
CREATE ROLE delivery LOGIN PASSWORD 'local-delivery';
CREATE DATABASE delivery OWNER delivery;
REVOKE CONNECT ON DATABASE delivery FROM PUBLIC;
GRANT CONNECT ON DATABASE delivery TO delivery;
