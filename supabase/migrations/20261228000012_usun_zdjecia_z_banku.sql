-- Startowe pary „przed i po” pochodziły z banku zdjęć, a strona pokazywała je jako prace salonu.
delete from public.gallery where before_url like 'https://images.unsplash.com/%' and after_url like 'https://images.unsplash.com/%';
