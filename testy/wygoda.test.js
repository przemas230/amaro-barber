// Testy wygody: menu, cennik, przycisk Wstecz, klawiatura i czytelność.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const { otworz, zaloguj, zamknij, siec } = require('./przegladarka.js');
before(() => execFileSync('sh', [__dirname + '/baza-testowa.sh'], { stdio: 'inherit' }));
after(zamknij);

const TELEFON = { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true };
const naDol = s => s.evaluate(() => scrollTo({ top: 99999, behavior: 'instant' }));
const widacCennik = s => s.waitForFunction(() => { const y = document.getElementById('uslugi').getBoundingClientRect().top; return y >= 0 && y < innerHeight / 3; });
const otwarte = (s, id) => s.evaluate(i => !document.getElementById(i).classList.contains('hidden'), id);

for (const [nazwa, opcje] of [['telefonie', TELEFON], ['komputerze', {}]]) {
  test(`na ${nazwa} do całego cennika można wrócić z menu z każdego miejsca strony`, async () => {
    const s = await otworz(opcje), ile = await s.locator('#services-list h4').count();
    await s.evaluate(() => switchZone('arek')); await s.fill('#search-input', 'broda');
    for (let i = 0; i < 2; i++) {
      await naDol(s);
      const link = s.locator('.menu-glowne a', { hasText: 'Cennik' });
      assert.ok(await link.evaluate(a => a.getBoundingClientRect().top >= 0), 'menu zostaje na ekranie');
      await link.click(); await widacCennik(s);
      assert.equal(await s.locator('#services-list h4').count(), ile);
    }
    assert.deepEqual(s.bledy, []);
  });
}
test('menu podstrony zostaje na ekranie przy przewijaniu', async () => {
  const s = await otworz({ ...TELEFON, adres: '/cennik/' }); await naDol(s);
  assert.equal(await s.locator('header').evaluate(h => Math.round(h.getBoundingClientRect().top)), 0);
});
test('przycisk Wstecz zamyka okno, zostaje na stronie i nie gubi miejsca', async () => {
  const s = await otworz(TELEFON);
  await s.evaluate(() => document.querySelector('#zespol').scrollIntoView({ behavior: 'instant' }));
  const y = await s.evaluate(() => scrollY);
  await s.evaluate(() => openFastFinder()); assert.ok(await otwarte(s, 'booking-modal'));
  await s.goBack(); await s.waitForFunction(() => document.getElementById('booking-modal').classList.contains('hidden'));
  assert.equal(await s.evaluate(() => scrollY), y);
  // Szybkie zamknięcie i otwarcie drugiego okna nie psuje historii.
  await s.evaluate(() => { openFastFinder(); closeModal('booking-modal'); toggleMyBookings(); }); await s.waitForTimeout(300);
  assert.ok(await otwarte(s, 'my-bookings-drawer'));
  await s.evaluate(() => { closeModal('my-bookings-drawer'); }); await s.waitForTimeout(300);
  await s.evaluate(() => toggleMyBookings()); await s.waitForTimeout(100);
  await s.goBack(); await s.waitForFunction(() => document.getElementById('my-bookings-drawer').classList.contains('hidden'));
  assert.match(s.url(), /amaro\.test\/$/); assert.deepEqual(s.bledy, []);
});
test('okno obsługuje się klawiaturą: fokus w środku, Esc zamyka i wraca do przycisku', async () => {
  const s = await otworz();
  await s.locator('[data-f="usluga-52"]').focus(); await s.keyboard.press('Enter');
  for (let i = 0; i < 40; i++) {
    await s.keyboard.press('Tab');
    assert.ok(await s.evaluate(() => document.activeElement === document.body || !!document.activeElement.closest('#booking-modal')), `Tab ${i}`);
  }
  await s.keyboard.press('Escape');
  assert.equal(await otwarte(s, 'booking-modal'), false);
  assert.equal(await s.evaluate(() => document.activeElement.dataset.f), 'usluga-52');
});
test('brak godziny lub telefonu: komunikat widać od razu, a okno pokazuje złe pole', async () => {
  const s = await otworz(TELEFON); await s.evaluate(() => openBookingModal(52));
  await s.click('#confirm-booking-btn'); await s.waitForTimeout(600);
  const naEkranie = id => s.evaluate(i => { const r = document.getElementById(i).getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.height > 0; }, id);
  assert.ok(await naEkranie('booking-error')); assert.ok(await naEkranie('krok-godzina'));
  await s.locator('#modal-time-list button').first().click();
  assert.equal(await otwarte(s, 'booking-error'), false);
  await s.fill('#client-name', 'Jan'); await s.fill('#client-phone', '600'); await s.click('#confirm-booking-btn');
  assert.equal(await s.evaluate(() => document.activeElement.id), 'client-phone');
});
test('po rezerwacji widać potwierdzenie z terminem i plik do kalendarza ma godzinę salonu', async () => {
  const s = await otworz({ ...TELEFON, timezoneId: 'America/New_York' }); await s.evaluate(() => openBookingModal(52));
  await s.locator('#modal-time-list button').first().click();
  await s.fill('#client-name', 'TEST Potwierdzenie'); await s.locator('#client-phone').pressSequentially('+48600100200');
  assert.equal(await s.inputValue('#client-phone'), '600 100 200');
  await s.click('#confirm-booking-btn');
  await s.waitForFunction(() => !document.getElementById('potwierdzenie-modal').classList.contains('hidden'));
  const godzina = (await s.locator('#potwierdzenie-dane').innerText()).match(/, (\d\d):(\d\d)/);
  assert.equal(await s.evaluate(([h, m]) => czasUtc('2027-01-15', `${h}:${m}`).toISOString().slice(11, 16), godzina.slice(1)), `${String(godzina[1] - 1).padStart(2, '0')}:${godzina[2]}`);
  assert.equal(await s.evaluate(() => czasUtc('2027-07-15', '12:00').toISOString()), '2027-07-15T10:00:00.000Z');
  const [plik] = await Promise.all([s.waitForEvent('download'), s.getByRole('button', { name: 'iPhone, Outlook' }).click()]);
  assert.equal(plik.suggestedFilename(), 'wizyta-amaro.ics');
  await s.getByRole('button', { name: 'Moje wizyty' }).last().click();
  assert.match(await s.locator('#my-bookings-list').innerText(), /Combo/); assert.deepEqual(s.bledy, []);
});
test('wyszukiwarka działa bez polskich znaków, a pusty wynik prowadzi do całego cennika', async () => {
  const s = await otworz(); await s.fill('#search-input', 'strzyzenie');
  assert.ok(await s.locator('#services-list h4').count() > 0);
  await s.fill('#search-input', 'xyz'); await s.getByRole('button', { name: 'Pokaż cały cennik' }).click();
  assert.ok(await s.locator('#services-list h4').count() > 10);
});
test('napisy i przyciski mają czytelny kontrast przy każdym kolorze fryzjera', async () => {
  const s = await otworz();
  const zle = await s.evaluate(() => ['#c5a059', '#b08d46', '#d97706', '#9333ea', '#e11d48', '#059669', '#2563eb', '#ffffff', '#000000'].flatMap(k => {
    ustawAkcent(k);
    const st = document.documentElement.style, w = n => st.getPropertyValue(n), rgb = t => t.match(/\d+/g).map(Number);
    return [kontrast(rgb(w('--akcent-na-jasnym')), naRgb('#efe8da')), kontrast(rgb(w('--akcent-na-ciemnym')), naRgb('#2b2620')), kontrast(naRgb(w('--na-akcencie')), naRgb(k))].filter(x => x < 4.5).map(x => `${k}: ${x}`);
  }));
  assert.deepEqual(zle, []);
});
test('na telefonie da się przesunąć zakładki panelu i wejść w każdą', async () => {
  const s = await otworz(TELEFON); await zaloguj(s, 'admin@example.com');
  await s.waitForFunction(() => !document.getElementById('admin-dashboard-modal').classList.contains('hidden'));
  for (const t of ['crm', 'schedule', 'services', 'gallery', 'calendar']) {
    await s.click(`#admin-tab-${t}`); assert.ok(await otwarte(s, `admin-section-${t}`), t);
  }
  assert.ok(await s.evaluate(() => { const e = new TouchEvent('touchmove', { bubbles: true, cancelable: true }); document.getElementById('admin-tab-crm').dispatchEvent(e); return !e.defaultPrevented; }));
});
test('plakietka hostingu nie zasłania przycisków zapisu na telefonie', async () => {
  const s = await otworz(TELEFON);
  await s.evaluate(() => { const p = document.createElement('div'); p.id = 'nl-badge-frame'; p.style.cssText = 'position:fixed;right:0;bottom:0;width:193px;height:66px;z-index:2147483647'; document.body.append(p); });
  const wolny = q => s.evaluate(x => { const a = document.querySelector(x).getBoundingClientRect(), b = document.getElementById('nl-badge-frame').getBoundingClientRect(); return a.width > 0 && (a.right <= b.left || a.bottom <= b.top); }, q);
  assert.ok(await wolny('#mobile-sticky-bar button'));
  await s.evaluate(() => openBookingModal(52)); assert.ok(await wolny('#confirm-booking-btn'));
});

test('opinie Google: panel tłumaczy błąd, a kroki pokazuje tylko bez klucza', async () => {
  for (const [blad, komunikat, kroki] of [['brak_klucza', 'czekają na klucz', true], ['limit', 'limit zapytań', false], ['nieznany', 'Spróbuj za chwilę', false]]) {
    siec.opinie = { blad };
    const s = await otworz({ viewport: { width: 390, height: 844 } });
    await zaloguj(s, 'admin@example.com'); await s.waitForFunction(() => currentAdminUser);
    await s.evaluate(() => switchAdminTab('gallery'));
    await s.click('text=Sprawdź połączenie');
    await s.waitForFunction(() => googleReviews.status === 'error');
    assert.match(await s.locator('#google-api-status').textContent(), new RegExp(komunikat));
    assert.equal(await s.locator('#google-key-steps').isVisible(), kroki);
    assert.ok(await s.locator('#opinie-preview a').count(), 'klient dostaje link do Map');
    assert.deepEqual(s.bledy, []);
    await s.context().close();
  }
});
test('opinie Google: ocena i recenzje z funkcji, obcy kod w treści się nie wykonuje', async () => {
  const o = { autor: 'TEST <b>A</b>', profil: 'https://www.google.com/maps/contrib/1', zdjecie: 'javascript:alert(1)', ocena: 5, kiedy: 'rok temu', tresc: '<img src=x onerror="window.xss=1">' };
  siec.opinie = { ocena: 4.8, liczba: 66, opinie: [o, { ...o, profil: 'javascript:alert(1)', ocena: 1 }, o] };
  const s = await otworz();
  await s.locator('#opinie').scrollIntoViewIfNeeded();
  await s.waitForFunction(() => googleReviews.status === 'ready');
  assert.equal(await s.locator('#hero-google-rating').textContent(), '4,8');
  assert.match(await s.locator('#hero-google-count').textContent(), /66/);
  assert.equal(await s.locator('#opinie-preview article').count(), 2);
  assert.equal(await s.locator('#reviews-list-container article').count(), 3);
  assert.equal(await s.locator('#opinie-preview img, #opinie-preview a[href^=javascript]').count(), 0);
  assert.equal(await s.evaluate(() => window.xss), undefined);
  assert.ok(!(await s.evaluate(() => JSON.stringify(localStorage))).includes('TEST'), 'opinie nie są zapisywane');
  assert.deepEqual(s.bledy, []);
});
for (const [nazwa, opcje] of [['telefonie', TELEFON], ['komputerze', {}], ['dużym ekranie', { viewport: { width: 1920, height: 1080 } }]]) {
  test(`na ${nazwa} okno panelu i pasek zakładek stoją w miejscu przy zmianie zakładki`, async () => {
    const s = await otworz(opcje); await zaloguj(s, 'admin@example.com'); await s.waitForSelector('#admin-tab-calendar', { state: 'visible' });
    const miejsce = () => s.evaluate(() => { const okno = document.querySelector('#admin-dashboard-modal > div').getBoundingClientRect();
      return [okno.top, okno.height, ...[...document.querySelectorAll('.admin-tab')].flatMap(t => { const r = t.getBoundingClientRect(); return [r.top, r.height, r.width]; })]; });
    const start = await miejsce();
    for (const z of ['services', 'crm', 'schedule', 'gallery', 'calendar']) { await s.evaluate(x => switchAdminTab(x), z); assert.deepEqual(await miejsce(), start, z); }
    assert.deepEqual(s.bledy, []);
  });
}
test('pola nowej usługi mają widoczne podpisy', async () => {
  const s = await otworz(); await zaloguj(s, 'admin@example.com'); await s.click('#admin-tab-services');
  for (const [id, podpis] of [['new-srv-dur', /minuty/], ['new-srv-freq', /tygodnie/], ['new-srv-name', /Nazwa/], ['new-srv-price', /Cena/]]) {
    const l = s.locator(`label[for="${id}"]`); assert.ok(await l.isVisible(), id); assert.match(await l.innerText(), podpis);
  }
});
test('nazwiska na kartach przy zdjęciu salonu są widoczne w całości', async () => {
  for (const width of [320, 360, 768, 1024, 1280, 1920]) {
    const s = await otworz({ viewport: { width, height: 800 } });
    const uciete = await s.evaluate(() => [...document.querySelectorAll('#zones-grid .font-brand')].filter(e => e.scrollWidth > e.clientWidth || getComputedStyle(e).textOverflow === 'ellipsis').map(e => e.textContent));
    assert.deepEqual(uciete, [], `${width} px`); await s.context().close();
  }
});
