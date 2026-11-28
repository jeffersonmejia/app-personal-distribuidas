#!/usr/bin/env bash
set -eu

aiops_password="$(cat /run/secrets/aiops_app_password)"
psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  --set=ON_ERROR_STOP=1 --set=aiops_password="$aiops_password" <<'SQL'
CREATE ROLE aiops_app LOGIN PASSWORD :'aiops_password' CONNECTION LIMIT 20;
CREATE DATABASE aiops_db OWNER aiops_app ENCODING 'UTF8' TEMPLATE template0;
REVOKE CONNECT ON DATABASE postgres FROM PUBLIC;
REVOKE CONNECT ON DATABASE aiops_db FROM PUBLIC;
SQL

psql --username aiops_app --dbname aiops_db --set=ON_ERROR_STOP=1 <<'SQL'
REVOKE ALL ON SCHEMA public FROM PUBLIC;
SQL
