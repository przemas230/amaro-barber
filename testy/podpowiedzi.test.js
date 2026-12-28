// Testy podpowiedzi: polecane terminy, pory klienta, prośby o inną godzinę i zagęszczanie dnia.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { otworz, zaloguj, zamknij, pool, siec, rpc } = require('./przegladarka.js');

const ADMIN = '00000000-0000-0000-0000-00000000000a', AGATA = '00000000-0000-0000-0000-00000000000b', OBCY = '00000000-0000-0000-0000-00000000000c';
const TELEFON = { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true };
let sroda, czwartek;
before(async () => {
  execFileSync('sh', [__dirname + '/baza-testowa.sh'], { stdio: 'inherit' });
  [sroda, czwartek] = Object.values((await pool.query(`select d::date::text a, (d::date+1)::text b from generate_series(current_date+3, current_date+27, '1 day') d where extract(dow from d)=3 and not exists (select 1 from holidays where day in (d::date, d::date+1)) order by d limit 1`)).rows[0]);
});
after(zamknij);
beforeEach(async () => { siec.odcieta = false; await pool.query('truncate bookings, notifications, client_notes, client_prefs, move_requests, private.rate_events cascade'); });

const rob = async (uid, nazwa, dane) => { const o = await rpc(nazwa, dane, uid); if (o.status !== 200) throw new Error(o.body.message); return o.body; };
const odrzuca = (p, re) => assert.rejects(p, e => { assert.match(e.message, re); return true; });
const wizyta = (time, o = {}, uid = ADMIN) => rob(uid, 'staff_save_visit', { p_id: null, p_service: 52, p_date: sroda, p_time: time, p_duration: 60, p_price_from: 100, p_price_to: 100, p_name: 'Jan Testowy', p_phone: '600100200', p_email: '', p_note: '', ...o });
const popros = (id, time, o = {}, uid = ADMIN) => rob(uid, 'staff_ask_move', { p_id: id, p_date: sroda, p_time: time, ...o });
const odpowiedz = (id, tak, uid) => rob(uid, 'answer_request', { p_id: id, p_yes: tak });
const plan = async () => (await pool.query(`select to_char(starts_at at time zone 'Europe/Warsaw','HH24:MI') g, duration_min m from bookings where status in ('pending','confirmed') order by starts_at`)).rows.map(x => `${x.g}/${x.m}`);
const maile = async () => (await pool.query('select kind, recipient from notifications order by created_at, kind')).rows.map(x => `${x.kind}/${x.recipient}`);
const toast = (s, re) => s.waitForFunction(x => new RegExp(x).test(document.getElementById('ogloszenie').textContent), re.source, { timeout: 5000 });
const panel = async s => { await zaloguj(s, 'admin@example.com'); await s.waitForFunction(() => currentAdminUser && !document.getElementById('admin-dashboard-modal').classList.contains('hidden')); await s.evaluate(d => { wybierzDzienGrafiku(d); ustawWidokGrafiku('dzien'); }, sroda); };

// ===== BAZA =====
test('zgoda klienta przesuwa jego wizytę i wydłuża poprzednią, a bez zgody nic się nie zmienia', async () => {
  const a = await wizyta('12:00', { p_duration: 45 }), b = await wizyta('12:45', { p_name: 'Anna', p_phone: '600100201', p_email: 'anna@example.com' });
  await pool.query('truncate notifications');
  const p = await popros(b, '13:00', { p_extend: a, p_extend_to: 60 });
  assert.deepEqual(await plan(), ['12:00/45', '12:45/60']); assert.deepEqual(await maile(), ['request/client']);
  const info = await rob(null, 'request_info', { p_id: p });
  assert.deepEqual([info.ok, info.nowTime, info.time], [true, '12:45', '13:00']); assert.ok(!JSON.stringify(info).match(/Anna|600100201/));
  await odpowiedz(p, true);
  assert.deepEqual(await plan(), ['12:00/60', '13:00/60']);
  assert.deepEqual((await maile()).sort(), ['changed/client', 'request/client', 'request_yes/staff']);
  await odrzuca(odpowiedz(p, false), /zamknięta/);
});
test('odmowa zostawia wizyty bez zmian, a fryzjer dostaje wiadomość', async () => {
  const b = await wizyta('12:45'), p = await popros(b, '13:00'); await pool.query('truncate notifications'); await odpowiedz(p, false);
  assert.deepEqual(await plan(), ['12:45/60']); assert.deepEqual(await maile(), ['request_no/staff']);
  assert.equal((await rob(ADMIN, 'staff_data', {})).requests[0].status, 'declined');
});
test('prośba traci ważność, gdy ktoś zajmie godzinę albo wizyta się zmieni', async () => {
  const b = await wizyta('12:00'), p = await popros(b, '14:00'); await wizyta('14:30', { p_phone: '600100202' });
  assert.equal((await rob(null, 'request_info', { p_id: p })).ok, false); await odrzuca(odpowiedz(p, true), /nie jest już wolna/); assert.deepEqual(await plan(), ['12:00/60', '14:30/60']);
  const q = await popros(b, '16:00'); await wizyta('11:00', { p_id: b }); await odrzuca(odpowiedz(q, true), /nie jest już wolna/); assert.deepEqual(await plan(), ['11:00/60', '14:30/60']);
  const a = await wizyta('17:00', { p_duration: 30, p_phone: '600100203' }), c = await wizyta('17:30', { p_phone: '600100204' }), r = await popros(c, '18:00', { p_extend: a, p_extend_to: 60 });
  await rob(ADMIN, 'staff_update_booking', { p_id: a, p_time: null, p_duration: null, p_price_from: null, p_price_to: null, p_status: 'cancelled' });
  await odrzuca(odpowiedz(r, true), /nie jest już wolna/);
});
test('prośby: zła godzina, brak kontaktu, limit i brak uprawnień', async () => {
  const b = await wizyta('12:00'); await wizyta('14:00', { p_phone: '600100201' }); const bez = await wizyta('16:00', { p_phone: '' });
  await odrzuca(popros(b, '13:30'), /nie jest wolna/); await odrzuca(popros(b, '12:00'), /inną godzinę/); await odrzuca(popros(bez, '17:00'), /nie ma telefonu/);
  await odrzuca(popros(b, '13:00', {}, OBCY), /Brak uprawnień|uprawnień/); await odrzuca(popros(b, '13:00', {}, null), /permission denied/);
  const pierwsza = await popros(b, '13:00'); await popros(b, '11:00', {}, AGATA); await odrzuca(odpowiedz(pierwsza, true), /zamknięta/); await popros(b, '10:00');
  await odrzuca(popros(b, '13:00'), /3 prośby/);
  for (const [f, d] of [['staff_close_request', { p_id: pierwsza, p_result: 'accepted' }], ['staff_save_hours', { p_phone: '600100200', p_dayparts: ['rano'] }]]) { await odrzuca(rob(null, f, d), /permission denied/); await odrzuca(rob(OBCY, f, d), /uprawnień/); }
  for (const t of ['client_prefs', 'move_requests']) for (const rola of ['anon', 'authenticated']) assert.equal((await pool.query(`select has_table_privilege($1,$2,'select,insert,update,delete') x`, [rola, t])).rows[0].x, false);
});
test('dwie zgody naraz nie nałożą wizyt', async () => {
  const a = await wizyta('10:00'), b = await wizyta('12:00', { p_phone: '600100201' });
  const p = await popros(a, '15:00'), q = await popros(b, '15:00');
  const w = await Promise.all([p, q].map(x => rpc('answer_request', { p_id: x, p_yes: true }))); assert.deepEqual(w.map(x => x.status).sort(), [200, 400]);
  assert.equal((await plan()).filter(x => x.startsWith('15:00')).length, 1);
});
test('kolejka e-maili: prośba ma nowy termin, a nieaktualna nie wychodzi', async () => {
  const b = await wizyta('12:00', { p_email: 'jan@example.com' }); await pool.query('truncate notifications'); await popros(b, '13:00'); const q = await popros(b, '14:00');
  const k = (await pool.query('select claim_notifications(20) w')).rows[0].w;
  assert.deepEqual(k.map(x => [x.kind, x.request.id, x.request.time, x.to]), [['request', q, '14:00', ['jan@example.com']]]);
});
test('pory: klient zapisuje swoje kluczem wizyty, a usunięcie danych je kasuje', async () => {
  const token = randomUUID();
  await rob(null, 'create_booking', { p_token: token, p_service: 52, p_date: sroda, p_time: '12:00', p_extra: 0, p_name: 'Klient', p_phone: '600100200', p_email: '', p_note: '', p_marketing: false });
  await odrzuca(rob(null, 'save_my_hours', { p_token: randomUUID(), p_dayparts: ['rano'] }), /Nie znaleziono/); await odrzuca(rob(null, 'save_my_hours', { p_token: token, p_dayparts: ['noc'] }), /Nieznana/);
  await rob(null, 'save_my_hours', { p_token: token, p_dayparts: ['wieczor', 'rano', 'rano'] });
  assert.deepEqual((await rob(ADMIN, 'staff_data', {})).prefs, [{ phone: '+48600100200', dayparts: ['rano', 'wieczor'], setBy: 'client' }]);
  await rob(null, 'cancel_my_booking', { p_token: token }); await rob(ADMIN, 'admin_forget_client', { p_phone: '600100200' });
  assert.equal((await pool.query('select count(*)::int n from client_prefs')).rows[0].n, 0);
});

// ===== PRZEGLĄDARKA =====
test('za krótkie okienko: fryzjer zapisuje 45 minut i prosi następnego klienta, a klient zgadza się w linku', async () => {
  await wizyta('12:45', { p_name: 'Anna Druga', p_phone: '600100201' }); const s = await otworz(); await panel(s);
  await s.evaluate(d => dodajWizyte({ date: d, time: '12:00', serviceId: 52 }), sroda); await s.fill('#w-klient', 'Nowy Klient'); await s.selectOption('#w-czas', '60');
  const wyjscia = await s.locator('#w-wyjscia').innerText(); assert.match(wyjscia, /jest 45 min/); assert.match(wyjscia, /Anna Druga, 13:00 zamiast 12:45/);
  await s.locator('#w-wyjscia button').nth(1).click(); assert.equal(await s.inputValue('#w-czas'), '45');
  await s.click('#w-zapisz'); await toast(s, /Zapisano wizytę.*SMS/); assert.deepEqual(await plan(), ['12:00/45', '12:45/60']);
  const sms = decodeURIComponent(await s.locator('#prosby-klientow a[href^="sms:"]').getAttribute('href')); assert.match(sms, /o 13:00 zamiast o 12:45/);
  const k = await otworz({ ...TELEFON, adres: '/' + sms.match(/#prosba=[0-9a-f-]+/)[0] }); assert.equal(await k.evaluate(() => location.hash), '');
  assert.match(await k.locator('#prosba-tresc').innerText(), /12:45[\s\S]*13:00/);
  await k.getByRole('button', { name: 'Zgadzam się' }).click(); await toast(k, /Dziękujemy/); assert.deepEqual(await plan(), ['12:00/60', '13:00/60']);
  await s.evaluate(() => odswiezDane()); assert.equal(await s.locator('#prosby-klientow').innerText(), ''); assert.deepEqual([...s.bledy, ...k.bledy], []);
});
test('zmiana godziny po przygotowaniu prośby ją odwołuje, a samo skrócenie nie wysyła nic', async () => {
  await wizyta('12:45', { p_phone: '600100201' }); const s = await otworz(); await panel(s);
  await s.evaluate(d => dodajWizyte({ date: d, time: '12:00', serviceId: 52 }), sroda); await s.fill('#w-klient', 'Nowy'); await s.selectOption('#w-czas', '60');
  await s.locator('#w-wyjscia button').nth(1).click(); assert.equal(await s.locator('#w-zapisz').innerText(), 'Zapisz i przygotuj prośbę');
  await s.fill('#w-godzina', '12:05'); await s.locator('#w-godzina').blur(); assert.equal(await s.evaluate(() => formularz.prosba), null);
  await s.locator('#w-wyjscia button').first().click(); assert.equal(await s.inputValue('#w-czas'), '40'); await s.click('#w-zapisz'); await toast(s, /Dodano wizytę/);
  assert.deepEqual(await plan(), ['12:05/40', '12:45/60']); assert.equal((await pool.query('select count(*)::int n from move_requests')).rows[0].n, 0); assert.deepEqual(s.bledy, []);
});
test('prośby nie ma, gdy następny klient zaszedłby na kolejnego albo następna jest przerwa', async () => {
  await wizyta('12:45', { p_phone: '600100201' }); await wizyta('13:45', { p_phone: '600100202' }); const s = await otworz(); await panel(s);
  const w = () => s.evaluate(d => wyjsciaZKolizji('arek', d, '12:00', 60, null), sroda); assert.deepEqual(await w(), { zmiesci: 45, prosba: null });
  await pool.query('truncate bookings cascade'); await rob(ADMIN, 'staff_save_break', { p_id: null, p_staff: 'arek', p_date: sroda, p_time: '12:45', p_duration: 30, p_label: 'Obiad' });
  await s.evaluate(() => odswiezDane()); assert.deepEqual(await w(), { zmiesci: 45, prosba: null });
});
test('zagęszczanie: dzień z przerwą ma propozycję, a zgoda przez telefon ją wykonuje', async () => {
  await wizyta('10:00'); await wizyta('13:00', { p_name: 'Ewa Późna', p_phone: '600100201' }); const s = await otworz(); await panel(s);
  const z = s.locator('#zageszczanie'); assert.match(await z.innerText(), /11:00–13:00 \(2 godz\.\)/); assert.match(await z.innerText(), /Ewa Późna: 11:15 zamiast 13:00/);
  await z.getByRole('button', { name: 'Przygotuj prośbę' }).first().click(); await toast(s, /Prośba jest gotowa/); assert.match(await s.locator('.grafik-wizyta', { hasText: 'Prośba' }).innerText(), /Prośba/);
  await s.locator('#prosby-klientow').getByRole('button', { name: 'Zgoda' }).click(); await toast(s, /Zmieniono godzinę/); const p = await plan(); assert.ok(p.length === 2 && Math.abs(parseInt(p[1]) - parseInt(p[0])) <= 1, p.join());
  assert.ok(!/Poproś o inną/.test(await z.innerText())); assert.deepEqual(s.bledy, []);
});
test('zagęszczanie bierze pod uwagę pory klienta i nie wraca do osoby, która odmówiła', async () => {
  await wizyta('15:30', { p_phone: '' }); const b = await wizyta('18:00', { p_phone: '600100201' }); const s = await otworz(); await panel(s);
  const prop = () => s.evaluate(d => propozycjeDnia('arek', d).map(p => [p.time, p.pasuje]), sroda);
  assert.deepEqual(await prop(), [['16:45', true]]);
  await rob(ADMIN, 'staff_save_hours', { p_phone: '600100201', p_dayparts: ['wieczor'] }); await s.evaluate(() => odswiezDane()); assert.deepEqual(await prop(), [['16:45', false]]);
  await odpowiedz(await popros(b, '16:45'), false); await s.evaluate(() => odswiezDane()); assert.deepEqual(await prop(), []);
  // Dalej niż 2 godziny nie proponujemy.
  await pool.query('truncate bookings cascade'); await wizyta('10:00', { p_phone: '' }); await wizyta('18:00', { p_phone: '600100207' }); await s.evaluate(() => odswiezDane()); assert.deepEqual(await prop(), []);
});
test('na wolny czas zapraszamy tylko klientów ze zgodą, którym minął cykl', async () => {
  await wizyta('10:00', { p_phone: '600100205' }); await wizyta('14:00', { p_phone: '600100206' });
  for (const [t, n] of [['600100210', 'Zgodna'], ['600100211', 'Bez Zgody']]) { const id = await wizyta('16:00', { p_date: czwartek, p_name: n, p_phone: t }); await pool.query(`update bookings set starts_at=starts_at-interval '70 days', status='completed', marketing_consent_at=case when $2 then now() end where id=$1`, [id, n === 'Zgodna']); }
  const s = await otworz(); await panel(s); const t = await s.locator('#zageszczanie').innerText(); assert.match(t, /Zaproś na wolny czas[\s\S]*Zgodna: 11:15/); assert.ok(!t.includes('Bez Zgody'));
  await s.locator('#zageszczanie').getByRole('button', { name: 'Umów' }).click(); assert.deepEqual([await s.inputValue('#w-klient'), await s.inputValue('#w-godzina')], ['Zgodna', '11:15']);
});
test('zwykła pora klienta wynika z historii, a fryzjer może ją zmienić w profilu', async () => {
  await wizyta('18:00'); await wizyta('17:30', { p_date: czwartek }); const s = await otworz(); await panel(s);
  assert.deepEqual(await s.evaluate(() => poryKlienta('+48600100200')), { pory: ['wieczor'], skad: '2 z 2 wizyt' });
  await s.evaluate(() => switchAdminTab('crm')); await s.locator('#admin-crm-clients-list').getByRole('button', { name: 'Rano' }).click(); await toast(s, /Zapisano pory/);
  assert.match(await s.locator('#admin-crm-clients-list').innerText(), /Pasuje: rano \(wpisane w salonie\)/);
  await s.evaluate(d => dodajWizyte({ date: d }), sroda); await s.fill('#w-klient', 'Jan Testowy, 600 100 200'); assert.match(await s.locator('#w-polecane').innerText(), /klientowi pasuje: rano/);
  assert.ok((await s.locator('#w-polecane button').allInnerTexts()).every(t => t.slice(-5) < '12:00'));
});
test('klient wybiera porę, dostaje pasujące terminy, a wybór trafia do jego profilu', async () => {
  const s = await otworz(TELEFON); await s.evaluate(() => openBookingModal(52));
  await s.locator('#propozycje-terminow').getByRole('button', { name: 'Wieczorem' }).click();
  const g = await s.locator('#propozycje-terminow [data-f^="prop-"]').allInnerTexts(); assert.ok(g.length && g.every(t => t.slice(-5) >= '17:00'), g.join());
  await s.locator('#propozycje-terminow [data-f^="prop-"]').first().click(); await s.fill('#client-name', 'Ola Nowa'); await s.fill('#client-phone', '600100200'); await s.click('#confirm-booking-btn'); await toast(s, /Zarezerwowano/);
  await s.waitForFunction(() => zapisPor.then(() => true)); assert.deepEqual((await pool.query('select dayparts, set_by from client_prefs')).rows, [{ dayparts: ['wieczor'], set_by: 'client' }]);
  await s.evaluate(() => zobaczMojeWizyty()); await s.locator('#moje-pory').getByRole('button', { name: 'Rano' }).click(); await s.waitForFunction(() => zapisPor.then(() => true));
  assert.deepEqual((await pool.query('select dayparts from client_prefs')).rows[0].dayparts, ['rano', 'wieczor']);
  assert.ok(await s.evaluate(() => document.documentElement.scrollWidth) <= 360); assert.deepEqual(s.bledy, []);
});
test('godziny obok innej wizyty są dostępne dla klienta i baza je przyjmuje', async () => {
  await wizyta('10:00'); const s = await otworz(); const wolne = await s.evaluate(d => getAvailableSlotsForService('arek', d, 60), sroda);
  assert.ok(wolne.includes('11:00') || wolne.includes('11:15'), wolne.join()); const g = wolne.find(t => t.startsWith('11'));
  await rob(null, 'create_booking', { p_token: randomUUID(), p_service: 52, p_date: sroda, p_time: g, p_extra: 0, p_name: 'Klient', p_phone: '600100209', p_email: '', p_note: '', p_marketing: false });
});
test('po wylogowaniu w stronie nie zostają prośby ani propozycje z danymi klientów', async () => {
  await wizyta('10:00', { p_phone: '600100205' }); const b = await wizyta('14:00', { p_name: 'Tajna Osoba', p_phone: '600100201' }); await popros(b, '15:00');
  const s = await otworz(); await panel(s); assert.match(await s.locator('#prosby-klientow').innerText(), /Tajna Osoba/); await s.evaluate(() => handleAdminLogout()); await toast(s, /Wylogowano/); assert.ok(!(await s.content()).includes('Tajna Osoba'));
});
