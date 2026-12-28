// Podpowiedzi terminów, preferowane pory klienta, prośby o inną godzinę i zagęszczanie dnia.
// Korzysta ze zmiennych i funkcji z index.html oraz grafik.js.
const PORY = { rano: ['Rano', 0, 720], popoludnie: ['Po południu', 720, 1020], wieczor: ['Wieczorem', 1020, 1440] };
const MOJE_PORY = 'amaro_pory', DNI_PODPOWIEDZI = 14, DNI_FORMULARZA = 60;
let poryKlientow = {}, prosby = []; // z bazy, tylko dla personelu
const poraGodziny = t => Object.keys(PORY).find(p => timeToMinutes(t) < PORY[p][2]);
const nazwyPor = pory => Object.keys(PORY).filter(p => pory.includes(p)).map(p => PORY[p][0].toLowerCase()).join(', ');
const doKwadransa = min => Math.ceil(min / 15) * 15;
const guzikMaly = (akcja, tekst, klasa = 't-card border') => `<button type="button" onclick="${akcja}" class="touch-scale min-h-[40px] px-3 rounded-lg text-xs font-bold ${klasa}">${tekst}</button>`;

// ===== WOLNE GODZINY OBOK INNYCH WIZYT =====
// Zwykłe godziny idą co pół godziny. Te dodatkowe stykają się z inną wizytą, więc nie zostawiają dziury w grafiku.
function godzinyObokWizyt(staffId, data, czas, pomin){
    const g = getDayScheduleForStaff(staffId, data);
    if(!g.open) return [];
    return zajeteTerminy(staffId, data, pomin).flatMap(b => { const od = timeToMinutes(b.time);
        return [doKwadransa(od + b.durationMin + b.bufferMin), Math.floor((od - czas - bufferTimeMinutes) / 15) * 15]; })
        .filter(m => m >= timeToMinutes(g.start)).map(minutesToTime);
}
// Im więcej punktów, tym lepiej termin pasuje do grafiku: styka się z inną wizytą i nie zostawia krótkich przerw.
function ocenaTerminu(staffId, data, godz, czas, pomin){
    const od = timeToMinutes(godz), g = getDayScheduleForStaff(staffId, data), zajete = zajeteTerminy(staffId, data, pomin);
    const przed = od - Math.max(timeToMinutes(g.start), ...zajete.map(b => timeToMinutes(b.time) + b.durationMin).filter(m => m <= od));
    const po = Math.min(timeToMinutes(g.end), ...zajete.map(b => timeToMinutes(b.time)).filter(m => m >= od + czas)) - od - czas;
    return [przed, po].reduce((s, luka) => s + (luka <= 15 ? 2 : luka < 45 ? -2 : 0), 0);
}
// Najbliższe terminy, najwyżej dwa z jednego dnia. Gdy w wybranych porach nic nie ma, zwraca pozostałe.
function polecaneTerminy({ staffId, czas, pory = [], odDnia = czasSalonu().data, dni = bookingHorizonDays, ile = 4, personel = false, pomin = null }){
    const szukaj = wybrane => {
        const wynik = [];
        for(let i = 0; i <= dni && wynik.length < ile; i++){
            const data = przesunDzien(odDnia, i);
            wynik.push(...getAvailableSlotsForService(staffId, data, czas, personel, pomin)
                .filter(t => !terminMinal(data, t) && (!wybrane.length || wybrane.includes(poraGodziny(t))))
                .map(time => ({ date: data, time, ocena: ocenaTerminu(staffId, data, time, czas, pomin) }))
                .sort((a, b) => b.ocena - a.ocena || a.time.localeCompare(b.time)).slice(0, 2).sort((a, b) => a.time.localeCompare(b.time)));
        }
        return wynik.slice(0, ile);
    };
    const pasujace = szukaj(pory);
    return { terminy: pasujace.length ? pasujace : szukaj([]), pasuja: !pory.length || pasujace.length > 0 };
}
const krotkaData = iso => iso === czasSalonu().data ? 'dziś' : iso === przesunDzien(czasSalonu().data, 1) ? 'jutro' : dataTekst(iso, { weekday: 'short', day: 'numeric', month: 'numeric' });

// ===== KLIENT: PORY I PROPOZYCJE =====
function mojePory(){ try { const p = JSON.parse(localStorage.getItem(MOJE_PORY)); return Array.isArray(p) ? p.filter(x => PORY[x]) : []; } catch { return []; } }
const guzikiPor = (wybrane, akcja) => Object.keys(PORY).map(p => `<button type="button" data-f="pora-${p}" aria-pressed="${wybrane.includes(p)}" onclick="${akcja(p)}" class="touch-scale min-h-[44px] px-3 rounded-xl border text-[13px] font-bold ${wybrane.includes(p) ? 'btn-accent' : 't-card'}">${PORY[p][0]}</button>`).join('');
const przelacz = (lista, x) => lista.includes(x) ? lista.filter(y => y !== x) : [...lista, x];
function zmienMojaPore(p){
    localStorage.setItem(MOJE_PORY, JSON.stringify(przelacz(mojePory(), p)));
    renderPropozycje(); renderKontakt(); renderMojePory();
    // Klient, który ma już wizytę, zapisuje wybór od razu w profilu. Nowy klient zapisze go razem z rezerwacją.
    const b = !kontoPersonelu && bookings.find(x => x.token);
    if(b) zapiszMojePory(b.token);
}
let zapisPor = Promise.resolve();
function zapiszMojePory(token){ return zapisPor = zapisPor.then(() => bazaRpc('save_my_hours', { p_token: token, p_dayparts: mojePory() })).catch(() => { /* wybór zostaje w telefonie */ }); }
function renderMojePory(){
    pokazHtml('moje-pory', kontoPersonelu || !bookings.length ? '' : `<div class="t-sub border rounded-xl p-3 space-y-2"><p class="text-xs font-bold">Kiedy zwykle Ci pasuje?</p>
        <div class="flex flex-wrap gap-1.5">${guzikiPor(mojePory(), p => `zmienMojaPore('${p}')`)}</div></div>`);
}
function renderPropozycje(){
    if(!selectedService) return;
    const pory = mojePory(), { terminy, pasuja } = polecaneTerminy({ staffId: selectedStaff, czas: getEffectiveClientDuration(), pory });
    pokazHtml('propozycje-terminow', `<p class="text-xs font-bold"><i class="fa-solid fa-bolt text-accent mr-1" aria-hidden="true"></i> Kiedy Ci pasuje?</p>
        <div class="flex flex-wrap gap-1.5">${guzikiPor(pory, p => `zmienMojaPore('${p}')`)}</div>
        ${terminy.length ? `<p class="text-xs t-muted">${pasuja ? 'Najbliższe wolne terminy:' : 'O tej porze nie ma wolnych terminów. Najbliższe inne:'}</p>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-1.5">${terminy.map(t => { const jest = selectedDate === t.date && selectedTime === t.time;
            return `<button type="button" data-f="prop-${t.date}-${t.time}" aria-pressed="${jest}" onclick="wybierzPropozycje('${t.date}','${t.time}')" class="touch-scale min-h-[44px] py-1.5 rounded-xl border text-sm font-bold ${jest ? 'btn-accent' : 't-card'}"><span class="block text-[12px] font-semibold">${krotkaData(t.date)}</span>${t.time}</button>`; }).join('')}</div>` : ''}`);
}
function wybierzPropozycje(data, godz){
    const [r, m] = data.split('-').map(Number);
    clientCalDate = new Date(r, m - 1, 1); selectedDate = data;
    renderClientCalendar(); selectTime(godz);
}

// ===== KLIENT: ODPOWIEDŹ NA PROŚBĘ =====
let otwartaProsba = '';
async function pokazProsbe(id){
    let p;
    try { p = await bazaRpc('request_info', { p_id: id }); } catch(e){ return showToast(e.message, true); }
    if(!p) return showToast('Nie ma takiej prośby.', true);
    otwartaProsba = id;
    const wiersz = (co, data, godz, klasa = '') => `<div class="flex justify-between gap-3 ${klasa}"><dt>${co}</dt><dd class="font-bold text-right">${dataTekst(data)}, ${godz}</dd></div>`;
    document.getElementById('prosba-tresc').innerHTML = p.ok
        ? `<p class="text-sm">Salon pyta, czy możesz przyjść o innej godzinie. ${escHtml(p.serviceName)}, ${escHtml(p.staffName)}.</p>
           <dl class="t-sub border rounded-xl p-3 space-y-2 text-sm">${wiersz('Teraz', p.nowDate, p.nowTime, 't-muted')}${wiersz('Propozycja', p.date, p.time, 'text-accent')}</dl>`
        : `<p class="text-sm">${p.status === 'accepted' ? 'Zgoda jest już zapisana.' : p.status === 'declined' ? 'Wizyta zostaje o dotychczasowej godzinie.' : 'Ta prośba jest już nieaktualna. Nie musisz nic robić.'}</p>`;
    document.getElementById('prosba-przyciski').classList.toggle('hidden', !p.ok);
    openModal('prosba-modal');
}
function odpowiedzNaProsbe(tak){
    const id = otwartaProsba;
    return zapisz(`prosba-${id}`, async () => { closeModal('prosba-modal'); await bazaRpc('answer_request', { p_id: id, p_yes: tak }); },
        tak ? 'Dziękujemy! Nowa godzina jest zapisana.' : 'Dobrze, wizyta zostaje bez zmian.');
}
const prosbaNaKarcie = b => !kontoPersonelu && b.request ? `<div class="bg-accent-soft border border-accent rounded-xl p-2.5 space-y-2"><p><strong>Salon pyta o inną godzinę:</strong> ${dataTekst(b.request.date)}, ${b.request.time}</p>${guzikMaly(`pokazProsbe('${b.request.id}')`, 'Odpowiedz', 'btn-accent w-full')}</div>` : '';

// ===== PANEL: PORY KLIENTA =====
// Najpierw to, co podał klient lub fryzjer. Bez tego wniosek z historii: co najmniej 2 wizyty, w tym 60% o jednej porze.
function poryKlienta(phone){
    if(!phone) return { pory: [], skad: '' };
    const p = poryKlientow[phone];
    if(p) return { pory: p.dayparts, skad: p.setBy === 'client' ? 'podał klient' : 'wpisane w salonie' };
    const wizyty = bookings.filter(b => b.clientPhone === phone && b.kind !== 'break' && b.status !== 'no_show'), ile = {};
    wizyty.forEach(b => { const x = poraGodziny(b.time); ile[x] = (ile[x] || 0) + 1; });
    const [pora, n] = Object.entries(ile).sort((a, b) => b[1] - a[1])[0] || [];
    return wizyty.length >= 2 && n / wizyty.length >= .6 ? { pory: [pora], skad: `${n} z ${wizyty.length} wizyt` } : { pory: [], skad: '' };
}
const opisPor = (phone, brak = 'Pasuje: jeszcze nie wiadomo') => { const { pory, skad } = poryKlienta(phone); return pory.length ? `Pasuje: ${nazwyPor(pory)} (${skad})` : brak; };
function poryWProfilu(phone){
    const wpisane = poryKlientow[phone]?.dayparts || [];
    return `<div class="mt-2 space-y-1.5"><span class="block text-[12px] font-semibold">${opisPor(phone)}</span>
        <div class="flex flex-wrap gap-1.5" role="group" aria-label="Preferowane pory klienta">${guzikiPor(wpisane, p => `zmienPoreKlienta('${escHtml(phone)}','${p}')`).replaceAll('data-f="pora-', `data-f="pora-${escHtml(phone)}-`)}</div></div>`;
}
function zmienPoreKlienta(phone, pora){
    return zapisz(`klient-${phone}`, () => bazaRpc('staff_save_hours', { p_phone: phone, p_dayparts: przelacz(poryKlientow[phone]?.dayparts || [], pora) }), 'Zapisano pory klienta.');
}

// ===== PANEL: PROŚBY DO KLIENTÓW =====
const otwartaDla = id => prosby.find(p => p.bookingId === id && p.status === 'open');
const odmowilDla = id => prosby.some(p => p.bookingId === id && p.status === 'declined');
const kontakt = b => !!(b.clientPhone || b.clientEmail);
const imie = b => b.clientName.split(' ')[0];
function smsProsba(b, p){
    const tekst = `Cześć ${imie(b)}! Tu salon AMARO. Czy możesz przyjść ${p.date === b.date ? `${dataTekst(b.date)} o ${p.time} zamiast o ${b.time}` : `${dataTekst(p.date)} o ${p.time} zamiast ${dataTekst(b.date)} o ${b.time}`}? Odpowiedz tutaj: ${location.origin}${location.pathname}#prosba=${p.id}`;
    return `sms:${b.clientPhone}?body=${encodeURIComponent(tekst)}`;
}
function renderProsby(){
    const lista = currentAdminUser ? prosby.filter(p => p.status === 'open').map(p => [p, wizytyWPanelu().find(b => b.id === p.bookingId)]).filter(([, b]) => b) : [];
    pokazHtml('prosby-klientow', !lista.length ? '' : `<div class="t-sub border border-accent rounded-2xl p-3.5 space-y-2.5 text-xs">
        <h4 class="font-bold"><i class="fa-solid fa-paper-plane text-accent mr-1" aria-hidden="true"></i> Czekamy na odpowiedź klienta (${lista.length})</h4>
        ${lista.map(([p, b]) => `<div class="t-card border rounded-xl p-3 space-y-2" data-prosba="${p.id}">
            <p><strong>${escHtml(b.clientName)}</strong>, ${escHtml(b.serviceName)}<br>${dataTekst(b.date)}, ${b.time} <i class="fa-solid fa-arrow-right mx-1" aria-hidden="true"></i><span class="sr-only">na</span> <strong class="text-accent">${p.date === b.date ? '' : `${dataTekst(p.date)}, `}${p.time}</strong>${p.extendTo ? `<br><span class="t-muted">Po zgodzie poprzednia wizyta wydłuży się do ${formatDuration(p.extendTo).replace(/\.$/, '')}.</span>` : ''}</p>
            <div class="flex flex-wrap gap-1.5">
                ${b.clientPhone ? `<a href="${escHtml(smsProsba(b, p))}" class="touch-scale min-h-[40px] px-3 rounded-lg btn-accent font-bold inline-flex items-center">Wyślij SMS</a><a href="tel:${escHtml(b.clientPhone)}" class="touch-scale min-h-[40px] px-3 rounded-lg t-card border font-bold inline-flex items-center">Zadzwoń</a>` : ''}
                ${guzikMaly(`zamknijProsbe('${p.id}','accepted')`, 'Zgoda')}${guzikMaly(`zamknijProsbe('${p.id}','declined')`, 'Nie pasuje')}${guzikMaly(`zamknijProsbe('${p.id}','withdrawn')`, 'Wycofaj')}
            </div></div>`).join('')}</div>`);
}
function zamknijProsbe(id, wynik){
    return zapisz(`prosba-${id}`, () => bazaRpc('staff_close_request', { p_id: id, p_result: wynik }),
        { accepted: 'Zmieniono godzinę wizyty.', declined: 'Zapisano odmowę. Wizyta zostaje bez zmian.', withdrawn: 'Wycofano prośbę.' }[wynik]);
}
const poProsbie = b => !b.clientPhone ? 'Prośba pójdzie e-mailem.' : b.clientEmail ? 'Prośba pójdzie e-mailem. Z listy nad grafikiem możesz też wysłać SMS.' : 'Prośba jest gotowa. Wyślij ją SMS-em z listy nad grafikiem.';
async function poprosOZmiane(id, date, time){
    const b = bookings.find(x => x.id === id);
    if(!b || !confirm(`Poprosić klienta: ${b.clientName}, o przyjście ${dataTekst(date)} o ${time} zamiast ${dataTekst(b.date)} o ${b.time}? Wizyta zmieni się dopiero po zgodzie.`)) return;
    if(await zapisz(`wizyta-${id}`, () => bazaRpc('staff_ask_move', { p_id: id, p_date: date, p_time: time }), poProsbie(b))) document.getElementById('prosby-klientow').scrollIntoView({ block: 'nearest' });
}

// ===== FORMULARZ: ZA MAŁO CZASU =====
// Zwraca, co można zrobić, gdy wizyta zachodzi na następną: skrócić ją albo poprosić następnego klienta o późniejszą godzinę.
function wyjsciaZKolizji(osoba, data, godz, czas, pominId){
    const od = timeToMinutes(godz), dzien = bookings.filter(b => czynna(b) && b.staffId === osoba && b.date === data && b.id !== pominId).sort((a, b) => a.time.localeCompare(b.time));
    if(dzien.some(b => timeToMinutes(b.time) <= od && timeToMinutes(b.time) + b.durationMin > od)) return null; // początek jest już zajęty
    const nastepna = dzien.find(b => timeToMinutes(b.time) > od);
    if(!nastepna) return null;
    const zmiesci = Math.floor((timeToMinutes(nastepna.time) - od) / 5) * 5;
    if(zmiesci < 10 || zmiesci >= czas) return null;
    const nowa = Math.ceil((od + czas) / 5) * 5, koniec = nowa + nastepna.durationMin;
    const mozna = nastepna.kind !== 'break' && kontakt(nastepna) && !terminMinal(data, nastepna.time) && koniec <= timeToMinutes(getDayScheduleForStaff(osoba, data).end || '00:00')
        && !dzien.some(b => b !== nastepna && timeToMinutes(b.time) < koniec && timeToMinutes(b.time) + b.durationMin > od);
    return { zmiesci, prosba: mozna && !odmowilDla(nastepna.id) ? { id: nastepna.id, kto: nastepna, date: data, time: minutesToTime(nowa), wydluz: czas } : null };
}
const kluczTerminu = () => [osobaFormularza(), pole('data').value, pole('godzina').value, pole('czas').value].join('|');
function skrocWizyte(min){ formularz.prosba = null; ustawCzas(min); sprawdzTermin(); }
function skrocIPopros(){
    const w = wyjsciaZKolizji(osobaFormularza(), pole('data').value, pole('godzina').value, Number(pole('czas').value), formularz.id);
    if(!w?.prosba) return sprawdzTermin();
    ustawCzas(w.zmiesci);
    formularz.prosba = { ...w.prosba, klucz: kluczTerminu() };
    sprawdzTermin();
}
function renderWyjscia(kolizja, osoba, data, godz, czas){
    // Zmiana dnia, godziny, usługi lub czasu unieważnia przygotowaną prośbę.
    if(formularz.prosba && (formularz.prosba.klucz !== kluczTerminu() || kolizja)) formularz.prosba = null;
    const p = formularz.prosba, zablokowane = pole('pola').disabled;
    let html = '';
    if(p) html = `<div class="bg-accent-soft border border-accent rounded-xl p-3 text-xs space-y-2"><p>Zapiszemy ${formatDuration(czas)} i przygotujemy prośbę do klienta: <strong>${escHtml(p.kto.clientName)}</strong>, ${p.time} zamiast ${p.kto.time}. Po zgodzie ta wizyta wydłuży się do ${formatDuration(p.wydluz).replace(/\.$/, '')}.</p>${guzikMaly('formularz.prosba=null;sprawdzTermin()', 'Bez prośby')}</div>`;
    else if(kolizja && !zablokowane){
        const w = wyjsciaZKolizji(osoba, data, godz, czas, formularz.id);
        const inny = przesuniecieInnego(osoba, data, godz, czas);
        if(w) html = `<div class="t-sub border rounded-xl p-3 text-xs space-y-2"><p class="font-bold">Do następnej wizyty jest ${formatDuration(w.zmiesci).replace(/\.$/, '')}. Możesz:</p><div class="flex flex-col gap-1.5">
            ${guzikMaly(`skrocWizyte(${w.zmiesci})`, `Zapisać ${formatDuration(w.zmiesci)}`)}
            ${w.prosba && formularz.kind === 'visit' ? guzikMaly('skrocIPopros()', `Zapisać ${formatDuration(w.zmiesci)} i poprosić: ${escHtml(w.prosba.kto.clientName)}, ${w.prosba.time} zamiast ${w.prosba.kto.time}`) : ''}</div></div>`;
        if(inny) html += `<div class="t-sub border rounded-xl p-3 text-xs space-y-2 mt-2">${inny}</div>`;
    }
    pokazHtml('w-wyjscia', html);
    if(!formularz.id || formularz.przed?.status !== 'pending') pole('zapisz').textContent = p ? 'Zapisz i przygotuj prośbę' : formularz.id ? 'Zapisz zmiany' : formularz.kind === 'break' ? 'Dodaj przerwę' : 'Dodaj wizytę';
}
// Najbliższe dobre terminy od wybranego dnia, z uwzględnieniem pór klienta.
function renderPolecane(osoba, data, czas){
    if(!osoba || !data || formularz.kind === 'break' || pole('pola').disabled) return pokazHtml('w-polecane', '');
    const cyfry = pole('telefon').value.replace(/\D/g, ''), tel = cyfry.length === 9 ? '+48' + cyfry : '', { pory, skad } = formularz.telefon?.dayparts.length ? { pory: formularz.telefon.dayparts, skad: 'z prośby o telefon' } : poryKlienta(tel);
    const { terminy } = polecaneTerminy({ staffId: osoba, czas, pory, odDnia: data > czasSalonu().data ? data : czasSalonu().data, dni: DNI_FORMULARZA, personel: true, pomin: formularz.id });
    pokazHtml('w-polecane', !terminy.length ? '' : `<div class="space-y-1.5"><p class="text-xs t-muted">Polecane terminy${pory.length ? `, klientowi pasuje: ${nazwyPor(pory)} (${skad})` : ''}:</p>
        <div class="flex flex-wrap gap-1.5">${terminy.map(t => `<button type="button" data-f="pol-${t.date}-${t.time}" onclick="pole('data').value='${t.date}';pole('godzina').value='${t.time}';sprawdzTermin()" class="touch-scale min-h-[40px] px-2.5 rounded-lg border border-accent text-xs font-bold ${t.date === data && t.time === pole('godzina').value ? 'btn-accent' : 't-card'}">${krotkaData(t.date)}, ${t.time}</button>`).join('')}</div></div>`);
}

// ===== ZAGĘSZCZANIE DNIA =====
const zakres = b => [timeToMinutes(b.time), timeToMinutes(b.time) + b.durationMin];
function lukiDnia(zakresy){
    const s = [...zakresy].sort((a, b) => a[0] - b[0]), luki = [];
    for(let i = 1; i < s.length; i++) if(s[i][0] - s[i - 1][1] >= 20) luki.push([s[i - 1][1], s[i][0]]);
    return luki;
}
// Krótsze przerwy i mniej przerw to niższy koszt.
const minutyLuk = zakresy => lukiDnia(zakresy).reduce((s, [a, b]) => s + b - a, 0), kosztLuk = zakresy => minutyLuk(zakresy) + lukiDnia(zakresy).length * 30;
const wpisyDnia = (staffId, data) => bookings.filter(b => b.staffId === staffId && b.date === data && (czynna(b) || b.status === 'completed'));
// Lepsza godzina tego samego dnia dla jednej wizyty, najwyżej 2 godziny od obecnej, bo na większą zmianę mało kto się zgodzi.
// Puste, gdy zmiana nic nie daje.
const NAJDALEJ = 120;
function lepszaGodzina(b){
    const g = getDayScheduleForStaff(b.staffId, b.date);
    if(!g.open || !czynna(b) || b.kind === 'break' || !kontakt(b) || terminMinal(b.date, b.time) || otwartaDla(b.id) || odmowilDla(b.id)) return null;
    const inne = wpisyDnia(b.staffId, b.date).filter(x => x.id !== b.id).map(zakres), teraz = kosztLuk([...inne, zakres(b)]), { pory } = poryKlienta(b.clientPhone);
    const obecna = timeToMinutes(b.time), dzis = czasSalonu(), najwczesniej = b.date === dzis.data ? dzis.minuty + 60 : 0;
    return inne.flatMap(([a, k]) => [doKwadransa(k + bufferTimeMinutes), Math.floor((a - b.durationMin - bufferTimeMinutes) / 15) * 15])
        .filter(od => od !== obecna && Math.abs(od - obecna) <= NAJDALEJ && od >= Math.max(najwczesniej, timeToMinutes(g.start)) && od + b.durationMin <= timeToMinutes(g.end) && !inne.some(([a, k]) => od < k && od + b.durationMin > a))
        .map(od => { const time = minutesToTime(od), po = [...inne, [od, od + b.durationMin]], zysk = teraz - kosztLuk(po), pasuje = !pory.length || pory.includes(poraGodziny(time));
            return { b, time, zysk, pasuje, minuty: minutyLuk([...inne, zakres(b)]) - minutyLuk(po), punkty: zysk - Math.abs(od - obecna) / 4 - (pasuje ? 0 : 40) }; })
        .filter(p => p.zysk >= 30 && p.punkty > 0).sort((a, b) => b.punkty - a.punkty)[0] || null;
}
const propozycjeDnia = (staffId, data) => wpisyDnia(staffId, data).map(lepszaGodzina).filter(Boolean).sort((a, b) => b.punkty - a.punkty).slice(0, 3);
// Ostatnie wizyty klientów, którzy zgodzili się na zaproszenia, nie mają nowego terminu i do podanego dnia minie im czas do kolejnej wizyty.
function bezNastepnejWizyty(staffId, data){
    const mapa = new Map();
    [...bookings].filter(b => b.kind !== 'break' && b.clientPhone).sort((a, b) => a.date.localeCompare(b.date)).forEach(b => mapa.set(b.clientPhone, { b, zgoda: b.marketing || mapa.get(b.clientPhone)?.zgoda }));
    return [...mapa.values()].filter(({ b, zgoda }) => zgoda && b.staffId === staffId && b.status !== 'no_show' && terminMinal(b.date, b.time) && b.serviceId && services.some(s => s.id === b.serviceId)
        && przesunDzien(b.date, b.freqWeeks * 7) <= data).map(({ b }) => b);
}
// Z nich ci, którzy zmieszczą się w przerwie.
function doZaproszenia(staffId, data, [od, doo]){
    return bezNastepnejWizyty(staffId, data).map(b => { const czas = services.find(s => s.id === b.serviceId).durationMin, start = doKwadransa(od + bufferTimeMinutes), { pory } = poryKlienta(b.clientPhone);
            return { b, time: minutesToTime(start), miesci: start + czas <= doo && !terminMinal(data, minutesToTime(start)), pasuje: !pory.length || pory.includes(poraGodziny(minutesToTime(start))) }; })
        .filter(k => k.miesci && k.pasuje).sort((a, b) => a.b.date.localeCompare(b.b.date)).slice(0, 3);
}
function zaprosDo(phone, data, time){
    const k = bookings.filter(b => b.clientPhone === phone && b.kind !== 'break').sort((a, b) => b.date.localeCompare(a.date))[0];
    if(k) dodajWizyte({ staffId: k.staffId, serviceId: k.serviceId, date: data, time, klient: { name: k.clientName, phone: telefonTekst(k.clientPhone), email: k.clientEmail } });
}
function renderZageszczanie(){
    renderPlanDnia(); renderDawno();
    const id = currentAdminUser.id, data = adminSelectedDateIso, dzis = czasSalonu();
    const luki = data < dzis.data ? [] : lukiDnia(wpisyDnia(id, data).map(zakres)).filter(([, b]) => data > dzis.data || b > dzis.minuty);
    const dni = Array.from({ length: DNI_PODPOWIEDZI }, (_, i) => przesunDzien(dzis.data, i)).filter(d => d !== data && propozycjeDnia(id, d).length);
    const propozycje = luki.length ? propozycjeDnia(id, data) : [], zajete = new Set();
    const zaproszenia = mozeZarzadzac(id) ? luki.flatMap(l => doZaproszenia(id, data, l)).filter(k => !zajete.has(k.b.clientPhone) && zajete.add(k.b.clientPhone)).slice(0, 3) : [];
    const wiersz = (opis, akcje) => `<div class="t-card border rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2"><p class="min-w-0 flex-1 basis-52">${opis}</p><div class="flex flex-wrap gap-1.5">${akcje}</div></div>`;
    pokazHtml('zageszczanie', !luki.length && !dni.length ? '' : `<div class="t-sub border rounded-2xl p-3.5 space-y-2.5 text-xs">
        <h4 class="font-bold"><i class="fa-solid fa-wand-magic-sparkles text-accent mr-1" aria-hidden="true"></i> Przerwy między wizytami, ${dataTekst(data)}</h4>
        ${luki.length ? `<p>${luki.map(([a, b]) => `${minutesToTime(a)}–${minutesToTime(b)} (${formatDuration(b - a)})`).join(', ')}</p>` : '<p class="t-muted">Tego dnia nie ma przerw do zapełnienia.</p>'}
        ${propozycje.length ? `<p class="font-bold">Poproś o inną godzinę</p>${propozycje.map(p => wiersz(`<strong>${escHtml(p.b.clientName)}</strong>: ${p.time} zamiast ${p.b.time}<br><span class="t-muted">${p.minuty > 0 ? `Przerwy krótsze o ${formatDuration(p.minuty).replace(/\.$/, '')}.` : 'Z krótkich przerw zrobi się jedna dłuższa.'} ${p.pasuje ? opisPor(p.b.clientPhone, '') : `Uwaga, ${opisPor(p.b.clientPhone).toLowerCase()}`}</span>`, guzikMaly(`poprosOZmiane('${p.b.id}','${data}','${p.time}')`, 'Przygotuj prośbę', 'btn-accent'))).join('')}` : ''}
        ${zaproszenia.length ? `<p class="font-bold">Zaproś na wolny czas</p>${zaproszenia.map(k => { const tekst = `Cześć ${imie(k.b)}! Tu salon AMARO. Mamy wolny termin: ${dataTekst(data)}, ${k.time} (${k.b.serviceName}). Pasuje Ci? Odpisz albo zapisz się: ${location.origin}${location.pathname}`;
            return wiersz(`<strong>${escHtml(k.b.clientName)}</strong>: ${k.time}, ${escHtml(k.b.serviceName)}<br><span class="t-muted">Ostatnio ${dataTekst(k.b.date, { day: 'numeric', month: 'long' })}. ${opisPor(k.b.clientPhone, '')}</span>`,
                `<a href="${escHtml(`sms:${k.b.clientPhone}?body=${encodeURIComponent(tekst)}`)}" class="touch-scale min-h-[40px] px-3 rounded-lg btn-accent font-bold inline-flex items-center">Wyślij SMS</a>${guzikMaly(`zaprosDo('${escHtml(k.b.clientPhone)}','${data}','${k.time}')`, 'Umów')}`); }).join('')}` : ''}
        ${dni.length ? `<p class="font-bold">Inne dni, które można zagęścić</p><div class="flex flex-wrap gap-1.5">${dni.map(d => guzikMaly(`wybierzDzienGrafiku('${d}')`, krotkaData(d))).join('')}</div>` : ''}
    </div>`);
}

// ===== OPTYMALIZACJA DNIA =====
// Dwa układy: wizyty rano i wieczorem z długą przerwą albo wszystkie razem w środku dnia.
// Kolejność wizyt się nie zmienia, a każda przesuwa się najwyżej o NAJDALEJ minut.
const UKLADY = { brzegi: ['Rano i wieczorem', 'Długa przerwa w środku dnia.'], srodek: ['Środek dnia', 'Wizyty jedna po drugiej. Rano zaczynasz później, a wieczorem kończysz wcześniej.'] };
const PLANY = 'amaro_plany_dnia', DLUGA_PRZERWA = 60;
let planOtwarty = '', ukladDnia = 'brzegi';
const kluczPlanu = () => `${currentAdminUser.id}|${adminSelectedDateIso}`;
// Rozpoczęty plan zostaje w przeglądarce (same identyfikatory i godziny), żeby po pierwszej zgodzie nie liczyć go od nowa.
function zapisanePlany(){ try { return Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem(PLANY)) || {}).filter(([k]) => k.split('|')[1] >= czasSalonu().data)); } catch { return {}; } }
function zapiszPlan(plan){ const p = zapisanePlany(); if(plan) p[kluczPlanu()] = plan; else delete p[kluczPlanu()]; localStorage.setItem(PLANY, JSON.stringify(p)); }

const doPrzesuniecia = b => czynna(b) && b.kind !== 'break' && kontakt(b) && !terminMinal(b.date, b.time) && !otwartaDla(b.id) && !odmowilDla(b.id);
// Zwraca { id wizyty: nowa godzina } albo null, gdy taki układ się nie mieści.
function ulozDzien(staffId, data, uklad){
    const g = getDayScheduleForStaff(staffId, data), dzis = czasSalonu(), najwczesniej = data === dzis.data ? dzis.minuty + 60 : 0;
    if(!g.open) return null;
    const otwarcie = timeToMinutes(g.start), zamkniecie = timeToMinutes(g.end);
    const wizyty = wpisyDnia(staffId, data).map(b => {
        const teraz = timeToMinutes(b.time), start = otwartaDla(b.id) ? timeToMinutes(otwartaDla(b.id).time) : teraz, godziny = [start];
        if(doPrzesuniecia(b)) for(let m = Math.ceil((teraz - NAJDALEJ) / 15) * 15; m <= teraz + NAJDALEJ; m += 15)
            if(m !== teraz && m >= Math.max(otwarcie, najwczesniej) && m + b.durationMin <= zamkniecie) godziny.push(m);
        const { pory } = poryKlienta(b.clientPhone);
        return { b, start, godziny: godziny.map(m => ({ m, koszt: m === start ? 0 : 15 + Math.abs(m - teraz) / 20 + (pory.length && !pory.includes(poraGodziny(minutesToTime(m))) ? 40 : 0) })) };
    }).sort((x, y) => x.start - y.start);
    if(wizyty.length < 2) return null;
    const brzegi = uklad === 'brzegi';
    // stany[i][czy była już długa przerwa] to najtańsze ułożenia wizyt od pierwszej do i-tej, po jednym dla każdej godziny i-tej wizyty.
    let stany = [wizyty[0].godziny.map(o => ({ m: o.m, koszt: o.koszt + (brzegi ? Math.max(0, o.m - otwarcie) : 0), przed: null })), []];
    for(let i = 1; i < wizyty.length; i++){
        const poprz = wizyty[i - 1], czas = poprz.b.durationMin, odstep = Math.max(0, Math.min(bufferTimeMinutes, wizyty[i].start - poprz.start - czas));
        const nowe = [[], []];
        for(const o of wizyty[i].godziny) for(const po of [0, 1]){
            let najlepszy = null;
            const sprawdz = (stan, dluga) => { const luka = o.m - stan.m - czas;
                if(luka < odstep || (dluga && luka < DLUGA_PRZERWA)) return;
                const koszt = stan.koszt + o.koszt + (dluga ? 0 : luka + (luka >= 20 ? 30 : 0));
                if(!najlepszy || koszt < najlepszy.koszt) najlepszy = { m: o.m, koszt, przed: stan }; };
            stany[po].forEach(s => sprawdz(s, false));
            if(brzegi && po) stany[0].forEach(s => sprawdz(s, true));
            if(najlepszy) nowe[po].push(najlepszy);
        }
        stany = nowe;
    }
    const ostatnia = wizyty.at(-1), koncowy = s => s.koszt + (brzegi ? Math.max(0, zamkniecie - s.m - ostatnia.b.durationMin) : 0);
    let stan = stany[brzegi ? 1 : 0].sort((a, b) => koncowy(a) - koncowy(b))[0];
    if(!stan) return null;
    const cele = {};
    for(let i = wizyty.length - 1; i >= 0; i--, stan = stan.przed) if(stan.m !== wizyty[i].start) cele[wizyty[i].b.id] = minutesToTime(stan.m);
    return cele;
}
function pokazPlanDnia(uklad){
    if(uklad) ukladDnia = uklad;
    planOtwarty = kluczPlanu(); renderPlanDnia();
}
function zamknijPlanDnia(){ planOtwarty = ''; renderPlanDnia(); }
// Stan każdej zmiany: zrobiona, czeka na odpowiedź, odmowa, do wysłania albo zablokowana przez inną wizytę.
function krokiPlanu(cele){
    return Object.entries(cele).map(([id, time]) => {
        const b = bookings.find(x => x.id === id && x.date === adminSelectedDateIso && czynna(x));
        if(!b) return null;
        if(b.time === time) return { b, time, stan: 'gotowe' };
        if(otwartaDla(id)) return { b, time: otwartaDla(id).time, stan: 'czeka' };
        if(odmowilDla(id)) return { b, time, stan: 'odmowa' };
        if(!doPrzesuniecia(b) || terminMinal(b.date, time)) return { b, time, stan: 'nieaktualne' };
        const blokuje = zajmuje(b.staffId, b.date, timeToMinutes(time), b.durationMin, id);
        return { b, time, stan: blokuje.length ? 'zajete' : 'wyslij', blokuje };
    }).filter(Boolean).sort((x, y) => x.time.localeCompare(y.time));
}
function renderPlanDnia(){
    const otwarty = !!currentAdminUser && planOtwarty === kluczPlanu(), przycisk = document.getElementById('plan-dnia-przycisk');
    przycisk.setAttribute('aria-expanded', otwarty);
    if(!otwarty) return pokazHtml('plan-dnia', '');
    const staffId = currentAdminUser.id, data = adminSelectedDateIso, zapisany = zapisanePlany()[kluczPlanu()], uklad = zapisany?.uklad || ukladDnia, wpisy = wpisyDnia(staffId, data);
    const ramka = tresc => pokazHtml('plan-dnia', `<div class="t-card border border-accent rounded-2xl p-3.5 space-y-3 text-xs">
        <div class="flex items-center justify-between gap-2"><h4 class="font-bold"><i class="fa-solid fa-wand-magic-sparkles text-accent mr-1" aria-hidden="true"></i> Propozycja: ${dataTekst(data)}</h4>${guzikMaly('zamknijPlanDnia()', 'Zamknij')}</div>${tresc}</div>`);
    if(data < czasSalonu().data) return ramka('<p>Ten dzień już minął.</p>');
    if(wpisy.length < 2) return ramka('<p>Tego dnia są mniej niż 2 wizyty, więc nie ma czego układać.</p>');
    const cele = zapisany?.cele || ulozDzien(staffId, data, uklad), kroki = cele ? krokiPlanu(cele) : [];
    const przyciski = zapisany ? '' : `<div class="grid grid-cols-2 gap-1.5">${Object.entries(UKLADY).map(([k, [nazwa]]) => `<button type="button" data-f="uklad-${k}" aria-pressed="${k === uklad}" onclick="pokazPlanDnia('${k}')" class="touch-scale min-h-[44px] px-2 rounded-xl border font-bold ${k === uklad ? 'btn-accent' : 't-card'}">${nazwa}</button>`).join('')}</div>`;
    const naglowek = `${przyciski}<p class="t-muted">${zapisany ? `Układ: ${UKLADY[uklad][0].toLowerCase()}. ` : ''}${UKLADY[uklad][1]}</p>`;
    if(!cele) return ramka(`${naglowek}<p>Tego układu nie da się zrobić, gdy wizyty zmieniają się najwyżej o 2 godziny.</p>`);
    if(!kroki.length) return ramka(`${naglowek}<p>${zapisany ? 'Wizyty z tego planu są już odwołane albo przeniesione.' : 'Przy zmianach do 2 godzin lepiej się nie da. Wizyty mogą zostać tak, jak są.'}</p>${zapisany ? guzikMaly('zapiszPlan(null);renderPlanDnia()', 'Ułóż od nowa') : ''}`);

    const godzinaPo = b => kroki.find(k => k.b.id === b.id && !['odmowa', 'nieaktualne'].includes(k.stan))?.time || otwartaDla(b.id)?.time || b.time;
    const teraz = wpisy.map(b => [b, ...zakres(b)]), potem = wpisy.map(b => { const od = timeToMinutes(godzinaPo(b)); return [b, od, od + b.durationMin]; });
    const g = getDayScheduleForStaff(staffId, data), wszystkie = [...teraz, ...potem], od = Math.min(timeToMinutes(g.start || '10:00'), ...wszystkie.map(x => x[1])), doo = Math.max(timeToMinutes(g.end || '18:00'), ...wszystkie.map(x => x[2]));
    const pasek = (nazwa, lista) => `<div class="flex items-center gap-2"><span class="w-12 shrink-0 font-semibold">${nazwa}</span><div class="relative h-6 flex-1 t-sub border rounded-md overflow-hidden">${lista.map(([b, a, k]) =>
        `<i class="absolute inset-y-0.5 rounded-sm" style="background:${b.kind === 'break' ? '#9ca3af' : 'var(--accent)'};left:${(a - od) / (doo - od) * 100}%;width:calc(${(k - a) / (doo - od) * 100}% - 1px)"></i>`).join('')}</div></div>`;
    const opisLuk = lista => { const l = lukiDnia(lista.map(x => x.slice(1))); return l.length ? l.map(([a, b]) => `${minutesToTime(a)}–${minutesToTime(b)}`).join(', ') : 'brak'; };
    const wiersz = k => { const { pory } = poryKlienta(k.b.clientPhone), poza = pory.length && !pory.includes(poraGodziny(k.time));
        const stan = { gotowe: '<span class="text-zielony font-bold">Zmienione</span>', czeka: '<span class="font-bold">Czeka na odpowiedź</span>', odmowa: '<span class="text-czerwony font-bold">Nie pasuje, zostaje</span>', nieaktualne: '<span class="t-muted">Nie można już zmienić</span>',
            zajete: `<span class="t-muted">Najpierw: ${k.blokuje?.map(x => escHtml(x.kind === 'break' ? x.serviceName : x.clientName)).join(', ')}</span>`, wyslij: guzikMaly(`wyslijPlan('${k.b.id}')`, 'Poproś') }[k.stan];
        return `<li class="t-sub border rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2"><span class="min-w-0"><strong>${escHtml(k.b.clientName)}</strong><br>${k.stan === 'gotowe' ? k.time : `${k.b.time} <i class="fa-solid fa-arrow-right mx-0.5" aria-hidden="true"></i><span class="sr-only">na</span> <strong class="text-accent">${k.time}</strong>`}${poza ? `<br><span class="t-muted">Uwaga, ${opisPor(k.b.clientPhone).toLowerCase()}</span>` : ''}</span>${stan}</li>`; };
    const doWyslania = kroki.filter(k => k.stan === 'wyslij').length, zajete = kroki.some(k => k.stan === 'zajete');
    ramka(`${naglowek}
        <div class="space-y-1.5" aria-hidden="true">${pasek('Teraz', teraz)}${pasek('Potem', potem)}<div class="flex justify-between t-muted pl-14"><span>${minutesToTime(od)}</span><span>${minutesToTime(doo)}</span></div></div>
        <p>Przerwy teraz: ${opisLuk(teraz)}.<br><strong>Przerwy potem: ${opisLuk(potem)}.</strong></p>
        <ul class="space-y-1.5">${kroki.map(wiersz).join('')}</ul>
        ${zajete ? '<p class="t-muted">Część osób poprosisz dopiero wtedy, gdy ktoś inny zwolni ich nową godzinę. Plan poczeka tutaj.</p>' : ''}
        <div class="flex flex-wrap gap-1.5">${doWyslania > 1 ? guzikMaly('wyslijPlan()', `Przygotuj prośby (${doWyslania})`, 'btn-accent') : ''}${zapisany ? guzikMaly('zapiszPlan(null);renderPlanDnia()', 'Ułóż od nowa') : ''}</div>`);
}
async function wyslijPlan(id){
    const plan = zapisanePlany()[kluczPlanu()] || { uklad: ukladDnia, cele: ulozDzien(currentAdminUser.id, adminSelectedDateIso, ukladDnia) };
    const kroki = krokiPlanu(plan.cele || {}).filter(k => k.stan === 'wyslij' && (!id || k.b.id === id)), ile = kroki.length;
    if(!ile || !confirm(`Poprosić o inną godzinę (${dataTekst(adminSelectedDateIso)})?\n\n${kroki.map(k => `${k.b.clientName}: ${k.time} zamiast ${k.b.time}`).join('\n')}\n\nWizyty zmienią się dopiero po zgodzie.`)) return;
    zapiszPlan(plan);
    const bezMaila = kroki.filter(k => !k.b.clientEmail).length;
    if(await zapisz('plan-dnia', async () => {
        const bledy = [];
        for(const k of kroki) await bazaRpc('staff_ask_move', { p_id: k.b.id, p_date: k.b.date, p_time: k.time }).catch(e => bledy.push(`${k.b.clientName}: ${e.message}`));
        if(bledy.length) throw new Error(`Przygotowane prośby: ${ile - bledy.length} z ${ile}. ${bledy.join(' ')}`);
    }, bezMaila ? bezMaila === ile ? 'Prośby są gotowe. Wyślij je SMS-em z listy nad grafikiem.' : 'Część próśb pójdzie e-mailem. Pozostałe wyślij SMS-em z listy nad grafikiem.' : 'Prośby pójdą e-mailem.')) document.getElementById('prosby-klientow').scrollIntoView({ block: 'nearest' });
}

// ===== PRZYPOMNIENIA O WIZYCIE =====
// Jedno kliknięcie to jeden SMS z telefonu fryzjera. Nic nie wychodzi samo.
const DNI_PRZYPOMNIEN = 4; // tak daleko szukamy następnego dnia z wizytami, żeby objąć niedzielę i święta
let wszystkiePrzypomnienia = false;
const doPrzypomnienia = b => b.status === 'confirmed' && b.kind !== 'break' && !!b.clientPhone && !terminMinal(b.date, b.time);
const kiedyWizyta = iso => { const dzis = czasSalonu().data; return iso === dzis ? 'dziś' : iso === przesunDzien(dzis, 1) ? `jutro (${dataTekst(iso)})` : dataTekst(iso); };
const smsPrzypomnienie = b => `sms:${b.clientPhone}?body=${encodeURIComponent(`Cześć ${imie(b)}! Tu salon AMARO. Przypominamy o wizycie: ${kiedyWizyta(b.date)} o ${b.time}, ${b.staffName}. Jeśli nie możesz przyjść, odpisz lub zadzwoń.`)}`;
function guzikPrzypomnienia(b, tekst = 'Przypomnij SMS-em', klasa = 't-card border'){
    if(!doPrzypomnienia(b)) return '';
    return b.smsReminder ? `<span class="self-center text-zielony font-bold"><i class="fa-solid fa-check mr-1" aria-hidden="true"></i>Przypomniano: ${b.smsReminder === czasSalonu().data ? 'dziś' : dataTekst(b.smsReminder, { day: 'numeric', month: 'long' })}</span>${guzikMaly(`oznaczPrzypomnienie('${b.id}',false)`, 'Nie wysłano')}`
        : `<a href="${escHtml(smsPrzypomnienie(b))}" onclick="oznaczPrzypomnienie('${b.id}',true)" class="touch-scale min-h-[40px] px-3 rounded-lg text-xs font-bold inline-flex items-center justify-center ${klasa}">${tekst}</a>`;
}
// Pozostałe wizyty z dzisiaj i cały najbliższy dzień z wizytami.
function wizytyDoPrzypomnienia(){
    const dzis = czasSalonu().data, lista = wizytyWPanelu().filter(b => doPrzypomnienia(b) && b.date <= przesunDzien(dzis, DNI_PRZYPOMNIEN))
        .sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`)), nastepny = lista.find(b => b.date > dzis)?.date;
    return lista.filter(b => b.date === dzis || b.date === nastepny);
}
function renderPrzypomnienia(){
    const lista = currentAdminUser ? wizytyDoPrzypomnienia() : [], zostalo = lista.filter(b => !b.smsReminder), widoczne = wszystkiePrzypomnienia ? lista : zostalo.slice(0, 5);
    pokazHtml('przypomnienia', !lista.length ? '' : `<div class="t-sub border rounded-2xl p-3.5 space-y-2.5 text-xs">
        <h4 class="font-bold"><i class="fa-solid fa-comment-sms text-accent mr-1" aria-hidden="true"></i> ${zostalo.length ? `Przypomnij o wizycie (${zostalo.length})` : 'Wszyscy mają już przypomnienie'}</h4>
        ${zostalo.length ? '<p class="t-muted">Kliknięcie otwiera gotowy SMS w telefonie, na którym masz ten panel. Wysyłasz go ze swojego numeru.</p>' : ''}
        ${widoczne.map(b => `<div class="t-card border rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2" data-przypomnij="${b.id}"><p class="min-w-0 flex-1 basis-52"><strong>${escHtml(b.clientName)}</strong>, ${kiedyWizyta(b.date)} o ${b.time}<br><span class="t-muted">${escHtml(b.serviceName)}${collabModeActive ? `, ${escHtml(b.staffName)}` : ''}</span></p>
            <div class="flex flex-wrap gap-1.5">${guzikPrzypomnienia(b, 'Wyślij SMS', 'btn-accent')}</div></div>`).join('')}
        ${wszystkiePrzypomnienia || lista.length > widoczne.length ? guzikMaly('wszystkiePrzypomnienia=!wszystkiePrzypomnienia;renderPrzypomnienia()', wszystkiePrzypomnienia ? 'Pokaż mniej' : `Pokaż wszystkie (${lista.length})`) : ''}</div>`);
}
const oznaczPrzypomnienie = (id, wyslane) => zapisz(`wizyta-${id}`, () => bazaRpc('staff_mark_visit_reminded', { p_id: id, p_sent: wyslane }), wyslane ? 'Otwieram SMS. Zapisano przypomnienie.' : 'Cofnięto. Możesz przypomnieć jeszcze raz.');

// ===== KLIENCI, KTÓRZY DAWNO NIE BYLI =====
const CISZA_PO_ZAPROSZENIU = 30; // dni, przez które nie zapraszamy tej samej osoby ponownie
let zaproszeni = {}, wszyscyDawno = false; // zaproszeni: telefon i dzień, z bazy
function dawnoNieBylo(staffId){
    const dzis = czasSalonu().data;
    return bezNastepnejWizyty(staffId, przesunDzien(dzis, -7)).filter(b => !zaproszeni[b.clientPhone] || zaproszeni[b.clientPhone] === dzis || przesunDzien(zaproszeni[b.clientPhone], CISZA_PO_ZAPROSZENIU) <= dzis)
        .sort((a, b) => b.date.localeCompare(a.date));
}
const tygodniTemu = data => Math.round((new Date(czasSalonu().data) - new Date(data)) / 604800000);
function renderDawno(){
    const id = currentAdminUser.id, lista = mozeZarzadzac(id) ? dawnoNieBylo(id) : [], dzis = czasSalonu().data;
    pokazHtml('dawno-nie-byli', !lista.length ? '' : `<div class="t-sub border rounded-2xl p-3.5 space-y-2.5 text-xs">
        <h4 class="font-bold"><i class="fa-solid fa-comment-sms text-accent mr-1" aria-hidden="true"></i> Dawno nie byli (${lista.length})</h4>
        <p class="t-muted">Klienci ze zgodą na zaproszenia, bez nowej wizyty. Po wysłaniu SMS-a znikną stąd na ${CISZA_PO_ZAPROSZENIU} dni.</p>
        ${lista.slice(0, wszyscyDawno ? 200 : 5).map(b => { const tyg = tygodniTemu(b.date), tel = escHtml(b.clientPhone);
            const tekst = `Cześć ${imie(b)}! Tu salon AMARO. Ostatnia wizyta była ${tyg} tyg. temu. Chcesz się umówić na kolejną? Wolne terminy: ${location.origin}${location.pathname} Nie chcesz takich wiadomości? Odpisz NIE.`;
            return `<div class="t-card border rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2" data-dawno="${tel}"><p class="min-w-0 flex-1 basis-52"><strong>${escHtml(b.clientName)}</strong>, ${tyg} tyg. temu<br><span class="t-muted">${escHtml(b.serviceName)}, zalecany cykl: co ${b.freqWeeks} tyg. ${opisPor(b.clientPhone, '')}</span></p>
                <div class="flex flex-wrap gap-1.5">${zaproszeni[b.clientPhone] === dzis ? `<span class="self-center text-zielony font-bold">Zaproszenie: dziś</span>${guzikMaly(`oznaczZaproszenie('${tel}',false)`, 'Nie wysłano')}`
                    : `<a href="${escHtml(`sms:${b.clientPhone}?body=${encodeURIComponent(tekst)}`)}" onclick="oznaczZaproszenie('${tel}',true)" class="touch-scale min-h-[40px] px-3 rounded-lg btn-accent font-bold inline-flex items-center">Wyślij SMS</a>`}${guzikMaly(`umowKlienta('${tel}')`, 'Umów')}</div></div>`; }).join('')}
        ${lista.length > 5 ? guzikMaly('wszyscyDawno=!wszyscyDawno;renderDawno()', wszyscyDawno ? 'Pokaż mniej' : `Pokaż wszystkich (${lista.length})`) : ''}</div>`);
}
const oznaczZaproszenie = (phone, wyslane) => zapisz(`klient-${phone}`, () => bazaRpc('staff_mark_reminded', { p_phone: phone, p_sent: wyslane }), wyslane ? 'Otwieram SMS. Zapisano datę zaproszenia.' : 'Cofnięto. Klient wraca na listę.');

// Link z wiadomości kliknięty, gdy strona jest już otwarta.
function prosbaZAdresu(){
    const link = location.hash.match(/^#prosba=([0-9a-f-]{36})$/i);
    if(link) history.replaceState(null, '', location.pathname);
    return link?.[1];
}
window.addEventListener('hashchange', () => { const id = prosbaZAdresu(); if(id) pokazProsbe(id); });
