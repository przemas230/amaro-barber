#!/bin/sh
# Tworzy od zera bazę testową amaro_test i wgrywa do niej migracje.
set -e
cd "$(dirname "$0")/.."
dropdb --if-exists --force amaro_test; createdb amaro_test
for f in testy/atrapa-supabase.sql supabase/migrations/*.sql; do
  case "$f" in *powiadomienia_cron*) continue;; esac
  psql -q -v ON_ERROR_STOP=1 -d amaro_test -f "$f" >/dev/null
done
psql -q -v ON_ERROR_STOP=1 -d amaro_test <<'SQL'
insert into auth.users (id,email) values ('00000000-0000-0000-0000-00000000000a','admin@example.com'),('00000000-0000-0000-0000-00000000000b','agata@example.com'),('00000000-0000-0000-0000-00000000000c','obcy@example.com');
insert into staff_accounts values ('00000000-0000-0000-0000-00000000000a','arek',true,'admin@example.com'),('00000000-0000-0000-0000-00000000000b','agata',false,'agata@example.com');
SQL
