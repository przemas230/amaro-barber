-- Codziennie w nocy usuwa dane osobowe, których okres przechowywania minął.
select cron.schedule('usun-stare-dane', '37 3 * * *', $$ select private.usun_stare_dane() $$);
