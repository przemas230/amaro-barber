# AMARO Barber

Aplikacja do zapisów salonu AMARO w Lublinie. Klient rezerwuje wizytę bez zakładania konta, a fryzjer zarządza grafikiem w panelu.

## Co gdzie jest

| Plik | Do czego służy |
| --- | --- |
| `index.html` | Cała strona i panel fryzjera |
| `baza.js` | Połączenie z bazą Supabase |
| `google-opinie-config.js` | Klucz do opinii Google |
| `supabase/migrations/` | Budowa bazy: tabele, uprawnienia, dane startowe |
| `supabase/functions/wyslij-powiadomienia/` | Wysyłka e-maili przez Resend |
| `supabase/functions/wyslij-sms/` | Wysyłka SMS-ów przez SMSAPI |
| `supabase/functions/synchronizuj-kalendarz/` | Kalendarz Google |
| `netlify.toml` | Ustawienia hostingu |
| `testy/` | Testy automatyczne |

## Konto dla fryzjera

1. W panelu Supabase wejdź w **Authentication > Users > Add user**, wpisz e-mail i hasło, zaznacz **Auto Confirm User**.
2. W **SQL Editor** połącz konto z osobą z zespołu (zmień e-mail, `arek` i `true`, jeśli trzeba; `true` oznacza administratora):

```sql
insert into staff_accounts (user_id, staff_id, is_admin, notify_email)
select id, 'arek', true, email from auth.users where email = 'twoj@email.pl';
```

Samo konto bez drugiego kroku nie daje żadnego dostępu.

## E-maile

W Supabase, w sekretach funkcji (**Edge Functions > Secrets**), ustaw:

- `RESEND_API_KEY`: klucz z Resend. Nie wpisuj go do żadnego pliku.
- `EMAIL_FROM`: nadawca z domeny potwierdzonej w Resend, na przykład `AMARO <wizyty@twojadomena.pl>`.
- `ADRES_STRONY`: adres aplikacji, na przykład `https://twojadomena.pl`.

Dopóki nie ma klucza, wiadomości nie wychodzą. Starsze niż dzień są pomijane.

## SMS-y

Są domyślnie wyłączone. Klient dostaje SMS-em przypomnienie dobę przed wizytą, zmianę terminu i odwołanie. Potwierdzenie idzie SMS-em tylko do osób bez e-maila.

1. W sekretach funkcji w Supabase ustaw `SMSAPI_TOKEN` i `SMSAPI_NADAWCA` (pole nadawcy zatwierdzone w SMSAPI).
2. W **SQL Editor** włącz kolejkę: `update settings set sms_enabled = true;`
3. Bez dalszych zmian działa tryb testowy: SMSAPI sprawdza wiadomości, ale ich nie wysyła. Prawdziwą wysyłkę włącza sekret `SMSAPI_WYSYLKA` o wartości `tak`.

Jeśli Twoje konto SMSAPI używa innego adresu API niż `https://api.smsapi.com/sms.do`, wpisz go w sekrecie `SMSAPI_ADRES`.

## Kalendarz Google

Wizyty trafiają do kalendarza fryzjera, a jego inne zajęcia blokują zapisy online. Aplikacja pobiera tylko godziny tych zajęć, bez tytułów. Odświeża je co około 5 minut.

1. W Google Cloud włącz **Google Calendar API**, utwórz **Service account** i pobierz jego klucz JSON.
2. Całą zawartość pliku wklej do sekretu funkcji `GOOGLE_KONTO_JSON`. Nie dodawaj pliku do repozytorium.
3. Arek i Agata udostępniają swój kalendarz adresowi konta technicznego z prawem **Wprowadzanie zmian w wydarzeniach**.
4. W **SQL Editor** podłącz kalendarz: `insert into staff_calendars (staff_id, calendar_id) values ('arek', 'adres@gmail.com');`

Ewentualny błąd połączenia widać w kolumnie `last_error` tabeli `staff_calendars`.

## Testy

Potrzebny jest PostgreSQL i Playwright. `npm install`, potem `npm test`.
