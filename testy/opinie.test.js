// Funkcja opinie-google: klucz nie wychodzi na zewnątrz, a obce strony jej nie użyją.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs'), path = require('node:path');
const kod = fs.readFileSync(path.join(__dirname, '../supabase/functions/opinie-google/opinie.js')).toString('base64');
const wczytaj = async () => (await import('data:text/javascript;base64,' + kod)).opinie;
const PROBNA = 'https://amaro-barber-probna.netlify.app', KLUCZ = 'TAJNY-KLUCZ';
const pytanie = (origin, method = 'GET') => new Request('https://x.test/', { method, headers: origin ? { origin } : {} });
const google = (status, dane, log = []) => async (adres, o) => { log.push([adres, o]); return new Response(JSON.stringify(dane), { status }); };

test('zwraca opinie, a klucz wysyła tylko do Google', async () => {
  const opinie = await wczytaj(), log = [];
  const r = await opinie(pytanie(PROBNA), { klucz: ` ${KLUCZ}\n`, pobierz: google(200, { rating: 4.8, userRatingCount: 66, reviews: [{ rating: 5, text: { text: 'ok' }, relativePublishTimeDescription: 'rok temu', authorAttribution: { displayName: 'A', uri: 'https://g/1', photoUri: 'https://g/2' } }, {}] }, log) });
  const tekst = await r.text();
  assert.equal(r.status, 200); assert.equal(log.length, 1);
  assert.equal(log[0][1].headers['X-Goog-Api-Key'], KLUCZ); assert.ok(!log[0][0].includes(KLUCZ));
  assert.ok(!tekst.includes(KLUCZ)); assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(r.headers.get('access-control-allow-origin'), PROBNA);
  assert.deepEqual(JSON.parse(tekst).opinie[0], { autor: 'A', profil: 'https://g/1', zdjecie: 'https://g/2', ocena: 5, kiedy: 'rok temu', tresc: 'ok' });
});
test('obca strona i zapytanie bez adresu nie docierają do Google', async () => {
  const opinie = await wczytaj(), log = [];
  for (const o of ['https://obca.test', PROBNA + '.obca.test', undefined]) {
    const r = await opinie(pytanie(o), { klucz: KLUCZ, strona: 'https://amarosalon.pl/', pobierz: google(200, {}, log) });
    assert.equal(r.status, 403); assert.equal(r.headers.get('access-control-allow-origin'), null);
  }
  assert.equal(log.length, 0);
  assert.equal((await opinie(pytanie('https://amarosalon.pl'), { klucz: KLUCZ, strona: 'https://amarosalon.pl/', pobierz: google(200, {}, log) })).status, 200);
});
test('błędy Google dostają kod, bez szczegółów na zewnątrz', async () => {
  const opinie = await wczytaj();
  const kody = async (klucz, pobierz) => (await (await opinie(pytanie(PROBNA), { klucz, pobierz })).json());
  assert.deepEqual(await kody('', google(200, {})), { blad: 'brak_klucza' });
  assert.deepEqual(await kody(KLUCZ, google(400, { error: { message: 'API key not valid.' } })), { blad: 'zly_klucz' });
  assert.deepEqual(await kody(KLUCZ, google(403, { error: { message: 'Permission denied' } })), { blad: 'brak_dostepu' });
  assert.deepEqual(await kody(KLUCZ, google(403, { error: { message: 'enable Billing' } })), { blad: 'platnosci' });
  assert.deepEqual(await kody(KLUCZ, google(429, { error: { message: 'quota' } })), { blad: 'limit' });
  assert.deepEqual(await kody(KLUCZ, async () => { throw new Error('sieć'); }), { blad: 'google' });
});
test('w repozytorium nie ma klucza Google', () => {
  const pliki = require('node:child_process').execFileSync('git', ['ls-files'], { cwd: path.join(__dirname, '..'), encoding: 'utf8' }).trim().split('\n');
  for (const p of pliki) { const f = path.join(__dirname, '..', p); if (fs.existsSync(f)) assert.ok(!/AIza[\w-]{35}/.test(fs.readFileSync(f, 'latin1')), p); }
});
