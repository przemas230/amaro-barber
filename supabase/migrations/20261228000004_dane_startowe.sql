-- Dane startowe przepisane z pierwszej wersji strony (index.html).
insert into public.settings default values;
insert into public.staff (id,name,role,phone,bio,photo,theme,accent,schedule,sort) values
  ('arek','Arek','Stylista męski / Barber','+48 737 308 832','Stylista męski, barber. Broda, fade i klasyczne cięcia.','https://amarosalon.pl/wp-content/uploads/2023/11/arek.jpg','dark','#c5a059','{"1": {"open": false, "start": "10:00", "end": "21:00", "name": "Poniedziałek"}, "2": {"open": true, "start": "10:00", "end": "21:00", "name": "Wtorek"}, "3": {"open": true, "start": "10:00", "end": "21:00", "name": "Środa"}, "4": {"open": true, "start": "10:00", "end": "21:00", "name": "Czwartek"}, "5": {"open": true, "start": "10:00", "end": "21:00", "name": "Piątek"}, "6": {"open": true, "start": "09:00", "end": "14:00", "name": "Sobota"}, "0": {"open": false, "start": "09:00", "end": "14:00", "name": "Niedziela"}}',1),
  ('agata','Agata Płonkowska','Fryzjer Damski & SPA','+48 736 998 192','Koloryzacje, sombre, cięcia damskie oraz zabiegi SPA.','https://amarosalon.pl/wp-content/uploads/2023/11/agata_plonkowska.jpg','light','#b08d46','{"1": {"open": false, "start": "10:00", "end": "21:00", "name": "Poniedziałek"}, "2": {"open": true, "start": "10:00", "end": "21:00", "name": "Wtorek"}, "3": {"open": true, "start": "10:00", "end": "21:00", "name": "Środa"}, "4": {"open": true, "start": "10:00", "end": "21:00", "name": "Czwartek"}, "5": {"open": true, "start": "10:00", "end": "21:00", "name": "Piątek"}, "6": {"open": true, "start": "09:00", "end": "14:00", "name": "Sobota"}, "0": {"open": false, "start": "09:00", "end": "14:00", "name": "Niedziela"}}',2);
insert into public.services (id,staff_id,category,name,description,duration_min,freq_weeks,price_from,price_to) values
  (50,'arek','arek','Strzyżenie męskie','Precyzyjne strzyżenie męskie i stylizacja.',45,3,65,70),
  (51,'arek','arek','Strzyżenie brody','Trymowanie, konturowanie i pielęgnacja zarostu.',30,2,50,50),
  (52,'arek','arek','Combo broda + włosy','Kompleksowe strzyżenie włosów oraz brody.',75,3,100,100),
  (53,'arek','arek','Strzyżenie dziecięce (chłopiec)','Komfortowe strzyżenie dla najmłodszych.',30,4,45,50),
  (1,'agata','agata','Strzyżenie damskie (Krótkie/Średnie/Długie)','Krótkie: 120 zł | Średnie: 130 zł | Długie: 140 zł.',60,6,120,140),
  (2,'agata','agata','Strzyżenie do koloryzacji','Krótkie / Średnie / Długie: 70 zł.',30,6,70,70),
  (3,'agata','agata','Modelowanie włosów','Krótkie/Średnie: 70 zł | Długie: 80 zł.',45,3,70,80),
  (4,'agata','agata','Fale / Loki','Krótkie: 80 zł | Średnie: 90 zł | Długie: 100 zł.',60,4,80,100),
  (5,'agata','agata','Koloryzacja jednolita','Krótkie: 180 zł | Średnie: 210 zł | Długie: 220 zł.',120,6,180,220),
  (6,'agata','agata','Duo-color / Trio-color','Wielotonowa koloryzacja włosów.',150,6,190,250),
  (7,'agata','agata','Sombre','Naturalne, wielowymiarowe rozświetlenie.',180,8,290,420),
  (8,'agata','agata','Pasemka','Krótkie: 250 zł | Średnie: 290 zł | Długie: 320 zł.',150,8,250,320),
  (9,'agata','agata','Dekoloryzacja','Bezpieczne ściąganie koloru.',180,8,220,380),
  (10,'agata','agata','Tonowanie','Odświeżenie odcienia i blasku.',60,5,120,190),
  (20,'agata','spa','Fusion Complex (SPA)','Intensywna odbudowa włosa.',75,4,190,190),
  (21,'agata','spa','Keratyna kaszmirowa (SPA)','Głębokie wygładzenie i odżywienie.',90,12,290,290),
  (22,'agata','spa','Zabieg S.O.S. / Clean-up + Action','Regeneracja ekspresowa.',60,4,120,120);
select setval(pg_get_serial_sequence('public.services','id'), 1000);
-- Zdjęcia poglądowe z banku zdjęć. Przed publikacją zastąpić pracami salonu.
insert into public.gallery (before_url,after_url,label) values
  ('https://images.unsplash.com/photo-1503951914875-452162b0f3f1?auto=format&fit=crop&w=600&q=80','https://images.unsplash.com/photo-1599351431202-1e0f0137899a?auto=format&fit=crop&w=600&q=80','Skin Fade & Kontur Brody (Arek)'),
  ('https://images.unsplash.com/photo-1560066984-138dadb4c035?auto=format&fit=crop&w=600&q=80','https://images.unsplash.com/photo-1522337360788-8b13dee7a37e?auto=format&fit=crop&w=600&q=80','Sombre Blond & Keratyna (Agata)');
-- Dni ustawowo wolne. Fryzjer może otworzyć taki dzień, ustawiając na niego własne godziny.
insert into public.holidays (day,name) values
  ('2027-01-01','Nowy Rok'),
  ('2027-01-06','Trzech Króli'),
  ('2027-05-01','Święto Pracy'),
  ('2027-05-03','Święto Konstytucji'),
  ('2027-08-15','Wniebowzięcie NMP'),
  ('2027-11-01','Wszystkich Świętych'),
  ('2027-11-11','Święto Niepodległości'),
  ('2027-12-24','Wigilia'),
  ('2027-12-25','Boże Narodzenie'),
  ('2027-12-26','Drugi dzień świąt'),
  ('2027-03-28','Wielkanoc'),
  ('2027-03-29','Poniedziałek Wielkanocny'),
  ('2027-05-16','Zielone Świątki'),
  ('2027-05-27','Boże Ciało'),
  ('2028-01-01','Nowy Rok'),
  ('2028-01-06','Trzech Króli'),
  ('2028-05-01','Święto Pracy'),
  ('2028-05-03','Święto Konstytucji'),
  ('2028-08-15','Wniebowzięcie NMP'),
  ('2028-11-01','Wszystkich Świętych'),
  ('2028-11-11','Święto Niepodległości'),
  ('2028-12-24','Wigilia'),
  ('2028-12-25','Boże Narodzenie'),
  ('2028-12-26','Drugi dzień świąt'),
  ('2028-04-16','Wielkanoc'),
  ('2028-04-17','Poniedziałek Wielkanocny'),
  ('2028-06-04','Zielone Świątki'),
  ('2028-06-15','Boże Ciało');
