// Testy SMS-ów: treść, SMSAPI (udawane) i kolejka w prawdziwej bazie testowej.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const { Pool } = require('pg');

const FUNKCJA = '../supabase/functions/wyslij-sms/';
let pool, trescSms, wyslijSms;
before(async () => {
  ({ trescSms } = await import(FUNKCJA + 'tresc.mjs'));
  ({ wyslijSms } = await import(FUNKCJA + 'smsapi.mjs'));
  execFileSync('sh', [__dirname + '/baza-testowa.sh'], { stdio: 'inherit' });
  pool = new Pool({ database: 'amaro_test', host: process.env.PGHOST || '/var/run/postgresql', user: process.env.PGUSER || require('node:os').userInfo().username });
});
after(() => pool.end());
beforeEach(async () => {
  await pool.query('truncate bookings, notifications cascade; update settings set sms_enabled = true');
  await godziny(true);
});

// Zegara bazy nie przestawiamy, więc porę dnia podstawiamy.
const godziny = czy => pool.query(`create or replace function private.reminder_hours() returns boolean language sql stable set search_path = '' as $$ select ${czy} $$`);
const kolejka = async () => (await pool.query('select claim_sms() x')).rows[0].x;
const rodzaje = async () => (await kolejka()).map(x => x.kind);
async function wizyta(o = {}) {
  const r = await pool.query(`insert into bookings (staff_id, service_name, price_from, price_to, starts_at, duration_min, ends_at, busy_until, status, source, client_name, client_phone, client_email, created_at)
    values ('arek', 'Strzyżenie męskie', 65, 70, now() + $1::interval, 45, now(), now(), $2, $3, 'Test', $4, $5, now() - interval '2 days') returning id`,
  [o.za || '3 days', o.status || 'confirmed', o.source || 'staff', o.telefon === undefined ? '+48600100200' : o.telefon, o.email || null]);
  return r.rows[0].id;
}
const zmien = (id, sql) => pool.query(`update bookings set ${sql} where id = $1`, [id]);

test('każdy SMS mieści się w 160 prostych znakach', () => {
  for (const serviceName of ['Strzyżenie męskie', 'Żółta ŁÓDŹ – próba 💈 '.repeat(20), ''])
    for (const kind of ['confirmed', 'reminder', 'changed', 'cancelled']) {
      const t = trescSms({ kind, date: '2027-01-14', time: '12:00', serviceName });
      assert.ok(t.length <= 160, t); assert.match(t, /^[\x20-\x7E]*$/); assert.match(t, /14\.01 godz\. 12:00/);
    }
  assert.throws(() => trescSms({ kind: 'received', date: '2027-01-14', time: '12:00' }), /Nieznany/);
});

const sms = { id: 'n1', telefon: '+48600100200', tresc: 'Test' };
const odpowiedz = (status, body) => { const f = async (u, o) => { f.dane = o.body; return { ok: status < 400, status, json: async () => body }; }; return f; };
test('SMSAPI: domyślnie tryb testowy, prawdziwa wysyłka tylko na polecenie', async () => {
  const f = odpowiedz(200, { list: [{ id: 'x' }] });
  assert.equal(await wyslijSms(sms, { token: 't', fetch: f }), 'test');
  assert.equal(f.dane.get('test'), '1'); assert.equal(f.dane.get('to'), '48600100200'); assert.equal(f.dane.get('check_idx'), '1'); assert.equal(f.dane.get('idx'), 'n1');
  assert.equal(await wyslijSms(sms, { token: 't', naprawde: true, fetch: f }), 'wyslany'); assert.equal(f.dane.has('test'), false);
});
test('SMSAPI: powtórka to nie błąd, a awaria jest zgłaszana', async () => {
  assert.equal(await wyslijSms(sms, { token: 't', fetch: odpowiedz(200, { error: 53 }) }), 'juz_wyslany');
  await assert.rejects(wyslijSms(sms, { token: 't', fetch: odpowiedz(200, { error: 101, message: 'Zly token' }) }), /Zly token/);
  await assert.rejects(wyslijSms(sms, { token: 't', fetch: odpowiedz(500, {}) }), /500/);
  await assert.rejects(wyslijSms(sms, {}), /Brak tokenu/);
});

test('wyłączone SMS-y: kolejka jest pusta', async () => {
  await pool.query('update settings set sms_enabled = false');
  await wizyta(); await wizyta({ za: '20 hours' });
  assert.equal(Number((await pool.query(`select count(*) from notifications where channel='sms'`)).rows[0].count), 0);
  assert.deepEqual(await kolejka(), []);
});
test('po włączeniu są domyślnie wyłączone w nowej bazie', async () => {
  const r = await pool.query(`select column_default d from information_schema.columns where table_name='settings' and column_name='sms_enabled'`);
  assert.equal(r.rows[0].d, 'false');
});
test('wizyta dodana przez fryzjera: jedno potwierdzenie, bez zbędnych danych', async () => {
  await wizyta();
  const k = await kolejka();
  assert.deepEqual(k.map(x => x.kind), ['confirmed']);
  assert.deepEqual(Object.keys(k[0]).sort(), ['date', 'kind', 'notificationId', 'phone', 'serviceName', 'time']);
  assert.deepEqual(await kolejka(), []);
});
test('klient z e-mailem dostaje potwierdzenie e-mailem, a zmianę i odwołanie także SMS-em', async () => {
  const id = await wizyta({ status: 'pending', source: 'client', email: 'a@example.com' });
  await zmien(id, `status='confirmed'`); assert.deepEqual(await rodzaje(), []);
  await zmien(id, `starts_at = starts_at + interval '1 hour'`); assert.deepEqual(await rodzaje(), ['changed']);
  await zmien(id, `status='cancelled', cancelled_by='staff'`); assert.deepEqual(await rodzaje(), ['cancelled']);
});
test('zapis klienta bez e-maila: SMS dopiero po zatwierdzeniu', async () => {
  const id = await wizyta({ status: 'pending', source: 'client' });
  assert.deepEqual(await rodzaje(), []);
  await zmien(id, `status='confirmed'`); assert.deepEqual(await rodzaje(), ['confirmed']);
});
test('bez SMS-a: brak telefonu, wizyta miniona, odwołanie przez klienta', async () => {
  await wizyta({ telefon: null }); await wizyta({ za: '-3 hours' });
  assert.deepEqual(await rodzaje(), []);
  const id = await wizyta({ za: '5 days' }); await kolejka();
  await zmien(id, `status='cancelled', cancelled_by='client'`); assert.deepEqual(await rodzaje(), []);
});
test('przypomnienie: raz, dobę wcześniej, nigdy w nocy', async () => {
  await wizyta({ za: '20 hours', email: 'a@example.com' }); await wizyta({ za: '30 hours', email: 'a@example.com' });
  await godziny(false); assert.deepEqual(await rodzaje(), []);
  await godziny(true); assert.deepEqual(await rodzaje(), ['reminder']);
  assert.deepEqual(await rodzaje(), []);
});
test('odwołana wizyta kasuje czekające przypomnienie', async () => {
  const id = await wizyta({ za: '20 hours', email: 'a@example.com' });
  const [p] = await kolejka(); await pool.query('select finish_notification($1,false,$2)', [p.notificationId, 'awaria']);
  await zmien(id, `status='cancelled', cancelled_by='client'`);
  await pool.query(`update notifications set claimed_at = now() - interval '1 hour'`);
  assert.deepEqual(await rodzaje(), []);
});
test('e-maile i SMS-y nie zabierają sobie wiadomości', async () => {
  const id = await wizyta({ status: 'pending', source: 'client', email: 'a@example.com' });
  await zmien(id, `starts_at = starts_at + interval '1 hour'`);
  const maile = (await pool.query('select claim_notifications() x')).rows[0].x;
  assert.deepEqual(maile.map(x => x.kind), ['changed']);
  assert.deepEqual(await rodzaje(), ['changed']);
});
test('kolejkę SMS pobiera tylko serwer', async () => {
  for (const rola of ['anon', 'authenticated']) {
    const c = await pool.connect();
    try { await c.query(`set role ${rola}`); await assert.rejects(c.query('select claim_sms()'), /permission denied/); }
    finally { await c.query('reset role'); c.release(); }
  }
});
