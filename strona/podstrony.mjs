// Treść podstron. Każda ma własny tytuł i opis, bo to je pokazuje Google w wynikach.
// Ceny wstawia cennik(...) z bazy: nie wpisuj kwot w tekst.
import { SALON, ZDJECIA } from './salon.mjs';
import { cennikGrupy, godzinyHtml, telefonyHtml, GRUPY, esc } from './cennik.mjs';

const cennik = (dane, g) => `<div class="space-y-3" data-cennik="${g}">${cennikGrupy(dane, g)}</div>`;
const sekcja = (tytul, tresc) => `<section class="space-y-3"><h2 class="font-brand text-xl sm:text-2xl font-bold">${tytul}</h2>${tresc}</section>`;
const akapity = (...a) => a.map(x => `<p class="leading-relaxed">${x}</p>`).join('');
const pytania = lista => sekcja('Częste pytania', `<div class="space-y-3">${lista.map(([p, o]) => `<div class="t-card border rounded-2xl p-4 space-y-1"><h3 class="font-bold">${p}</h3><p class="t-muted leading-relaxed">${o}</p></div>`).join('')}</div>`);
const link = (adres, tekst) => `<a class="text-accent font-semibold underline" href="${adres}">${tekst}</a>`;
// Przykładowe dane są na stronie wyraźnie oznaczone.
const pole = nazwa => SALON.przyklady.includes(nazwa) ? `<mark>[PRZYKŁAD, do zmiany: ${esc(SALON[nazwa])}]</mark>` : esc(SALON[nazwa]);
export const zdjecia = lista => `<div class="grid grid-cols-2 sm:grid-cols-3 gap-3">${lista.map(([plik, opis, w, h]) => `<figure class="space-y-1.5"><img src="/zasoby/foto/${plik}.webp" alt="${esc(opis)}" width="${w}" height="${h}" loading="lazy" class="w-full object-cover rounded-2xl border" style="aspect-ratio: 3/4;"><figcaption class="text-xs t-muted">${esc(opis)}</figcaption></figure>`).join('')}</div>`;

const DLUGOSC = ['Od czego zależy cena?', 'Od długości włosów: krótkie, średnie albo długie. Widełki przy usłudze pokazują najniższą i najwyższą cenę. Przy zapisie zaznacz długie lub gęste włosy, a salon zarezerwuje więcej czasu.'];

export const PODSTRONY = [
  {
    adres: '/cennik/', menu: 'Cennik', grupy: Object.keys(GRUPY),
    tytul: 'Cennik fryzjera w Lublinie | Salon AMARO',
    opis: 'Ceny strzyżenia damskiego i męskiego, brody, koloryzacji, sombre, pasemek i keratyny w salonie AMARO w Lublinie. Wybierz usługę i od razu zarezerwuj termin.',
    h1: 'Cennik salonu fryzjerskiego AMARO',
    wstep: 'Przy każdej usłudze widzisz cenę i czas wizyty. Widełki zależą od długości włosów. Kliknij „Wybierz termin”, żeby zobaczyć wolne godziny.',
    tresc: d => Object.entries(GRUPY).map(([g, t]) => sekcja(t, cennik(d, g))).join(''),
  },
  {
    adres: '/strzyzenie-damskie/', menu: 'Strzyżenie damskie', grupy: ['damskie'],
    tytul: 'Strzyżenie damskie Lublin, modelowanie | AMARO',
    opis: 'Strzyżenie damskie, modelowanie, fale i loki w salonie AMARO przy Kryształowej 28a w Lublinie. Sprawdź ceny dla krótkich, średnich i długich włosów.',
    h1: 'Strzyżenie damskie w Lublinie',
    wstep: 'Damskimi fryzurami zajmuje się Agata Płonkowska. Fryzurę dobiera do Twojego stylu życia, pielęgnacji i tego, jak włosy układają się same z siebie.',
    tresc: d => sekcja('Ceny strzyżenia i stylizacji', cennik(d, 'damskie'))
      + sekcja('Jak wygląda dobór fryzury', akapity(
        'Zanim Agata sięgnie po nożyczki, pyta o to, co lubisz w swoich włosach, a co przeszkadza Ci na co dzień. Ważne jest też, ile czasu chcesz rano poświęcać na układanie.',
        'Możesz przynieść zdjęcie fryzury, która Ci się podoba. Łatwiej wtedy ustalić długość i kształt, zanim zacznie się strzyżenie.'))
      + sekcja('Fale, loki i modelowanie', akapity(
        `Stylizację możesz zarezerwować osobno, na przykład przed weselem albo sesją zdjęciową. Jeśli planujesz także zmianę koloru, zajrzyj na stronę ${link('/koloryzacja/', 'koloryzacji')}: w cenniku jest osobne strzyżenie wykonywane przy koloryzacji.`))
      + pytania([DLUGOSC, ['Czy mogę mieć wizytę bez rozmów?', 'Tak. W formularzu rezerwacji zaznacz „Cicha wizyta”.']]),
  },
  {
    adres: '/strzyzenie-meskie/', menu: 'Strzyżenie męskie', grupy: ['meskie'],
    tytul: 'Barber Lublin: strzyżenie męskie i broda | AMARO',
    opis: 'Barber w Lublinie, ul. Kryształowa 28a. Strzyżenie męskie, fade, broda, combo i strzyżenie chłopców u Arka. Zobacz ceny i zarezerwuj wolny termin online.',
    h1: 'Barber w Lublinie: strzyżenie męskie i broda',
    wstep: 'Męskim fotelem w AMARO zajmuje się Arek, stylista męski i barber. Strzyże klasycznie i na fade, konturuje brodę i przyjmuje też chłopców.',
    tresc: d => sekcja('Ceny u barbera', cennik(d, 'meskie'))
      + sekcja('Strzyżenie, broda czy combo?', akapity(
        '<strong>Strzyżenie męskie</strong> to cięcie i stylizacja włosów, od klasycznych fryzur po fade, czyli płynne przejście od bardzo krótkich boków do dłuższej góry.',
        '<strong>Strzyżenie brody</strong> obejmuje skrócenie, konturowanie i pielęgnację zarostu.',
        '<strong>Combo</strong> łączy obie usługi podczas jednej wizyty, więc rezerwujesz tylko jeden termin.'))
      + sekcja('Strzyżenie dziecięce', akapity('Dla chłopców jest osobna, krótsza wizyta. Zarezerwuj ją jako „Strzyżenie dziecięce”, a imię dziecka wpisz w uwagach.'))
      + pytania([
        ['Czy muszę dzwonić, żeby się umówić?', 'Nie. Wolne godziny widać w kalendarzu na stronie, także wieczorem i w weekend. Zadzwonić też oczywiście możesz.'],
        ['Jak odwołać wizytę?', 'Otwórz „Wizyty” na stronie głównej na tym samym urządzeniu, na którym był zapis, i wybierz „Odwołaj”. Możesz też zadzwonić do salonu.'],
      ]),
  },
  {
    adres: '/koloryzacja/', menu: 'Koloryzacja', grupy: ['koloryzacja'],
    tytul: 'Koloryzacja włosów Lublin: sombre, pasemka | AMARO',
    opis: 'Koloryzacja włosów w Lublinie: jednolita, sombre, pasemka, dekoloryzacja i tonowanie na produktach Farmagan, Pure i Juuce. Zobacz ceny i wolne terminy.',
    h1: 'Koloryzacja włosów w Lublinie',
    wstep: 'Koloryzacje wykonuje Agata Płonkowska. Pracuje na produktach włoskiej marki Farmagan oraz australijskich Pure i Juuce.',
    tresc: d => sekcja('Ceny koloryzacji', cennik(d, 'koloryzacja'))
      + sekcja('Przykłady z salonu', `${zdjecia([ZDJECIA[0], ZDJECIA[4], ZDJECIA[1]])}<p>${link('/galeria/', 'Zobacz całą galerię')}</p>`)
      + sekcja('Którą koloryzację wybrać?', `<dl class="space-y-3">${[
        ['Koloryzacja jednolita', 'Jeden kolor na całej długości. Dobra, gdy chcesz odświeżyć odcień albo pokryć odrosty i siwe włosy.'],
        ['Duo-color i trio-color', 'Dwa lub trzy odcienie w jednej fryzurze. Kolor wygląda na głębszy, a włosy na pełniejsze.'],
        ['Sombre', 'Łagodne, stopniowe rozjaśnienie ku końcom, bez ostrej granicy. Odrost jest mniej widoczny niż przy jednolitym kolorze.'],
        ['Pasemka', 'Rozjaśnione pojedyncze pasma. Im jest ich więcej, tym jaśniejszy efekt całej fryzury.'],
        ['Dekoloryzacja', 'Usunięcie wcześniejszego koloru z włosów, zwykle przed przejściem na inny odcień.'],
        ['Tonowanie', 'Delikatna korekta odcienia i połysk, często po rozjaśnianiu.'],
      ].map(([a, b]) => `<div class="t-card border rounded-2xl p-4"><dt class="font-bold">${a}</dt><dd class="t-muted leading-relaxed mt-1">${b}</dd></div>`).join('')}</dl>`)
      + pytania([DLUGOSC,
        ['Nie wiem, co wybrać. Co zrobić?', 'Zadzwoń do Agaty przed zapisem i opowiedz, jaki kolor masz teraz i co było robione z włosami wcześniej. To od tego zależy, ile potrwa zmiana.'],
        ['Jak zadbać o włosy po rozjaśnianiu?', `Zobacz ${link('/pielegnacja/', 'zabiegi pielęgnacyjne')}. Fusion Complex powstał z myślą o włosach osłabionych rozjaśnianiem.`]]),
  },
  {
    adres: '/pielegnacja/', menu: 'Pielęgnacja', grupy: ['pielegnacja'],
    tytul: 'Keratyna i pielęgnacja włosów Lublin | AMARO',
    opis: 'Keratyna kaszmirowa, Fusion Complex, S.O.S. i oczyszczanie skóry głowy w salonie AMARO w Lublinie. Sprawdź, dla jakich włosów jest każdy zabieg i ile kosztuje.',
    h1: 'Zabiegi pielęgnacyjne na włosy',
    wstep: 'Cztery zabiegi dla włosów suchych, puszących się, osłabionych rozjaśnianiem oraz dla skóry głowy, która potrzebuje oczyszczenia.',
    tresc: d => sekcja('Ceny zabiegów', cennik(d, 'pielegnacja'))
      + sekcja('Keratyna kaszmirowa Bioactive Naturalis', akapity('Kuracja, której skład w około 95% opiera się na naturalnych składnikach. Jest dla włosów zniszczonych i elektryzujących się. Wygładza je, dodaje objętości i ułatwia układanie.'))
      + sekcja('Fusion Complex', akapity('Linia do włosów osłabionych częstym rozjaśnianiem, pasemkami i balejażem. Zawiera organiczne olejki z imbiru, rozmarynu i acai. Zmiękcza włosy, ogranicza puszenie i podkreśla połysk koloru.'))
      + sekcja('S.O.S. z ultradźwiękami i podczerwienią', akapity('Kuracja Pure z keratyną, glinką lawową z Maroka i australijskimi wyciągami roślinnymi. Fryzjerka używa przy niej urządzenia z ultradźwiękami i światłem podczerwonym. Dla włosów, które potrzebują nawilżenia i wygładzenia.'))
      + sekcja('Clean-up + Action', akapity('Oczyszczanie skóry głowy połączone z masażem i ampułką z witaminami i olejkami roślinnymi. To zabieg kosmetyczny. Jeśli włosy nagle wypadają albo skóra głowy choruje, zacznij od wizyty u dermatologa.'))
      + pytania([['Czy pielęgnację można połączyć z koloryzacją?', `Zapytaj o to Agatę przed zapisem, bo trzeba zarezerwować więcej czasu. Rodzaje koloryzacji opisujemy na stronie ${link('/koloryzacja/', 'koloryzacja włosów')}.`]]),
  },
  {
    adres: '/galeria/', menu: 'Galeria', grupy: [],
    tytul: 'Galeria fryzur i koloryzacji | AMARO Lublin',
    opis: 'Zdjęcia fryzur z salonu AMARO w Lublinie: blond, burgund, refleksy, fale i bob. Zobacz prace i zarezerwuj termin online.',
    h1: 'Galeria fryzur',
    wstep: 'Koloryzacje, cięcia i stylizacje wykonane w naszym salonie.',
    tresc: () => zdjecia(ZDJECIA) + `<p>Podoba Ci się któryś kolor? Sprawdź ${link('/koloryzacja/', 'rodzaje i ceny koloryzacji')}.</p>`,
  },
  {
    adres: '/kontakt/', menu: 'Kontakt', grupy: [],
    tytul: 'Kontakt, godziny i dojazd | Fryzjer AMARO Lublin',
    opis: 'Salon fryzjerski AMARO, ul. Kryształowa 28a, 20-582 Lublin. Telefony do Arka i Agaty, godziny otwarcia, bezpłatny parking i dojazd z mapą.',
    h1: 'Kontakt i dojazd',
    wstep: 'Salon jest na lubelskich Czubach, przy ul. Kryształowej 28a. Przy salonie jest bezpłatny parking.',
    tresc: d => `<div class="grid gap-6 md:grid-cols-2">
        ${sekcja('Adres', `<address class="not-italic leading-relaxed">Salon fryzjerski AMARO<br>${SALON.ulica}<br>${SALON.kod} ${SALON.miasto}</address><p><a class="btn-accent touch-scale inline-block px-4 py-2 rounded-xl font-bold text-sm" href="${SALON.dojazd}" target="_blank" rel="noopener">Prowadź do salonu</a></p>`)}
        ${sekcja('Telefon', `<div class="space-y-2 text-sm" data-telefony>${telefonyHtml(d)}</div>`)}
      </div>`
      + sekcja('Godziny otwarcia', `<ul class="space-y-1.5" data-godziny>${godzinyHtml(d)}</ul><p class="t-muted text-sm">W święta i podczas urlopów godziny mogą być inne. Aktualne wolne terminy pokazuje ${link('/#uslugi', 'kalendarz zapisów')}.</p>`)
      + `<img src="/zasoby/foto/salon-amaro-lublin-krysztalowa.webp" alt="Wejście do salonu AMARO przy ul. Kryształowej 28a w Lublinie" width="641" height="428" loading="lazy" class="w-full rounded-2xl border">`
      + sekcja('Mapa', `<iframe title="Mapa dojazdu do salonu AMARO" class="w-full h-80 rounded-2xl border" loading="lazy" allowfullscreen src="${esc(SALON.mapaOsadzona)}"></iframe>`),
  },
  {
    adres: '/polityka-prywatnosci/', menu: null, grupy: [],
    tytul: 'Polityka prywatności | AMARO Salon & Barber',
    opis: 'Jakie dane zbiera salon AMARO przy rezerwacji wizyty, po co, komu je powierza i jak możesz je poprawić albo usunąć.',
    h1: 'Polityka prywatności',
    wstep: 'Zbieramy tylko te dane, których potrzebujemy do umówienia wizyty.',
    tresc: () => sekcja('Kto odpowiada za Twoje dane', akapity(`Administratorem danych jest ${pole('administrator')}. W sprawie danych napisz na ${pole('emailKontaktowy')} albo skontaktuj się z salonem: ${SALON.ulica}, ${SALON.kod} ${SALON.miasto}.`))
      + sekcja('Jakie dane zbieramy i po co', akapity(
        'Przy rezerwacji podajesz imię i nazwisko oraz numer telefonu. Możesz też podać adres e-mail i uwagi dla fryzjera. Zapisujemy również wybraną usługę, termin i historię wizyt. Jeśli zaznaczysz pory dnia, które Ci pasują, fryzjer zobaczy je przy Twoich wizytach. Gdy ich nie zaznaczysz, aplikacja podpowie mu zwykłą porę Twoich dotychczasowych wizyt. Fryzjer może dodać do wizyty notatkę, na przykład o użytym odcieniu.',
        'Gdy prosisz o telefon, zapisujemy Twoje imię i nazwisko, numer, wybraną usługę, pasujące pory i wiadomość. Usuwamy prośbę, gdy salon umówi wizytę albo zakończy sprawę. Dane potrzebne do wizyty zostają wtedy przy niej.',
        'Używamy tych danych, żeby umówić i przeprowadzić wizytę oraz powiadomić Cię o niej (art. 6 ust. 1 lit. b RODO). Bez imienia i telefonu nie przyjmiemy rezerwacji online.',
        'Konto nie jest potrzebne. Jeśli zalogujesz się numerem telefonu, wyślemy na niego kod SMS i zapiszemy potwierdzony numer. Jeśli połączysz konto Google, otrzymamy z niego Twoje imię i nazwisko, adres e-mail i zdjęcie profilowe. Służy to tylko do logowania i pokazania Twoich wizyt.',
        'Przed wizytą fryzjer może przypomnieć Ci o niej SMS-em ze swojego telefonu. Zapisujemy wtedy dzień wysłania przypomnienia.',
        'Zaproszenia na kolejne wizyty wysyłamy tylko za Twoją osobną zgodą (art. 6 ust. 1 lit. a RODO). Możesz ją w każdej chwili wycofać, kontaktując się z salonem. Zapisujemy datę ostatniego zaproszenia, żeby nie pisać zbyt często.',
        'Dane możemy też przechowywać, żeby bronić się przed roszczeniami i chronić zapisy przed nadużyciami (art. 6 ust. 1 lit. f RODO). Zapisy podlegają limitom liczonym między innymi na podstawie adresu IP.'))
      + sekcja('Komu powierzamy dane', `<ul class="list-disc pl-5 space-y-1.5"><li>Supabase: baza wizyt, serwery we Frankfurcie w Niemczech,</li><li>Netlify: utrzymanie strony,</li><li>Resend: wysyłka e-maili o wizytach,</li><li>SMSAPI: wysyłka kodów logowania, jeśli logujesz się numerem telefonu,</li><li>Google: logowanie, jeśli wybierzesz konto Google.</li></ul>${akapity('Część tych firm ma siedzibę w USA. Danych nie sprzedajemy i nie używamy ich do reklam.')}`)
      + sekcja('Treści z innych serwisów', akapity('Mapa i opinie pochodzą z Google, a część zdjęć może być wczytywana z zewnętrznych serwerów. Gdy je oglądasz, te serwisy otrzymują Twój adres IP. Obowiązuje wtedy ich własna polityka prywatności.'))
      + sekcja('Co zapisujemy w Twojej przeglądarce', akapity('Po rezerwacji przeglądarka zapamiętuje Twoje imię, telefon, e-mail, wybrane pory dnia i identyfikatory wizyt, żeby można było zobaczyć lub odwołać wizytę bez zakładania konta. Po zalogowaniu zapisuje też informację o sesji. Usuniesz te dane, czyszcząc dane tej strony w ustawieniach przeglądarki. Sami nie używamy ciasteczek reklamowych ani statystyk.'))
      + sekcja('Jak długo przechowujemy dane', akapity('Dane z rezerwacji przechowujemy bezterminowo, żeby pamiętać historię Twoich wizyt, do czasu, gdy poprosisz o ich usunięcie. Możesz to zrobić w każdej chwili, kontaktując się z salonem. Dane używane na podstawie zgody przechowujemy do jej wycofania.'))
      + sekcja('Twoje prawa', akapity('Możesz poprosić o dostęp do swoich danych, ich poprawienie, usunięcie, przeniesienie lub ograniczenie użycia, a także zgłosić sprzeciw. Jeśli uważasz, że naruszamy przepisy, możesz złożyć skargę do Prezesa Urzędu Ochrony Danych Osobowych.')),
  },
];
