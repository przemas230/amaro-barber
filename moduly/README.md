# Moduły wariantu B: przypomnienia i kalendarz

Działają na serwerze i nie są jeszcze podłączone do aplikacji. Czekają na wspólną bazę wizyt.

- `przypomnienia.mjs`: treść i termin SMS-a (potwierdzenie, przypomnienie, zmiana, odwołanie).
- `smsapi.mjs`: wysyłka przez SMSAPI. Domyślnie w trybie testowym, bez wysyłki i opłat.
- `kalendarz.mjs`: wizyta w Kalendarzu Google oraz prywatne zajęcia fryzjera jako zajęte godziny.
- `czas.mjs`: godziny salonu ze zmianą czasu letniego i zimowego.

Testy (Node 22, bez instalowania czegokolwiek): `node --test moduly/testy/*.test.mjs`

Wizyta przekazywana do modułów: `{ id (UUID), status, poczatek, koniec, usluga, klient, telefon }`.
Status: `pending`, `confirmed` lub `cancelled`.

Tokeny SMSAPI i Google trzymamy w ustawieniach serwera, nigdy w kodzie ani w przeglądarce.
