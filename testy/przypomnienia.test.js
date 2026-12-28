// Testy przypomnień SMS o wizycie, wysyłanych przez fryzjera ze swojego telefonu.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const { otworz, zaloguj, zamknij, pool, siec, rpc } = require('./przegladarka.js');

const ADMIN = '00000000-0000-0000-0000-00000000000a', AGATA = '00000000-0000-0000-0000-00000000000b', OBCY = '00000000-0000-0000-0000-00000000000c';
before(() => execFileSync('sh', [__dirname + '/baza-testowa.sh'], { stdio: 'inherit' }));
after(zamknij);
beforeEach(async () => { siec.odcieta = false; await pool.query('truncate bookings, notifications, client_notes, client_prefs, client_reminders, visit_reminders, move_requests, callbacks, private.rate_events cascade'); });

let numer = 0;
const rob = async (uid, nazwa, dane) => { const o = await rpc(nazwa, dane, uid); if (o.status !== 200) throw new Error(o.body.message); return o.body; };
const odrzuca = (p, re) => assert.rejects(p, e => { assert.match(e.message, re); return true; });
const dzien = async ile => (await pool.query(`select ((now() at time zone 'Europe/Warsaw')::date + $1::int)::text d`, [ile])).rows[0].d;
const wizyta = async (imie, ile, time, o = {}) => rob(ADMIN, 'staff_save_visit', { p_id: null, p_service: 50, p_date: await dzien(ile), p_time: time, p_duration: 45, p_price_from: 65, p_price_to: 70, p_name: imie, p_phone: String(600300000 + ++numer), p_email: '', p_note: '', ...o });
const toast = (s, re) => s.waitForFunction(x => new RegExp(x).test(document.getElementById('ogloszenie').textContent), re.source, { timeout: 5000 });
const panel = async s => { await zaloguj(s, 'admin@example.com'); await s.waitForFunction(() => currentAdminUser && !document.getElementById('admin-dashboard-modal').classList.contains('hidden')); await s.evaluate(() => document.addEventListener('click', e => { if (e.target.closest('a[href^="sms:"]')) e.preventDefault(); })); };

test('lista pokazuje najbliższy dzień z wizytami, a kliknięcie otwiera gotowy SMS i zapisuje przypomnienie', async () => {
  await wizyta('Jan Kowalski', 1, '10:00'); await wizyta('Piotr Nowak', 1, '12:00'); await wizyta('Za Dwa Dni', 2, '10:00'); await wizyta('Bez Telefonu', 1, '14:00', { p_phone: '' });
  const czeka = await wizyta('Niepotwierdzony', 1, '16:00'); await pool.query(`update bookings set status='pending' where id=$1`, [czeka]);
  const s = await otworz(); await panel(s); const l = s.locator('#przypomnienia'); const t = await l.innerText();
  assert.match(t, /Przypomnij o wizycie \(2\)/); assert.match(t, /Jan Kowalski, jutro \(.+\) o 10:00/); assert.doesNotMatch(t, /Za Dwa Dni|Bez Telefonu|Niepotwierdzony/);
  const jan = l.locator('[data-przypomnij]').first(), href = await jan.locator('a').getAttribute('href');
  assert.match(href, /^sms:\+48600300\d{3}\?body=/); assert.match(decodeURIComponent(href), /Cześć Jan! Tu salon AMARO\. Przypominamy o wizycie: jutro \(.+\) o 10:00, Arek\./);
  await jan.getByRole('link', { name: 'Wyślij SMS' }).click(); await toast(s, /Zapisano przypomnienie/); assert.match(await l.innerText(), /Przypomnij o wizycie \(1\)/); assert.equal(await l.getByText('Jan Kowalski').count(), 0);
  await l.getByRole('button', { name: 'Pokaż wszystkie (2)' }).click(); assert.match(await l.innerText(), /Przypomniano: dziś/);
  await l.getByRole('button', { name: 'Nie wysłano' }).click(); await toast(s, /Cofnięto/); assert.match(await l.innerText(), /Przypomnij o wizycie \(2\)/); assert.deepEqual(s.bledy, []);
});
test('po dniu bez wizyt lista bierze następny dzień, a gdy wszyscy mają SMS-a, mówi o tym', async () => {
  const id = await wizyta('Po Niedzieli', 3, '11:00'); const s = await otworz(); await panel(s); const l = s.locator('#przypomnienia'); assert.match(await l.innerText(), /Po Niedzieli/);
  await rob(ADMIN, 'staff_mark_visit_reminded', { p_id: id, p_sent: true }); await s.evaluate(() => odswiezDane()); assert.match(await l.innerText(), /Wszyscy mają już przypomnienie/);
  await pool.query('delete from bookings'); await wizyta('Daleko', 9, '11:00'); await s.evaluate(() => odswiezDane()); assert.equal(await l.innerText(), ''); assert.deepEqual(s.bledy, []);
});
test('przypomnieć można też przy wizycie z dalszego dnia', async () => {
  await wizyta('Daleka Osoba', 9, '11:00'); const s = await otworz(); await panel(s); await s.evaluate(d => { wybierzDzienGrafiku(d); renderAdminSelectedDayDetails(); }, await dzien(9));
  const k = s.locator('#admin-day-bookings-list'); const href = decodeURIComponent(await k.locator('a[href^="sms:"]').getAttribute('href')); assert.match(href, /Cześć Daleka!/); assert.doesNotMatch(href, /jutro|dziś/);
  await k.getByRole('link', { name: 'Przypomnij SMS-em' }).click(); await toast(s, /Zapisano przypomnienie/); await s.waitForFunction(() => /Przypomniano: dziś/.test(document.getElementById('admin-day-bookings-list').textContent)); assert.deepEqual(s.bledy, []);
});
test('zmiana godziny kasuje przypomnienie, a zmiana samej notatki nie', async () => {
  const tel = '600300999', id = await wizyta('Zmienny', 2, '10:00', { p_phone: tel }), stan = async () => (await rob(ADMIN, 'staff_data', {})).bookings.find(b => b.id === id).smsReminder;
  await rob(ADMIN, 'staff_mark_visit_reminded', { p_id: id, p_sent: true }); assert.ok(await stan());
  await wizyta('Zmienny', 2, '10:00', { p_id: id, p_phone: tel, p_note: 'nowa' }); assert.ok(await stan()); await wizyta('Zmienny', 2, '13:00', { p_id: id, p_phone: tel }); assert.equal(await stan(), null);
});
test('przypomnienie zapisuje tylko personel i tylko przy nadchodzącej potwierdzonej wizycie', async () => {
  const id = await wizyta('Ktoś', 2, '10:00'), bez = await wizyta('Bez Telefonu', 2, '12:00', { p_phone: '' }), dane = { p_id: id, p_sent: true };
  await odrzuca(rob(null, 'staff_mark_visit_reminded', dane), /permission denied/); await odrzuca(rob(OBCY, 'staff_mark_visit_reminded', dane), /uprawnień/); await odrzuca(rob(ADMIN, 'staff_mark_visit_reminded', { p_id: '00000000-0000-0000-0000-000000000001', p_sent: true }), /./);
  await odrzuca(rob(ADMIN, 'staff_mark_visit_reminded', { p_id: bez, p_sent: true }), /nie można już/);
  for (const rola of ['anon', 'authenticated']) assert.equal((await pool.query(`select has_table_privilege($1,'visit_reminders','select,insert,update,delete') x`, [rola])).rows[0].x, false);
  await rob(AGATA, 'staff_mark_visit_reminded', dane); assert.ok((await rob(ADMIN, 'staff_data', {})).bookings.find(b => b.id === id).smsReminder);
  await pool.query(`update bookings set status='cancelled' where id=$1`, [id]); await odrzuca(rob(ADMIN, 'staff_mark_visit_reminded', dane), /nie można już/);
});
