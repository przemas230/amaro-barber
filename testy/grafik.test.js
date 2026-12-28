// Testy w przeglądarce: grafik fryzjera, konto klienta i zmiana terminu.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { otworz, zaloguj, zamknij, pool, siec, rpc, KLIENT } = require('./przegladarka.js');

const ADMIN = '00000000-0000-0000-0000-00000000000a', TELEFON = { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true };
let sroda, czwartek;
before(async () => {
  execFileSync('sh', [__dirname + '/baza-testowa.sh'], { stdio: 'inherit' });
  // Środa i czwartek tego samego tygodnia, oba bez święta.
  [sroda, czwartek] = Object.values((await pool.query(`select d::date::text a, (d::date+1)::text b from generate_series(current_date+3, current_date+27, '1 day') d where extract(dow from d)=3 and not exists (select 1 from holidays where day in (d::date, d::date+1)) limit 1`)).rows[0]);
});
after(zamknij);
beforeEach(async () => {
  Object.assign(siec, { odcieta: false, logowanie: { phone: true, google: true }, wyslaneKody: [], google: [] });
  await pool.query(`truncate bookings, notifications, client_notes, private.rate_events cascade`); await pool.query('delete from auth.users where id=$1', [KLIENT]);
});
const toast = (s, re) => s.waitForFunction(x => new RegExp(x).test(document.getElementById('ogloszenie').textContent), re.source, { timeout: 5000 });
const wiersze = async () => (await pool.query(`select *, to_char(starts_at at time zone 'Europe/Warsaw','YYYY-MM-DD HH24:MI') kiedy from bookings order by starts_at`)).rows;
const dodaj = async (o = {}) => { const r = await rpc('staff_save_visit', { p_id: null, p_service: 52, p_date: sroda, p_time: '12:00', p_duration: 60, p_price_from: 100, p_price_to: 100, p_name: 'Jan Testowy', p_phone: '600100200', p_email: '', p_note: '', ...o }, ADMIN); assert.equal(r.status, 200, r.body?.message); return r.body; };
const panel = async (s, widok = 'tydzien', email = 'admin@example.com') => {
  await zaloguj(s, email); await s.waitForFunction(() => currentAdminUser && !document.getElementById('admin-dashboard-modal').classList.contains('hidden'));
  await s.evaluate(([d, w]) => { wybierzDzienGrafiku(d); ustawWidokGrafiku(w); }, [sroda, widok]);
};
const kolumna = (s, d) => s.locator(`.grafik-kolumna[data-date="${d}"]`).first();
const punkt = async (s, d, godz) => { const k = kolumna(s, d); await s.evaluate(() => { const g = document.getElementById('grafik-siatka'); g.scrollTop = 0; g.scrollIntoView({ block: 'start' }); }); const r = await k.boundingBox(); const y = await s.evaluate(g => (timeToMinutes(g) - zakresGrafiku[0]) * PX_NA_MINUTE, godz); return { x: r.x + r.width / 2, y: r.y + y }; };

test('kliknięcie wolnego miejsca dodaje wizytę o tej godzinie', async () => {
  const s = await otworz(); await panel(s);
  const p = await punkt(s, czwartek, '10:35'); await s.mouse.click(p.x, p.y);
  assert.deepEqual([await s.inputValue('#w-data'), await s.inputValue('#w-godzina')], [czwartek, '10:30']);
  await s.fill('#w-klient', 'Nowa Klientka'); await s.click('#w-zapisz'); await toast(s, /Dodano wizytę/);
  assert.equal((await wiersze())[0].kiedy, `${czwartek} 10:30`);
  assert.match(await kolumna(s, czwartek).innerText(), /Nowa Klientka/); assert.deepEqual(s.bledy, []);
});
test('grafik pokazuje, ile czasu jest wolne przed, między i po wizytach', async () => {
  await dodaj({ p_time: '11:00' }); await dodaj({ p_time: '12:45', p_phone: '600100201' }); await dodaj({ p_time: '13:45', p_phone: '600100202' });
  const s = await otworz(); await panel(s); const luki = d => kolumna(s, d).locator('.grafik-wolne').allInnerTexts();
  assert.deepEqual(await luki(sroda), ['1 godz.', '45 min', '6 godz. 15 min'], 'wizyty jedna po drugiej nie mają luki');
  assert.deepEqual(await luki(czwartek), ['11 godz.']);
  assert.equal(await s.locator('.grafik-kolumna').last().locator('.grafik-wolne').count(), 0, 'niedziela jest wolna od pracy');
  // Miniony czas się nie liczy, a dziś liczymy od teraz.
  const licz = (data, minuty) => s.evaluate(([d, m]) => wolneMiedzyWizytami([], { open: true, start: '10:00', end: '21:00' }, d, { data: '2027-01-05', minuty: m }), [data, minuty]);
  assert.deepEqual([await licz('2027-01-04', 700), await licz('2027-01-05', 1202), await licz('2027-01-05', 1250)], [[], [[1205, 1260]], []]);
  // Kliknięcie w sam napis dodaje wizytę.
  const p = await punkt(s, sroda, '12:22'); await s.mouse.click(p.x, p.y); assert.equal(await s.inputValue('#w-godzina'), '12:15'); assert.deepEqual(s.bledy, []);
});
test('przeciągnięcie wizyty myszą zmienia dzień i godzinę i nie otwiera formularza', async () => {
  await dodaj({ p_time: '11:00' }); const s = await otworz(); await panel(s);
  const a = await punkt(s, sroda, '11:10'), b = await punkt(s, czwartek, '12:10');
  await s.mouse.move(a.x, a.y); await s.mouse.down(); await s.mouse.move(b.x, b.y - 20, { steps: 5 }); await s.mouse.move(b.x, b.y, { steps: 3 }); await s.mouse.up();
  await toast(s, /Zmieniono termin/);
  assert.equal((await wiersze())[0].kiedy, `${czwartek} 12:00`);
  assert.equal(await s.evaluate(() => otwarte('wizyta-modal')), false); assert.deepEqual(s.bledy, []);
});
test('przeciągnięcie na zajętą godzinę nic nie zmienia', async () => {
  await dodaj({ p_time: '11:00' }); await dodaj({ p_time: '13:00', p_name: 'Druga' }); const s = await otworz(); await panel(s);
  const a = await punkt(s, sroda, '11:10'), b = await punkt(s, sroda, '12:40');
  await s.mouse.move(a.x, a.y); await s.mouse.down(); await s.mouse.move(b.x, b.y, { steps: 6 }); await s.mouse.up();
  await toast(s, /inna wizyta/); await s.waitForTimeout(200);
  assert.equal((await wiersze())[0].kiedy, `${sroda} 11:00`);
  assert.match(await s.locator('.grafik-wizyta', { hasText: 'Jan Testowy' }).innerText(), /11:00/);
});
test('przerwa: dodanie, klient jej nie zarezerwuje, usunięcie', async () => {
  const s = await otworz(); await panel(s);
  await s.evaluate(d => dodajWizyte({ date: d, time: '14:00' }), sroda); await s.click('#w-rodzaj-break');
  await s.fill('#w-opis', 'Obiad'); await s.selectOption('#w-czas', '60'); await s.click('#w-zapisz'); await toast(s, /Dodano przerwę/);
  const k = await otworz();
  const wolne = await k.evaluate(d => getAvailableSlotsForService('arek', d, 30), sroda); assert.ok(!wolne.includes('14:00') && wolne.includes('15:00'));
  assert.ok(!(await s.locator('#admin-crm-clients-list').textContent()).includes('Obiad'));
  await s.locator('.grafik-przerwa').click(); await s.getByRole('button', { name: 'Usuń przerwę' }).click(); await toast(s, /Usunięto przerwę/);
  assert.equal(await s.locator('.grafik-przerwa').count(), 0); assert.deepEqual(s.bledy, []);
});
test('wybór znanego klienta uzupełnia telefon, a „Umów kolejną” przenosi dane', async () => {
  await dodaj({ p_email: 'jan@example.com' }); const s = await otworz(); await panel(s);
  await s.evaluate(() => dodajWizyte()); await s.fill('#w-klient', 'Jan Testowy, 600 100 200');
  assert.deepEqual([await s.inputValue('#w-klient'), await s.inputValue('#w-telefon'), await s.inputValue('#w-email')], ['Jan Testowy', '600 100 200', 'jan@example.com']);
  await s.evaluate(() => { closeModal('wizyta-modal'); edytujWizyte(bookings[0].id); }); await s.getByRole('button', { name: 'Umów kolejną' }).click();
  assert.equal(await s.inputValue('#w-klient'), 'Jan Testowy'); assert.ok(await s.inputValue('#w-data') > sroda);
});
test('cały salon w widoku dnia ma kolumnę każdej osoby, a wylogowanie czyści grafik', async () => {
  await dodaj({ p_name: 'Tajny Klient' }); const s = await otworz(); await panel(s, 'dzien');
  assert.equal(await s.locator('.grafik-kolumna').count(), 1);
  await s.check('#admin-collab-mode'); assert.equal(await s.locator('.grafik-kolumna').count(), 2);
  await s.evaluate(() => { edytujWizyte(bookings[0].id); handleAdminLogout(); }); await toast(s, /Wylogowano/);
  assert.ok(!(await s.content()).includes('Tajny Klient')); assert.equal(await s.inputValue('#w-klient'), '');
});
test('na telefonie grafik mieści się w ekranie, a dotknięcie dodaje wizytę', async () => {
  const s = await otworz(TELEFON); await panel(s, 'dzien');
  assert.ok(await s.evaluate(() => document.documentElement.scrollWidth) <= 360);
  assert.ok(await s.evaluate(() => { const e = document.querySelector('#admin-dashboard-modal .modal-scroll'); return e.scrollWidth <= e.clientWidth + 1; }));
  assert.equal(await s.evaluate(() => document.querySelector('#admin-dashboard-modal > div').scrollTop), 0, 'górny pasek panelu zostaje na miejscu');
  const p = await punkt(s, sroda, '10:20'); await s.touchscreen.tap(p.x, p.y);
  assert.equal(await s.inputValue('#w-godzina'), '10:15');
  const r = await s.locator('#w-zapisz').boundingBox(); assert.ok(r.y + r.height <= 740);
});

test('klient loguje się kodem SMS i widzi wizytę dodaną przez fryzjera', async () => {
  await dodaj(); const s = await otworz(TELEFON); await s.evaluate(() => toggleMyBookings());
  await s.getByRole('button', { name: 'Numerem telefonu' }).click();
  await s.fill('#konto-telefon', '12'); await s.click('#konto-wyslij'); assert.match(await s.locator('#konto-blad').textContent(), /9-cyfrowy/);
  await s.fill('#konto-telefon', '600 100 200'); await s.click('#konto-wyslij');
  await s.fill('#konto-kod', '000000'); await s.click('#konto-potwierdz'); await s.waitForFunction(() => /błędny/.test(document.getElementById('konto-blad').textContent));
  await s.fill('#konto-kod', '123456'); await s.click('#konto-potwierdz'); await toast(s, /Zalogowano/);
  assert.deepEqual(siec.wyslaneKody, ['+48600100200']);
  assert.match(await s.locator('#my-bookings-list').innerText(), /12:00/);
  await s.reload(); await s.waitForFunction('daneWczytane'); assert.equal(await s.locator('#booking-badge').textContent(), '1');
  assert.equal(await s.inputValue('#client-phone'), '600 100 200');
  await s.evaluate(() => toggleMyBookings()); await s.getByRole('button', { name: 'Wyloguj' }).click(); await toast(s, /Wylogowano/);
  assert.equal(await s.evaluate(() => bookings.length), 0); assert.deepEqual(s.bledy, []);
});
test('logowanie Google przekierowuje do Google i wraca na stronę salonu', async () => {
  const s = await otworz(); await s.evaluate(() => toggleMyBookings());
  await s.getByRole('button', { name: 'Kontem Google' }).click(); await s.waitForURL(/authorize/);
  assert.equal(siec.google[0].get('provider'), 'google'); assert.equal(siec.google[0].get('redirect_to'), 'https://amaro.test/');
});
test('bez włączonego logowania strona nie pokazuje przycisków, które nie zadziałają', async () => {
  siec.logowanie = { phone: false, google: false }; const s = await otworz(); await s.evaluate(() => toggleMyBookings()); await s.waitForTimeout(200);
  assert.equal(await s.locator('#konto-klienta').isVisible(), false);
});
test('klient zmienia termin swojej wizyty', async () => {
  const token = randomUUID(); assert.equal((await rpc('create_booking', { p_token: token, p_service: 52, p_date: sroda, p_time: '12:00', p_extra: 0, p_name: 'Klient', p_phone: '600100200', p_email: '', p_note: '', p_marketing: false })).status, 200);
  const s = await otworz({ ...TELEFON, adres: '/#wizyta=' + token }); await s.getByRole('button', { name: 'Zmień termin' }).click();
  const g = await s.locator('#zmiana-godziny button').allTextContents(); assert.ok(g.includes('12:30') && !g.includes('12:00'), g.join());
  await s.fill('#zmiana-data', czwartek); await s.locator('#zmiana-godziny button', { hasText: '15:00' }).click(); await s.click('#zmiana-zapisz'); await toast(s, /Zmieniono termin/);
  assert.deepEqual((await wiersze()).map(x => [x.kiedy, x.status]), [[`${czwartek} 15:00`, 'pending']]); assert.deepEqual(s.bledy, []);
});

test('lista wizyt idzie od najbliższej, ma sekcję na każdy dzień i zaznacza dni wolne', async () => {
  const sobota = (await pool.query(`select to_char($1::date+3,'YYYY-MM-DD') d`, [sroda])).rows[0].d, wtorek = (await pool.query(`select to_char($1::date+6,'YYYY-MM-DD') d`, [sroda])).rows[0].d;
  await pool.query('delete from holidays where day between $1 and $2', [sroda, wtorek]);
  await dodaj({ p_date: wtorek, p_time: '10:00' }); await dodaj({ p_date: sobota, p_time: '11:00' }); await dodaj({ p_date: sobota, p_time: '09:00' }); await dodaj({ p_date: sroda });
  await pool.query(`update bookings set starts_at=starts_at-interval '21 days' where id=(select id from bookings order by starts_at limit 1)`); await dodaj({ p_date: sroda });
  const s = await otworz(); await panel(s); await s.evaluate(() => { closeModal('admin-dashboard-modal'); toggleMyBookings(); });
  const uklad = await s.evaluate(() => [...document.querySelectorAll('#my-bookings-list > [data-dzien], #my-bookings-list > [data-przerwa]')].map(e => e.dataset.dzien || e.dataset.przerwa));
  const od = uklad.indexOf(sroda); assert.deepEqual(uklad.slice(od), [sroda, 'puste', sobota, 'wolne', wtorek]);
  const tekst = await s.locator(`[data-dzien="${sobota}"]`).innerText(); assert.match(tekst, /sobota/i); assert.match(tekst, /2 wizyty/); assert.ok(tekst.indexOf('09:00') < tekst.indexOf('11:00'));
  assert.match(await s.locator(`[data-dzien="${sobota}"] + [data-przerwa]`).innerText(), /Wolne[\s\S]*niedziela[\s\S]*poniedziałek/);
  // „Poprzednia” to wizyta sprzed tej z karty, nigdy późniejsza.
  const opis = await s.evaluate(([so, wt]) => { const id = (d, g) => bookings.find(b => b.date === d && b.time === g).id; return [[so, '11:00'], [wt, '10:00']].map(([d, g]) => buildOneLineClientSummary('+48600100200', id(d, g), 3)); }, [sobota, wtorek]);
  opis.forEach(o => assert.match(o, new RegExp(`Poprzednia: ${sobota.slice(8)}\\.${sobota.slice(5, 7)}`)));
  assert.match(await s.evaluate(() => buildOneLineClientSummary('+48600100200', null, 3)), /Wcześniej: 1 wizyta/);
  assert.match(await s.locator('#my-bookings-list details summary').innerText(), /Wcześniejsze wizyty \(1\)/); assert.deepEqual(s.bledy, []);
});
test('lista wizyt pokazuje fryzjerowi godziny dnia, wolny czas i przerwy, a klientowi nie', async () => {
  for (const [p_time, p_phone] of [['10:15', '600100200'], ['12:30', '600100201'], ['16:00', '600100202'], ['17:00', '600100203']]) await dodaj({ p_time, p_phone });
  assert.equal((await rpc('staff_save_break', { p_id: null, p_staff: 'arek', p_date: sroda, p_time: '14:00', p_duration: 30, p_label: 'Obiad' }, ADMIN)).status, 200);
  const s = await otworz(); await panel(s); await s.evaluate(() => { closeModal('admin-dashboard-modal'); toggleMyBookings(); });
  const dzien = s.locator(`[data-dzien="${sroda}"]`); assert.equal(await dzien.locator('[data-godziny]').innerText(), '10:15–18:00');
  assert.deepEqual(await dzien.evaluate(e => [...e.children].slice(1).map(x => x.dataset.luka ? x.innerText.trim() : x.querySelector('strong').innerText)), ['10:15–11:15', '1 godz. 15 min wolne 11:15–12:30', '12:30–13:30', '30 min wolne 13:30–14:00', 'Przerwa: Obiad 14:00–14:30', '1 godz. 30 min wolne 14:30–16:00', '16:00–17:00', '17:00–18:00']);
  // Cały salon: wizyty dwóch osób się przeplatają, więc luk nie ma.
  await s.evaluate(() => { collabModeActive = true; renderMyBookings(); }); assert.equal(await s.locator('[data-luka]').count(), 0);
  // Te same wizyty bez zalogowanego fryzjera, czyli tak jak u klienta (przerw klient nie dostaje z bazy).
  await s.evaluate(() => { collabModeActive = false; currentAdminUser = null; bookings = bookings.filter(b => b.kind === 'visit'); renderMyBookings(); });
  assert.equal(await s.locator('#my-bookings-list article').count(), 4); assert.equal(await s.locator('[data-luka], [data-godziny]').count(), 0); assert.deepEqual(s.bledy, []);
});
