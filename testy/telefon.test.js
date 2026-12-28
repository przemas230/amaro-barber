// Testy umawiania przez telefon: prośby klientów, lista fryzjera, godziny poza grafikiem i zwalnianie zajętego terminu.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { otworz, zaloguj, zamknij, pool, siec, rpc } = require('./przegladarka.js');

const ADMIN = '00000000-0000-0000-0000-00000000000a', AGATA = '00000000-0000-0000-0000-00000000000b', OBCY = '00000000-0000-0000-0000-00000000000c';
const TELEFON = { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true };
let sroda;
before(async () => {
  execFileSync('sh', [__dirname + '/baza-testowa.sh'], { stdio: 'inherit' });
  sroda = (await pool.query(`select d::date::text a from generate_series(current_date+3, current_date+27, '1 day') d where extract(dow from d)=3 and d::date not in (select day from holidays) order by d limit 1`)).rows[0].a;
});
after(zamknij);
beforeEach(async () => { siec.odcieta = false; await pool.query(`truncate bookings, notifications, client_notes, client_prefs, move_requests, callbacks, private.rate_events cascade; update staff set blocked_dates='[]'`); });

const rob = async (uid, nazwa, dane) => { const o = await rpc(nazwa, dane, uid); if (o.status !== 200) throw new Error(o.body.message); return o.body; };
const odrzuca = (p, re) => assert.rejects(p, e => { assert.match(e.message, re); return true; });
const wizyta = (time, o = {}) => rob(ADMIN, 'staff_save_visit', { p_id: null, p_service: 52, p_date: sroda, p_time: time, p_duration: 60, p_price_from: 100, p_price_to: 100, p_name: 'Jan Testowy', p_phone: '600100200', p_email: '', p_note: '', ...o });
const prosba = (o = {}, uid = null) => rob(uid, 'ask_callback', { p_id: randomUUID(), p_service: 52, p_extra: 0, p_name: 'Ola Pytająca', p_phone: '600100300', p_dayparts: ['wieczor'], p_note: 'Dzwońcie po 16', ...o });
const lista = async () => (await rob(ADMIN, 'staff_data', {})).callbacks;
const plan = async () => (await pool.query(`select to_char(starts_at at time zone 'Europe/Warsaw','HH24:MI') g, duration_min m from bookings order by starts_at`)).rows.map(x => `${x.g}/${x.m}`);
const toast = (s, re) => s.waitForFunction(x => new RegExp(x).test(document.getElementById('ogloszenie').textContent), re.source, { timeout: 5000 });
const panel = async s => { await zaloguj(s, 'admin@example.com'); await s.waitForFunction(() => currentAdminUser && !document.getElementById('admin-dashboard-modal').classList.contains('hidden')); await s.evaluate(d => { wybierzDzienGrafiku(d); ustawWidokGrafiku('dzien'); }, sroda); };

// ===== BAZA =====
test('prośba o telefon trafia na listę i do kolejki e-maili, a ponowne wysłanie jej nie powiela', async () => {
  const id = randomUUID(); await prosba({ p_id: id, p_extra: 15 }); await prosba({ p_id: id, p_extra: 15 });
  const [t, ...reszta] = await lista(); assert.equal(reszta.length, 0);
  assert.deepEqual([t.clientName, t.clientPhone, t.dayparts, t.note, t.staffId], ['Ola Pytająca', '+48600100300', ['wieczor'], 'Dzwońcie po 16', 'arek']);
  assert.equal(t.durationMin, (await pool.query('select duration_min+15 m from services where id=52')).rows[0].m);
  const k = (await pool.query('select claim_notifications(20) w')).rows[0].w;
  assert.deepEqual(k.map(x => [x.kind, x.recipient, x.to, x.token, x.clientName]), [['callback', 'staff', ['admin@example.com'], null, 'Ola Pytająca']]);
});
test('zła treść, limit na numer i limit na łącze', async () => {
  await odrzuca(prosba({ p_name: 'x' }), /imię/); await odrzuca(prosba({ p_phone: '12' }), /numer/i); await odrzuca(prosba({ p_dayparts: ['noc'] }), /Nieznana/); await odrzuca(prosba({ p_note: 'x'.repeat(301) }), /300/); await odrzuca(prosba({ p_service: 999999 }), /dostępna/);
  for (let i = 0; i < 3; i++) await prosba(); await odrzuca(prosba(), /Mamy już/);
  const c = await pool.connect();
  try {
    await c.query(`select set_config('request.headers','{"cf-connecting-ip":"203.0.113.7"}',false)`);
    const raz = i => c.query(`select ask_callback(gen_random_uuid(),52,0,'Test',$1,'{}','')`, [`6001005${10 + i}`]);
    for (let i = 0; i < 10; i++) await raz(i); await assert.rejects(raz(10), /Za dużo prób/);
  } finally { await c.query(`select set_config('request.headers','',false)`); c.release(); }
});
test('limit rezerwacji na łącze działa po zmianie jak wcześniej', async () => {
  const c = await pool.connect();
  try {
    await c.query(`select set_config('request.headers','{"cf-connecting-ip":"2001:db8::1"}',false)`);
    await c.query(`insert into private.rate_events (key) select 'siec:' || md5(network(set_masklen('2001:db8::2'::inet,64))::text) from generate_series(1,10)`);
    await assert.rejects(c.query(`select create_booking(gen_random_uuid(),52,$1,'12:00',0,'Test','600100400','','',false)`, [sroda]), /Za dużo prób/);
  } finally { await c.query(`select set_config('request.headers','',false)`); c.release(); }
});
test('listę widzi i obsługuje tylko personel, a usunięcie danych klienta ją czyści', async () => {
  const id = randomUUID(); await prosba({ p_id: id });
  for (const uid of [null, OBCY]) { await odrzuca(rob(uid, 'staff_callback_missed', { p_id: id }), /permission denied|uprawnień/); await odrzuca(rob(uid, 'staff_close_callback', { p_id: id }), /permission denied|uprawnień/);
    await odrzuca(rob(uid, 'staff_save_callback', { p_id: id, p_service: 52, p_duration: 60, p_name: 'Zły', p_phone: '600100300', p_date: sroda, p_time: '12:00' }), /permission denied|uprawnień/); }
  for (const rola of ['anon', 'authenticated']) assert.equal((await pool.query(`select has_table_privilege($1,'callbacks','select,insert,update,delete') x`, [rola])).rows[0].x, false);
  await rob(AGATA, 'staff_callback_missed', { p_id: id }); assert.equal((await lista())[0].attempts, 1);
  await rob(ADMIN, 'admin_forget_client', { p_phone: '600100300' }); assert.deepEqual(await lista(), []);
  await odrzuca(rob(ADMIN, 'staff_callback_missed', { p_id: id }), /nie ma na liście/);
});
test('e-mail do fryzjera ma numer i wiadomość, a kod wpisany przez klienta się nie wykonuje', async () => {
  const { trescWiadomosci } = await import('data:text/javascript;base64,' + require('node:fs').readFileSync(__dirname + '/../supabase/functions/wyslij-powiadomienia/tresc.js').toString('base64'));
  await prosba({ p_note: '<script>x' }); const w = (await pool.query('select claim_notifications(20) w')).rows[0].w[0], m = trescWiadomosci(w, 'https://salon.example/');
  assert.equal(m.subject, 'Klient prosi o telefon: Ola Pytająca'); assert.match(m.text, /\+48600100300[\s\S]*Pasuje: wieczorem[\s\S]*https:\/\/salon\.example\/$/m); assert.ok(!m.html.includes('<script>'));
});

// ===== PRZEGLĄDARKA =====
test('klient od razu prosi o telefon, a fryzjer umawia go po zamknięciu', async () => {
  const k = await otworz(TELEFON); await k.evaluate(() => openBookingModal(52));
  assert.match(await k.locator('#kontakt-telefon').innerText(), /Wolisz ustalić termin/); assert.match(await k.locator('#kontakt-telefon a').getAttribute('href'), /^tel:\+48\d{9}$/);
  await k.getByRole('button', { name: 'Poproś o telefon' }).first().click(); await k.click('#t-wyslij'); assert.match(await k.locator('#t-blad').innerText(), /imię/);
  await k.fill('#t-imie', 'Ola Wieczorna'); await k.fill('#t-telefon', '600100300'); await k.locator('#t-pory').getByRole('button', { name: 'Wieczorem' }).click(); await k.fill('#t-wiadomosc', 'Kończę pracę o 19');
  assert.ok(await k.evaluate(() => document.documentElement.scrollWidth) <= 360); await k.click('#t-wyslij'); await toast(k, /Salon oddzwoni/);
  const s = await otworz(); await panel(s); const l = s.locator('#prosby-o-telefon'); assert.match(await l.innerText(), /Do oddzwonienia \(1\)[\s\S]*Ola Wieczorna[\s\S]*wieczorem[\s\S]*Kończę pracę o 19/);
  await l.getByRole('button', { name: 'Nie odbiera' }).click(); await toast(s, /zostaje na liście/); assert.match(await l.innerText(), /Bez odpowiedzi: 1/);
  await l.getByRole('button', { name: 'Umów wizytę' }).click(); assert.deepEqual([await s.inputValue('#w-klient'), await s.inputValue('#w-telefon')], ['Ola Wieczorna', '600 100 300']); assert.match(await s.locator('#w-podsumowanie').innerText(), /Kończę pracę o 19/);
  assert.match(await s.locator('#w-polecane').innerText(), /wieczorem \(z prośby o telefon\)/);
  await s.fill('#w-data', sroda); await s.locator('#w-data').blur(); const koniec = await s.evaluate(d => getDayScheduleForStaff('arek', d).end, sroda);
  await s.locator(`#w-poza [data-f="poza-${koniec}"]`).click(); assert.equal(await s.inputValue('#w-godzina'), koniec); assert.match(await s.locator('#w-termin').innerText(), /poza godzinami pracy/);
  await s.click('#w-zapisz'); await toast(s, /Dodano wizytę/); assert.equal((await plan())[0].slice(0, 5), koniec); assert.deepEqual(await lista(), []); assert.equal(await l.innerText(), ''); assert.deepEqual([...k.bledy, ...s.bledy], []);
});
test('gdy nie ma terminów online, telefon jest wyróżniony', async () => {
  await pool.query(`update staff set blocked_dates=to_jsonb(array(select d::date::text from generate_series(current_date, current_date+35, '1 day') d)) where id='arek'`);
  const k = await otworz(TELEFON); const tekst = () => k.locator('#kontakt-telefon').innerText();
  await k.evaluate(() => { bookingHorizonDays = 20; openBookingModal(52); }); assert.match(await tekst(), /Nie ma teraz wolnych terminów/);
  await k.evaluate(() => { bookingHorizonDays = 60; openBookingModal(52); }); assert.match(await tekst(), /za ponad miesiąc/); assert.deepEqual(k.bledy, []);
});
test('godziny poza grafikiem omijają inne wizyty i są tylko w formularzu fryzjera', async () => {
  const s = await otworz(); await panel(s); const g = await s.evaluate(d => getDayScheduleForStaff('arek', d), sroda);
  const poza = () => s.evaluate(d => { const p = godzinyPozaGrafikiem('arek', d, 60, null); return [p.przed.map(minutesToTime), p.po.map(minutesToTime)]; }, sroda);
  const [przed, po] = await poza(); assert.ok(przed.length === 3 && przed.every(t => t < g.start), przed.join()); assert.ok(po.includes(g.end), po.join());
  await wizyta(g.start); await s.evaluate(() => odswiezDane()); assert.deepEqual((await poza())[0], [przed[1], przed[0]].sort().filter(t => t <= przed[1]));
  await odrzuca(rob(null, 'create_booking', { p_token: randomUUID(), p_service: 52, p_date: sroda, p_time: g.end, p_extra: 0, p_name: 'Klient', p_phone: '600100209', p_email: '', p_note: '', p_marketing: false }), /poza grafikiem/);
});
test('zajęty termin: fryzjer prosi inną osobę o zmianę, a nowy klient czeka na liście i dostaje termin po zgodzie', async () => {
  await wizyta('12:00', { p_name: 'Anna Pierwsza', p_phone: '600100201' }); const s = await otworz(); await panel(s);
  await s.evaluate(d => dodajWizyte({ date: d, time: '12:00', serviceId: 52 }), sroda); await s.selectOption('#w-czas', '60');
  const w = s.locator('#w-wyjscia'); assert.match(await w.innerText(), /Poproś o inną godzinę: Anna Pierwsza \(teraz 12:00\)/);
  await w.getByRole('button', { name: '13:00' }).click(); await toast(s, /Wpisz najpierw imię/); assert.equal((await pool.query('select count(*)::int n from move_requests')).rows[0].n, 0);
  await s.fill('#w-klient', 'Nowa Klientka'); await s.fill('#w-telefon', '600100300'); await w.getByRole('button', { name: '13:00' }).click(); await toast(s, /Prośba jest gotowa/);
  const l = s.locator('#prosby-o-telefon'); assert.match(await l.innerText(), /Nowa Klientka[\s\S]*Czeka na termin[\s\S]*12:00\. Jeszcze zajęty/); assert.equal((await pool.query('select count(*)::int n from notifications')).rows[0].n, 0);
  await s.locator('#prosby-klientow').getByRole('button', { name: 'Zgoda' }).click(); await toast(s, /Zmieniono godzinę/); assert.match(await l.innerText(), /Jest już wolny/);
  await l.getByRole('button', { name: 'Umów wizytę' }).click(); assert.deepEqual([await s.inputValue('#w-data'), await s.inputValue('#w-godzina')], [sroda, '12:00']);
  await s.click('#w-zapisz'); await toast(s, /Dodano wizytę/); assert.deepEqual(await plan(), ['12:00/60', '13:00/60']); assert.deepEqual(await lista(), []); assert.deepEqual(s.bledy, []);
});
test('usunięcie z listy i wylogowanie nie zostawiają danych w stronie', async () => {
  await prosba({ p_name: 'Tajna Osoba' }); await prosba({ p_name: 'Druga Osoba', p_phone: '600100301' }); const s = await otworz(); await panel(s);
  await s.locator('[data-telefon]', { hasText: 'Druga Osoba' }).getByRole('button', { name: 'Usuń z listy' }).click(); await toast(s, /Usunięto z listy/); assert.equal((await lista()).length, 1);
  await s.evaluate(() => handleAdminLogout()); await toast(s, /Wylogowano/); assert.ok(!(await s.content()).includes('Tajna Osoba')); assert.deepEqual(await s.evaluate(() => doOddzwonienia), []);
});
