// Testy bazy: grafik fryzjera i konto klienta.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const { randomUUID, createHmac } = require('node:crypto');
const { pool, rpc, zamknij } = require('./przegladarka.js');

const ADMIN = '00000000-0000-0000-0000-00000000000a', AGATA = '00000000-0000-0000-0000-00000000000b', KLIENT = '00000000-0000-0000-0000-00000000000c';
let dzien, nastepny;
before(async () => {
  execFileSync('sh', [__dirname + '/baza-testowa.sh'], { stdio: 'inherit' });
  const d = (await pool.query(`select d::date::text x from generate_series(current_date+3, current_date+29, '1 day') d where extract(dow from d) in (3,4) and d::date not in (select day from holidays) order by d`)).rows.map(r => r.x);
  [dzien, nastepny] = d;
});
after(zamknij);
beforeEach(() => pool.query(`truncate bookings, notifications, client_notes, private.rate_events, private.sms_codes cascade; update auth.users set phone=null, phone_confirmed_at=null`));

const rob = async (uid, nazwa, dane) => { const o = await rpc(nazwa, dane, uid); if (o.status !== 200) throw new Error(o.body.message); return o.body; };
const odrzuca = (p, re) => assert.rejects(p, e => { assert.match(e.message, re); return true; });
const wizyta = (o = {}, uid = ADMIN) => rob(uid, 'staff_save_visit', { p_id: null, p_service: 52, p_date: dzien, p_time: '12:00', p_duration: 60, p_price_from: 100, p_price_to: null, p_name: 'Jan Testowy', p_phone: '600100200', p_email: 'jan@example.com', p_note: '', ...o });
const przerwa = (o = {}, uid = ADMIN) => rob(uid, 'staff_save_break', { p_id: null, p_staff: 'arek', p_date: dzien, p_time: '14:00', p_duration: 30, p_label: 'Obiad', ...o });
const zapis = (o = {}, uid) => rob(uid, 'create_booking', { p_token: randomUUID(), p_service: 52, p_date: dzien, p_time: '12:00', p_extra: 0, p_name: 'Klient', p_phone: '600100200', p_email: 'k@example.com', p_note: '', p_marketing: false, ...o });
const wiersze = async () => (await pool.query(`select *, to_char(starts_at at time zone 'Europe/Warsaw','YYYY-MM-DD HH24:MI') kiedy from bookings order by starts_at`)).rows;
const maile = async () => (await pool.query('select kind, recipient from notifications order by created_at, kind')).rows.map(x => `${x.kind}/${x.recipient}`);

test('fryzjer dodaje wizytę z dowolnym czasem i ceną, klient dostaje potwierdzenie', async () => {
  await wizyta({ p_duration: 95, p_price_from: 130, p_price_to: 150, p_note: 'odrost' });
  const [w] = await wiersze();
  assert.deepEqual([w.kiedy, w.duration_min, Number(w.price_to), w.status, w.source, w.note], [`${dzien} 12:00`, 95, 150, 'confirmed', 'staff', 'odrost']);
  assert.deepEqual(await maile(), ['confirmed/client']);
});
test('fryzjer przekłada wizytę na inny dzień i do innej osoby', async () => {
  const id = await wizyta();
  await wizyta({ p_id: id, p_date: nastepny, p_time: '15:30' });
  assert.equal((await wiersze())[0].kiedy, `${nastepny} 15:30`);
  assert.ok((await maile()).includes('changed/client'));
  await wizyta({ p_id: id, p_service: 1, p_date: nastepny, p_time: '15:30' });
  assert.equal((await wiersze())[0].staff_id, 'agata');
});
test('wizyty mogą stać jedna po drugiej, ale nie nachodzić na siebie', async () => {
  await wizyta({ p_time: '12:00' });
  await wizyta({ p_time: '13:00' }); await wizyta({ p_time: '11:00' });
  await odrzuca(wizyta({ p_time: '12:45' }), /inna wizyta/);
  await odrzuca(wizyta({ p_time: '10:30' }), /inna wizyta/);
  const w = await wiersze(); assert.deepEqual(w.map(x => x.buffer_min), [0, 0, 5]);
});
test('odrzucona zmiana nie rusza sąsiednich wizyt', async () => {
  const a = await wizyta({ p_time: '10:00' }), b = await wizyta({ p_time: '12:00' }); await wizyta({ p_time: '11:30', p_duration: 30 });
  await pool.query('update bookings set buffer_min=5 where id=$1', [a]);
  await odrzuca(wizyta({ p_id: b, p_time: '11:00' }), /inna wizyta/);
  assert.equal((await wiersze())[0].buffer_min, 5);
});
test('przerwa zamyka godzinę dla klientów i nie zdradza opisu', async () => {
  const id = await przerwa({ p_label: 'Lekarz' });
  await odrzuca(zapis({ p_time: '14:00' }), /zajął/);
  assert.ok(!JSON.stringify(await rob(null, 'public_data', {})).includes('Lekarz'));
  await przerwa({ p_id: id, p_time: '16:00' }); await zapis({ p_time: '14:00' });
  assert.deepEqual((await maile()).sort(), ['received/client', 'received/staff']);
  await odrzuca(wizyta({ p_id: id }), /nie można/);
});
test('grafik jest zamknięty dla gości i klientów', async () => {
  for (const u of [null, KLIENT]) { await odrzuca(wizyta({}, u), /permission denied|uprawnień/); await odrzuca(przerwa({}, u), /permission denied|uprawnień/); }
});
test('złe dane wizyty są odrzucane', async () => {
  await odrzuca(wizyta({ p_phone: '12' }), /telefonu/); await odrzuca(wizyta({ p_email: 'zly' }), /e-mail/);
  await odrzuca(wizyta({ p_time: '23:30' }), /tego samego dnia/); await odrzuca(wizyta({ p_date: '2099-01-01' }), /datę/);
  await odrzuca(wizyta({ p_price_from: -1 }), /cenę/); await odrzuca(wizyta({ p_duration: 0 }), /czas/); await odrzuca(wizyta({ p_service: null }), /usługę/);
});

test('klient przekłada swoją wizytę, a salon musi ją znowu zatwierdzić', async () => {
  const t = randomUUID(), b = await zapis({ p_token: t }); await rob(ADMIN, 'staff_approve', { p_ids: [b.id] });
  await zapis({ p_time: '16:00', p_phone: '600100201' }); await pool.query('truncate notifications');
  await odrzuca(rob(null, 'move_my_booking', { p_token: randomUUID(), p_date: dzien, p_time: '10:00' }), /nie można/);
  await odrzuca(rob(null, 'move_my_booking', { p_token: t, p_date: dzien, p_time: '15:30' }), /zajął/);
  await odrzuca(rob(null, 'move_my_booking', { p_token: t, p_date: dzien, p_time: '20:30' }), /poza grafikiem/);
  await rob(null, 'move_my_booking', { p_token: t, p_date: nastepny, p_time: '10:00' });
  const w = (await wiersze()).find(x => x.id === b.id);
  assert.deepEqual([w.kiedy, w.status], [`${nastepny} 10:00`, 'pending']);
  assert.deepEqual(await maile(), ['changed/staff']);
});
test('wizytę przesuniętą o pół godziny nie blokuje jej własny stary termin', async () => {
  const t = randomUUID(); await zapis({ p_token: t });
  await rob(null, 'move_my_booking', { p_token: t, p_date: dzien, p_time: '12:30' });
  assert.equal((await wiersze())[0].kiedy, `${dzien} 12:30`);
});
test('po zalogowaniu numerem klient widzi swoje wizyty, a niepotwierdzony numer nic nie daje', async () => {
  await zapis(); await wizyta({ p_time: '15:00' }); await zapis({ p_time: '17:00', p_phone: '600999999' });
  const moje = () => rob(KLIENT, 'my_bookings', { p_tokens: [] });
  assert.equal((await moje()).length, 0);
  await pool.query(`update auth.users set phone='48600100200' where id=$1`, [KLIENT]); assert.equal((await moje()).length, 0);
  await pool.query(`update auth.users set phone_confirmed_at=now() where id=$1`, [KLIENT]);
  const l = await moje(); assert.equal(l.length, 2); assert.ok(l.every(x => x.token && !('clientName' in x)));
  assert.equal((await rob(null, 'my_bookings', { p_tokens: [] })).length, 0);
});
test('wizyta zapisana po zalogowaniu Google należy do konta, a fryzjer nie staje się klientem', async () => {
  await zapis({ p_phone: '600555555' }, KLIENT);
  assert.equal((await rob(KLIENT, 'my_bookings', { p_tokens: [] })).length, 1);
  assert.equal((await rob(ADMIN, 'my_bookings', { p_tokens: [] })).length, 0);
  await zapis({ p_time: '16:00', p_phone: '600555556' }, ADMIN);
  assert.equal((await wiersze())[1].client_user_id, null);
});
test('usunięcie danych klienta usuwa też jego konto, ale nie konto fryzjera', async () => {
  await zapis({ p_phone: '600700800' }, KLIENT); await pool.query(`update bookings set starts_at=now()-interval '2 days'`);
  const [obcy] = (await pool.query(`insert into auth.users (phone, phone_confirmed_at) values ('48600700800', now()) returning id`)).rows;
  await rob(ADMIN, 'admin_forget_client', { p_phone: '600700800' });
  assert.equal((await pool.query('select count(*)::int n from auth.users where id=$1', [obcy.id])).rows[0].n, 0); assert.equal((await wiersze())[0].client_user_id, null);
  await pool.query(`update auth.users set phone='48600700801' where id=$1`, [ADMIN]); await rob(ADMIN, 'admin_forget_client', { p_phone: '600700801' });
  assert.equal((await pool.query('select count(*)::int n from auth.users where id=$1', [ADMIN])).rows[0].n, 1);
});
test('kody SMS: limit na numer i na dobę, tylko polskie komórki', async () => {
  const kod = async t => (await pool.query('select claim_sms_code($1) x', [t])).rows[0].x;
  for (let i = 0; i < 5; i++) assert.equal(await kod('48600100200'), true);
  assert.equal(await kod('48600100200'), false); assert.equal(await kod('447700900123'), false); assert.equal(await kod('48123456789'), false);
  for (let i = 0; i < 95; i++) assert.equal(await kod(`486001${String(i).padStart(5, '0')}`), true);
  assert.equal(await kod('48700100200'), false);
  for (const u of [null, KLIENT, ADMIN]) await odrzuca(rob(u, 'claim_sms_code', { p_phone: '48600100200' }), /permission denied/);
});
test('funkcja z kodem przyjmuje tylko zapytania podpisane przez Supabase', async () => {
  const { podpisPoprawny } = await import('data:text/javascript;base64,' + require('node:fs').readFileSync(__dirname + '/../supabase/functions/wyslij-kod/podpis.js').toString('base64'));
  const klucz = Buffer.from('tajny-klucz-do-testow-1234567890'), sekret = 'v1,whsec_' + klucz.toString('base64'), czas = Math.floor(Date.now() / 1000);
  const n = (tresc, t = czas) => new Headers({ 'webhook-id': 'a', 'webhook-timestamp': String(t), 'webhook-signature': 'v1,' + createHmac('sha256', klucz).update(`a.${t}.${tresc}`).digest('base64') });
  assert.equal(await podpisPoprawny('{}', n('{}'), sekret), true);
  assert.equal(await podpisPoprawny('{"x":1}', n('{}'), sekret), false);
  assert.equal(await podpisPoprawny('{}', n('{}', czas - 900), sekret), false);
  assert.equal(await podpisPoprawny('{}', new Headers(), sekret), false);
  assert.equal(await podpisPoprawny('{}', n('{}'), undefined), false);
});

test('fryzjer zmienia profil i przekłada wizyty drugiej osoby, ale ich nie odwołuje i nie widzi notatek', async () => {
  const id = await wizyta(); await wizyta({ p_service: 1, p_time: '10:00', p_name: 'Klientka Agaty' });
  const przed = (await pool.query("select to_jsonb(s) j from staff s where id='arek'")).rows[0].j;
  const usluga = (await pool.query('select to_jsonb(s) j from services s where id=52')).rows[0].j;
  try {
    await rob(AGATA, 'staff_save_profile', { p_staff: 'arek', p_data: { blockedDates: [nastepny], accent: '#059669' } });
    await rob(AGATA, 'staff_save_service', { p_id: 52, p_staff: null, p_name: null, p_desc: null, p_duration: 80, p_freq: 3, p_price_from: 110, p_price_to: null });
    const po = (await pool.query("select * from staff where id='arek'")).rows[0];
    assert.deepEqual([po.blocked_dates, po.accent, po.schedule], [[nastepny], '#059669', przed.schedule]);
    assert.equal((await pool.query('select duration_min from services where id=52')).rows[0].duration_min, 80);
    await odrzuca(zapis({ p_date: nastepny }), /nie przyjmuje/);
  } finally {
    await pool.query("update staff set blocked_dates=$1, accent=$2 where id='arek'", [JSON.stringify(przed.blocked_dates), przed.accent]);
    await pool.query('update services set duration_min=$1, price_from=$2, price_to=$3 where id=52', [usluga.duration_min, usluga.price_from, usluga.price_to]);
  }
  await rob(ADMIN, 'staff_save_note', { p_staff: 'arek', p_phone: '600100200', p_note: 'prywatne' });
  const dane = await rob(AGATA, 'staff_data', {});
  assert.deepEqual(dane.bookings.map(b => b.clientName).sort(), ['Jan Testowy', 'Klientka Agaty']); assert.deepEqual(dane.notes, []);
  await wizyta({ p_id: id, p_date: nastepny, p_time: '13:00' }, AGATA);
  assert.equal((await wiersze()).find(w => w.id === id).kiedy, `${nastepny} 13:00`);
  await odrzuca(rob(AGATA, 'staff_update_booking', { p_id: id, p_time: null, p_duration: null, p_price_from: null, p_price_to: null, p_status: 'cancelled' }), /uprawnień/);
  await odrzuca(wizyta({ p_id: id }, KLIENT), /uprawnień/); await odrzuca(rob(KLIENT, 'staff_data', {}), /uprawnień/);
  await odrzuca(rob(AGATA, 'staff_save_note', { p_staff: 'arek', p_phone: '600100200', p_note: 'x' }), /uprawnień/);
  await odrzuca(rob(AGATA, 'staff_save_profile', { p_staff: 'nikt', p_data: {} }), /uprawnień/);
  await odrzuca(rob(KLIENT, 'staff_save_profile', { p_staff: 'arek', p_data: {} }), /uprawnień/);
  await odrzuca(rob(KLIENT, 'staff_delete_service', { p_id: 52 }), /uprawnień/);
});
