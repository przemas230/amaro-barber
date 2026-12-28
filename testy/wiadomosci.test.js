const { test } = require('node:test');
const assert = require('node:assert');
const wczytaj = async () => (await import('data:text/javascript;base64,' + require('node:fs').readFileSync(__dirname + '/../supabase/functions/wyslij-powiadomienia/tresc.js').toString('base64'))).trescWiadomosci;
const w = { kind: 'confirmed', recipient: 'client', date: '2027-01-13', time: '12:00', serviceName: 'Combo', staffName: 'Arek', priceFrom: 65, priceTo: 70, clientName: '<b>x</b>', clientPhone: '+48600100200', note: '<script>', token: 'abc' };
test('e-mail do klienta ma termin i link do wizyty', async () => {
  const m = (await wczytaj())(w, 'https://salon.example/');
  assert.equal(m.subject, 'Wizyta potwierdzona: środa, 13 stycznia 2027, 12:00');
  assert.match(m.text, /https:\/\/salon\.example\/#wizyta=abc/); assert.match(m.text, /65–70 zł/); assert.ok(!m.text.includes('600100200'));
});
test('e-mail do fryzjera nie wykonuje kodu wpisanego przez klienta i nie ma jego linku', async () => {
  const m = (await wczytaj())({ ...w, kind: 'received', recipient: 'staff', token: null }, 'https://salon.example');
  assert.ok(!m.html.includes('<script>') && !m.html.includes('<b>x')); assert.ok(m.html.includes('&lt;script&gt;')); assert.ok(!m.html.includes('#wizyta'));
});
test('każdy rodzaj wiadomości ma treść, a brak adresu strony nie psuje e-maila', async () => {
  const t = await wczytaj();
  for (const kind of ['received', 'confirmed', 'changed', 'cancelled', 'reminder']) assert.ok(!t({ ...w, kind }, '').html.includes('href'));
});
test('prośba o inną godzinę ma oba terminy i link tylko do odpowiedzi, a fryzjer dostaje wynik', async () => {
  const t = await wczytaj(), request = { id: 'p1', date: '2027-01-13', time: '12:15' }, m = t({ ...w, kind: 'request', request }, 'https://salon.example');
  assert.match(m.text, /Nowy termin: środa, 13 stycznia 2027, godz\. 12:15\nTeraz: środa, 13 stycznia 2027, godz\. 12:00/);
  assert.match(m.text, /Odpowiedz salonowi: https:\/\/salon\.example\/#prosba=p1/); assert.ok(!m.text.includes('#wizyta'));
  for (const kind of ['request_yes', 'request_no']) assert.match(t({ ...w, kind, recipient: 'staff', token: null, request }, 'https://salon.example').text, /Otwórz panel/);
});
