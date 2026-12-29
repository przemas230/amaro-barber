// Testy powiadomień na telefon fryzjera: kto co dostaje, cisza, ponowienia, treść, dzwoneczek i otwieranie sprawy.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs'), vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { otworz, zaloguj, zamknij, pool, siec, rpc } = require('./przegladarka.js');

const ADMIN = '00000000-0000-0000-0000-00000000000a', AGATA = '00000000-0000-0000-0000-00000000000b', OBCY = '00000000-0000-0000-0000-00000000000c';
const TELEFON = { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true };
const KLUCZ = 'B' + 'A'.repeat(86), P256 = 'B'.repeat(87), AUTH = 'c'.repeat(22);
let sroda, uslugaAgaty;
const sql = async (q, d) => (await pool.query(q, d)).rows;
before(async () => {
  execFileSync('sh', [__dirname + '/baza-testowa.sh'], { stdio: 'inherit' });
  await sql(`select push_keys($1,'tajny')`, [KLUCZ]);
  sroda = (await sql(`select d::date::text a from generate_series(current_date+3, current_date+27, '1 day') d where extract(dow from d)=3 and d::date not in (select day from holidays) order by d limit 1`))[0].a;
  uslugaAgaty = Number((await sql(`select id from services where staff_id='agata' order by duration_min limit 1`))[0].id);
});
after(zamknij);
beforeEach(async () => { siec.odcieta = false; await sql(`truncate bookings, notifications, client_notes, client_prefs, move_requests, callbacks, staff_events, push_outbox, push_subscriptions, push_settings, private.rate_events cascade`); });

const rob = async (uid, nazwa, dane = {}) => { const o = await rpc(nazwa, dane, uid); if (o.status !== 200) throw new Error(o.body.message); return o.body; };
const odrzuca = (p, re) => assert.rejects(p, e => { assert.match(e.message, re); return true; });
const adres = n => `https://fcm.googleapis.com/fcm/send/${n}`;
const urzadzenie = (uid, n) => rob(uid, 'staff_save_push', { p_endpoint: adres(n), p_p256dh: P256, p_auth: AUTH });
const rezerwacja = (o = {}) => rob(null, 'create_booking', { p_token: randomUUID(), p_service: 52, p_date: sroda, p_time: '12:00', p_extra: 0, p_name: 'Filip Nowy', p_phone: '600100200', p_email: '', p_note: '', p_marketing: false, ...o });
const oddzwon = (o = {}) => rob(null, 'ask_callback', { p_id: randomUUID(), p_service: 52, p_extra: 0, p_name: 'Ola Pytająca', p_phone: '600100300', p_dayparts: [], p_note: 'Po 16', ...o });
const zabierz = async () => (await sql('select claim_push() w'))[0].w;
const koniec = (w, blad = null, dotarlo = w.devices.map(d => d.id), nieaktualne = []) => sql('select finish_push($1,$2,$3,$4)', [w.ids, dotarlo, nieaktualne, blad]);
const czeka = async () => (await sql('select private.push_czeka() w'))[0].w;
const nowe = async uid => (await rob(uid, 'staff_alerts')).events.filter(e => e.open);
const cisza = (uid, teraz) => sql(`insert into push_settings (user_id, quiet, quiet_from, quiet_to) select $1, true, t + case when $2 then -interval '1 hour' else interval '2 hours' end, t + case when $2 then interval '1 hour' else interval '3 hours' end
  from (select date_trunc('minute', now() at time zone 'Europe/Warsaw')::time t) x on conflict (user_id) do update set quiet_from=excluded.quiet_from, quiet_to=excluded.quiet_to`, [uid, teraz]);
const modul = p => import('data:text/javascript;base64,' + fs.readFileSync(`${__dirname}/../supabase/functions/${p}`).toString('base64'));
const toast = (s, re) => s.waitForFunction(x => new RegExp(x).test(document.getElementById('ogloszenie').textContent), re.source, { timeout: 5000 });
const panel = async (s, kto = 'admin@example.com') => { await zaloguj(s, kto); await s.waitForFunction(() => currentAdminUser && !document.getElementById('admin-dashboard-modal').classList.contains('hidden')); };

// ===== BAZA =====
test('fryzjer dostaje tylko swoje sprawy, a administrator wszystkie', async () => {
  await urzadzenie(ADMIN, 'admin'); await urzadzenie(AGATA, 'agata');
  await rezerwacja(); await rezerwacja({ p_service: uslugaAgaty, p_name: 'Klientka Agaty', p_phone: '600100201' });
  assert.deepEqual((await nowe(AGATA)).map(e => e.clientName), ['Klientka Agaty']); assert.equal((await nowe(ADMIN)).length, 2);
  const w = (await zabierz()).map(x => [x.devices[0].endpoint, x.events[0].clientName, x.events[0].other]).sort();
  assert.deepEqual(w, [[adres('admin'), 'Filip Nowy', false], [adres('admin'), 'Klientka Agaty', true], [adres('agata'), 'Klientka Agaty', false]]);
  await odrzuca(rob(OBCY, 'staff_alerts'), /uprawnień/); assert.equal(await czeka(), false);
});
test('każda akcja klienta tworzy sprawę, a zmiany fryzjera nie', async () => {
  const b = await rezerwacja(); const id = b.id, rodzaje = async () => (await sql('select kind from staff_events order by created_at, kind')).map(x => x.kind);
  await rob(null, 'move_my_booking', { p_token: b.token, p_date: sroda, p_time: '14:00' });
  assert.deepEqual((await nowe(ADMIN)).map(e => [e.kind, e.time]), [['changed', '14:00']], 'pierwotna rezerwacja jest już nieaktualna');
  await rob(ADMIN, 'staff_approve', { p_ids: [id] }); assert.deepEqual(await nowe(ADMIN), [], 'zatwierdzona sprawa znika z nowych');
  let p = await rob(ADMIN, 'staff_ask_move', { p_id: id, p_date: sroda, p_time: '15:00' }); await rob(null, 'answer_request', { p_id: p, p_yes: false });
  p = await rob(ADMIN, 'staff_ask_move', { p_id: id, p_date: sroda, p_time: '16:00' }); await rob(null, 'answer_request', { p_id: p, p_yes: true });
  await oddzwon(); assert.deepEqual((await nowe(ADMIN)).map(e => e.kind), ['callback', 'request_yes', 'request_no']);
  await rob(null, 'cancel_my_booking', { p_token: b.token });
  assert.deepEqual(await rodzaje(), ['received', 'changed', 'request_no', 'request_yes', 'callback', 'cancelled']);
  await rob(ADMIN, 'staff_save_visit', { p_id: null, p_service: 52, p_date: sroda, p_time: '10:00', p_duration: 60, p_price_from: 1, p_price_to: 1, p_name: 'Z telefonu', p_phone: '', p_email: '', p_note: '' });
  assert.equal((await rodzaje()).length, 6);
});
test('cisza wstrzymuje powiadomienia, a potem przychodzi jedno podsumowanie', async () => {
  await urzadzenie(ADMIN, 'admin'); await cisza(ADMIN, true);
  await rezerwacja(); await oddzwon(); assert.equal(await czeka(), false); assert.deepEqual(await zabierz(), []);
  await rob(ADMIN, 'staff_test_push'); assert.equal((await zabierz()).length, 1, 'próbne przychodzi mimo ciszy');
  await cisza(ADMIN, false); assert.equal(await czeka(), true);
  const [w, ...reszta] = await zabierz(); assert.equal(reszta.length, 0); assert.equal(w.summary, true); assert.equal(w.ids.length, 2); assert.equal(w.events.length, 2);
  await koniec(w); assert.equal(await czeka(), false);
  await rezerwacja({ p_time: '15:00', p_phone: '600100209' }); assert.equal((await zabierz())[0].summary, false);
});
test('sprawa załatwiona w czasie ciszy już nie dzwoni', async () => {
  await urzadzenie(ADMIN, 'admin'); await cisza(ADMIN, true); const b = await rezerwacja(); await rob(ADMIN, 'staff_approve', { p_ids: [b.id] });
  await cisza(ADMIN, false); assert.deepEqual(await zabierz(), []);
});
test('cisza przez północ i w ciągu dnia liczy się w polskim czasie', async () => {
  const f = (await sql(`select pg_get_functiondef('private.push_cisza(uuid)'::regprocedure) f`))[0].f;
  const c = await pool.connect();
  try {
    await c.query('begin'); await c.query(`insert into push_settings (user_id, quiet) values ($1, true)`, [ADMIN]);
    const o = async t => { await c.query(f.replace('now()', `'${t}'::timestamptz`)); return (await c.query('select private.push_cisza($1) w', [ADMIN])).rows[0].w; };
    assert.deepEqual([await o('2027-01-10 19:59Z'), await o('2027-01-10 20:00Z'), await o('2027-01-11 02:00Z'), await o('2027-01-11 06:59Z'), await o('2027-01-11 07:00Z'), await o('2027-07-10 19:00Z')], [false, true, true, true, false, true]);
    await c.query(`update push_settings set quiet_from='12:00', quiet_to='14:00'`);
    assert.deepEqual([await o('2027-01-10 11:30Z'), await o('2027-01-10 13:30Z')], [true, false]);
  } finally { await c.query('rollback'); c.release(); }
});
test('nieudane urządzenie jest ponawiane, a udane nie dostaje wiadomości drugi raz', async () => {
  await urzadzenie(ADMIN, 'telefon'); await urzadzenie(ADMIN, 'komputer'); await rezerwacja();
  let [w] = await zabierz(); assert.equal(w.devices.length, 2); const tel = w.devices.find(d => d.endpoint === adres('telefon')), pc = w.devices.find(d => d !== tel);
  await koniec(w, 'chwilowy błąd', [pc.id]); assert.deepEqual(await zabierz(), [], 'ponowienie czeka minutę');
  await sql(`update push_outbox set claimed_at = now() - interval '2 minutes'`); [w] = await zabierz(); assert.deepEqual(w.devices.map(d => d.id), [tel.id]);
  await koniec(w, null, [], [tel.id]); assert.deepEqual((await sql('select endpoint from push_subscriptions')).map(x => x.endpoint), [adres('komputer')]);
  assert.equal((await sql('select status from push_outbox'))[0].status, 'sent');
});
test('pięć nieudanych prób kończy wysyłkę', async () => {
  await urzadzenie(ADMIN, 'a'); await rezerwacja();
  for (let i = 0; i < 5; i++) { const [w] = await zabierz(); await koniec(w, 'błąd', []); await sql(`update push_outbox set claimed_at = now() - interval '1 hour'`); }
  assert.equal((await sql('select status from push_outbox'))[0].status, 'failed'); assert.equal(await czeka(), false);
});
test('dwie wysyłki naraz nie zabierają tej samej wiadomości', async () => {
  await urzadzenie(ADMIN, 'a'); for (const [i, t] of ['11:00', '13:00', '15:00', '17:00'].entries()) await rezerwacja({ p_time: t, p_phone: `60010021${i}` });
  const w = (await Promise.all([zabierz(), zabierz(), zabierz()])).flat(); assert.equal(w.length, 4); assert.equal(new Set(w.flatMap(x => x.ids)).size, 4);
});
test('błąd powiadomień nie blokuje rezerwacji klienta', async () => {
  await sql('alter table staff_events add constraint awaria check (false) not valid');
  try { assert.ok((await rezerwacja()).id); } finally { await sql('alter table staff_events drop constraint awaria'); }
});
test('tylko personel zapisuje urządzenia i tylko znane usługi powiadomień', async () => {
  for (const uid of [null, OBCY]) for (const [n, d] of [['staff_save_push', { p_endpoint: adres('x'), p_p256dh: P256, p_auth: AUTH }], ['staff_alerts', {}], ['staff_test_push', {}], ['staff_read_alerts', { p_ids: null }], ['staff_delete_push', { p_endpoint: adres('x') }], ['staff_push_settings', { p_quiet: true, p_from: '21:00', p_to: '08:00', p_hide: true }]])
    await odrzuca(rob(uid, n, d), /permission denied|uprawnień/);
  for (const uid of [null, ADMIN]) for (const [n, d] of [['push_keys', {}], ['claim_push', {}], ['finish_push', { p_ids: [], p_sent: [], p_gone: [], p_error: null }]]) await odrzuca(rob(uid, n, d), /permission denied/);
  for (const t of ['staff_events', 'push_subscriptions', 'push_settings', 'push_outbox', 'private.push_keys']) for (const rola of ['anon', 'authenticated']) assert.equal((await sql(`select has_table_privilege($1,$2,'select,insert,update,delete') x`, [rola, t]))[0].x, false);
  for (const zly of ['http://fcm.googleapis.com/x', 'https://zly.example/', 'https://fcm.googleapis.com.zly.example/x', 'https://fcm.googleapis.com@zly.example/', 'https://zlypush.apple.com/x', 'https://169.254.169.254/'])
    await odrzuca(rob(ADMIN, 'staff_save_push', { p_endpoint: zly, p_p256dh: P256, p_auth: AUTH }), /nie obsługuje/);
  for (const ok of ['https://web.push.apple.com/a', 'https://updates.push.services.mozilla.com/wpush/v2/a', 'https://db5p.notify.windows.com/w/?token=a']) await rob(ADMIN, 'staff_save_push', { p_endpoint: ok, p_p256dh: P256, p_auth: AUTH });
  assert.ok(!JSON.stringify(await rob(ADMIN, 'staff_alerts')).includes('tajny'));
});
test('telefon przejęty przez drugą osobę nie dostaje spraw pierwszej, a odebrany dostęp wycisza', async () => {
  await urzadzenie(ADMIN, 'wspolny'); await urzadzenie(AGATA, 'wspolny'); await rezerwacja(); assert.deepEqual(await zabierz(), []);
  await rob(ADMIN, 'staff_delete_push', { p_endpoint: adres('wspolny') }); assert.equal((await sql('select 1 from push_subscriptions')).length, 1, 'cudzego urządzenia nie można usunąć');
  await rezerwacja({ p_service: uslugaAgaty, p_phone: '600100207' }); const konto = (await sql(`delete from staff_accounts where user_id=$1 returning *`, [AGATA]))[0];
  try { assert.deepEqual(await zabierz(), []); } finally { await sql(`insert into staff_accounts values ($1,$2,$3,$4)`, [konto.user_id, konto.staff_id, konto.is_admin, konto.notify_email]); }
});
test('przeczytanie dotyczy tylko jednej osoby, a usunięcie danych klienta czyści sprawy', async () => {
  await rezerwacja({ p_service: uslugaAgaty }); const [e] = await nowe(AGATA); await rob(AGATA, 'staff_read_alerts', { p_ids: [e.id] });
  assert.equal((await nowe(AGATA)).length, 0); assert.equal((await nowe(ADMIN)).length, 1); await rob(ADMIN, 'staff_read_alerts', { p_ids: null }); assert.equal((await nowe(ADMIN)).length, 0);
  await oddzwon(); await sql(`update bookings set starts_at = starts_at - interval '60 days'`);
  await rob(ADMIN, 'admin_forget_client', { p_phone: '600100300' }); await rob(ADMIN, 'admin_forget_client', { p_phone: '600100200' });
  const tekst = JSON.stringify(await rob(ADMIN, 'staff_alerts')); assert.ok(!/Ola|Filip|600100/.test(tekst), tekst);
});

// ===== TREŚĆ I PLIK W TELEFONIE =====
test('treść powiadomienia, ukryte szczegóły i podsumowanie', async () => {
  const { trescPowiadomienia: t } = await modul('wyslij-push/tresc.js'), teraz = new Date('2027-01-12T22:30:00Z'); // w Polsce 23:30
  const e = { id: 'e1', kind: 'received', clientName: 'Filip Nowy', clientPhone: '+48600100200', serviceName: 'Strzyżenie', note: 'Wizyta w ciszy', date: '2027-01-13', time: '10:15', staffName: 'Agata', other: true };
  const w = { ids: ['i1'], events: [e], summary: false, hide: false };
  assert.deepEqual(t(w, teraz), { znacznik: 'e1', id: 'e1', tytul: 'Nowa rezerwacja: Filip Nowy', tresc: 'jutro 13.01, 10:15 · Strzyżenie · „Wizyta w ciszy” · do: Agata' });
  assert.match(t({ ...w, events: [{ ...e, date: '2027-01-15' }] }, teraz).tresc, /^piątek 15\.01/);
  assert.match(t({ ...w, events: [{ ...e, kind: 'callback', date: null, time: null }] }, teraz).tresc, /^600 100 200 · Strzyżenie/);
  for (const kind of ['received', 'changed', 'cancelled', 'request_yes', 'request_no', 'callback']) assert.ok(!/Filip|600|10:15|Agata|Strzyż/.test(JSON.stringify(t({ ...w, hide: true, events: [{ ...e, kind }] }))));
  const s = t({ ...w, summary: true, events: [e, e, { ...e, kind: 'callback' }] }); assert.equal(s.tytul, 'Podsumowanie: 3 nowe sprawy'); assert.equal(s.tresc, '2 nowe rezerwacje, 1 prośba o telefon'); assert.equal(s.id, 'lista');
  assert.match(t({ ids: ['x'], events: [], summary: false }).tytul, /działają/);
});
test('dotknięcie powiadomienia wraca do otwartego panelu albo otwiera nowy', async () => {
  const zd = {}, pokazane = [], otwarteAdresy = [], wiadomosci = []; let okna = [];
  const self = { registration: { scope: 'https://salon.example/', showNotification: async (t, o) => pokazane.push([t, o]) }, addEventListener: (n, f) => { zd[n] = f; }, skipWaiting() {}, clients: { claim() {}, matchAll: async () => okna, openWindow: async a => otwarteAdresy.push(a) } };
  vm.runInNewContext(fs.readFileSync(__dirname + '/../powiadomienia-sw.js', 'utf8'), { self, URL });
  const puls = async (n, e) => { let p; zd[n]({ ...e, waitUntil: x => { p = x; } }); await p; };
  await puls('push', { data: { json: () => ({ tytul: 'Nowa', tresc: 'x', znacznik: 'z', id: 'abc' }) } }); await puls('push', { data: null });
  assert.equal(pokazane[0][1].data.id, 'abc'); assert.equal(pokazane[1][0], 'AMARO: nowa sprawa');
  const klik = () => puls('notificationclick', { notification: { data: { id: 'abc' }, close() {} } });
  okna = [{ url: 'https://salon.example/cennik/', focus: async () => assert.fail() }]; await klik(); assert.deepEqual(otwarteAdresy, ['https://salon.example/#sprawa=abc']);
  okna.push({ url: 'https://salon.example/#uslugi', focus: async () => {}, postMessage: m => wiadomosci.push(m) }); await klik(); assert.equal(otwarteAdresy.length, 1); assert.equal(wiadomosci[0].id, 'abc');
});

// ===== PRZEGLĄDARKA =====
// Prawdziwa usługa powiadomień wymaga połączenia z Google, więc podstawiamy jej atrapę.
const atrapa = async (s, zgoda = 'granted') => { await s.context().addInitScript(({ zgoda, KLUCZ }) => {
  let stan = localStorage.getItem('t_zgoda') || 'default';
  Object.defineProperty(Notification, 'permission', { get: () => stan }); Notification.requestPermission = async () => { stan = zgoda; localStorage.setItem('t_zgoda', stan); return stan; };
  const bajty = t => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), z => z.charCodeAt(0)).buffer;
  const sub = () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/przegladarka', options: { applicationServerKey: bajty(KLUCZ) }, getKey: n => new Uint8Array(n === 'auth' ? 16 : 65).fill(7).buffer, unsubscribe: async () => { localStorage.removeItem('t_sub'); return true; } });
  const rej = { pushManager: { getSubscription: async () => localStorage.getItem('t_sub') ? sub() : null, subscribe: async () => { localStorage.setItem('t_sub', '1'); return sub(); } } };
  navigator.serviceWorker.register = async () => rej; Object.defineProperty(navigator.serviceWorker, 'ready', { get: async () => rej });
}, { zgoda, KLUCZ }); await s.reload(); await s.waitForFunction('daneWczytane'); };
const urzadzenia = async () => (await sql('select user_id from push_subscriptions')).map(x => x.user_id);

test('włączenie, próbne, wylogowanie i powrót po zalogowaniu', async () => {
  const s = await otworz(TELEFON); await atrapa(s); await panel(s);
  await s.locator('#zacheta-powiadomien').getByRole('button', { name: 'Włącz powiadomienia' }).click(); await toast(s, /włączone na tym urządzeniu/); assert.deepEqual(await urzadzenia(), [ADMIN]);
  assert.equal(await s.locator('#zacheta-powiadomien').innerText(), '');
  await s.click('#dzwoneczek'); await s.getByRole('button', { name: 'Wyślij próbne' }).click(); await toast(s, /Wysłano/); assert.equal((await zabierz()).length, 1);
  assert.ok(await s.evaluate(() => document.documentElement.scrollWidth) <= 360);
  await s.evaluate(() => handleAdminLogout()); await toast(s, /Wylogowano/); assert.deepEqual(await urzadzenia(), []);
  await panel(s, 'agata@example.com'); await s.waitForTimeout(300); assert.deepEqual(await urzadzenia(), [], 'druga osoba sama decyduje');
  await s.evaluate(() => handleAdminLogout()); await toast(s, /Wylogowano/);
  await panel(s); await s.waitForFunction(() => subskrypcja); assert.deepEqual(await urzadzenia(), [ADMIN]);
  await s.click('#dzwoneczek'); await s.locator('#powiadomienia-urzadzenie').getByRole('button', { name: 'Wyłącz' }).click(); await toast(s, /Wyłączono/); assert.deepEqual(await urzadzenia(), []); assert.deepEqual(s.bledy, []);
});
test('brak zgody pokazuje wskazówkę, a iPhone instrukcję dodania do ekranu', async () => {
  const s = await otworz(TELEFON); await atrapa(s, 'denied'); await panel(s); await s.locator('#zacheta-powiadomien').getByRole('button', { name: 'Włącz powiadomienia' }).click(); await toast(s, /nie pozwolił/);
  await s.click('#dzwoneczek'); assert.match(await s.locator('#powiadomienia-urzadzenie').innerText(), /zablokowane/);
  const i = await otworz({ ...TELEFON, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari' }); await i.evaluate(() => { delete window.PushManager; }); await panel(i); await i.click('#dzwoneczek'); assert.match(await i.locator('#powiadomienia-urzadzenie').innerText(), /ekranu głównego/);
});
test('dzwoneczek liczy nowe sprawy, a wybór otwiera wizytę do zatwierdzenia', async () => {
  await rezerwacja(); await oddzwon(); const s = await otworz(TELEFON); await panel(s); const ile = () => s.locator('#dzwoneczek-ile').innerText();
  assert.equal(await ile(), '2'); await s.click('#dzwoneczek'); await s.locator('#powiadomienia-lista').getByRole('button', { name: /Nowa rezerwacja: Filip/ }).click();
  assert.equal(await s.inputValue('#w-klient'), 'Filip Nowy'); assert.match(await s.locator('#w-podsumowanie a').getAttribute('href'), /^tel:\+48600100200/);
  await s.click('#w-zapisz'); await toast(s, /Wizyta zatwierdzona/); await s.waitForFunction(() => document.getElementById('dzwoneczek-ile').textContent === '1');
  await s.click('#dzwoneczek'); await s.locator('#powiadomienia-lista').getByRole('button', { name: /Prośba o telefon: Ola/ }).click(); await s.waitForFunction(() => document.activeElement.closest('[data-telefon]')); assert.deepEqual(s.bledy, []);
});
test('link z powiadomienia prosi o logowanie i otwiera sprawę, także cudzą i odwołaną', async () => {
  await oddzwon({ p_service: uslugaAgaty }); let id = (await nowe(ADMIN))[0].id;
  const s = await otworz({ ...TELEFON, adres: `/#sprawa=${id}` }); await s.waitForSelector('#admin-login-modal:not(.hidden)'); assert.ok(!s.url().includes('sprawa'));
  await s.fill('#admin-email-input', 'admin@example.com'); await s.fill('#admin-pass-input', 'dobre-haslo-123'); await s.click('#admin-login-btn');
  await s.waitForFunction(() => document.activeElement?.closest('[data-telefon]')); await s.waitForFunction(() => sprawy.events.length && !noweSprawy().length); assert.equal((await nowe(ADMIN)).length, 0);
  const b = await rezerwacja(); await rob(null, 'cancel_my_booking', { p_token: b.token }); id = (await nowe(ADMIN))[0].id;
  await s.evaluate(i => otworzSprawe(i), id); await toast(s, /Odwołana wizyta: Filip Nowy/); assert.equal(await s.evaluate(() => adminSelectedDateIso), sroda);
  await s.evaluate(() => otworzSprawe('lista')); await s.waitForSelector('#powiadomienia-modal:not(.hidden)'); assert.deepEqual(s.bledy, []);
});
test('ustawienia ciszy i ukrywania zapisują się i wracają po odświeżeniu', async () => {
  const s = await otworz(TELEFON); await panel(s); await s.click('#dzwoneczek'); assert.equal(await s.locator('#p-godziny').isVisible(), false);
  await s.check('#p-cisza'); await toast(s, /Zapisano ustawienia/); await s.fill('#p-do', '09:30'); await s.locator('#p-do').blur(); await s.check('#p-ukryj');
  await s.waitForFunction(() => sprawy.settings.hide && sprawy.settings.to === '09:30'); await s.reload(); await s.waitForFunction('daneWczytane'); await s.evaluate(() => openAdminDashboard()); await s.click('#dzwoneczek');
  assert.deepEqual([await s.isChecked('#p-cisza'), await s.inputValue('#p-od'), await s.inputValue('#p-do'), await s.isChecked('#p-ukryj')], [true, '21:00', '09:30', true]);
});
test('wylogowanie usuwa sprawy ze strony', async () => {
  await rezerwacja({ p_name: 'Tajna Osoba' }); const s = await otworz(); await panel(s); await s.click('#dzwoneczek'); await s.evaluate(() => handleAdminLogout()); await toast(s, /Wylogowano/);
  assert.ok(!(await s.content()).includes('Tajna Osoba')); assert.deepEqual(await s.evaluate(() => sprawy.events), []);
});
