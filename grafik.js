// Grafik w panelu fryzjera: oś czasu dnia i tygodnia oraz formularz wizyty i przerwy.
// Korzysta ze zmiennych i funkcji z index.html (bookings, services, zapisz, openModal i inne).
const PX_NA_MINUTE = 64 / 60, KROK = 15;
let grafikWidok = window.innerWidth >= 1024 ? 'tydzien' : 'dzien';
let formularz = null;      // { id, kind, przed } podczas dodawania lub edycji
let przeciaganie = null;   // wizyta przesuwana myszą
let zakresGrafiku = [540, 1260];

const przerwaWGrafiku = b => b.kind === 'break';
const przesunDzien = (iso, ile) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + ile); return toIsoDate(d); };

// ===== WIDOK =====
function ustawWidokGrafiku(widok){ grafikWidok = widok; renderGrafik(); }
function przesunGrafik(kierunek){ wybierzDzienGrafiku(przesunDzien(adminSelectedDateIso, kierunek * (grafikWidok === 'tydzien' ? 7 : 1))); }
function wybierzDzienGrafiku(iso){
    if(!iso) return;
    const [r, m] = iso.split('-').map(Number);
    adminCalDate = new Date(r, m - 1, 1);
    selectAdminDay(iso);
}
function kolumnyGrafiku(){
    if(grafikWidok === 'tydzien'){
        const pon = toIsoDate(getMonday(new Date(adminSelectedDateIso + 'T12:00:00')));
        return Array.from({ length: 7 }, (_, i) => { const date = przesunDzien(pon, i); return { date, staffId: currentAdminUser.id, tytul: dataTekst(date, { weekday:'short', day:'numeric', month:'numeric' }) }; });
    }
    return (collabModeActive ? staff : [currentAdminUser]).map(s => ({ date: adminSelectedDateIso, staffId: s.id, tytul: s.name }));
}
function renderGrafik(){
    if(!currentAdminUser || przeciaganie) return;
    const kolumny = kolumnyGrafiku(), dzis = czasSalonu();
    document.getElementById('grafik-tytul').textContent = grafikWidok === 'tydzien'
        ? `${dataTekst(kolumny[0].date, { day:'numeric', month:'long' })} – ${dataTekst(kolumny[6].date, { day:'numeric', month:'long', year:'numeric' })}`
        : dataTekst(adminSelectedDateIso, { weekday:'long', day:'numeric', month:'long', year:'numeric' });
    ['dzien','tydzien'].forEach(w => { const p = document.getElementById(`grafik-widok-${w}`); p.setAttribute('aria-pressed', w === grafikWidok); p.className = `touch-scale min-h-[40px] px-3 rounded-lg text-xs font-bold ${w === grafikWidok ? 'btn-accent' : 't-card border'}`; });

    const wpisy = kolumny.map(k => bookings.filter(b => b.staffId === k.staffId && b.date === k.date));
    const godziny = kolumny.map(k => getDayScheduleForStaff(k.staffId, k.date));
    const otwarte = godziny.filter(g => g.open), wszystkie = wpisy.flat();
    const od = Math.min(...otwarte.map(g => timeToMinutes(g.start)), ...wszystkie.map(b => timeToMinutes(b.time)), 600);
    const doo = Math.max(...otwarte.map(g => timeToMinutes(g.end)), ...wszystkie.map(b => timeToMinutes(b.time) + b.durationMin), 1080);
    zakresGrafiku = [Math.floor(od / 60) * 60, Math.min(1440, Math.ceil(doo / 60) * 60)];
    const [start, koniec] = zakresGrafiku, y = min => (min - start) * PX_NA_MINUTE, wys = y(koniec);
    const skala = Array.from({ length: (koniec - start) / 60 }, (_, i) => `<span style="top:${i * 60 * PX_NA_MINUTE}px">${minutesToTime(start + i * 60)}</span>`).join('');

    pokazHtml('grafik-siatka', `<div class="grafik-tabela" style="grid-template-columns:44px repeat(${kolumny.length},minmax(${kolumny.length > 1 ? 112 : 200}px,1fr))">
        <div class="grafik-naglowek grafik-rog"></div>
        ${kolumny.map((k, i) => `<button type="button" class="grafik-naglowek ${k.date === dzis.data ? 'text-accent' : ''}" ${grafikWidok === 'tydzien' ? `onclick="grafikWidok='dzien';wybierzDzienGrafiku('${k.date}')" aria-label="Pokaż ${dataTekst(k.date)}"` : 'disabled'}>${escHtml(k.tytul)}<small>${godziny[i].open ? `${godziny[i].start}–${godziny[i].end}` : godziny[i].blocked ? 'Urlop' : godziny[i].holiday ? 'Święto' : 'Zamknięte'}</small></button>`).join('')}
        <div class="grafik-skala" style="height:${wys}px" aria-hidden="true">${skala}</div>
        ${kolumny.map((k, i) => {
            const g = godziny[i], zamkniete = g.open ? [[start, timeToMinutes(g.start)], [timeToMinutes(g.end), koniec]] : [[start, koniec]];
            return `<div class="grafik-kolumna" data-staff="${escHtml(k.staffId)}" data-date="${k.date}" style="height:${wys}px">
                ${zamkniete.filter(([a, b]) => b > a).map(([a, b]) => `<i class="grafik-zamkniete" style="top:${y(a)}px;height:${(b - a) * PX_NA_MINUTE}px"></i>`).join('')}
                ${k.date === dzis.data && dzis.minuty > start && dzis.minuty < koniec ? `<i class="grafik-teraz" style="top:${y(dzis.minuty)}px"></i>` : ''}
                ${wolneMiedzyWizytami(wpisy[i], g, k.date, dzis).map(([a, b]) => `<i class="grafik-wolne" style="top:${y(a)}px;height:${(b - a) * PX_NA_MINUTE - 1}px"><span>${formatDuration(b - a)}</span></i>`).join('')}
                ${wpisy[i].map(b => wpisGrafiku(b, y)).join('')}
            </div>`;
        }).join('')}
    </div>`);
}
// Wolny czas w godzinach pracy: przed pierwszą wizytą, między wizytami i po ostatniej. Miniony czas pomijamy.
function wolneMiedzyWizytami(wpisy, g, data, dzis){
    if(!g.open || data < dzis.data) return [];
    const koniec = timeToMinutes(g.end), luki = [];
    let od = Math.max(timeToMinutes(g.start), data === dzis.data ? Math.ceil(dzis.minuty / 5) * 5 : 0);
    const zajete = wpisy.filter(b => czynna(b) || b.status === 'completed').map(b => [timeToMinutes(b.time), timeToMinutes(b.time) + b.durationMin]).sort((a, b) => a[0] - b[0]);
    [...zajete, [koniec, koniec]].forEach(([a, b]) => { const do_ = Math.min(a, koniec); if(do_ - od >= KROK) luki.push([od, do_]); od = Math.max(od, b); });
    return luki;
}
function wpisGrafiku(b, y){
    const od = timeToMinutes(b.time), godz = `${b.time}–${minutesToTime(od + b.durationMin)}`, klasa = przerwaWGrafiku(b) ? 'przerwa' : b.status;
    const nazwa = przerwaWGrafiku(b) ? b.serviceName : b.clientName, stan = przerwaWGrafiku(b) ? 'Przerwa' : STATUSY[b.status][0];
    return `<button type="button" class="grafik-wizyta grafik-${klasa}" data-id="${b.id}" data-f="g-${b.id}" onclick="edytujWizyte('${b.id}')"
        style="top:${y(od)}px;height:${Math.max(16, b.durationMin * PX_NA_MINUTE - 1)}px" aria-label="${escHtml(`${godz}, ${nazwa}, ${b.serviceName}, ${stan}`)}">
        <span><b>${godz}</b> ${escHtml(nazwa)}</span>${przerwaWGrafiku(b) ? '' : `<span>${escHtml(b.serviceName)}</span>`}${b.status === 'pending' ? '<span>Oczekuje</span>' : ''}${otwartaDla(b.id) ? `<span>Prośba: ${otwartaDla(b.id).time}</span>` : ''}</button>`;
}

// ===== KLIKANIE I PRZESUWANIE =====
const minutaZMyszy = (kolumna, clientY) => zakresGrafiku[0] + (clientY - kolumna.getBoundingClientRect().top) / PX_NA_MINUTE;
function klikGrafiku(e){
    const kolumna = e.target.closest('.grafik-kolumna');
    if(!kolumna || e.target.closest('.grafik-wizyta')) return;
    const min = Math.floor(minutaZMyszy(kolumna, e.clientY) / KROK) * KROK;
    dodajWizyte({ staffId: kolumna.dataset.staff, date: kolumna.dataset.date, time: minutesToTime(min) });
}
// Przesuwanie działa myszą. Na telefonie palec przewija grafik, a termin zmienia się w formularzu.
function zacznijPrzesuwanie(e){
    const el = e.target.closest('.grafik-wizyta'), b = el && bookings.find(x => x.id === el.dataset.id);
    if(!b || !czynna(b) || e.pointerType !== 'mouse' || e.button !== 0) return;
    przeciaganie = { b, el, x: e.clientX, y: e.clientY, chwyt: e.clientY - el.getBoundingClientRect().top, cel: null };
    window.addEventListener('pointermove', przesuwaj);
    window.addEventListener('pointerup', zakonczPrzesuwanie, { once: true });
    window.addEventListener('pointercancel', przerwijPrzesuwanie, { once: true });
}
function przesuwaj(e){
    const p = przeciaganie;
    if(!p.trwa && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 6) return;
    p.trwa = true; p.el.classList.add('grafik-przesuwana');
    const kolumna = document.elementsFromPoint(e.clientX, e.clientY).find(x => x.classList?.contains('grafik-kolumna'));
    if(!kolumna){ p.cel = null; return; }
    const min = Math.max(zakresGrafiku[0], Math.min(zakresGrafiku[1] - p.b.durationMin, Math.round(minutaZMyszy(kolumna, e.clientY - p.chwyt) / KROK) * KROK));
    p.cel = { staffId: kolumna.dataset.staff, date: kolumna.dataset.date, time: minutesToTime(min) };
    kolumna.append(p.el); p.el.style.top = `${(min - zakresGrafiku[0]) * PX_NA_MINUTE}px`;
    p.el.querySelector('b').textContent = `${p.cel.time}–${minutesToTime(min + p.b.durationMin)}`;
}
function przerwijPrzesuwanie(){
    window.removeEventListener('pointermove', przesuwaj); window.removeEventListener('pointerup', zakonczPrzesuwanie); window.removeEventListener('pointercancel', przerwijPrzesuwanie);
    const p = przeciaganie; przeciaganie = null;
    if(p?.trwa){ document.getElementById('grafik-siatka').ostatniHtml = ''; renderGrafik(); }
    return p;
}
function zakonczPrzesuwanie(){
    const { b, cel, trwa } = przerwijPrzesuwanie();
    if(!trwa) return;
    // Po puszczeniu myszy przeglądarka wysyła jeszcze kliknięcie, które otworzyłoby formularz.
    const bezKliku = x => { x.stopPropagation(); x.preventDefault(); };
    window.addEventListener('click', bezKliku, { capture: true, once: true }); setTimeout(() => window.removeEventListener('click', bezKliku, true));
    if(!cel || (cel.staffId === b.staffId && cel.date === b.date && cel.time === b.time)) return;
    if(cel.staffId !== b.staffId && !przerwaWGrafiku(b)){ setTimeout(() => edytujWizyte(b.id, cel)); return; } // inna osoba to inna usługa i cena
    const kto = przerwaWGrafiku(b) ? 'przerwę' : `wizytę: ${b.clientName}`;
    setTimeout(() => {
        if(!confirm(`Przenieść ${kto} na ${dataTekst(cel.date)}, ${cel.time}?${b.clientEmail ? ' Klient dostanie e-mail o zmianie.' : ''}`)) return;
        zapisz(`wizyta-${b.id}`, () => przerwaWGrafiku(b)
            ? bazaRpc('staff_save_break', { p_id:b.id, p_staff:cel.staffId, p_date:cel.date, p_time:cel.time, p_duration:b.durationMin, p_label:b.serviceName })
            : bazaRpc('staff_save_visit', { p_id:b.id, p_service:b.serviceId, p_date:cel.date, p_time:cel.time, p_duration:b.durationMin, p_price_from:b.priceFrom, p_price_to:b.priceTo,
                p_name:b.clientName, p_phone:b.clientPhone, p_email:b.clientEmail, p_note:b.note }), 'Zmieniono termin.');
    });
}

// ===== FORMULARZ =====
const pole = id => document.getElementById(`w-${id}`);
function dodajWizyte({ staffId = currentAdminUser.id, date = adminSelectedDateIso, time = '', klient = null, serviceId = null } = {}){
    const usluga = services.find(s => s.id === serviceId) || services.find(s => s.specialistId === staffId);
    otworzFormularz({ id: null, kind: 'visit', telefon: klient?.telefon }, { staffId, serviceId: usluga?.id, date, time, durationMin: usluga?.durationMin || 60, price: usluga?.price || '', ...klient });
}
function edytujWizyte(id, zmiana = {}){
    const b = bookings.find(x => x.id === id);
    if(!b) return;
    const dane = { ...b, name: b.clientName, phone: telefonTekst(b.clientPhone), email: b.clientEmail, ...zmiana };
    if(dane.staffId !== b.staffId){
        const jego = services.filter(s => s.specialistId === dane.staffId), u = jego.find(s => s.name === b.serviceName) || jego[0];
        if(!u) return showToast('Ta osoba nie ma jeszcze usług w cenniku.', true);
        Object.assign(dane, { serviceId: u.id, durationMin: u.durationMin, price: u.price });
    }
    otworzFormularz({ id, kind: b.kind, przed: b }, dane);
}
function otworzFormularz(stan, d){
    formularz = stan;
    const b = stan.przed, moja = b && mozeZarzadzac(b.staffId); // cudzą wizytę można przełożyć, ale nie odwołać
    const wycofana = b?.serviceId && !services.some(s => s.id === b.serviceId) ? [{ id: b.serviceId, name: b.serviceName, specialistId: b.staffId, price: b.price }] : [];
    pole('usluga').innerHTML = staff.map(o => `<optgroup label="${escHtml(o.name)}">${[...wycofana, ...services].filter(s => s.specialistId === o.id).map(s => `<option value="${s.id}">${escHtml(s.name)} (${escHtml(s.price)})</option>`).join('')}</optgroup>`).join('');
    pole('osoba').innerHTML = staff.map(o => `<option value="${escHtml(o.id)}">${escHtml(o.name)}</option>`).join('');
    pole('usluga').value = d.serviceId ?? ''; pole('osoba').value = d.staffId;
    ustawCzas(d.durationMin);
    pole('data').value = d.date; pole('godzina').value = d.time; pole('cena').value = d.price || '';
    pole('klient').value = d.name || ''; pole('telefon').value = d.phone || ''; pole('email').value = d.email || ''; pole('uwagi').value = d.note || '';
    pole('opis').value = stan.kind === 'break' ? d.serviceName || '' : '';
    pole('podpowiedzi').innerHTML = listaKlientow().map(k => `<option value="${escHtml(`${k.name}, ${telefonTekst(k.phone)}`)}"></option>`).join('');
    pole('podsumowanie').innerHTML = b && b.kind === 'visit' ? `<div class="flex items-center justify-between gap-2">${etykietaStatusu(b)}${b.clientPhone ? `<a href="tel:${escHtml(b.clientPhone)}" class="font-bold text-accent py-2"><i class="fa-solid fa-phone mr-1" aria-hidden="true"></i>Zadzwoń</a>` : ''}</div>${buildOneLineClientSummary(b.clientPhone, b.id, b.freqWeeks)}` : stan.telefon?.note ? `<p class="t-sub border rounded-xl p-3 text-xs break-words"><strong>Wiadomość od klienta:</strong> ${escHtml(stan.telefon.note)}</p>` : '';
    const minela = b && terminMinal(b.date, b.time), zamknieta = b && !czynna(b);
    pole('pola').disabled = !!zamknieta;
    pole('rodzaj').classList.toggle('hidden', !!b);
    const guzik = (akcja, tekst, klasa = 't-sub border') => `<button type="button" onclick="${akcja}" class="touch-scale min-h-[44px] px-3 rounded-xl ${klasa} font-bold text-xs">${tekst}</button>`;
    pole('akcje').innerHTML = !b ? '' : [
        moja && !zamknieta && guzik(`closeModal('wizyta-modal');cancelBooking('${b.id}')`, b.kind === 'break' ? 'Usuń przerwę' : 'Odwołaj', 'bg-red-500/10 text-czerwony'),
        moja && b.kind === 'visit' && minela && !zamknieta && guzik(`closeModal('wizyta-modal');oznaczWizyte('${b.id}','completed')`, 'Odbyta') + guzik(`closeModal('wizyta-modal');oznaczWizyte('${b.id}','no_show')`, 'Nie było'),
        b.kind === 'visit' && guzik(`umowKolejna('${b.id}')`, 'Umów kolejną')].filter(Boolean).join('');
    ustawRodzaj(stan.kind);
    openModal('wizyta-modal');
}
function ustawRodzaj(kind){
    formularz.kind = kind;
    const przerwa = kind === 'break', nowa = !formularz.id;
    document.querySelectorAll('#wizyta-modal .tylko-wizyta').forEach(e => e.classList.toggle('hidden', przerwa));
    document.querySelectorAll('#wizyta-modal .tylko-przerwa').forEach(e => e.classList.toggle('hidden', !przerwa));
    ['visit','break'].forEach(k => { const p = pole(`rodzaj-${k}`); p.setAttribute('aria-pressed', k === kind); p.className = `touch-scale min-h-[44px] rounded-xl text-sm font-bold ${k === kind ? 'btn-accent' : 't-card border'}`; });
    pole('tytul').textContent = przerwa ? (nowa ? 'Dodaj przerwę' : 'Przerwa') : nowa ? 'Dodaj wizytę' : 'Wizyta';
    const zapiszBtn = pole('zapisz');
    zapiszBtn.textContent = nowa ? (przerwa ? 'Dodaj przerwę' : 'Dodaj wizytę') : formularz.przed.status === 'pending' ? 'Zapisz i zatwierdź' : 'Zapisz zmiany';
    zapiszBtn.classList.toggle('hidden', pole('pola').disabled);
    sprawdzTermin();
}
// Co 5 minut do 2 godzin, dalej rzadziej. Fryzjer może wpisać czas inny niż w cenniku.
const CZASY = [...Array.from({ length: 23 }, (_, i) => 10 + i * 5), 135, 150, 165, 180, 210, 240, 300, 360];
function ustawCzas(min){ pole('czas').innerHTML = opcjeCzasu(CZASY, Number(min) || 60).map(m => `<option value="${m}" ${m === Number(min) ? 'selected' : ''}>${formatDuration(m)}</option>`).join(''); }
function zmienUslugeWizyty(){
    const u = services.find(s => s.id === Number(pole('usluga').value));
    if(u){ ustawCzas(u.durationMin); pole('cena').value = u.price; }
    sprawdzTermin();
}
const osobaFormularza = () => formularz.kind === 'break' ? pole('osoba').value : services.find(s => s.id === Number(pole('usluga').value))?.specialistId || formularz.przed?.staffId;

// Mówi od razu, czy termin jest wolny. Zajętego nie da się zapisać, a poza godzinami pracy decyduje fryzjer.
function sprawdzTermin(){
    const osoba = osobaFormularza(), data = pole('data').value, godz = pole('godzina').value, czas = Number(pole('czas').value), info = pole('termin');
    const wolne = data && osoba ? getAvailableSlotsForService(osoba, data, czas, true, formularz.id).filter(t => !terminMinal(data, t)) : [];
    pole('wolne').innerHTML = wolne.length && !pole('pola').disabled ? `<span class="text-xs t-muted w-full">Wolne godziny:</span>${wolne.map(t => `<button type="button" onclick="pole('godzina').value='${t}';sprawdzTermin()" class="touch-scale min-h-[40px] px-2.5 rounded-lg border text-xs font-bold ${t === godz ? 'btn-accent' : 't-card'}">${t}</button>`).join('')}` : '';
    let tekst = '', zle = false, kolizja = null;
    if(data && godz){
        const od = timeToMinutes(godz), g = getDayScheduleForStaff(osoba, data);
        kolizja = bookings.filter(b => czynna(b) && b.staffId === osoba && b.date === data && b.id !== formularz.id && od < timeToMinutes(b.time) + b.durationMin && od + czas > timeToMinutes(b.time)).sort((a, b) => a.time.localeCompare(b.time))[0];
        if(kolizja){ zle = true; tekst = `Ten czas nachodzi na: ${kolizja.time}–${minutesToTime(timeToMinutes(kolizja.time) + kolizja.durationMin)}, ${przerwaWGrafiku(kolizja) ? kolizja.serviceName : kolizja.clientName}.`; }
        else if(!g.open) tekst = 'Ten dzień jest w grafiku wolny od pracy. Możesz zapisać mimo to.';
        else if(od < timeToMinutes(g.start) || od + czas > timeToMinutes(g.end)) tekst = `To poza godzinami pracy (${g.start}–${g.end}). Możesz zapisać mimo to.`;
        else if(!formularz.id && terminMinal(data, godz)) tekst = 'Ta godzina już minęła. Możesz dopisać wizytę do historii.';
    }
    if(pole('pola').disabled) tekst = '';
    info.textContent = tekst; info.className = tekst ? `text-xs font-semibold rounded-xl p-2.5 ${zle ? 'bg-red-50 text-red-800' : 'bg-amber-100 text-amber-900'}` : 'hidden';
    renderWyjscia(kolizja, osoba, data, godz, czas); renderPolecane(osoba, data, czas); renderPozaGrafikiem(osoba, data, czas);
    return !zle;
}

// Klienci z dotychczasowych wizyt. Wybór z listy uzupełnia telefon i e-mail.
function listaKlientow(){
    const mapa = new Map();
    [...bookings].sort((a, b) => a.date.localeCompare(b.date)).forEach(b => { if(b.clientPhone && !przerwaWGrafiku(b)) mapa.set(b.clientPhone, { name: b.clientName, phone: b.clientPhone, email: b.clientEmail || mapa.get(b.clientPhone)?.email || '' }); });
    return [...mapa.values()].sort((a, b) => a.name.localeCompare(b.name, 'pl'));
}
function wybierzKlienta(){
    const k = listaKlientow().find(x => `${x.name}, ${telefonTekst(x.phone)}` === pole('klient').value);
    if(k){ pole('klient').value = k.name; pole('telefon').value = telefonTekst(k.phone); pole('email').value = k.email; }
    sprawdzTermin();
}
function umowKolejna(id){
    const b = bookings.find(x => x.id === id);
    closeModal('wizyta-modal');
    const zaCykl = przesunDzien(b.date, (b.freqWeeks || 4) * 7), dzis = czasSalonu().data;
    dodajWizyte({ staffId: b.staffId, serviceId: b.serviceId, date: zaCykl > dzis ? zaCykl : dzis, time: b.time, klient: { name: b.clientName, phone: telefonTekst(b.clientPhone), email: b.clientEmail } });
}
function umowKlienta(phone){
    const k = listaKlientow().find(x => x.phone === phone), ost = bookings.filter(b => b.clientPhone === phone).sort((a, b) => b.date.localeCompare(a.date))[0];
    if(k) dodajWizyte({ staffId: ost.staffId, serviceId: ost.serviceId, klient: { name: k.name, phone: telefonTekst(k.phone), email: k.email } });
}

async function zapiszWizyte(){
    const f = formularz, data = pole('data').value, godz = pole('godzina').value, czas = Number(pole('czas').value);
    const blad = (tekst, id) => { showToast(tekst, true); pole(id).focus(); };
    if(!data) return blad('Wybierz dzień.', 'data');
    if(!godz) return blad('Wybierz godzinę.', 'godzina');
    if(!sprawdzTermin()) return blad(pole('termin').textContent, 'godzina');
    if(f.kind === 'break'){
        const ok = await zapisz(f.id ? `wizyta-${f.id}` : 'nowa-przerwa', async () => {
            await bazaRpc('staff_save_break', { p_id:f.id, p_staff:pole('osoba').value, p_date:data, p_time:godz, p_duration:czas, p_label:pole('opis').value });
            closeModal('wizyta-modal');
        }, f.id ? 'Zapisano przerwę.' : 'Dodano przerwę.');
        return ok;
    }
    const cena = cenaZTekstu(pole('cena').value), tel = pole('telefon').value.replace(/\D/g, ''), email = pole('email').value.trim();
    if(!pole('usluga').value) return blad('Wybierz usługę.', 'usluga');
    if(!pole('klient').value.trim()) return blad('Wpisz imię klienta.', 'klient');
    if(tel && tel.length !== 9) return blad('Numer telefonu musi mieć 9 cyfr. Możesz też zostawić to pole puste.', 'telefon');
    if(email && !pole('email').checkValidity()) return blad('Popraw adres e-mail albo zostaw to pole puste.', 'email');
    if(!cena) return blad('Wpisz cenę liczbą, na przykład 120 albo 120 – 140.', 'cena');
    const prosba = f.prosba;
    return zapisz(f.id ? `wizyta-${f.id}` : 'nowa-wizyta', async () => {
        const id = await bazaRpc('staff_save_visit', { p_id:f.id, p_service:Number(pole('usluga').value), p_date:data, p_time:godz, p_duration:czas, p_price_from:cena.od, p_price_to:cena.do,
            p_name:pole('klient').value.trim(), p_phone:tel, p_email:email, p_note:pole('uwagi').value.trim() });
        closeModal('wizyta-modal');
        // Wizyta jest już zapisana, więc błąd prośby jej nie cofa.
        if(prosba) await bazaRpc('staff_ask_move', { p_id:prosba.id, p_date:prosba.date, p_time:prosba.time, p_extend:id, p_extend_to:prosba.wydluz })
            .catch(e => { throw new Error(`Wizyta jest zapisana, ale prośba nie wyszła. ${e.message}`); });
        if(f.telefon) await bazaRpc('staff_close_callback', { p_id:f.telefon.id })
            .catch(e => { throw new Error(`Wizyta jest zapisana, ale klient został na liście „Do oddzwonienia”. ${e.message}`); });
    }, prosba ? `Zapisano wizytę. ${poProsbie(prosba.kto)}` : !f.id ? 'Dodano wizytę.' : f.przed.status === 'pending' ? 'Wizyta zatwierdzona!' : 'Zapisano zmiany wizyty.');
}

document.addEventListener('DOMContentLoaded', () => {
    const siatka = document.getElementById('grafik-siatka');
    siatka.addEventListener('click', klikGrafiku);
    siatka.addEventListener('pointerdown', zacznijPrzesuwanie);
});
