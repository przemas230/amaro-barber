// Testy aplikacji w przeglądarce: klient i fryzjer klikają to samo, co ludzie.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const { otworz, zaloguj, zamknij, pool, siec } = require('./przegladarka.js');

let dzien;
before(async () => {
  execFileSync('sh', [__dirname + '/baza-testowa.sh'], { stdio: 'inherit' });
  dzien = (await pool.query(`select d::date::text x from generate_series(current_date+3, current_date+29, '1 day') d where extract(dow from d)=3 and d::date not in (select day from holidays) limit 1`)).rows[0].x;
});
after(zamknij);
beforeEach(async () => { siec.odcieta = false; siec.wgrane = []; await pool.query(`truncate bookings, notifications, client_notes, private.rate_events cascade; update staff set custom_dates='{}', blocked_dates='[]'`); });

const wybierz = (s, usluga, godzina) => s.evaluate(([u, d, g]) => { openBookingModal(u); selectDate(d); if (g) selectTime(g); }, [usluga, dzien, godzina]);
async function rezerwuj(s, { usluga = 52, godzina = '12:00', imie = 'Jan Testowy', tel = '600 100 200', email = 'jan@example.com', uwagi = '' } = {}) {
  await wybierz(s, usluga, godzina);
  await s.fill('#client-name', imie); await s.fill('#client-phone', tel); await s.fill('#client-email', email); await s.fill('#client-note', uwagi);
  await s.click('#confirm-booking-btn');
  await s.waitForFunction(() => !document.getElementById('confirm-booking-btn').disabled);
}
const toast = (s, re) => s.waitForFunction(x => new RegExp(x).test(document.getElementById('ogloszenie').textContent), re.source, { timeout: 5000 });
const wizyty = async () => (await pool.query(`select *, to_char(starts_at at time zone 'Europe/Warsaw','HH24:MI') godz from bookings order by starts_at`)).rows;
const panel = async (s, email = 'admin@example.com') => { await zaloguj(s, email); await s.waitForFunction(() => currentAdminUser && !document.getElementById('admin-dashboard-modal').classList.contains('hidden')); await s.evaluate(d => selectAdminDay(d), dzien); };

test('dwie osoby na dwóch urządzeniach nie zajmą tego samego terminu', async () => {
  const a = await otworz(), b = await otworz();
  await wybierz(b, 52, '12:00');
  await rezerwuj(a); await toast(a, /Zarezerwowano/);
  await b.fill('#client-name', 'Druga Osoba'); await b.fill('#client-phone', '600 300 400');
  await b.click('#confirm-booking-btn');
  await b.waitForFunction(() => /zajął/.test(document.getElementById('booking-error').textContent));
  assert.equal((await wizyty()).length, 1);
  assert.ok(!(await b.locator('#modal-time-list').innerText()).includes('12:00\n'));
  assert.deepEqual([a.bledy, b.bledy], [[], []]);
});
test('klient widzi swoją wizytę po odświeżeniu strony i może ją odwołać', async () => {
  const s = await otworz(); await rezerwuj(s); await toast(s, /Zarezerwowano/);
  await s.reload(); await s.waitForFunction('daneWczytane');
  assert.equal(await s.locator('#booking-badge').textContent(), '1');
  await s.evaluate(() => toggleMyBookings());
  await s.locator('#my-bookings-list button', { hasText: 'Odwołaj' }).click();
  await toast(s, /odwołana/);
  assert.equal((await wizyty())[0].status, 'cancelled');
  const obcy = await otworz(); assert.equal(await obcy.evaluate(() => bookings.length), 0);
});
test('link z e-maila otwiera wizytę na innym urządzeniu i znika z adresu', async () => {
  const s = await otworz(); await rezerwuj(s); await toast(s, /Zarezerwowano/);
  const t = (await wizyty())[0].manage_token;
  const tel = await otworz({ adres: '/#wizyta=' + t });
  await tel.waitForFunction(() => /Combo/.test(document.getElementById('my-bookings-list').textContent));
  assert.ok(!tel.url().includes(t));
});
test('zerwane połączenie: komunikat, a ponowienie nie tworzy drugiej wizyty', async () => {
  const s = await otworz(); siec.odcieta = true; await rezerwuj(s);
  assert.match(await s.locator('#booking-error').textContent(), /Brak połączenia/);
  siec.odcieta = false; await s.evaluate(() => sprobujOdswiezyc());
  await s.evaluate(() => { if (!selectedTime) selectTime('12:00'); });
  await s.click('#confirm-booking-btn'); await toast(s, /Zarezerwowano/);
  assert.equal((await wizyty()).length, 1);
  siec.odcieta = true; const bez = await otworz();
  await bez.waitForFunction(() => /Brak połączenia/.test(document.getElementById('services-list').textContent), null, { timeout: 30000 });
});
test('złe dane w formularzu są zatrzymane', async () => {
  const s = await otworz();
  await rezerwuj(s, { tel: '600' }); assert.match(await s.locator('#booking-error').textContent(), /9-cyfrowy/);
  await rezerwuj(s, { email: 'zły' }); assert.match(await s.locator('#booking-error').textContent(), /e-mail/);
  assert.equal((await wizyty()).length, 0);
});
test('zmiana osoby w formularzu zmienia też usługę', async () => {
  const s = await otworz(); await wybierz(s, 52);
  await s.evaluate(() => selectStaff('agata'));
  assert.deepEqual(await s.evaluate(() => [selectedService.specialistId, document.getElementById('modal-service-changer').value === String(selectedService.id)]), ['agata', true]);
});
test('kod wpisany w imię i uwagi nie wykonuje się w panelu', async () => {
  const zly = `<img src=x onerror="window.wlam=1">'"`;
  const s = await otworz(); await rezerwuj(s, { imie: zly, uwagi: zly }); await toast(s, /Zarezerwowano/);
  const f = await otworz(); await panel(f);
  await f.evaluate(() => { edytujWizyte(bookings[0].id); closeModal('wizyta-modal'); closeModal('admin-dashboard-modal'); toggleMyBookings(); });
  await f.waitForTimeout(200);
  assert.equal(await f.evaluate(() => window.wlam), undefined);
  assert.ok((await f.locator('#my-bookings-list').textContent()).includes('<img src=x'));
  assert.deepEqual(f.bledy, []);
});
test('logowanie: złe hasło, konto bez uprawnień, wylogowanie czyści dane klientów', async () => {
  const k = await otworz(); await rezerwuj(k, { imie: 'Tajny Klient' }); await toast(k, /Zarezerwowano/);
  const s = await otworz();
  await zaloguj(s, 'admin@example.com', 'password');
  await s.waitForFunction(() => /Błędny/.test(document.getElementById('admin-login-error').textContent));
  await s.evaluate(() => closeModal('admin-login-modal'));
  await zaloguj(s, 'obcy@example.com');
  await s.waitForFunction(() => /nie ma dostępu/.test(document.getElementById('admin-login-error').textContent));
  await s.evaluate(() => closeModal('admin-login-modal'));
  await panel(s); assert.ok((await s.content()).includes('Tajny Klient'));
  await s.reload(); await s.waitForFunction('daneWczytane && currentAdminUser');
  await s.evaluate(() => openAdminDashboard()); await s.evaluate(() => handleAdminLogout());
  await toast(s, /Wylogowano/); await s.evaluate(() => odswiezDane());
  assert.ok(!(await s.content()).includes('Tajny Klient')); assert.equal(await s.evaluate(() => bookings.length), 0);
  assert.deepEqual(s.bledy, []);
});
test('Agata zaczyna od swoich wizyt i nie ma ustawień administratora', async () => {
  const k = await otworz(); await rezerwuj(k, { usluga: 52 }); await toast(k, /Zarezerwowano/); await rezerwuj(k, { usluga: 1, godzina: '15:00' });
  await k.waitForFunction('bookings.length===2');
  const s = await otworz(); await panel(s, 'agata@example.com');
  assert.deepEqual(await s.evaluate(() => [wizytyWPanelu().map(b => b.staffId), currentAdminUser.id, document.getElementById('admin-profile-switcher').disabled,
    [...document.querySelectorAll('.tylko-admin')].every(e => e.classList.contains('hidden')), document.querySelectorAll('.tylko-admin').length]), [['agata'], 'agata', false, true, 4]);
});
test('Agata pod nieobecność Arka ustawia mu urlop i przekłada wizytę, ale jej nie odwołuje', async () => {
  const k = await otworz(); await rezerwuj(k); await toast(k, /Zarezerwowano/);
  const s = await otworz(); await panel(s, 'agata@example.com');
  await s.click('#admin-tab-crm'); await s.selectOption('#admin-profile-switcher', 'arek');
  assert.ok(await s.isVisible('#cudzy-profil')); assert.ok(await s.isVisible('#admin-section-calendar'));
  for (const co of ['#admin-tab-crm', '#admin-pending-alert-box']) assert.equal(await s.isVisible(co), false, co);
  const lista = s.locator('#admin-day-bookings-list'); assert.match(await lista.innerText(), /Jan Testowy/);
  assert.equal(await lista.getByRole('button', { name: /Odwołaj|^Zatwierdź$/ }).count(), 0); assert.equal(await lista.locator('input').count(), 0);
  await lista.getByRole('button', { name: 'Edytuj i zatwierdź' }).click(); assert.doesNotMatch(await s.locator('#w-akcje').innerText(), /Odwołaj/);
  await s.fill('#w-godzina', '16:00'); await s.click('#w-zapisz'); await toast(s, /Wizyta zatwierdzona/);
  const [w] = await wizyty(); assert.deepEqual([w.staff_id, w.godz, w.status], ['arek', '16:00', 'confirmed']);
  await s.click('#admin-tab-gallery'); assert.equal(await s.isVisible('#admin-new-pass'), false); await s.click('#admin-tab-calendar');
  await s.click('#admin-block-day-btn'); await toast(s, /Zablokowano dzień/);
  assert.deepEqual((await pool.query("select id from staff where blocked_dates ? $1", [dzien])).rows, [{ id: 'arek' }]);
  await s.evaluate(() => closeModal('admin-dashboard-modal'));
  assert.equal(await s.evaluate(() => currentAdminUser.id), 'agata'); assert.deepEqual(s.bledy, []);
  await s.evaluate(() => openAdminDashboard()); assert.ok(await s.isVisible('#grafik-siatka')); assert.ok(await s.isVisible('#admin-tab-crm'));
});
test('fryzjer zatwierdza, edytuje, wydłuża z przesunięciem i odwołuje', async () => {
  const k = await otworz(); await rezerwuj(k); await toast(k, /Zarezerwowano/); await rezerwuj(k, { godzina: '14:00' }); await k.waitForFunction('bookings.length===2');
  const s = await otworz(); await panel(s);
  await s.locator('#admin-pending-list button', { hasText: /^Zatwierdź$/ }).last().click(); await toast(s, /zatwierdzona/);
  await s.evaluate(() => edytujWizyte(bookings.find(b => b.time === '12:00').id));
  await s.fill('#w-cena', '110 zł'); await s.selectOption('#w-czas', '90');
  await s.click('#w-zapisz');
  await s.waitForFunction(() => bookings.find(b => b.time === '12:00')?.price === '110 zł');
  await s.evaluate(() => changeBookingDuration(bookings.find(b => b.time === '12:00').id, '180'));
  await s.locator('#admin-collision-alert button', { hasText: 'Przesuń' }).click(); await toast(s, /przesunięto/);
  assert.deepEqual((await wizyty()).map(b => [b.godz, b.duration_min]), [['12:00', 180], ['15:05', 75]]);
  await s.locator('#admin-day-bookings-list button', { hasText: 'Odwołaj' }).first().click(); await toast(s, /odwołana/);
  assert.equal((await wizyty())[0].status, 'cancelled');
  await k.evaluate(() => odswiezDane()); assert.equal(await k.evaluate(() => bookings.length), 1);
  assert.deepEqual(s.bledy, []);
});
test('wizyta telefoniczna: wolne godziny zależą od długości usługi, a zajętej nie da się zapisać', async () => {
  const k = await otworz(); await rezerwuj(k); await toast(k, /Zarezerwowano/);
  const s = await otworz(); await panel(s);
  await s.getByRole('button', { name: 'Dodaj wizytę w tym dniu' }).click();
  await s.selectOption('#w-usluga', '52');
  const g = await s.locator('#w-wolne button').allTextContents();
  assert.ok(!g.includes('11:00') && !g.includes('13:00') && g.includes('10:30'), g.join());
  await s.fill('#w-klient', 'Z telefonu'); await s.fill('#w-godzina', '11:30'); await s.click('#w-zapisz');
  assert.match(await s.locator('#w-termin').textContent(), /nachodzi na: 12:00.*Jan Testowy/); assert.equal((await wizyty()).length, 1);
  await s.locator('#w-wolne button', { hasText: '10:30' }).click(); await s.click('#w-zapisz'); await toast(s, /Dodano wizytę/);
  assert.deepEqual((await wizyty()).map(b => [b.godz, b.client_name, b.status]), [['10:30', 'Z telefonu', 'confirmed'], ['12:00', 'Jan Testowy', 'pending']]);
  assert.deepEqual(s.bledy, []);
});
test('notatka, urlop, godziny, cennik i przerwa zapisują się dla wszystkich', async () => {
  const k = await otworz(); await rezerwuj(k); await toast(k, /Zarezerwowano/);
  const s = await otworz(); await panel(s);
  const n = s.locator('#admin-day-bookings-list input[placeholder^="Prywatna"]'); await n.fill('lubi "krótko" <b>'); await n.blur(); await toast(s, /notatkę/);
  await s.evaluate(() => odswiezDane()); assert.equal(await n.inputValue(), 'lubi "krótko" <b>');
  await s.evaluate(() => toggleBlockSelectedDay()); await toast(s, /Zablokowano/);
  await k.evaluate(() => odswiezDane()); assert.equal(await k.evaluate(d => getAvailableSlotsForService('arek', d, 30).length, dzien), 0);
  await s.evaluate(() => toggleBlockSelectedDay()); await toast(s, /Odblokowano/);
  await s.fill('#admin-day-start', '11:00'); await s.fill('#admin-day-end', '13:30'); await s.evaluate(() => saveCustomDayHours()); await toast(s, /Zapisano godziny/);
  await k.evaluate(() => odswiezDane()); assert.deepEqual(await k.evaluate(d => getAvailableSlotsForService('arek', d, 30), dzien), ['11:00', '11:15']);
  await s.evaluate(() => switchAdminTab('services')); await s.fill('#price-edit-52', '105 / 125'); await s.evaluate(() => updateServicePrice(52)); await toast(s, /Zaktualizowano/);
  await k.evaluate(() => odswiezDane()); assert.equal(await k.evaluate(() => services.find(x => x.id === 52).price), '105 – 125 zł');
  await s.evaluate(() => { switchAdminTab('schedule'); saveAdminSchedule(); }); await toast(s, /szablon/);
  await s.evaluate(() => saveSpecificWeekSchedule()); await toast(s, /tygodnia/);
  await s.evaluate(() => saveBufferTime('10')); await toast(s, /przerwę/); assert.equal(await s.evaluate(() => bufferTimeMinutes), 10);
  await s.evaluate(() => saveBufferTime('5')); await s.waitForFunction('bufferTimeMinutes===5');
  await pool.query('update services set price_from=100, price_to=100 where id=52');
  assert.deepEqual(s.bledy, []);
});
test('galeria: dodanie i usunięcie zdjęć oraz odmowa, gdy linku nie da się pobrać', async () => {
  const s = await otworz(); await panel(s); await s.evaluate(() => switchAdminTab('gallery'));
  const plik = { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64') };
  await s.setInputFiles('#upload-before-file', plik); await s.setInputFiles('#upload-after-file', plik);
  await s.fill('#upload-before-after-label', 'Test galerii'); await s.check('#upload-censor-eyes'); await s.evaluate(() => handleAdminBeforeAfterUpload()); await toast(s, /zostały dodane/);
  assert.equal(siec.wgrane.length, 2); assert.equal(await s.evaluate(() => galleryPhotos[0].label), 'Test galerii');
  await s.evaluate(() => deleteGalleryPhoto(galleryPhotos[0].id)); await toast(s, /Usunięto/); assert.equal(siec.wgrane.at(-1)[0], 'DELETE');
  await s.evaluate(() => { stagedBeforeDataUrl = stagedAfterDataUrl = 'data:image/png;base64,zepsute'; handleAdminBeforeAfterUpload(); }); await toast(s, /Nie da się pobrać/);
  assert.equal((await pool.query(`select count(*)::int n from gallery`)).rows[0].n, 0);
});
test('nowa osoba w zespole i zapraszanie tylko za zgodą', async () => {
  const k = await otworz(); await rezerwuj(k); await toast(k, /Zarezerwowano/);
  const s = await otworz(); await panel(s);
  assert.match(await s.locator('#admin-crm-clients-list').textContent(), /Brak zgody/);
  await s.evaluate(() => switchAdminTab('gallery')); await s.fill('#new-staff-name', 'Nowa Osoba'); await s.evaluate(() => addNewStaffMember()); await toast(s, /Dodano specjalistę/);
  await s.waitForFunction(() => /Nowa Osoba/.test(document.getElementById('team-list').textContent));
  await pool.query(`delete from staff where name='Nowa Osoba'`);
  assert.deepEqual(s.bledy, []);
});
test('na telefonie nic nie wystaje poza ekran', async () => {
  const s = await otworz({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
  const szer = () => s.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(await szer() <= 360, String(await szer()));
  await rezerwuj(s); await toast(s, /Zarezerwowano/);
});

test('klienci: wycofanie zgody i usunięcie danych', async () => {
  const s = await otworz(); await panel(s);
  await pool.query(`insert into bookings (staff_id,service_id,service_name,price_from,price_to,starts_at,duration_min,ends_at,busy_until,status,source,client_name,client_phone,marketing_consent_at)
    values ('arek',51,'Broda',50,50,now()-interval '9 days',30,now(),now(),'completed','staff','Była Klientka','+48600777888',now())`);
  await s.evaluate(() => odswiezDane()); await s.evaluate(() => switchAdminTab('crm'));
  await s.locator('#admin-crm-clients-list button', { hasText: 'Wycofaj zgodę' }).click(); await toast(s, /Zgoda wycofana/);
  assert.match(await s.locator('#admin-crm-clients-list').textContent(), /Brak zgody/);
  await s.locator('#admin-crm-clients-list button', { hasText: 'Usuń dane klienta' }).click(); await toast(s, /zostały usunięte/);
  assert.ok(!(await s.content()).includes('Była Klientka')); assert.equal((await wizyty())[0].client_phone, null);
  assert.deepEqual(s.bledy, []);
});
test('„Długie” pokazuje i zapisuje cenę dla długich włosów', async () => {
  const s = await otworz(); await wybierz(s, 1);
  const ceny = async () => [await s.locator('#modal-service-meta').innerText(), await s.locator('#modal-total-price').innerText()];
  assert.ok((await ceny()).every(x => x.includes('120 – 140 zł')));
  await s.click('#extra-time-15');
  for (const x of await ceny()) { assert.match(x, /(^|\D )140 zł/); assert.doesNotMatch(x, /120/); }
  await rezerwuj(s, { usluga: 1 }); assert.match(await s.locator('#potwierdzenie-dane').innerText(), /120 – 140 zł/);
  await s.evaluate(() => closeModal('potwierdzenie-modal'));
  await wybierz(s, 1); await s.click('#extra-time-15'); await s.evaluate(() => selectTime('15:00'));
  await s.click('#confirm-booking-btn'); await s.waitForFunction(() => /140 zł/.test(document.getElementById('potwierdzenie-dane').textContent) && !/120/.test(document.getElementById('potwierdzenie-dane').textContent));
  assert.deepEqual((await wizyty()).map(w => [Number(w.price_from), Number(w.price_to)]), [[120, 140], [140, 140]]);
  // Usługa bez ceny dla długich włosów zostaje przy widełkach.
  await wybierz(s, 10); await s.click('#extra-time-15'); assert.match((await ceny())[1], /120 – 190 zł/);
  assert.deepEqual(s.bledy, []);
});
test('zmiana hasła wymaga obecnego hasła', async () => {
  siec.zmianyHasla = []; const s = await otworz(); await panel(s, 'agata@example.com'); await s.click('#admin-tab-gallery');
  const zmien = async (stare, nowe) => { await s.fill('#admin-old-pass', stare); await s.fill('#admin-new-pass', nowe); await s.click('#admin-pass-btn'); };
  await zmien('', 'nowe-haslo-456'); await toast(s, /Wpisz obecne hasło/);
  await zmien('dobre-haslo-123', 'krotkie'); await toast(s, /co najmniej 10/);
  await zmien('dobre-haslo-123', 'dobre-haslo-123'); await toast(s, /inne niż obecne/);
  await zmien('zle-haslo-000', 'nowe-haslo-456'); await toast(s, /Obecne hasło jest błędne/);
  assert.deepEqual(siec.zmianyHasla, []);
  assert.ok(await s.evaluate(() => bazaRpc('staff_me')), 'pomyłka nie wylogowuje');
  await zmien('dobre-haslo-123', 'nowe-haslo-456'); await toast(s, /Hasło zostało zmienione/);
  assert.equal(siec.zmianyHasla.length, 1); assert.equal(siec.zmianyHasla[0].password, 'nowe-haslo-456');
  assert.equal(await s.inputValue('#admin-old-pass'), ''); assert.ok(await s.evaluate(() => bazaRpc('staff_me')));
  assert.deepEqual(s.bledy, []);
});
