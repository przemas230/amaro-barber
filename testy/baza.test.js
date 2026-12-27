// Testy bazy: terminy, uprawnienia, powiadomienia. Uruchomienie: npm test
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');

const ADMIN = '00000000-0000-0000-0000-00000000000a', AGATA = '00000000-0000-0000-0000-00000000000b', OBCY = '00000000-0000-0000-0000-00000000000c';
let pool, dzien;
before(async () => {
  execFileSync('sh', [__dirname + '/baza-testowa.sh'], { stdio: 'inherit' });
  pool = new Pool({ database: 'amaro_test', max: 20, host: process.env.PGHOST || '/var/run/postgresql', user: process.env.PGUSER || require('node:os').userInfo().username });
  // Najbliższa środa za co najmniej 3 dni, która nie jest świętem.
  dzien = (await pool.query(`select d::date::text x from generate_series(current_date+3, current_date+29, '1 day') d where extract(dow from d)=3 and d::date not in (select day from holidays) limit 1`)).rows[0].x;
});
after(() => pool.end());
beforeEach(() => pool.query('truncate bookings, notifications, client_notes, private.rate_events cascade; update staff set custom_dates=\'{}\', blocked_dates=\'[]\''));

async function jako(uid, sql, args = [], ip) {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query(`select set_config('request.jwt.claim.sub',$1,true), set_config('request.headers',$2,true)`, [uid || '', JSON.stringify(ip ? { 'cf-connecting-ip': ip } : {})]);
    await c.query(`set local role ${uid ? 'authenticated' : 'anon'}`);
    const r = await c.query(sql, args);
    await c.query('commit');
    return r.rows[0] && Object.values(r.rows[0])[0];
  } catch (e) { await c.query('rollback'); throw e; } finally { c.release(); }
}
const serwer = async (sql, args) => { const c = await pool.connect(); try { await c.query('set role service_role'); const r = await c.query(sql, args); return Object.values(r.rows[0])[0]; } finally { await c.query('reset role'); c.release(); } };
let nr = 100;
const zapis = (o = {}) => jako(o.uid, 'select create_booking($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [o.token || randomUUID(), o.service || 52, o.date || dzien, o.time || '12:00', o.extra ?? 0,
  o.name ?? 'Test Klient', o.phone ?? `600 000 ${++nr}`, o.email ?? 'klient@example.com', o.note ?? '', o.marketing ?? false], o.ip);
const odrzuca = (p, re) => assert.rejects(p, e => { assert.match(e.message, re); return true; });

test('rezerwacja zapisuje godzinę w czasie polskim', async () => {
  const b = await zapis();
  assert.equal(b.date, dzien); assert.equal(b.time, '12:00'); assert.equal(b.status, 'pending'); assert.equal(b.durationMin, 75);
  assert.equal(b.clientPhone, undefined);
});
test('w dniu zmiany czasu godzina się nie przesuwa', async () => {
  const c = await pool.connect();
  try { const r = await c.query(`select to_char((date '2027-03-28' + time '09:00') at time zone 'Europe/Warsaw' at time zone 'UTC','HH24:MI') a, to_char((date '2027-03-27' + time '09:00') at time zone 'Europe/Warsaw' at time zone 'UTC','HH24:MI') b`);
    assert.deepEqual(r.rows[0], { a: '07:00', b: '08:00' }); } finally { c.release(); }
});
test('dwadzieścia osób naraz: termin dostaje dokładnie jedna', async () => {
  const w = await Promise.allSettled(Array.from({ length: 20 }, () => zapis()));
  assert.equal(w.filter(x => x.status === 'fulfilled').length, 1);
  w.filter(x => x.status === 'rejected').forEach(x => assert.match(x.reason.message, /zajął/));
});
test('nakładanie blokuje też przerwa między wizytami i ręczne dodawanie', async () => {
  await zapis({ time: '12:00' });
  await odrzuca(zapis({ time: '11:00' }), /zajął/);
  await odrzuca(zapis({ time: '13:15' }), /zajął/);
  await odrzuca(jako(ADMIN, 'select staff_add_booking(52,$1,$2,$3,$4)', [dzien, '11:00', 'Tel', '']), /nachodzi/);
  await zapis({ time: '13:30' }); await zapis({ time: '10:30' });
  await zapis({ time: '12:00', service: 1 });
});
test('ponowne wysłanie tego samego formularza nie dubluje wizyty', async () => {
  const token = randomUUID(); const a = await zapis({ token }), b = await zapis({ token });
  assert.equal(a.id, b.id);
});
test('odrzuca złe terminy', async () => {
  const wcz = (await pool.query(`select (current_date-1)::text x, (current_date+60)::text y`)).rows[0];
  await odrzuca(zapis({ date: wcz.x }), /minęła/);
  await odrzuca(zapis({ date: wcz.y }), /dni do przodu/);
  await odrzuca(zapis({ time: '08:00' }), /poza grafikiem/);
  await odrzuca(zapis({ time: '20:00' }), /poza grafikiem/);
  await odrzuca(zapis({ time: '12:07' }), /poza grafikiem/);
  await jako(ADMIN, 'select staff_save_profile($1,$2)', ['arek', { blockedDates: [dzien] }]);
  await odrzuca(zapis(), /nie przyjmuje/);
});
test('święto jest zamknięte, chyba że fryzjer ustawi godziny', async () => {
  const c = await pool.connect();
  try {
    const f = d => c.query('select is_open from private.day_hours($1,$2)', ['arek', d]).then(r => r.rows[0].is_open);
    assert.equal(await f('2027-01-06'), false); assert.equal(await f('2027-01-07'), true);
    await c.query(`update staff set custom_dates='{"2027-01-06":{"open":true,"start":"10:00","end":"14:00"}}' where id='arek'`);
    assert.equal(await f('2027-01-06'), true);
  } finally { c.release(); }
});
test('odrzuca złe dane klienta', async () => {
  await odrzuca(zapis({ phone: '123' }), /telefonu/); await odrzuca(zapis({ name: ' ' }), /imię/);
  await odrzuca(zapis({ email: 'zly@' }), /e-mail/); await odrzuca(zapis({ note: 'x'.repeat(501) }), /500/);
  await odrzuca(zapis({ extra: -30 }), /dzień/); await odrzuca(zapis({ service: 9999 }), /dostępna/);
});
test('limity: 3 wizyty na telefon i 10 na godzinę z jednego adresu', async () => {
  for (const time of ['10:00', '12:00', '14:00']) await zapis({ phone: '+48 600 111 222', time });
  await odrzuca(zapis({ phone: '600111222', time: '16:00' }), /3 zaplanowane/);
  await pool.query('truncate bookings cascade');
  const gr = ['10:00','10:45','11:30','12:15','13:00','13:45','14:30','15:15','16:00','16:45'];
  for (const time of gr) await zapis({ time, service: 51, ip: '1.2.3.4' });
  await odrzuca(zapis({ time: '18:00', service: 51, ip: '1.2.3.4' }), /Za dużo/);
  await zapis({ time: '18:00', service: 51, ip: '1.2.3.5' });
});
test('przeglądarka nie czyta żadnej tabeli wprost', async () => {
  await zapis();
  for (const t of ['staff','staff_accounts','services','settings','holidays','bookings','client_notes','gallery','notifications','private.rate_events'])
    for (const u of [null, OBCY, AGATA, ADMIN]) {
      await odrzuca(jako(u, `select * from ${t}`), /permission denied/);
    }
});
test('publiczne dane nie zawierają danych klientów', async () => {
  await zapis({ name: 'Tajny Klient', email: 'tajny@example.com', note: 'sekret' });
  const t = JSON.stringify(await jako(null, 'select public_data()'));
  for (const s of ['Tajny', 'tajny', 'sekret', '600000', 'token', 'pass', 'admin@']) assert.ok(!t.includes(s), s);
  assert.match(t, /"busy": ?\[\{|"busy":\[\{/);
});
test('klient widzi i odwołuje tylko wizytę, do której ma klucz', async () => {
  const token = randomUUID(); await zapis({ token }); await zapis({ time: '15:00' });
  assert.equal((await jako(null, 'select my_bookings($1)', [[token]])).length, 1);
  assert.equal((await jako(null, 'select my_bookings($1)', [[randomUUID()]])).length, 0);
  await odrzuca(jako(null, 'select cancel_my_booking($1)', [randomUUID()]), /nie można/);
  await jako(null, 'select cancel_my_booking($1)', [token]);
  await odrzuca(jako(null, 'select cancel_my_booking($1)', [token]), /nie można/);
  await zapis();
});
test('funkcje panelu są zamknięte dla gościa i obcego konta', async () => {
  const b = await zapis();
  const f = [['staff_data()'], ['staff_add_booking(52,$1,$2,$3,$4)', dzien, '16:00', 'x', ''], ['staff_update_booking($1,null,null,null,null,$2)', b.id, 'cancelled'],
    ['staff_extend_and_shift($1,90)', b.id], ['staff_approve($1)', [b.id]], ['staff_save_note($1,$2,$3)', 'arek', '600000101', 'x'], ['staff_save_profile($1,$2)', 'arek', {}],
    ['staff_save_service(52,null,null,null,30,4,1,1)'], ['staff_delete_service(52)'], ['staff_gallery_add($1,$1,$1)', 'https://example.com/a.jpg'], ['staff_gallery_delete(1)'],
    ['admin_save_settings(0,365)'], ['admin_add_staff($1,$1,$1,$2)', 'x', 'dark']];
  for (const [sql, ...a] of f) {
    await odrzuca(jako(null, 'select ' + sql, a), /permission denied/);
    await odrzuca(jako(OBCY, 'select ' + sql, a), /uprawnień|administrator/);
  }
  assert.equal(await jako(OBCY, 'select staff_me()'), undefined);
  for (const u of [null, ADMIN]) { await odrzuca(jako(u, 'select claim_notifications()'), /permission denied/); await odrzuca(jako(u, 'select finish_notification($1,true,null)', [b.id]), /permission denied/); }
  const st = await pool.query('select status from bookings where id=$1', [b.id]); assert.equal(st.rows[0].status, 'pending');
});
test('fryzjer bez roli admina zarządza tylko sobą', async () => {
  const arek = await zapis(), agata = await zapis({ service: 1 });
  const d = await jako(AGATA, 'select staff_data()'); assert.deepEqual(d.bookings.map(x => x.id), [agata.id]);
  assert.equal((await jako(ADMIN, 'select staff_data()')).bookings.length, 2);
  await odrzuca(jako(AGATA, 'select staff_update_booking($1,null,null,null,null,$2)', [arek.id, 'cancelled']), /uprawnień/);
  await jako(AGATA, 'select staff_approve($1)', [[arek.id, agata.id]]);
  const r = await pool.query('select staff_id,status from bookings order by staff_id'); assert.deepEqual(r.rows.map(x => x.status), ['confirmed', 'pending']);
  await odrzuca(jako(AGATA, 'select admin_save_settings(0,365)'), /administrator/);
  await odrzuca(jako(AGATA, 'select staff_save_service(52,null,null,null,30,4,1,1)'), /uprawnień/);
  await odrzuca(jako(AGATA, 'select staff_save_profile($1,$2)', ['arek', { theme: 'light' }]), /uprawnień/);
});
test('wydłużenie przesuwa następną wizytę w całości albo wcale', async () => {
  const a = await zapis({ time: '10:00' }), b = await zapis({ time: '11:30' });
  await odrzuca(jako(ADMIN, 'select staff_update_booking($1,null,120,null,null,null)', [a.id]), /nachodzi/);
  await jako(ADMIN, 'select staff_extend_and_shift($1,120)', [a.id]);
  const q = () => pool.query(`select to_char(starts_at at time zone 'Europe/Warsaw','HH24:MI') t, duration_min d from bookings order by starts_at`).then(r => r.rows.map(x => x.t + '/' + x.d).join(' '));
  assert.equal(await q(), '10:00/120 12:05/75');
  await zapis({ time: '13:30' });
  await odrzuca(jako(ADMIN, 'select staff_extend_and_shift($1,150)', [a.id]), /kolejną/);
  assert.equal(await q(), '10:00/120 12:05/75 13:30/75');
});
test('zmiana cennika nie zmienia umówionej wizyty, a złe godziny są odrzucane', async () => {
  await zapis(); await jako(ADMIN, 'select staff_save_service(52,null,null,null,90,3,150,150)');
  const r = (await jako(ADMIN, 'select staff_data()')).bookings[0]; assert.equal(r.priceFrom, 100); assert.equal(r.durationMin, 75);
  await jako(ADMIN, 'select staff_save_service(52,null,null,null,75,3,100,100)');
  await odrzuca(jako(ADMIN, 'select staff_save_profile($1,$2)', ['arek', { customDates: { [dzien]: { open: true, start: '18:00', end: '10:00' } } }]), /późniejsza/);
  await odrzuca(jako(ADMIN, 'select staff_save_profile($1,$2)', ['arek', { schedule: {} }]), /późniejsza/);
});
test('powiadomienia: każde raz, a nieaktualne wcale', async () => {
  const token = randomUUID(), b = await zapis({ token });
  let k = await serwer('select claim_notifications()');
  assert.deepEqual(k.map(x => x.kind + '/' + x.recipient).sort(), ['received/client', 'received/staff']);
  assert.deepEqual(k.find(x => x.recipient === 'staff').to, ['admin@example.com']); assert.equal(k.find(x => x.recipient === 'staff').token, null);
  assert.equal((await serwer('select claim_notifications()')).length, 0);
  for (const x of k) await pool.query('select finish_notification($1,true,null)', [x.notificationId]);
  await jako(ADMIN, 'select staff_approve($1)', [[b.id]]);
  await jako(null, 'select cancel_my_booking($1)', [token]);
  k = await serwer('select claim_notifications()');
  assert.deepEqual(k.map(x => x.kind + '/' + x.recipient), ['cancelled/staff']);
});
test('przełożenie tam i z powrotem wysyła ostatnią zmianę, a przypomnienie idzie raz', async () => {
  const b = await zapis(); await jako(ADMIN, 'select staff_approve($1)', [[b.id]]);
  for (const t of ['14:00', '12:00']) await jako(ADMIN, 'select staff_update_booking($1,$2,null,null,null,null)', [b.id, t]);
  let k = await serwer('select claim_notifications()');
  assert.deepEqual(k.map(x => x.kind + ' ' + x.time), ['changed 12:00']);
  await pool.query(`truncate notifications; update bookings set starts_at = now() + interval '20 hours', created_at = now() - interval '2 days'`);
  await pool.query('truncate notifications');
  k = await serwer('select claim_notifications()'); assert.deepEqual(k.map(x => x.kind), ['reminder']);
  await pool.query('select finish_notification($1,false,$2)', [k[0].notificationId, 'awaria']);
  assert.equal((await serwer('select claim_notifications()')).length, 0);
  await pool.query(`update notifications set claimed_at = now() - interval '2 minutes'`);
  k = await serwer('select claim_notifications()'); assert.deepEqual(k.map(x => x.kind), ['reminder']);
});
