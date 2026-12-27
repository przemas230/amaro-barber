// Testy Kalendarza Google: udawane odpowiedzi Google i prawdziwa baza testowa.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const { randomUUID, generateKeyPairSync, createVerify } = require('node:crypto');
const { Pool } = require('pg');

const FUNKCJA = '../supabase/functions/synchronizuj-kalendarz/';
let pool, K, naUtc, tokenGoogle, dzien;
before(async () => {
  K = await import(FUNKCJA + 'kalendarz.mjs');
  ({ naUtc } = await import(FUNKCJA + 'czas.mjs'));
  ({ tokenGoogle } = await import(FUNKCJA + 'konto.mjs'));
  execFileSync('sh', [__dirname + '/baza-testowa.sh'], { stdio: 'inherit' });
  pool = new Pool({ database: 'amaro_test', host: process.env.PGHOST || '/var/run/postgresql', user: process.env.PGUSER || require('node:os').userInfo().username });
  dzien = (await pool.query(`select d::date::text x from generate_series(current_date+3, current_date+29, '1 day') d where extract(dow from d)=3 and d::date not in (select day from holidays) limit 1`)).rows[0].x;
});
after(() => pool.end());
beforeEach(() => pool.query(`truncate bookings, notifications, staff_calendars cascade; insert into staff_calendars (staff_id, calendar_id) values ('arek', 'arek@example.com')`));

const w = (o = {}) => ({ bookingId: '3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90', calendarId: 'arek@example.com', status: 'confirmed', serviceName: 'Combo', clientName: 'Jan',
  startsAt: '2027-01-14T11:00:00Z', endsAt: '2027-01-14T12:00:00Z', ...o });
const odp = (status, body = {}) => ({ ok: status < 400, status, json: async () => body });
const atrapa = (...o) => { const f = async (url, x) => { f.wywolania.push({ url, ...x }); return o.shift(); }; f.wywolania = []; return f; };

test('czas letni, zimowy i dzień zmiany czasu', () => {
  for (const [d, g, x] of [['2027-01-14', '12:00', '2027-01-14T11'], ['2027-07-14', '12:00', '2027-07-14T10'], ['2027-03-28', '10:00', '2027-03-28T08'], ['2027-10-31', '00:00', '2027-10-30T22']])
    assert.equal(naUtc(d, g).toISOString(), x + ':00:00.000Z');
});
test('zapis do Google: zmiana, dodanie, wyścig, usunięcie, awaria', async () => {
  const uruchom = async (x, ...o) => { const f = atrapa(...o); return [await K.zapiszWizyte(x, { token: 't', fetch: f }), f.wywolania.map(y => y.method).join()]; };
  assert.deepEqual(await uruchom(w(), odp(200)), ['zmienione', 'PATCH']);
  assert.deepEqual(await uruchom(w(), odp(404), odp(200)), ['dodane', 'PATCH,POST']);
  assert.deepEqual(await uruchom(w(), odp(404), odp(409), odp(200)), ['zmienione', 'PATCH,POST,PATCH']);
  for (const s of [204, 404, 410]) assert.deepEqual(await uruchom(w({ status: 'cancelled' }), odp(s)), ['usuniete', 'DELETE']);
  await assert.rejects(uruchom(w(), odp(403)), /403/);
  assert.match(K.idWydarzenia(w().bookingId), /^[a-v0-9]{5,1024}$/);
});
test('odczyt z Google: wszystkie strony, tylko zajęte, bez własnych wizyt i bez pytania o tytuły', async () => {
  const x = { start: { dateTime: '2027-01-14T10:00:00+01:00' }, end: { dateTime: '2027-01-14T11:00:00+01:00' } };
  const f = atrapa(odp(200, { nextPageToken: 'n', items: [x, { ...x, status: 'cancelled' }, { ...x, transparency: 'transparent' }] }),
    odp(200, { items: [K.wydarzenie(w()), { start: { date: '2027-07-05' }, end: { date: '2027-07-06' } }] }));
  assert.deepEqual(await K.pobierzZajete('a@example.com', new Date(), new Date(), { token: 't', fetch: f }), [
    { start: '2027-01-14T09:00:00.000Z', end: '2027-01-14T10:00:00.000Z' }, { start: '2027-07-04T22:00:00.000Z', end: '2027-07-05T22:00:00.000Z' }]);
  assert.match(f.wywolania[1].url, /pageToken=n/); assert.doesNotMatch(f.wywolania[0].url, /summary|description/);
});
test('logowanie kontem technicznym ma poprawny podpis', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const f = atrapa(odp(200, { access_token: 'abc' }), odp(400));
  const klucz = JSON.stringify({ client_email: 'k@example.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });
  assert.equal(await tokenGoogle(klucz, { fetch: f }), 'abc');
  const [a, b, c] = f.wywolania[0].body.get('assertion').split('.');
  assert.ok(createVerify('RSA-SHA256').update(`${a}.${b}`).verify(publicKey, c, 'base64url'));
  await assert.rejects(tokenGoogle(klucz, { fetch: f }), /400/);
});

const rpc = async (sql, args) => (await pool.query(`select ${sql} x`, args)).rows[0].x;
const zadania = () => rpc('calendar_jobs()');
const gotowe = (z, blad = null) => rpc('calendar_job_done($1,$2,$3,$4)', [z.bookingId, z.calendarId, z.version, blad]);
const zajete = (...g) => rpc(`calendar_save_busy('arek','arek@example.com',$1,null)`, [JSON.stringify(g.map(([start, end]) => ({ start, end })))]);
const zapis = (time, service = 52) => rpc('create_booking($1,$2,$3,$4,0,$5,$6,null,$7,false)', [randomUUID(), service, dzien, time, 'Test Klient', '6001' + String(Math.random()).slice(2, 7).padEnd(5, '0'), '']);

test('wizyta trafia do kalendarza raz, a potem po każdej zmianie', async () => {
  const b = await zapis('12:00'); await zapis('12:00', 1); // Agata nie ma kalendarza
  let z = await zadania(); assert.deepEqual(z.map(x => [x.bookingId, x.status]), [[b.id, 'pending']]);
  assert.ok(!JSON.stringify(z).includes('600'), 'telefon nie trafia do Google');
  await gotowe(z[0]); assert.deepEqual(await zadania(), []);
  await pool.query(`update bookings set status='confirmed' where id=$1`, [b.id]);
  z = await zadania(); assert.equal(z[0].status, 'confirmed');
  await pool.query(`update bookings set status='cancelled' where id=$1`, [b.id]); // zmiana w trakcie wysyłki
  await gotowe(z[0]); z = await zadania(); assert.equal(z[0].status, 'cancelled');
  await gotowe(z[0]); assert.deepEqual(await zadania(), []);
});
test('awaria Google: ponowienie po przerwie, a odwołanie nigdy niewpisanej wizyty nic nie robi', async () => {
  await zapis('12:00'); const [z] = await zadania();
  await gotowe(z, 'awaria'); assert.deepEqual(await zadania(), []);
  await pool.query(`update calendar_sync set tried_at = now() - interval '2 minutes'`); assert.equal((await zadania()).length, 1);
  await pool.query('truncate bookings cascade');
  const b = await zapis('12:00'); await pool.query(`update bookings set status='cancelled' where id=$1`, [b.id]); assert.deepEqual(await zadania(), []);
});
test('inne zajęcia blokują klienta, ale nie fryzjera', async () => {
  await zajete([naUtc(dzien, '12:00'), naUtc(dzien, '13:00')]);
  await assert.rejects(zapis('12:30'), /zajęty/); await assert.rejects(zapis('11:00'), /zajęty/);
  await zapis('13:00'); await zapis('10:30'); await zapis('12:00', 1);
  const c = await pool.connect();
  try { await c.query(`select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false)`); await c.query(`select staff_add_booking(51,$1,'12:15','x','')`, [dzien]); }
  finally { await c.query('reset all'); c.release(); }
});
test('strona widzi zajęte godziny, także przez północ', async () => {
  const jutro = (await pool.query('select ($1::date + 1)::text x', [dzien])).rows[0].x;
  await zajete([naUtc(dzien, '20:00'), naUtc(jutro, '11:30')]);
  const { busy } = await rpc('public_data()');
  assert.deepEqual(busy.map(b => [b.staffId, b.date, b.time, b.durationMin, b.bufferMin]), [['arek', dzien, '20:00', 240, 0], ['arek', jutro, '00:00', 690, 0]]);
});
test('całodniowe zajęcie zajmuje tylko swój dzień', async () => {
  const jutro = (await pool.query('select ($1::date + 1)::text x', [dzien])).rows[0].x;
  await zajete([naUtc(dzien, '00:00'), naUtc(jutro, '00:00')]);
  assert.deepEqual((await rpc('public_data()')).busy.map(b => [b.date, b.durationMin]), [[dzien, 1440]]);
});
test('błąd odczytu zostawia ostatnie godziny, a zmiana kalendarza je kasuje', async () => {
  assert.equal((await rpc('calendars_due()')).length, 1);
  await zajete([naUtc(dzien, '12:00'), naUtc(dzien, '13:00')]);
  assert.equal((await rpc('calendars_due()')).length, 0);
  await rpc(`calendar_save_busy('arek','arek@example.com',null,'awaria')`);
  await assert.rejects(zapis('12:00'), /zajęty/);
  await pool.query(`update staff_calendars set calendar_id='nowy@example.com'`);
  await zapis('12:00'); assert.equal((await rpc('calendars_due()')).length, 1);
});
test('przeglądarka nie ma dostępu do kalendarza', async () => {
  for (const rola of ['anon', 'authenticated']) for (const sql of ['select calendar_jobs()', 'select calendars_due()', 'select * from staff_calendars', 'select * from external_busy', 'select * from calendar_sync']) {
    const c = await pool.connect();
    try { await c.query(`set role ${rola}`); await assert.rejects(c.query(sql), /permission denied/); } finally { await c.query('reset role'); c.release(); }
  }
});
