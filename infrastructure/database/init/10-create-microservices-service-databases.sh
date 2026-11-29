#!/usr/bin/env bash
set -eu

auth_password="$(cat /run/secrets/auth_db_password)"
products_password="$(cat /run/secrets/products_db_password)"
orders_password="$(cat /run/secrets/orders_db_password)"
psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  --set=ON_ERROR_STOP=1 \
  --set=auth_password="$auth_password" \
  --set=products_password="$products_password" \
  --set=orders_password="$orders_password" <<'SQL'
CREATE ROLE auth_service LOGIN PASSWORD :'auth_password' CONNECTION LIMIT 20;
CREATE ROLE products_service LOGIN PASSWORD :'products_password' CONNECTION LIMIT 20;
CREATE ROLE orders_service LOGIN PASSWORD :'orders_password' CONNECTION LIMIT 20;
CREATE DATABASE auth_db OWNER auth_service ENCODING 'UTF8' TEMPLATE template0;
CREATE DATABASE products_db OWNER products_service ENCODING 'UTF8' TEMPLATE template0;
CREATE DATABASE orders_db OWNER orders_service ENCODING 'UTF8' TEMPLATE template0;
REVOKE CONNECT ON DATABASE postgres FROM PUBLIC;
REVOKE CONNECT ON DATABASE auth_db FROM PUBLIC;
REVOKE CONNECT ON DATABASE products_db FROM PUBLIC;
REVOKE CONNECT ON DATABASE orders_db FROM PUBLIC;
SQL

psql --username auth_service --dbname auth_db --set=ON_ERROR_STOP=1 <<'SQL'
REVOKE ALL ON SCHEMA public FROM PUBLIC;
SQL
psql --username products_service --dbname products_db --set=ON_ERROR_STOP=1 <<'SQL'
REVOKE ALL ON SCHEMA public FROM PUBLIC;
SQL
psql --username orders_service --dbname orders_db --set=ON_ERROR_STOP=1 <<'SQL'
REVOKE ALL ON SCHEMA public FROM PUBLIC;
SQL
