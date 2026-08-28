BEGIN TRANSACTION READ ONLY;

SELECT current_database() AS connected_database,
       current_user AS connected_user,
       current_setting('default_transaction_read_only') AS session_read_only,
       current_setting('transaction_read_only') AS transaction_read_only;

SHOW default_transaction_read_only;
SHOW transaction_read_only;
SHOW server_version;
SHOW server_version_num;
SHOW TimeZone;

SELECT name AS required_timezone
FROM pg_catalog.pg_timezone_names
WHERE name = 'Europe/Moscow';

SELECT extname,
       extversion
FROM pg_catalog.pg_extension
ORDER BY extname;

SELECT name,
       default_version,
       installed_version
FROM pg_catalog.pg_available_extensions
ORDER BY name;

SELECT 'parking_sql_practice' AS database_name,
       EXISTS (
           SELECT 1
           FROM pg_catalog.pg_database
           WHERE datname = 'parking_sql_practice'
       ) AS database_exists;

SELECT 'owner' AS role_kind,
       :'owner_role' AS role_name,
       EXISTS (
           SELECT 1
           FROM pg_catalog.pg_roles
           WHERE rolname = :'owner_role'
       ) AS role_exists;

SELECT 'student' AS role_kind,
       :'student_role' AS role_name,
       EXISTS (
           SELECT 1
           FROM pg_catalog.pg_roles
           WHERE rolname = :'student_role'
       ) AS role_exists;

ROLLBACK;
