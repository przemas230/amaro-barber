# AMARO Barber

Aplikacja do zapisów salonu AMARO w Lublinie. Klient rezerwuje wizytę bez zakładania konta, a fryzjer zarządza grafikiem w panelu.

## Co gdzie jest

| Plik | Do czego służy |
| --- | --- |
| `index.html` | Strona główna, rezerwacja i panel fryzjera |
| `strona/podstrony.mjs` | Treść podstron: cennik, koloryzacja, kontakt i pozostałe |
| `strona/salon.mjs` | Adres salonu i dane do polityki prywatności |
| `zbuduj.mjs` | Składa gotową stronę do katalogu `dist/` |
| `baza.js` | Połączenie z bazą Supabase |
| `grafik.js` | Grafik dnia i tygodnia, formularz wizyty i przerwy |
| `podpowiedzi.js` | Polecane terminy, pory klientów, prośby o inną godzinę i zagęszczanie dnia |
| `telefon.js` | Prośby klientów o telefon, godziny przed otwarciem i po zamknięciu, zwalnianie zajętego terminu |
| `powiadomienia.js` | Dzwoneczek i włączanie powiadomień w panelu |
| `powiadomienia-sw.js` | Pokazuje powiadomienia w telefonie, także przy zamkniętej stronie |
| `konto.js` | Logowanie klienta i zmiana terminu wizyty |
| `supabase/functions/opinie-google/` | Opinie z Google, bez pokazywania klucza |
| `supabase/migrations/` | Budowa bazy: tabele, uprawnienia, dane startowe |
| `supabase/functions/wyslij-powiadomienia/` | Wysyłka e-maili przez Resend |
| `supabase/functions/wyslij-push/` | Wysyłka powiadomień na telefony fryzjerów |
| `supabase/functions/wyslij-kod/` | Wysyłka kodu logowania SMS-em przez SMSAPI |
| `netlify.toml` | Ustawienia hostingu |
| `strona/dane-zapasowe.json` | Kopia cennika na wypadek, gdyby baza nie odpowiedziała przy budowaniu |
| `testy/` | Testy automatyczne |

## Konto dla fryzjera

1. W panelu Supabase wejdź w **Authentication > Users > Add user**, wpisz e-mail i hasło, zaznacz **Auto Confirm User**.
2. W **SQL Editor** połącz konto z osobą z zespołu (zmień e-mail, `arek` i `true`, jeśli trzeba; `true` oznacza administratora):

```sql
insert into staff_accounts (user_id, staff_id, is_admin, notify_email)
select id, 'arek', true, email from auth.users where email = 'twoj@email.pl';
```

Samo konto bez drugiego kroku nie daje żadnego dostępu.

Zmiana hasła w panelu pyta o obecne hasło. Żeby pilnował tego także serwer, włącz w Supabase wymóg podania obecnego hasła przy zmianie (**Require current password when changing password**).

W panelu fryzjer może przełączyć się na profil innej osoby, na przykład pod jej nieobecność. Zmienia wtedy jej godziny, urlop, wygląd i cennik oraz dodaje i przekłada wizyty. Odwoływanie wizyt, prywatne notatki i lista klientów są tylko dla danej osoby i administratora.

## Cena dla długich włosów

Gdy klient zaznaczy „Długie”, strona i baza biorą cenę z opisu usługi, na przykład `Krótkie: 120 zł | Długie: 140 zł`. Liczy się tylko wtedy, gdy zgadza się z najwyższą ceną usługi. W innych przypadkach zostają pełne widełki. Przy wdrażaniu wgraj migrację 31 przed stroną.

## Prośby o inną godzinę

Fryzjer może poprosić klienta o przyjście o innej godzinie. Wizyta zmienia się dopiero po zgodzie klienta w linku albo po kliknięciu **Zgoda** w panelu, gdy klient odpowiedział przez telefon. O jedną wizytę można poprosić najwyżej 3 razy.

- Klient z adresem e-mail dostaje wiadomość sam. Do pozostałych fryzjer wysyła gotowego SMS-a ze swojego telefonu.
- Zaproszenia na wolny czas obejmują tylko klientów ze zgodą na zaproszenia.
- Przy wdrażaniu najpierw wgraj funkcję `wyslij-powiadomienia`, potem migrację 25, na końcu stronę.

## Optymalizacja dnia i zaproszenia

Przycisk **Zoptymalizuj godziny tego dnia** w grafiku proponuje dwa układy: wizyty rano i wieczorem z długą przerwą albo wszystkie razem w środku dnia. Każda wizyta zmienia się najwyżej o 2 godziny i dopiero po zgodzie klienta. Rozpoczęty plan pamięta przeglądarka fryzjera.

Lista **Dawno nie byli** pokazuje klientów ze zgodą na zaproszenia, którym minął czas do kolejnej wizyty. SMS wysyła fryzjer ze swojego telefonu, a baza pamięta datę (migracja 27), więc ta sama osoba wraca na listę dopiero po 30 dniach.

## Przypomnienia SMS o wizycie

Lista **Przypomnij o wizycie** w panelu pokazuje potwierdzone wizyty z dzisiaj i z najbliższego dnia, w którym ktoś jest zapisany. Kliknięcie otwiera gotowy SMS w telefonie, na którym jest otwarty panel, a fryzjer wysyła go ze swojego numeru. Nic nie wychodzi samo. Taki sam przycisk jest przy każdej nadchodzącej wizycie na liście wizyt.

Baza zapisuje dzień przypomnienia (migracja 28), więc drugi fryzjer widzi, że SMS już poszedł. Po zmianie godziny wizyty można przypomnieć jeszcze raz.

## Umawianie przez telefon

Klient może w rezerwacji zadzwonić albo poprosić o telefon. Prośba trafia do panelu na listę **Do oddzwonienia**, a fryzjer dostaje e-mail.

- **Umów wizytę** otwiera formularz z danymi klienta. Są w nim też godziny przed otwarciem i po zamknięciu, których klient nie widzi.
- Gdy termin zajmuje ktoś inny, fryzjer może poprosić tę osobę o inną godzinę. Nowy klient czeka wtedy na liście.
- Prośba znika z bazy po umówieniu wizyty albo po kliknięciu **Usuń z listy**.
- Przy wdrażaniu najpierw wgraj funkcję `wyslij-powiadomienia`, potem migrację 26, na końcu stronę.

## Powiadomienia na telefon fryzjera

Fryzjer otwiera panel w Chrome na telefonie, dotyka dzwoneczka i wybiera **Włącz powiadomienia**. Na iPhonie musi najpierw dodać stronę do ekranu głównego. Każde urządzenie włącza się osobno, a po wylogowaniu przestaje dostawać wiadomości.

- Powiadamiamy o nowej rezerwacji, zmianie terminu i odwołaniu przez klienta, prośbie o telefon i odpowiedzi na prośbę o inną godzinę.
- Fryzjer dostaje swoje sprawy, administrator wszystkie. E-maile wychodzą niezależnie od tego.
- W czasie ciszy nic nie dzwoni, a potem przychodzi jedno podsumowanie. Sprawy załatwione w tym czasie są pomijane.
- Baza budzi funkcję `wyslij-push` od razu po nowej sprawie, a co minutę ponawia nieudane wysyłki, najwyżej 5 razy.
- Klucze powiadomień tworzy funkcja przy pierwszym uruchomieniu i trzyma w bazie (`private.push_keys`). Nie usuwaj ich: wszystkie telefony musiałyby włączyć powiadomienia od nowa.
- Przy wdrażaniu wgraj migrację 29, potem funkcję `wyslij-push` i uruchom ją raz, następnie migrację 30, na końcu stronę.

## E-maile

W Supabase, w sekretach funkcji (**Edge Functions > Secrets**), ustaw:

- `RESEND_API_KEY`: klucz z Resend. Nie wpisuj go do żadnego pliku.
- `EMAIL_FROM`: nadawca z domeny potwierdzonej w Resend, na przykład `AMARO <wizyty@twojadomena.pl>`.
- `ADRES_STRONY`: adres aplikacji, na przykład `https://twojadomena.pl`. Bez niego linki prowadzą do wersji próbnej.

Dopóki nie ma klucza, wiadomości nie wychodzą. Starsze niż dzień są pomijane.

## Opinie Google

Funkcja `opinie-google` pobiera z Google ocenę i do 5 opinii. Klucz trzymaj tylko w sekretach funkcji jako `GOOGLE_PLACES_KEY`. W Google Cloud ogranicz go do **Places API (New)** i ustaw dzienny limit zapytań. Ograniczenie „Witryny” tu nie działa, bo pyta serwer, a nie przeglądarka. Funkcję wdrażaj z `verify_jwt = false`. Odpowiada tylko stronie próbnej i adresowi z `ADRES_STRONY`.

## Dane klientów

- Klienci zostają w bazie bezterminowo. Nic nie usuwa ich automatycznie, tak samo mówi polityka prywatności.
- Zgodę na zaproszenia wycofuje się w panelu, w zakładce **Klienci**.
- Gdy klient prosi o usunięcie danych, administrator klika tam **Usuń dane klienta**. Wizyty zostają w historii bez danych osoby.

## Ochrona strony

Nagłówek `Content-Security-Policy` w `netlify.toml` wymienia adresy, z którymi strona może się łączyć. Nowy serwis zewnętrzny trzeba tam dopisać, inaczej przeglądarka go zablokuje. Testy używają tego samego nagłówka.

## Logowanie klientów

Klient może się zapisać bez konta. Przyciski logowania pojawiają się na stronie same, gdy włączysz je w Supabase.

**Próba bez kosztów.** W **Authentication > Sign In / Providers > Phone** włącz dostawcę, wybierz Twilio i w jego trzech polach wpisz cokolwiek. W **Test Phone Numbers and OTPs** wpisz swój numer i kod, na przykład `48600100200=123456`, oraz krótką datę ważności. SMS nie wyjdzie, a kod zadziała. Usuń ten wpis przed publikacją: kto zna numer i kod, ten się zaloguje.

**Prawdziwe SMS-y (SMSAPI).**

1. W sekretach funkcji ustaw `SMSAPI_TOKEN` i `SMSAPI_NADAWCA` (zatwierdzone pole nadawcy).
2. W **Authentication > Hooks** dodaj **Send SMS hook** typu HTTPS z adresem `https://iiyqnonogdvhrkujvogx.supabase.co/functions/v1/wyslij-kod`. Wygenerowany sekret wpisz w sekretach funkcji jako `SEND_SMS_HOOK_SECRET`.
3. Sprawdź, że **Enable phone confirmations** jest włączone. Bez tego każdy mógłby wpisać cudzy numer i zobaczyć cudze wizyty.

Baza wpuszcza najwyżej 5 kodów na numer i 100 kodów na dobę w całym salonie (`claim_sms_code`).

**Konto Google.** W Google Cloud utwórz klienta OAuth typu **Web application** z adresem zwrotnym `https://iiyqnonogdvhrkujvogx.supabase.co/auth/v1/callback`. Identyfikator i sekret wklej w **Providers > Google**. Włącz też **Allow manual linking**, a w **URL Configuration** dopisz adres strony do **Redirect URLs**.

## Publikacja

`npm run build` składa stronę w katalogu `dist/`. Netlify robi to samo po każdej zmianie.

- **Wersja próbna** powstaje domyślnie. Ma zakaz indeksowania, więc Google jej nie pokaże.
- **Prawdziwa strona** powstaje, gdy w Netlify ustawisz zmienną `ADRES_STRONY`, na przykład `https://amarosalon.pl`. Dopóki w `strona/salon.mjs` są przykładowe dane firmy, budowanie się zatrzyma.

Ceny, godziny i telefony zmienia się w panelu fryzjera. Podstrony pobierają je z bazy przy każdym otwarciu. Nie zmieniaj znaczników `BUDOWANIE` w `index.html`: w te miejsca trafiają style i dane dla Google.

Przed zastąpieniem obecnej strony amarosalon.pl:

1. Wpisz prawdziwe dane firmy w `strona/salon.mjs` i usuń je z listy `przyklady`.
2. Zmień w wizytówce Google adres strony, jeśli będzie inny.
3. Po publikacji dodaj stronę w [Google Search Console](https://search.google.com/search-console) i zgłoś `sitemap.xml`.

Adresy `/cennik/`, `/galeria/`, `/pielegnacja/`, `/kontakt/` i `/polityka-prywatnosci/` są takie same jak na starej stronie. Pozostałe przekierowuje plik `_redirects`, który tworzy `zbuduj.mjs`.

## Testy

Potrzebny jest PostgreSQL i Playwright. Wygodę (menu, przycisk Wstecz, klawiatura, kontrast) sprawdza `testy/wygoda.test.js`. `npm install`, potem `npm test`. Testy sprawdzają zbudowaną stronę z `dist/`. Zmienna `BAZA_TESTOWA` ustawia nazwę bazy, więc pliki testów można uruchomić równolegle.
