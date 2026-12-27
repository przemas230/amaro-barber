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
- `ADRES_STRONY`: adres aplikacji, na przykład `https://twojadomena.pl`. Bez niego linki prowadzą do wersji próbnej.

Dopóki nie ma klucza, wiadomości nie wychodzą. Starsze niż dzień są pomijane.

## Testy

Potrzebny jest PostgreSQL i Playwright. `npm install`, potem `npm test`.
