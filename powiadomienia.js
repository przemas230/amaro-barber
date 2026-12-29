// Powiadomienia fryzjera: dzwoneczek w panelu, włączanie na urządzeniu, cisza i otwieranie sprawy z powiadomienia.
// Korzysta ze zmiennych i funkcji z index.html, grafik.js oraz telefon.js. Samo powiadomienie pokazuje powiadomienia-sw.js.
const BRAK_SPRAW = { events: [], settings: null, key: null };
let sprawy = BRAK_SPRAW;            // z bazy, tylko dla personelu
let subskrypcja = null, sprawdzoneUrzadzenie = '', czekaSprawa = '';
const WLACZONE_DLA = 'amaro_powiadomienia_dla', BEZ_ZACHETY = 'amaro_bez_zachety_powiadomien';
const RODZAJE_SPRAW = { received: ['Nowa rezerwacja', 'fa-calendar-plus'], changed: ['Klient zmienił termin', 'fa-calendar-day'], cancelled: ['Odwołana wizyta', 'fa-calendar-xmark'],
    request_yes: ['Zgoda na nową godzinę', 'fa-circle-check'], request_no: ['Klient zostaje przy swojej godzinie', 'fa-clock'], callback: ['Prośba o telefon', 'fa-phone'] };
const pamietaj = (klucz, wartosc) => { try { if(wartosc === undefined) return localStorage.getItem(klucz); wartosc === null ? localStorage.removeItem(klucz) : localStorage.setItem(klucz, wartosc); } catch { /* tryb prywatny */ } return null; };

// Adres z powiadomienia: #sprawa=identyfikator albo #sprawa=lista.
function sprawaZAdresu(){
    const m = location.hash.match(/^#sprawa=([0-9a-f-]{36}|lista)$/i);
    if(m) history.replaceState(history.state, '', location.pathname);
    return m ? m[1] : '';
}
// Brak listy nie może zatrzymać reszty panelu.
const pobierzSprawy = () => bazaRpc('staff_alerts').catch(() => sprawy);

// ===== DZWONECZEK =====
const noweSprawy = () => sprawy.events.filter(e => e.open);
function renderDzwoneczek(){
    const n = noweSprawy().length, znak = document.getElementById('dzwoneczek-ile');
    znak.textContent = n > 99 ? '99+' : n; znak.classList.toggle('hidden', !n);
    document.getElementById('dzwoneczek').setAttribute('aria-label', n ? `Powiadomienia, nowe: ${n}` : 'Powiadomienia');
    renderZacheta();
    if(otwarte('powiadomienia-modal')) renderSprawy();
}
function renderSprawy(){
    const wiersz = e => { const [tytul, ikona] = RODZAJE_SPRAW[e.kind];
        return `<button type="button" data-f="sprawa-${e.id}" onclick="wybierzSprawe('${e.id}')" class="touch-scale w-full text-left rounded-xl border p-3 flex gap-3 ${e.open ? 'bg-accent-soft border-accent' : 't-card'}">
            <i class="fa-solid ${ikona} text-accent mt-0.5 w-4 text-center" aria-hidden="true"></i>
            <span class="min-w-0 flex-1 text-xs"><span class="block text-sm ${e.open ? 'font-bold' : 'font-semibold'}">${tytul}: ${escHtml(e.clientName)}</span>
            <span class="block">${e.date ? `${dataTekst(e.date)}, ${e.time}` : escHtml(telefonTekst(e.clientPhone))} · ${escHtml(e.serviceName)}${e.staffId !== kontoPersonelu?.staffId ? ` · ${escHtml(e.staffName)}` : ''}</span>
            <span class="block t-muted">${kiedyTekst(e.created)}</span></span>${e.open ? '<span class="text-[12px] font-bold text-accent shrink-0">Nowe</span>' : ''}</button>`; };
    pokazHtml('powiadomienia-lista', sprawy.events.length ? `${noweSprawy().length > 1 ? `<button type="button" onclick="przeczytaneWszystkie()" class="touch-scale min-h-[40px] px-3 rounded-lg t-sub border text-xs font-bold">Oznacz wszystkie jako przeczytane</button>` : ''}${sprawy.events.slice(0, 60).map(wiersz).join('')}`
        : '<p class="text-sm t-muted text-center py-4">Tu pojawią się nowe rezerwacje, zmiany i prośby klientów.</p>');
}
function otworzPowiadomienia(){
    const u = sprawy.settings;
    if(u){ poleP('cisza').checked = u.quiet; poleP('od').value = u.from; poleP('do').value = u.to; poleP('ukryj').checked = u.hide; }
    pokazGodzinyCiszy(); renderSprawy(); renderUrzadzenie();
    openModal('powiadomienia-modal');
}
const oznaczPrzeczytane = ids => bazaRpc('staff_read_alerts', { p_ids: ids }).then(sprobujOdswiezyc).catch(() => {});
const przeczytaneWszystkie = () => zapisz('sprawy', () => bazaRpc('staff_read_alerts', { p_ids: null }), 'Oznaczono jako przeczytane.');
function wybierzSprawe(id){ closeModal('powiadomienia-modal'); pokazSprawe(id); }

// ===== OTWIERANIE SPRAWY =====
async function otworzSprawe(id){
    if(!kontoPersonelu){ czekaSprawa = id; if(!otwarte('admin-login-modal')) handleAdminHeaderClick(); return; }
    await sprobujOdswiezyc(); // sprawa mogła przyjść przed chwilą
    if(!kontoPersonelu || !currentAdminUser) return;
    if(!otwarte('admin-dashboard-modal')) openAdminDashboard();
    pokazSprawe(id);
}
// Po zalogowaniu z powiadomienia.
function poOtwarciuPanelu(){
    sprawdzUrzadzenie();
    if(czekaSprawa){ const id = czekaSprawa; czekaSprawa = ''; setTimeout(() => otworzSprawe(id)); }
}
function pokazSprawe(id){
    if(otwarte('wizyta-modal') && !confirm('Masz otwarty formularz wizyty. Zamknąć go bez zapisywania i przejść do nowej sprawy?')) return;
    closeModal('wizyta-modal');
    if(id === 'lista') return otworzPowiadomienia();
    const e = sprawy.events.find(x => x.id === id);
    if(!e) return showToast('Ta sprawa jest już załatwiona.');
    closeModal('powiadomienia-modal');
    if(e.open) oznaczPrzeczytane([id]);
    switchAdminTab('calendar');
    if(e.callbackId){
        // Prośba do innej osoby jest na liście dopiero w widoku całego salonu.
        if(e.staffId !== currentAdminUser.id && !collabModeActive){
            if(kontoPersonelu.isAdmin){ document.getElementById('admin-collab-mode').checked = true; toggleCollabMode(true); }
            else switchAdminProfile(e.staffId);
        }
        const karta = document.querySelector(`[data-telefon="${CSS.escape(e.callbackId)}"]`);
        if(karta){ karta.scrollIntoView({ block: 'center' }); karta.querySelector('a, button').focus({ preventScroll: true }); }
        return;
    }
    if(bookings.some(b => b.id === e.bookingId)) return edytujWizyte(e.bookingId);
    // Odwołanej wizyty nie ma już w grafiku, więc pokazujemy zwolniony dzień.
    selectAdminDay(e.date);
    document.getElementById('grafik-siatka').scrollIntoView({ block: 'nearest' });
    showToast(`Odwołana wizyta: ${e.clientName}, ${dataTekst(e.date)}, ${e.time}. Termin jest wolny.`);
}

// ===== TO URZĄDZENIE =====
const obslugujePush = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const jestIPhone = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const naBajty = t => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), z => z.charCodeAt(0));
const naTekst = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
// Bez pliku usługi "ready" czekałoby w nieskończoność, więc najpierw ją rejestrujemy.
async function usluga(){ await navigator.serviceWorker.register('powiadomienia-sw.js'); return navigator.serviceWorker.ready; }
async function zapiszUrzadzenie(){
    if(!sprawy.key) throw new Error('Powiadomienia nie są jeszcze gotowe. Odśwież stronę za chwilę.');
    const s = await usluga();
    let p = await s.pushManager.getSubscription();
    if(p?.options.applicationServerKey && naTekst(p.options.applicationServerKey) !== sprawy.key){ await p.unsubscribe(); p = null; }
    p ??= await s.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: naBajty(sprawy.key) });
    await bazaRpc('staff_save_push', { p_endpoint: p.endpoint, p_p256dh: naTekst(p.getKey('p256dh')), p_auth: naTekst(p.getKey('auth')) });
    subskrypcja = p;
}
// Przeglądarka czasem zmienia adres urządzenia, więc przy każdym otwarciu strony zapisujemy go ponownie.
async function sprawdzUrzadzenie(){
    const konto = kontoPersonelu;
    if(!konto || !obslugujePush() || !sprawy.key || sprawdzoneUrzadzenie === konto.staffId) return;
    sprawdzoneUrzadzenie = konto.staffId;
    if(Notification.permission === 'granted' && pamietaj(WLACZONE_DLA) === await idKonta()) await zapiszUrzadzenie().catch(e => console.error('Powiadomienia:', e.message));
    renderZacheta(); if(otwarte('powiadomienia-modal')) renderUrzadzenie();
}
const idKonta = async () => (await baza.auth.getSession()).data.session?.user.id || '';
async function wlaczPowiadomienia(){
    // Zgoda musi być pierwsza: przeglądarka pokazuje pytanie tylko bezpośrednio po dotknięciu przycisku.
    const zgoda = await Notification.requestPermission();
    if(zgoda !== 'granted'){ renderUrzadzenie(); renderZacheta(); return showToast('Telefon nie pozwolił na powiadomienia. Zobacz wskazówkę w dzwoneczku.', true); }
    try { await zapiszUrzadzenie(); pamietaj(WLACZONE_DLA, await idKonta()); showToast('Powiadomienia włączone na tym urządzeniu.'); }
    catch(e){ console.error('Powiadomienia:', e.message); showToast(/[ąćęłńóśźż]/i.test(e.message) ? e.message : 'Nie udało się włączyć powiadomień. Sprawdź internet i spróbuj ponownie.', true); }
    renderUrzadzenie(); renderZacheta();
}
// Po wylogowaniu telefon nie może pokazywać danych klientów. Ta sama osoba po zalogowaniu ma powiadomienia z powrotem.
async function odlaczUrzadzenie(naStale){
    const p = subskrypcja; subskrypcja = null; sprawdzoneUrzadzenie = '';
    if(naStale) pamietaj(WLACZONE_DLA, null);
    if(!p) return;
    if(kontoPersonelu) await bazaRpc('staff_delete_push', { p_endpoint: p.endpoint }).catch(() => {});
    await p.unsubscribe().catch(() => {});
}
async function wylaczPowiadomienia(){ await odlaczUrzadzenie(true); sprawdzoneUrzadzenie = kontoPersonelu?.staffId || ''; renderUrzadzenie(); renderZacheta(); showToast('Wyłączono powiadomienia na tym urządzeniu.'); }
const wyslijProbe = () => zapisz('proba-push', () => bazaRpc('staff_test_push'), 'Wysłano. Powiadomienie przyjdzie za kilka sekund.');

function renderUrzadzenie(){
    const p = (akcja, tekst, glowny) => `<button type="button" onclick="${akcja}" class="touch-scale min-h-[44px] px-4 rounded-xl font-bold text-sm ${glowny ? 'btn-accent' : 't-card border'}">${tekst}</button>`;
    let html;
    if(!obslugujePush()) html = jestIPhone() ? '<p>Na iPhonie najpierw dodaj stronę do ekranu głównego: w Safari dotknij <strong>Udostępnij</strong>, potem <strong>Do ekranu początkowego</strong>. Otwórz AMARO z nowej ikony i wróć tutaj.</p>'
        : '<p>Ta przeglądarka nie obsługuje powiadomień. Otwórz panel w Chrome, nie w trybie prywatnym.</p>';
    else if(Notification.permission === 'denied') html = '<p><strong>Powiadomienia są zablokowane.</strong> Dotknij ikony po lewej stronie adresu, wejdź w <strong>Uprawnienia</strong>, włącz <strong>Powiadomienia</strong> i odśwież stronę. Jeśli AMARO ma ikonę na ekranie głównym, przytrzymaj ją i wejdź w informacje o aplikacji.</p>';
    else if(subskrypcja) html = `<p class="font-bold text-zielony"><i class="fa-solid fa-circle-check mr-1" aria-hidden="true"></i>Włączone na tym urządzeniu</p><div class="flex flex-wrap gap-2">${p('wyslijProbe()', 'Wyślij próbne', true)}${p('wylaczPowiadomienia()', 'Wyłącz')}</div>`;
    else html = `<p>Nowe rezerwacje i prośby klientów będą wyskakiwać na tym urządzeniu, także przy zamkniętej stronie.</p>${p('wlaczPowiadomienia()', 'Włącz powiadomienia', true)}`;
    pokazHtml('powiadomienia-urzadzenie', html);
}
function renderZacheta(){
    const pokaz = kontoPersonelu && sprawy.key && obslugujePush() && Notification.permission === 'default' && !subskrypcja && !pamietaj(BEZ_ZACHETY);
    pokazHtml('zacheta-powiadomien', pokaz ? `<div class="bg-accent-soft border border-accent rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs"><p class="w-full sm:w-auto sm:flex-1"><strong>Dostawaj nowe rezerwacje na telefon</strong>, także przy zamkniętej stronie.</p>
        <div class="flex gap-2"><button type="button" onclick="wlaczPowiadomienia()" class="touch-scale min-h-[44px] px-4 rounded-xl btn-accent font-bold">Włącz powiadomienia</button><button type="button" onclick="ukryjZachete()" class="touch-scale min-h-[44px] px-3 rounded-xl t-card border font-bold">Nie teraz</button></div></div>` : '');
}
function ukryjZachete(){ pamietaj(BEZ_ZACHETY, '1'); renderZacheta(); }

// ===== USTAWIENIA =====
const poleP = id => document.getElementById(`p-${id}`);
function pokazGodzinyCiszy(){ poleP('godziny').classList.toggle('hidden', !poleP('cisza').checked); }
function zapiszUstawieniaPush(){
    pokazGodzinyCiszy();
    if(!poleP('od').value || !poleP('do').value) return; // ktoś jest w trakcie wpisywania godziny
    return zapisz('ustawienia-push', () => bazaRpc('staff_push_settings', { p_quiet: poleP('cisza').checked, p_from: poleP('od').value, p_to: poleP('do').value, p_hide: poleP('ukryj').checked }), 'Zapisano ustawienia powiadomień.');
}

function wyczyscSprawy(){ odlaczUrzadzenie(false); sprawy = BRAK_SPRAW; czekaSprawa = ''; renderDzwoneczek(); }
if('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', e => {
    if(e.data?.typ === 'sprawa') otworzSprawe(e.data.id);
    else if(e.data?.typ === 'odswiez' && kontoPersonelu) sprobujOdswiezyc();
});
window.addEventListener('hashchange', () => { const id = daneWczytane && sprawaZAdresu(); if(id) otworzSprawe(id); });
