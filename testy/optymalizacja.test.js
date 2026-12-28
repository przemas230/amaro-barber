// Testy optymalizacji dnia i listy klientów, którzy dawno nie byli.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const { otworz, zaloguj, zamknij, pool, siec, rpc } = require('./przegladarka.js');

const ADMIN = '00000000-0000-0000-0000-00000000000a', AGATA = '00000000-0000-0000-0000-00000000000b', OBCY = '00000000-0000-0000-0000-00000000000c';
let sroda;
before(async () => {
  execFileSync('sh', [__dirname + '/baza-testowa.sh'], { stdio: 'inherit' });
  sroda = (await pool.query(`select d::date::text a from generate_series(current_date+3, current_date+27, '1 day') d where extract(dow from d)=3 and d::date not in (select day from holidays) order by d limit 1`)).rows[0].a;
});
after(zamknij);
beforeEach(async () => { siec.odcieta = false; await pool.query('truncate bookings, notifications, client_notes, client_prefs, client_reminders, move_requests, callbacks, private.rate_events cascade'); });

let numer = 0;
const rob = async (uid, nazwa, dane) => { const o = await rpc(nazwa, dane, uid); if (o.status !== 200) throw new Error(o.body.message); return o.body; };
const odrzuca = (p, re) => assert.rejects(p, e => { assert.match(e.message, re); return true; });
const wizyta = (time, o = {}) => rob(ADMIN, 'staff_save_visit', { p_id: null, p_service: 52, p_date: sroda, p_time: time, p_duration: 60, p_price_from: 100, p_price_to: 100, p_name: `Klient ${time}`, p_phone: String(600200000 + ++numer), p_email: '', p_note: '', ...o });
const plan = async () => (await pool.query(`select to_char(starts_at at time zone 'Europe/Warsaw','HH24:MI') g from bookings where status in ('pending','confirmed') order by starts_at`)).rows.map(x => x.g);
const toast = (s, re) => s.waitForFunction(x => new RegExp(x).test(document.getElementById('ogloszenie').textContent), re.source, { timeout: 5000 });
const panel = async s => { await zaloguj(s, 'admin@example.com'); await s.waitForFunction(() => currentAdminUser && !document.getElementById('admin-dashboard-modal').classList.contains('hidden')); await s.evaluate(d => { wybierzDzienGrafiku(d); ustawWidokGrafiku('dzien'); }, sroda); };
// Dzień po zmianach: lista [początek, koniec] w minutach.
const uloz = (s, uklad) => s.evaluate(([d, u]) => { const cele = ulozDzien('arek', d, u); return cele && wpisyDnia('arek', d).map(b => { const od = timeToMinutes(cele[b.id] || b.time); return [od, od + b.durationMin, Math.abs(od - timeToMinutes(b.time)), b.kind]; }).sort((a, b) => a[0] - b[0]); }, [sroda, uklad]);
const luki = w => w.slice(1).map((x, i) => x[0] - w[i][1]);
const dawna = async (imie, tygodni, zgoda = true) => { const id = await wizyta('16:00', { p_name: imie }); await pool.query(`update bookings set starts_at=starts_at-make_interval(weeks => $2 + 4), status='completed', marketing_consent_at=case when $3 then now() end where id=$1`, [id, tygodni, zgoda]); return (await pool.query('select client_phone p from bookings where id=$1', [id])).rows[0].p; };

test('układ z długą przerwą dosuwa wizyty do rana i wieczora, a środek dnia zbiera je razem', async () => {
  for (const t of ['11:00', '13:00', '15:30', '17:30']) await wizyta(t);
  const s = await otworz(); await panel(s); const g = await s.evaluate(d => { const x = getDayScheduleForStaff('arek', d); return [timeToMinutes(x.start), timeToMinutes(x.end)]; }, sroda);
  const brzegi = await uloz(s, 'brzegi'), l = luki(brzegi); assert.ok(brzegi[0][0] <= 660 && brzegi.at(-1)[1] > 1110); assert.equal(l.filter(x => x >= 20).length, 1, l.join()); assert.ok(Math.max(...l) >= 180, l.join());
  const srodek = await uloz(s, 'srodek'); assert.ok(luki(srodek).every(x => x >= 0 && x < 20), JSON.stringify(srodek)); assert.ok(srodek[0][0] > 660 && srodek.at(-1)[1] < 1110, JSON.stringify(srodek));
  for (const u of [brzegi, srodek]) assert.ok(u.every(x => x[2] <= 120 && x[0] >= g[0] && x[1] <= g[1])); assert.deepEqual(s.bledy, []);
});
test('losowe dni: układy nigdy nie nakładają wizyt, nie ruszają przerw ani klientów bez kontaktu', async () => {
  const s = await otworz(); await panel(s);
  const zle = await s.evaluate(d => { const g = getDayScheduleForStaff('arek', d), a = timeToMinutes(g.start), z = timeToMinutes(g.end), bledy = []; let ziarno = 7; const los = n => (ziarno = ziarno * 16807 % 2147483647) % n; let ulozone = 0;
    for (let k = 0; k < 150; k++) { bookings = []; for (let m = a + los(8) * 15; m < z - 90;) { const dl = [30, 45, 60, 75][los(4)]; bookings.push({ id: `w${m}`, staffId: 'arek', date: d, time: minutesToTime(m), durationMin: dl, bufferMin: 0, status: 'confirmed', kind: los(6) ? 'visit' : 'break', clientPhone: los(5) ? '+48600100200' : '', clientEmail: '', clientName: 'X' }); m += dl + los(9) * 15; }
      for (const u of ['brzegi', 'srodek']) { const c = ulozDzien('arek', d, u); if (!c) continue; ulozone++; const po = bookings.map(b => [timeToMinutes(c[b.id] || b.time), b.durationMin]).sort((x, y) => x[0] - y[0]);
        if (po.some(([m, dl], i) => i && m < po[i - 1][0] + po[i - 1][1]) || po[0][0] < a || po.at(-1)[0] + po.at(-1)[1] > z) bledy.push(`${k}${u}`);
        if (Object.keys(c).some(id => { const b = bookings.find(x => x.id === id); return b.kind === 'break' || !b.clientPhone; })) bledy.push(`stałe ${k}${u}`); } }
    return [bledy, ulozone]; }, sroda);
  assert.deepEqual(zle[0], []); assert.ok(zle[1] > 100, String(zle[1]));
});
test('fryzjer wybiera układ, wysyła prośby, a plan prowadzi go do końca także po odświeżeniu strony', async () => {
  for (const t of ['11:00', '12:30', '15:30', '17:00']) await wizyta(t);
  const s = await otworz(); await panel(s); await s.click('#plan-dnia-przycisk'); const p = s.locator('#plan-dnia'); assert.match(await p.innerText(), /Rano i wieczorem/);
  await p.getByRole('button', { name: 'Środek dnia' }).click(); const cele = await s.evaluate(d => Object.values(ulozDzien('arek', d, 'srodek')), sroda); assert.ok(cele.length >= 2);
  assert.deepEqual(await plan(), ['11:00', '12:30', '15:30', '17:00']);
  for (let krok = 0; krok < 6 && !(await s.evaluate(() => krokiPlanu(zapisanePlany()[kluczPlanu()]?.cele || {}).length && krokiPlanu(zapisanePlany()[kluczPlanu()].cele).every(k => k.stan === 'gotowe'))); krok++) {
    const wiele = p.getByRole('button', { name: /Przygotuj prośby/ }); await (await wiele.count() ? wiele : p.getByRole('button', { name: 'Poproś' }).first()).click(); await s.waitForFunction(() => prosby.some(x => x.status === 'open') && !zapisyWToku.size);
    if (!krok) { assert.match(await p.innerText(), /Czeka na odpowiedź/); await s.reload(); await s.waitForFunction('daneWczytane'); if (!await s.evaluate(() => currentAdminUser)) await panel(s); else await s.evaluate(d => { openAdminDashboard(); wybierzDzienGrafiku(d); }, sroda); await s.evaluate(() => pokazPlanDnia()); assert.match(await p.innerText(), /Czeka na odpowiedź/); }
    while (await s.evaluate(() => prosby.some(x => x.status === 'open'))) { const ile = await s.evaluate(() => prosby.length); await s.locator('#prosby-klientow').getByRole('button', { name: 'Zgoda' }).first().click(); await s.waitForFunction(n => prosby.length < n && !zapisyWToku.size, ile); }
  }
  assert.ok((await p.innerText()).includes('Zmienione')); const po = (await plan()).map(t => t.split(':').reduce((a, b) => a * 60 + +b)); assert.ok(po.slice(1).every((x, i) => x - po[i] >= 60 && x - po[i] < 80), po.join());
  assert.deepEqual(s.bledy, []);
});
test('odmowa zostawia wizytę, a pory klienta są pokazane jako uwaga', async () => {
  await wizyta('12:00', { p_phone: '600100201' }); await wizyta('15:00', { p_phone: '600100202' }); await rob(ADMIN, 'staff_save_hours', { p_phone: '600100201', p_dayparts: ['wieczor'] }); await rob(ADMIN, 'staff_save_hours', { p_phone: '600100202', p_dayparts: ['wieczor'] });
  const s = await otworz(); await panel(s); await s.evaluate(() => pokazPlanDnia('srodek')); const p = s.locator('#plan-dnia'); assert.match(await p.innerText(), /Uwaga, pasuje: wieczorem/);
  await p.getByRole('button', { name: 'Poproś' }).first().click(); await toast(s, /Prośby są gotowe/); await s.locator('#prosby-klientow').getByRole('button', { name: 'Nie pasuje' }).click(); await toast(s, /Zapisano odmowę/);
  assert.match(await p.innerText(), /Nie pasuje, zostaje/); assert.deepEqual(await plan(), ['12:00', '15:00']);
  await p.getByRole('button', { name: 'Ułóż od nowa' }).click(); assert.ok(!/Nie pasuje/.test(await p.innerText())); assert.deepEqual(s.bledy, []);
});
test('dzień bez wizyt i dzień już ułożony mają jasny komunikat', async () => {
  const s = await otworz(); await panel(s); await s.click('#plan-dnia-przycisk'); const p = s.locator('#plan-dnia'); assert.match(await p.innerText(), /mniej niż 2 wizyty/);
  await wizyta('12:00'); await wizyta('13:00'); await s.evaluate(() => odswiezDane()); await s.evaluate(() => pokazPlanDnia('srodek')); assert.match(await p.innerText(), /lepiej się nie da/);
  await p.getByRole('button', { name: 'Zamknij' }).click(); assert.equal(await p.innerText(), '');
});
test('dawno nie byli: tylko osoby ze zgodą, a po SMS-ie znikają na 30 dni', async () => {
  const tel = await dawna('Dawna Klientka', 12); await dawna('Bez Zgody', 12, false); await dawna('Niedawna Osoba', 0);
  const s = await otworz(); await panel(s); const l = s.locator('#dawno-nie-byli'); const t = await l.innerText(); assert.match(t, /Dawno nie byli \(1\)[\s\S]*Dawna Klientka/);
  assert.match(decodeURIComponent(await l.locator('a[href^="sms:"]').getAttribute('href')), /Cześć Dawna!.*\d+ tyg\. temu.*Odpisz NIE/);
  await s.evaluate(() => document.addEventListener('click', e => { if (e.target.closest('a[href^="sms:"]')) e.preventDefault(); })); await l.getByRole('link', { name: 'Wyślij SMS' }).click(); await toast(s, /Zapisano datę zaproszenia/); assert.match(await l.innerText(), /Zaproszenie: dziś/);
  await l.getByRole('button', { name: 'Nie wysłano' }).click(); await toast(s, /Cofnięto/); assert.equal((await pool.query('select count(*)::int n from client_reminders')).rows[0].n, 0);
  for (const [dni, widac] of [[3, 0], [31, 1]]) { await pool.query(`insert into client_reminders values ($1, now()-make_interval(days => $2)) on conflict (phone) do update set sent_at=excluded.sent_at`, [tel, dni]); await s.evaluate(() => odswiezDane()); assert.equal(await l.locator('[data-dawno]').count(), widac); }
  await l.getByRole('button', { name: 'Umów' }).click(); assert.equal(await s.inputValue('#w-klient'), 'Dawna Klientka'); assert.deepEqual(s.bledy, []);
});
test('zaproszenie zapisuje tylko personel, tylko przy zgodzie, a usunięcie danych klienta je kasuje', async () => {
  const tel = (await dawna('Zgodna', 12)).slice(3), bez = (await dawna('Bez', 12, false)).slice(3), dane = p => ({ p_phone: p, p_sent: true });
  await odrzuca(rob(null, 'staff_mark_reminded', dane(tel)), /permission denied/); await odrzuca(rob(OBCY, 'staff_mark_reminded', dane(tel)), /uprawnień/); await odrzuca(rob(ADMIN, 'staff_mark_reminded', dane(bez)), /nie zgodził/);
  for (const rola of ['anon', 'authenticated']) assert.equal((await pool.query(`select has_table_privilege($1,'client_reminders','select,insert,update,delete') x`, [rola])).rows[0].x, false);
  await rob(AGATA, 'staff_mark_reminded', dane(tel)); assert.deepEqual(Object.keys((await rob(ADMIN, 'staff_data', {})).reminded), ['+48' + tel]);
  await rob(ADMIN, 'admin_forget_client', { p_phone: tel }); assert.deepEqual((await rob(ADMIN, 'staff_data', {})).reminded, {});
});
