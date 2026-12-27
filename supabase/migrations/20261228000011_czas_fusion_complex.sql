-- Decyzja właściciela projektu z 28.12.2026: krótszy z dwóch podawanych czasów. Keratyna (90 min) bez zmian.
update public.services set duration_min = 60 where id = 20 and duration_min = 75;
