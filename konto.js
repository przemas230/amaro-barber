// Konto klienta: logowanie numerem telefonu (kod SMS) i opcjonalnie kontem Google oraz zmiana terminu wizyty.
// Przyciski pojawiają się same, gdy dany sposób logowania jest włączony w Supabase.
let kontoKlienta = null;                       // { telefon, google } po zalogowaniu
let logowanie = { telefon: false, google: false };
let trybKodu = 'logowanie', numerKodu = '', licznikKodu = null, zmienianaWizyta = null, nowyTermin = '';
const PO_GOOGLE = 'amaro_po_google';

// Powrót z Google. Błąd zapamiętujemy, zanim adres zostanie wyczyszczony.
const bladZAdresu = new URLSearchParams(location.hash.slice(1)).get('error_code') || new URLSearchParams(location.search).get('error_code') || new URLSearchParams(location.search).get('error');
if(bladZAdresu) history.replaceState(null, '', location.pathname);
let wrociloZGoogle = false;
try { wrociloZGoogle = !!sessionStorage.getItem(PO_GOOGLE); sessionStorage.removeItem(PO_GOOGLE); } catch { /* tryb prywatny */ }

function opiszKonto(user){
    const google = (user.identities || []).find(i => i.provider === 'google');
    return { telefon: user.phone && user.phone_confirmed_at ? telefonTekst('+' + user.phone) : '', google: google?.identity_data?.email || (google ? 'połączone' : ''), imie: google?.identity_data?.full_name || '' };
}
async function wczytajSposobyLogowania(){
    try {
        const o = await fetch(`${BAZA_URL}/auth/v1/settings`, { headers: { apikey: BAZA_KLUCZ } });
        const { external = {} } = o.ok ? await o.json() : {};
        logowanie = { telefon: !!external.phone, google: !!external.google };
    } catch { /* bez logowania strona działa dalej */ }
    renderKonto();
}
function uzupelnijZKonta(){
    if(!kontoKlienta) return;
    const tel = document.getElementById('client-phone'), imie = document.getElementById('client-name'), email = document.getElementById('client-email');
    if(kontoKlienta.telefon){ tel.value = kontoKlienta.telefon; maskPhoneInput(tel); }
    if(!imie.value) imie.value = kontoKlienta.imie;
    if(!email.value && kontoKlienta.google.includes('@')) email.value = kontoKlienta.google;
}
function renderKonto(){
    const el = document.getElementById('konto-klienta');
    const guzik = (akcja, tekst, glowny) => `<button type="button" onclick="${akcja}" class="touch-scale min-h-[44px] px-3 rounded-xl font-bold text-sm ${glowny ? 'btn-accent' : 't-card border'}">${tekst}</button>`;
    let html = '';
    if(kontoPersonelu) html = '';
    else if(kontoKlienta) html = `<p class="text-sm">Zalogowano: <strong>${escHtml(kontoKlienta.telefon || kontoKlienta.google)}</strong></p>
        <div class="flex flex-wrap gap-2">${!kontoKlienta.telefon && logowanie.telefon ? guzik("otworzLogowanie('dodaj')", 'Dodaj numer telefonu', true) : ''}
        ${!kontoKlienta.google && logowanie.google ? guzik('polaczGoogle()', 'Połącz konto Google') : ''}${guzik('wylogujKlienta()', 'Wyloguj')}</div>
        ${kontoKlienta.telefon ? '' : '<p class="text-xs t-muted">Po dodaniu numeru zobaczysz też wizyty umówione w salonie i przez telefon.</p>'}`;
    else if(logowanie.telefon || logowanie.google) html = `<p class="text-sm">Zaloguj się, żeby widzieć swoje wizyty na każdym urządzeniu.</p>
        <div class="flex flex-wrap gap-2">${logowanie.telefon ? guzik("otworzLogowanie('logowanie')", 'Numerem telefonu', true) : ''}${logowanie.google ? guzik('zalogujGoogle()', 'Kontem Google') : ''}</div>`;
    pokazHtml('konto-klienta', html);
    el.classList.toggle('hidden', !html);
}

// ===== KOD SMS =====
function otworzLogowanie(tryb){
    trybKodu = tryb;
    closeModal('my-bookings-drawer');
    document.getElementById('konto-tytul').textContent = tryb === 'dodaj' ? 'Dodaj numer telefonu' : 'Zaloguj się numerem';
    document.getElementById('konto-telefon').value = telefonTekst(localStorage.getItem('amaro_client_phone') || '');
    document.getElementById('konto-kod').value = '';
    krokKodu(false); bladKonta('');
    openModal('konto-modal');
}
function krokKodu(kodWyslany){
    document.getElementById('konto-krok-telefon').classList.toggle('hidden', kodWyslany);
    document.getElementById('konto-krok-kod').classList.toggle('hidden', !kodWyslany);
    document.getElementById(kodWyslany ? 'konto-kod' : 'konto-telefon').focus();
}
function bladKonta(tekst){ const e = document.getElementById('konto-blad'); e.textContent = tekst; e.classList.toggle('hidden', !tekst); }
function opisBledu(e){
    if(e.code === 'phone_exists') return 'Ten numer ma już swoje konto. Wyloguj się, zaloguj tym numerem i dopiero wtedy połącz konto Google.';
    if(e.code === 'otp_expired' || e.code === 'invalid_credentials') return 'Kod jest błędny albo stracił ważność. Sprawdź go lub wyślij nowy.';
    if(e.status === 429) return 'Za dużo prób. Odczekaj chwilę i spróbuj ponownie.';
    if(!e.status) return BRAK_POLACZENIA;
    return 'Nie udało się wysłać kodu. Spróbuj ponownie albo umów wizytę bez logowania.';
}
async function naCzasPracy(id, akcja){
    const p = document.getElementById(id);
    if(p.disabled) return;
    p.disabled = true; bladKonta('');
    try { await akcja(); } catch(e){ bladKonta(opisBledu(e)); } finally { p.disabled = false; }
}
function wyslijKod(){
    const cyfry = document.getElementById('konto-telefon').value.replace(/\D/g, '');
    if(!/^[4-8]\d{8}$/.test(cyfry)) return bladKonta('Podaj 9-cyfrowy numer telefonu komórkowego.');
    return naCzasPracy('konto-wyslij', async () => {
        numerKodu = '+48' + cyfry;
        const { error } = trybKodu === 'dodaj' ? await baza.auth.updateUser({ phone: numerKodu }) : await baza.auth.signInWithOtp({ phone: numerKodu });
        if(error) throw error;
        document.getElementById('konto-numer').textContent = telefonTekst(numerKodu);
        krokKodu(true); odliczajKod(60);
    });
}
function odliczajKod(s){
    clearInterval(licznikKodu);
    const p = document.getElementById('konto-ponow'), pokaz = () => { p.disabled = s > 0; p.textContent = s > 0 ? `Wyślij ponownie za ${s} s` : 'Wyślij kod ponownie'; };
    pokaz(); licznikKodu = setInterval(() => { s--; pokaz(); if(s <= 0) clearInterval(licznikKodu); }, 1000);
}
function potwierdzKod(){
    const token = document.getElementById('konto-kod').value.replace(/\D/g, '');
    if(token.length !== 6) return bladKonta('Wpisz 6 cyfr z SMS-a.');
    return naCzasPracy('konto-potwierdz', async () => {
        const { error } = await baza.auth.verifyOtp({ phone: numerKodu, token, type: trybKodu === 'dodaj' ? 'phone_change' : 'sms' });
        if(error) throw error;
        closeModal('konto-modal');
        await poZalogowaniu('Zalogowano. Twoje wizyty są na liście.');
    });
}
async function poZalogowaniu(komunikat){
    try { await wczytajKontoPersonelu(); await odswiezDane(); } catch(e){ return showToast(e.message, true); }
    if(kontoPersonelu){ applyTheme(currentAdminUser.id); openAdminDashboard(); return; }
    uzupelnijZKonta();
    if(!otwarte('my-bookings-drawer')) toggleMyBookings();
    if(komunikat) showToast(komunikat);
}
async function wylogujKlienta(){
    await baza.auth.signOut({ scope: 'local' });
    kontoKlienta = null; bookings = [];
    ['amaro_client_name','amaro_client_phone','amaro_client_email'].forEach(k => localStorage.removeItem(k));
    ['client-name','client-phone','client-email'].forEach(id => { document.getElementById(id).value = ''; });
    await odswiezDane().catch(() => {});
    renderMyBookings();
    showToast('Wylogowano.');
}

// ===== GOOGLE =====
async function przezGoogle(polacz){
    if(!baza) return showToast(BRAK_POLACZENIA, true);
    const opcje = { provider: 'google', options: { redirectTo: location.origin + location.pathname, queryParams: { prompt: 'select_account' } } };
    try { sessionStorage.setItem(PO_GOOGLE, '1'); } catch { /* tryb prywatny */ }
    const { error } = polacz ? await baza.auth.linkIdentity(opcje) : await baza.auth.signInWithOAuth(opcje);
    if(error) showToast('Nie udało się otworzyć logowania Google. Spróbuj ponownie.', true);
}
const zalogujGoogle = () => przezGoogle(false), polaczGoogle = () => przezGoogle(true);
function dokonczGoogle(){
    if(bladZAdresu) return showToast(bladZAdresu === 'identity_already_exists' ? 'To konto Google jest już połączone z innym numerem.' : 'Logowanie Google zostało przerwane.', true);
    if(!wrociloZGoogle) return;
    if(kontoPersonelu) openAdminDashboard();
    else if(kontoKlienta){ uzupelnijZKonta(); if(!otwarte('my-bookings-drawer')) toggleMyBookings(); showToast('Połączono z kontem Google.'); }
}

// ===== ZMIANA TERMINU PRZEZ KLIENTA =====
function zmienTermin(id){
    const b = bookings.find(x => x.id === id);
    if(!b) return;
    zmienianaWizyta = b; nowyTermin = '';
    const max = dzisWSalonie(); max.setDate(max.getDate() + bookingHorizonDays);
    const data = document.getElementById('zmiana-data');
    data.min = czasSalonu().data; data.max = toIsoDate(max); data.value = b.date;
    document.getElementById('zmiana-opis').textContent = `${b.serviceName}, ${b.staffName}. Teraz: ${dataTekst(b.date)}, ${b.time}.`;
    renderZmiana(); openModal('zmiana-modal');
}
function wolneDoZmiany(data){ const b = zmienianaWizyta; return getAvailableSlotsForService(b.staffId, data, b.durationMin, false, b.id).filter(t => data !== b.date || t !== b.time); }
function najblizszyDoZmiany(){
    const pole = document.getElementById('zmiana-data');
    for(let i = 1, d = new Date(pole.value + 'T12:00:00'); i <= bookingHorizonDays; i++){
        d.setDate(d.getDate() + 1);
        if(wolneDoZmiany(toIsoDate(d)).length){ pole.value = toIsoDate(d); nowyTermin = ''; return renderZmiana(); }
    }
    showToast('Nie ma już wolnych dni. Zadzwoń do salonu.', true);
}
function renderZmiana(){
    const data = document.getElementById('zmiana-data').value, wolne = data ? wolneDoZmiany(data) : [];
    if(!wolne.includes(nowyTermin)) nowyTermin = '';
    pokazHtml('zmiana-godziny', wolne.length ? `<div class="grid grid-cols-4 gap-1.5">${wolne.map(t => `<button type="button" data-f="z-${t}" aria-pressed="${t === nowyTermin}" onclick="nowyTermin='${t}';renderZmiana()" class="touch-scale min-h-[44px] rounded-xl border text-sm font-bold ${t === nowyTermin ? 'btn-accent' : 't-card'}">${t}</button>`).join('')}</div>`
        : `<p class="text-sm mb-2">Tego dnia nie ma wolnych godzin.</p><button type="button" onclick="najblizszyDoZmiany()" class="touch-scale min-h-[44px] px-4 rounded-xl border t-card font-bold text-sm">Pokaż następny wolny dzień</button>`);
    document.getElementById('zmiana-zapisz').disabled = !nowyTermin;
}
function zapiszZmiane(){
    const b = zmienianaWizyta, data = document.getElementById('zmiana-data').value;
    if(!nowyTermin) return;
    return zapisz(`wizyta-${b.id}`, async () => {
        await bazaRpc('move_my_booking', { p_token: b.token, p_date: data, p_time: nowyTermin });
        closeModal('zmiana-modal');
    }, 'Zmieniono termin. Salon musi go jeszcze potwierdzić.');
}
