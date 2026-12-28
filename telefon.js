// Umawianie przez telefon: prośby klientów o kontakt, godziny poza grafikiem i zwalnianie terminu przez inną osobę.
// Korzysta ze zmiennych i funkcji z index.html, grafik.js oraz podpowiedzi.js.
let doOddzwonienia = [];       // z bazy, tylko dla personelu
let prosbaOTelefon = { klucz: '', id: '' };
const linkTel = numer => `tel:${escHtml(String(numer || '').replace(/[^+\d]/g, ''))}`;

// ===== KLIENT =====
const DALEKO = 30; // dni, po których najbliższy termin uznajemy za odległy
function renderKontakt(){
    if(!selectedService) return;
    const osoba = staff.find(s => s.id === selectedStaff), pory = mojePory();
    const { terminy, pasuja } = polecaneTerminy({ staffId: selectedStaff, czas: getEffectiveClientDuration(), pory, ile: 1 });
    const pilne = !terminy.length || !pasuja || terminy[0].date > przesunDzien(czasSalonu().data, DALEKO);
    const powod = !terminy.length ? 'Nie ma teraz wolnych terminów online.' : !pasuja ? 'O wybranej porze nie ma wolnych terminów online.' : pilne ? 'Najbliższy termin online jest dopiero za ponad miesiąc.' : 'Wolisz ustalić termin przez telefon?';
    pokazHtml('kontakt-telefon', `<div class="${pilne ? 'bg-accent-soft border-accent' : 't-sub'} border p-3 rounded-2xl space-y-2">
        <p class="text-xs"><strong>${powod}</strong>${pilne ? ' Porozmawiaj z salonem. Czasem da się przyjść przed otwarciem, po zamknięciu albo zamienić z kimś godzinę.' : ''}</p>
        <div class="grid grid-cols-2 gap-1.5">
            ${osoba?.phone ? `<a href="${linkTel(osoba.phone)}" data-f="zadzwon" class="touch-scale min-h-[44px] px-2 rounded-xl t-card border font-bold text-[13px] flex items-center justify-center text-center"><i class="fa-solid fa-phone text-accent mr-1.5" aria-hidden="true"></i>Zadzwoń</a>` : ''}
            <button type="button" data-f="oddzwon" onclick="otworzProsbeOTelefon()" class="touch-scale min-h-[44px] px-2 rounded-xl border font-bold text-[13px] ${pilne ? 'btn-accent' : 't-card'}">Poproś o telefon</button>
        </div></div>`);
}
const poleT = id => document.getElementById(`t-${id}`);
function otworzProsbeOTelefon(){
    poleT('usluga').textContent = `${selectedService.name}, ${staff.find(s => s.id === selectedStaff)?.name || ''}`;
    [['imie', 'client-name'], ['telefon', 'client-phone']].forEach(([a, b]) => { poleT(a).value = document.getElementById(b).value; poleT(a).removeAttribute('aria-invalid'); });
    poleT('blad').classList.add('hidden');
    renderPoryTelefonu(); openModal('telefon-modal');
}
function renderPoryTelefonu(){ pokazHtml('t-pory', guzikiPor(mojePory(), p => `zmienMojaPore('${p}');renderPoryTelefonu()`)); }
async function wyslijProsbeOTelefon(){
    const imie = poleT('imie').value.trim(), telefon = poleT('telefon').value.trim(), wiadomosc = poleT('wiadomosc').value.trim(), guzik = poleT('wyslij');
    const blad = (tekst, id) => { poleT('blad').textContent = tekst; poleT('blad').classList.remove('hidden'); if(id){ poleT(id).setAttribute('aria-invalid', 'true'); poleT(id).focus(); } };
    ['imie', 'telefon'].forEach(id => poleT(id).removeAttribute('aria-invalid'));
    if(imie.length < 2) return blad('Podaj imię i nazwisko.', 'imie');
    if(telefon.replace(/\D/g, '').length !== 9) return blad('Podaj poprawny 9-cyfrowy numer telefonu.', 'telefon');
    // Ta sama prośba wysłana ponownie (np. po zerwanym połączeniu) ma ten sam identyfikator, więc nie powstanie druga.
    const klucz = [selectedService.id, clientExtraMinutes, telefon].join('|');
    if(prosbaOTelefon.klucz !== klucz) prosbaOTelefon = { klucz, id: crypto.randomUUID() };
    guzik.disabled = true; guzik.textContent = 'Wysyłam…';
    try {
        await bazaRpc('ask_callback', { p_id: prosbaOTelefon.id, p_service: selectedService.id, p_extra: clientExtraMinutes, p_name: imie, p_phone: telefon, p_dayparts: mojePory(), p_note: wiadomosc });
        prosbaOTelefon = { klucz: '', id: '' };
        localStorage.setItem('amaro_client_name', imie); localStorage.setItem('amaro_client_phone', telefon);
        document.getElementById('client-name').value = imie; document.getElementById('client-phone').value = telefon;
        poleT('wiadomosc').value = '';
        closeModal('telefon-modal'); closeModal('booking-modal');
        showToast('Dziękujemy! Salon oddzwoni, żeby ustalić termin.');
    } catch(e){ blad(e.message); } finally { guzik.disabled = false; guzik.textContent = 'Poproś o telefon'; }
}

// ===== PANEL: DO ODDZWONIENIA =====
const kiedyTekst = t => { const [d, g] = t.split(' '); return `${krotkaData(d)}, ${g}`; };
// Wizyta albo przerwa, która zajmuje podany czas.
const zajmuje = (staffId, data, od, czas, pominId) => bookings.filter(b => czynna(b) && b.staffId === staffId && b.date === data && b.id !== pominId
    && od < timeToMinutes(b.time) + b.durationMin && od + czas > timeToMinutes(b.time));
function renderTelefony(){
    const lista = currentAdminUser ? doOddzwonienia.filter(t => collabModeActive || t.staffId === currentAdminUser.id) : [];
    pokazHtml('prosby-o-telefon', !lista.length ? '' : `<div class="t-sub border border-accent rounded-2xl p-3.5 space-y-2.5 text-xs">
        <h4 class="font-bold"><i class="fa-solid fa-phone text-accent mr-1" aria-hidden="true"></i> Do oddzwonienia (${lista.length})</h4>
        ${lista.map(t => {
            const wolny = t.date && !terminMinal(t.date, t.time) && !zajmuje(t.staffId, t.date, timeToMinutes(t.time), t.durationMin).length;
            return `<div class="t-card border rounded-xl p-3 space-y-2" data-telefon="${t.id}">
            <p><strong>${escHtml(t.clientName)}</strong>, ${telefonTekst(t.clientPhone)}<br>${escHtml(t.serviceName)} (${formatDuration(t.durationMin)})${collabModeActive ? `, ${escHtml(t.staffName)}` : ''}<br>
                <span class="t-muted">Od: ${kiedyTekst(t.created)}.${t.dayparts.length ? ` Pasuje: ${nazwyPor(t.dayparts)}.` : ''}${t.attempts ? ` Bez odpowiedzi: ${t.attempts}, ostatnio ${kiedyTekst(t.lastAttempt)}.` : ''}</span></p>
            ${t.note ? `<p class="break-words">„${escHtml(t.note)}”</p>` : ''}
            ${t.date ? `<p class="font-semibold">Czeka na termin: ${dataTekst(t.date)}, ${t.time}. ${wolny ? '<span class="text-zielony">Jest już wolny.</span>' : terminMinal(t.date, t.time) ? 'Ta godzina minęła.' : 'Jeszcze zajęty.'}</p>` : ''}
            <div class="flex flex-wrap gap-1.5">
                <a href="${linkTel(t.clientPhone)}" class="touch-scale min-h-[40px] px-3 rounded-lg btn-accent font-bold inline-flex items-center">Zadzwoń</a>
                ${guzikMaly(`umowZTelefonu('${t.id}')`, 'Umów wizytę', 't-card border border-accent')}${guzikMaly(`nieOdbiera('${t.id}')`, 'Nie odbiera')}${guzikMaly(`usunTelefon('${t.id}')`, 'Usuń z listy')}
            </div></div>`; }).join('')}</div>`);
}
function umowZTelefonu(id){
    const t = doOddzwonienia.find(x => x.id === id);
    if(!t) return;
    const aktualny = t.date && !terminMinal(t.date, t.time), pierwszy = aktualny ? null : polecaneTerminy({ staffId: t.staffId, czas: t.durationMin, pory: t.dayparts, dni: DNI_FORMULARZA, ile: 1, personel: true }).terminy[0];
    dodajWizyte({ staffId: t.staffId, serviceId: t.serviceId, date: aktualny ? t.date : pierwszy?.date || czasSalonu().data, time: aktualny ? t.time : '',
        klient: { name: t.clientName, phone: telefonTekst(t.clientPhone), durationMin: t.durationMin, telefon: t } });
}
const nieOdbiera = id => zapisz(`telefon-${id}`, () => bazaRpc('staff_callback_missed', { p_id: id }), 'Zapisano. Prośba zostaje na liście.');
function usunTelefon(id){
    const t = doOddzwonienia.find(x => x.id === id);
    if(t && confirm(`Usunąć z listy: ${t.clientName}, ${telefonTekst(t.clientPhone)}? Tego nie da się cofnąć.`)) zapisz(`telefon-${id}`, () => bazaRpc('staff_close_callback', { p_id: id }), 'Usunięto z listy.');
}

// ===== FORMULARZ: PRZED OTWARCIEM I PO ZAMKNIĘCIU =====
// Fryzjer sam decyduje, czy przyjść wcześniej albo zostać dłużej. Klient tych godzin nie widzi.
const POZA = [30, 60, 90];
function godzinyPozaGrafikiem(osoba, data, czas, pominId){
    const g = getDayScheduleForStaff(osoba, data);
    if(!g.open) return { przed: [], po: [] };
    const od = timeToMinutes(g.start), doo = timeToMinutes(g.end);
    const wolne = lista => [...new Set(lista)].filter(m => m >= 0 && m + czas <= 1440 && !terminMinal(data, minutesToTime(m)) && !zajmuje(osoba, data, m, czas, pominId).length).sort((a, b) => a - b);
    return { przed: wolne(POZA.map(m => od - m)), po: wolne([...POZA.map(m => doo + m - czas), doo].filter(m => m >= od)) };
}
function renderPozaGrafikiem(osoba, data, czas){
    if(!osoba || !data || formularz.kind === 'break' || pole('pola').disabled) return pokazHtml('w-poza', '');
    const { przed, po } = godzinyPozaGrafikiem(osoba, data, czas, formularz.id), godz = pole('godzina').value;
    const rzad = (tytul, lista) => !lista.length ? '' : `<div class="flex flex-wrap items-center gap-1.5"><span class="text-xs t-muted w-full">${tytul}</span>${lista.map(m => { const t = minutesToTime(m);
        return `<button type="button" data-f="poza-${t}" onclick="pole('godzina').value='${t}';sprawdzTermin()" class="touch-scale min-h-[40px] px-2.5 rounded-lg border border-dashed text-xs font-bold ${t === godz ? 'btn-accent' : 't-card'}">${t}–${minutesToTime(m + czas)}</button>`; }).join('')}</div>`;
    pokazHtml('w-poza', przed.length || po.length ? `<div class="space-y-1.5">${rzad('Przyjdź wcześniej:', przed)}${rzad('Zostań dłużej:', po)}</div>` : '');
}

// ===== FORMULARZ: PRZESUNIĘCIE INNEJ OSOBY =====
// Trzy najbliższe godziny tego samego dnia, na które można przenieść klienta zajmującego termin.
function godzinyDlaZajmujacego(b, od, czas){
    const wlasciwy = timeToMinutes(b.time);
    return getAvailableSlotsForService(b.staffId, b.date, b.durationMin, true, b.id).filter(t => { const m = timeToMinutes(t);
        return t !== b.time && !terminMinal(b.date, t) && (m >= od + czas || m + b.durationMin <= od); })
        .sort((x, y) => Math.abs(timeToMinutes(x) - wlasciwy) - Math.abs(timeToMinutes(y) - wlasciwy)).slice(0, 3).sort();
}
function przesuniecieInnego(osoba, data, godz, czas){
    if(formularz.kind !== 'visit') return '';
    const zajete = zajmuje(osoba, data, timeToMinutes(godz), czas, formularz.id), b = zajete[0];
    if(zajete.length !== 1 || b.kind === 'break' || terminMinal(b.date, b.time)) return '';
    if(otwartaDla(b.id)) return `<p>${escHtml(b.clientName)} ma już prośbę o ${otwartaDla(b.id).time}. Czekamy na odpowiedź.</p>`;
    if(!kontakt(b) || odmowilDla(b.id)) return '';
    const godziny = godzinyDlaZajmujacego(b, timeToMinutes(godz), czas);
    return !godziny.length ? '' : `<p class="font-bold">Poproś o inną godzinę: ${escHtml(b.clientName)} (teraz ${b.time})</p><div class="flex flex-wrap gap-1.5">${godziny.map(t => guzikMaly(`zwolnijTermin('${b.id}','${t}')`, t)).join('')}</div>
        <p class="t-muted">Ten termin zwolni się dopiero po zgodzie.${formularz.id ? '' : ' Do tego czasu nowy klient poczeka na liście „Do oddzwonienia”.'}</p>`;
}
async function zwolnijTermin(id, time){
    const f = formularz, b = bookings.find(x => x.id === id), data = pole('data').value, godz = pole('godzina').value;
    const imie = pole('klient').value.trim(), tel = pole('telefon').value.replace(/\D/g, '');
    if(!f.id && (imie.length < 2 || tel.length !== 9)){ showToast('Wpisz najpierw imię i telefon nowego klienta, żeby do niego wrócić.', true); return pole(imie.length < 2 ? 'klient' : 'telefon').focus(); }
    if(!b || !confirm(`Poprosić klienta: ${b.clientName}, o przyjście o ${time} zamiast o ${b.time}? Wizyta zmieni się dopiero po zgodzie.`)) return;
    if(await zapisz(`wizyta-${id}`, async () => {
        await bazaRpc('staff_ask_move', { p_id: id, p_date: b.date, p_time: time });
        if(!f.id) await bazaRpc('staff_save_callback', { p_id: f.telefon?.id || crypto.randomUUID(), p_service: Number(pole('usluga').value), p_duration: Number(pole('czas').value), p_name: imie, p_phone: tel, p_date: data, p_time: godz })
            .catch(e => { throw new Error(`Prośba jest przygotowana, ale nowy klient nie trafił na listę. ${e.message}`); });
        closeModal('wizyta-modal');
    }, poProsbie(b))) document.getElementById('prosby-klientow').scrollIntoView({ block: 'nearest' });
}
