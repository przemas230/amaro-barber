// Testy tego, co widzi Google: tytuły, opisy, linki, mapa strony i cennik bez JavaScriptu.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs'), path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { otworz, zamknij, pool, rpc, siec } = require('./przegladarka.js');

const GLOWNY = path.join(__dirname, '..'), DIST = path.join(GLOWNY, 'dist');
const buduj = (zmienne = {}) => spawnSync(process.execPath, ['zbuduj.mjs'], { cwd: GLOWNY, encoding: 'utf8', env: { ...process.env, DANE: 'zapasowe', ADRES_STRONY: '', CONTEXT: '', ...zmienne } });
const czytaj = p => fs.readFileSync(path.join(DIST, p), 'utf8');
const adresy = () => [...czytaj('sitemap.xml').matchAll(/<loc>https:\/\/[^/]+(\/[^<]*)<\/loc>/g)].map(m => m[1]);
const strony = () => adresy().map(a => [a, czytaj(a + 'index.html')]);
const jeden = (html, re) => { const x = [...html.matchAll(re)]; assert.equal(x.length, 1, `${re}: ${x.length}`); return x[0][1]; };

before(() => { execFileSync('sh', [__dirname + '/baza-testowa.sh'], { stdio: 'inherit' }); const w = buduj(); assert.equal(w.status, 0, w.stderr); });
after(zamknij);

test('każda strona ma jeden nagłówek H1 oraz własny tytuł i opis dobrej długości', () => {
  const tytuly = new Set(), opisy = new Set();
  for (const [a, html] of strony()) {
    const tytul = jeden(html, /<title>([^<]+)<\/title>/g).replace(/&amp;/g, '&'), opis = jeden(html, /<meta name="description" content="([^"]+)"/g);
    jeden(html, /(<h1[ >])/g);
    assert.ok(tytul.length >= 30 && tytul.length <= 60, `${a}: tytuł ma ${tytul.length} znaków`);
    assert.ok(opis.length >= 100 && opis.length <= 160, `${a}: opis ma ${opis.length} znaków`);
    assert.ok(jeden(html, /<link rel="canonical" href="([^"]+)"/g).endsWith(a));
    tytuly.add(tytul); opisy.add(opis);
  }
  assert.equal(tytuly.size, adresy().length); assert.equal(opisy.size, adresy().length);
});
test('wszystkie linki, style i obrazy wewnątrz strony istnieją', () => {
  for (const [a, html] of [...strony(), ['/404.html', czytaj('404.html')]]) for (const [, cel] of html.matchAll(/(?:href|src)="(\/[^"$]*)"/g)) {
    const p = cel.split('#')[0];
    assert.ok(fs.existsSync(path.join(DIST, p.endsWith('/') ? p + 'index.html' : p)), `${a} prowadzi do ${cel}`);
  }
});
test('dane dla Google są poprawne i nie zawierają ocen własnej firmy', () => {
  for (const [a, html] of strony()) {
    const graf = JSON.parse(jeden(html, /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g))['@graph'];
    const salon = graf.find(x => x['@type'] === 'HairSalon');
    assert.equal(salon.address.postalCode, '20-582'); assert.equal(salon.openingHoursSpecification.length, 5);
    assert.ok(!/aggregateRating|"review"/i.test(JSON.stringify(graf)), a);
    if (a !== '/') assert.ok(graf.some(x => x['@type'] === 'BreadcrumbList'));
  }
});
test('strona nie wczytuje stylów ani czcionek z zewnątrz', () => {
  for (const [a, html] of strony()) assert.ok(!/cdn\.tailwindcss|cdnjs\.cloudflare|fonts\.googleapis/.test(html), a);
});
test('stare adresy amarosalon.pl nadal prowadzą do treści', () => {
  const przekierowania = czytaj('_redirects');
  for (const a of ['/', '/cennik/', '/pielegnacja/', '/kontakt/', '/polityka-prywatnosci/', '/oferta/', '/galeria/'])
    assert.ok(adresy().includes(a) || przekierowania.includes(`${a}* `), a);
  for (const p of ['arek', 'agata_plonkowska']) assert.ok(fs.existsSync(path.join(DIST, `wp-content/uploads/2023/11/${p}.jpg`)), p);
});
test('kopia cennika i zespołu zgadza się z bazą, a każda usługa ma swoją podstronę', async () => {
  const kopia = JSON.parse(fs.readFileSync(path.join(GLOWNY, 'strona/dane-zapasowe.json'))), { body } = await rpc('public_data', {});
  const wybierz = (lista, wzor) => lista.map(x => Object.fromEntries(Object.keys(wzor).map(k => [k, x[k]])));
  assert.deepEqual(wybierz(body.staff, kopia.staff[0]), kopia.staff);
  assert.deepEqual(wybierz(body.services, kopia.services[0]), kopia.services);
  const { PODSTRONY } = await import('../strona/podstrony.mjs'), { grupa } = await import('../strona/cennik.mjs');
  for (const s of kopia.services) assert.equal(PODSTRONY.filter(p => p.adres !== '/cennik/' && p.grupy.includes(grupa(s))).length, 1, s.name);
});
test('cennik i godziny widać bez JavaScriptu', async () => {
  siec.odcieta = true;
  const s = await otworz({ javaScriptEnabled: false });
  assert.match(await s.locator('#services-list').innerText(), /Sombre[\s\S]*290 – 420 zł/);
  assert.match(await s.locator('#hours-list-display').innerText(), /Sobota\s*09:00–14:00/);
  assert.equal(await s.locator('#uslugi').evaluate(e => getComputedStyle(e).opacity), '1');
  siec.odcieta = false;
});
test('zmiana ceny w bazie od razu widoczna na podstronie, a „Wybierz termin” otwiera tę usługę', async () => {
  await pool.query('update services set price_from=111, price_to=111 where id=52');
  try {
    const s = await otworz({ adres: '/strzyzenie-meskie/' });
    await s.getByText('111 zł').waitFor();
    await s.getByRole('link', { name: 'Wybierz termin: Combo broda + włosy' }).click();
    await s.waitForFunction(() => !document.getElementById('booking-modal').classList.contains('hidden'));
    assert.equal(await s.evaluate(() => selectedService.id), 52); assert.equal(new URL(s.url()).hash, '');
    assert.deepEqual(s.bledy, []);
  } finally { await pool.query('update services set price_from=100, price_to=100 where id=52'); }
});
test('na telefonie żadna podstrona nie wystaje poza ekran', async () => {
  for (const a of adresy()) {
    const s = await otworz({ adres: a, viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
    assert.ok(await s.evaluate(() => document.documentElement.scrollWidth) <= 360, a);
    assert.deepEqual(s.bledy, []); await s.close();
  }
});
test('wersja próbna jest ukryta przed Google, a prawdziwa wymaga pełnej polityki prywatności', () => {
  assert.match(czytaj('_headers'), /X-Robots-Tag: noindex/); assert.match(czytaj('index.html'), /name="robots" content="noindex"/);
  assert.doesNotMatch(czytaj('robots.txt'), /Disallow|Sitemap/);
  const w = buduj({ ADRES_STRONY: 'https://amarosalon.pl' });
  const plik = fs.readFileSync(path.join(GLOWNY, 'strona/salon.mjs'), 'utf8');
  if (/przyklady: \['/.test(plik)) { assert.notEqual(w.status, 0); assert.match(w.stderr, /przykładowe dane/); assert.match(czytaj('polityka-prywatnosci/index.html'), /PRZYKŁAD, do zmiany/); }
  else {
    assert.equal(w.status, 0, w.stderr); assert.doesNotMatch(czytaj('_headers'), /noindex/); assert.match(czytaj('index.html'), /content="index, follow/);
    assert.equal(buduj().status, 0);
  }
});
