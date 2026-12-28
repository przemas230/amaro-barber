// Dziewięć błędów, które miał pierwszy prototyp. Pilnujemy, żeby żaden nie wrócił.
// Pozostałe punkty listy sprawdzają: aplikacja.test.js (dwa urządzenia, kod w uwagach) i grafik-baza.test.js (nakładanie wizyt).
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const { otworz, zaloguj, zamknij, pool } = require('./przegladarka.js');

let sroda;
before(async () => {
  execFileSync('sh', [__dirname + '/baza-testowa.sh'], { stdio: 'inherit' });
  sroda = (await pool.query(`select d::date::text x from generate_series(current_date+3, current_date+29, '1 day') d where extract(dow from d)=3 and d::date not in (select day from holidays) limit 1`)).rows[0].x;
});
after(zamknij);
beforeEach(() => pool.query('truncate bookings, notifications, private.rate_events cascade'));

const wizyta = (s, dzien, godzina) => s.evaluate(([d, g]) => bazaRpc('create_booking', { p_token: crypto.randomUUID(), p_service: 52, p_date: d, p_time: g, p_extra: 0,
  p_name: 'Tajny Klient', p_phone: '600100200', p_email: '', p_note: '', p_marketing: false }).then(b => b.id, e => e.message), [dzien, godzina]);

test('polecenia w konsoli bez hasła nie dają danych klientów ani zapisu zmian', async () => {
  const s = await otworz(), id = await wizyta(s, sroda, '12:00');
  const w = await s.evaluate(async id => {
    kontoPersonelu = { staffId: 'arek', isAdmin: true }; currentAdminUser = staff[0];
    openAdminDashboard();
    const bledy = [];
    for (const [f, d] of [['staff_data', {}], ['admin_save_settings', { p_buffer: 0, p_horizon: 365 }],
      ['staff_update_booking', { p_id: id, p_time: null, p_duration: null, p_price_from: null, p_price_to: null, p_status: 'cancelled' }], ['cancel_my_booking', { p_token: id }]])
      bledy.push(await bazaRpc(f, d).then(() => `${f}: przeszło`, () => 'odmowa'));
    return { bledy, wizyty: bookings.length };
  }, id);
  assert.deepEqual(w, { bledy: ['odmowa', 'odmowa', 'odmowa', 'odmowa'], wizyty: 0 });
  assert.ok(!(await s.content()).includes('Tajny Klient'));
  assert.equal((await pool.query('select status from bookings')).rows[0].status, 'pending');
});
test('po złym haśle strona nie podpowiada właściwego', async () => {
  const s = await otworz(); await zaloguj(s, 'admin@example.com', 'zle-haslo');
  await s.waitForFunction(() => !document.getElementById('admin-login-error').classList.contains('hidden'));
  assert.equal(await s.locator('#admin-login-error').textContent(), 'Błędny e-mail lub hasło.');
});
test('gość nie widzi cudzych wizyt w „Moje wizyty”', async () => {
  const a = await otworz(); await wizyta(a, sroda, '12:00');
  const b = await otworz(); await b.evaluate(() => toggleMyBookings());
  assert.match(await b.locator('#my-bookings-list').textContent(), /Nie masz jeszcze żadnej wizyty/);
});
test('o 18:40 nie da się wybrać godziny, która już minęła', async () => {
  const s = await otworz();
  await s.clock.setFixedTime(new Date(await s.evaluate(d => +czasUtc(d, '18:40'), sroda)));
  const w = await s.evaluate(() => ({ dzis: czasSalonu().data, wolne: getAvailableSlotsForService('arek', czasSalonu().data, 30), najblizszy: getNextFreeText('arek') }));
  assert.equal(w.dzis, sroda); assert.equal(w.wolne[0], '19:00'); assert.match(w.najblizszy, /Dziś 19:00/);
  const dzis = (await pool.query(`select (now() at time zone 'Europe/Warsaw')::date::text x`)).rows[0].x;
  assert.match(await wizyta(s, dzis, '00:00'), /minęła/);
});
test('w święto nie ma wolnych godzin', async () => {
  const swieto = (await pool.query(`update holidays set day = $1 where day = (select max(day) from holidays) returning day::text x`, [sroda])).rows[0].x;
  try {
    const s = await otworz();
    assert.deepEqual(await s.evaluate(d => staff.map(o => getAvailableSlotsForService(o.id, d, 30).length), swieto), [0, 0]);
    assert.match(await wizyta(s, swieto, '12:00'), /nie przyjmuje/);
  } finally { await pool.query('delete from holidays where day = $1', [swieto]); }
});
