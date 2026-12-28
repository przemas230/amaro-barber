#!/bin/sh
# Tworzy od zera bazę testową i wgrywa do niej migracje.
set -e
BAZA="${BAZA_TESTOWA:-amaro_test}"
cd "$(dirname "$0")/.."
dropdb --if-exists --force "$BAZA"; createdb "$BAZA"
for f in testy/atrapa-supabase.sql supabase/migrations/*.sql; do
  case "$f" in *_cron.sql) continue;; esac
  psql -q -v ON_ERROR_STOP=1 -d "$BAZA" -f "$f" >/dev/null
done
psql -q -v ON_ERROR_STOP=1 -d "$BAZA" <<'SQL'
insert into auth.users (id,email) values ('00000000-0000-0000-0000-00000000000a','admin@example.com'),('00000000-0000-0000-0000-00000000000b','agata@example.com'),('00000000-0000-0000-0000-00000000000c','obcy@example.com');
insert into staff_accounts values ('00000000-0000-0000-0000-00000000000a','arek',true,'admin@example.com'),('00000000-0000-0000-0000-00000000000b','agata',false,'agata@example.com');
SQL
