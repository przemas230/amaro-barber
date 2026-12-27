import test from 'node:test';
import assert from 'node:assert/strict';
import { naUtc, czasLokalny } from '../czas.mjs';
import * as P from '../przypomnienia.mjs';
import { wyslijSms } from '../smsapi.mjs';
import * as K from '../kalendarz.mjs';

const wizyta = (zmiany = {}) => ({
  id: '3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90', status: 'confirmed', telefon: '600 100 200',
  usluga: 'Strzyżenie męskie', klient: 'Jan',
  poczatek: naUtc('2027-01-14', '12:00').toISOString(), koniec: naUtc('2027-01-14', '12:45').toISOString(), ...zmiany,
});
const teraz = new Date('2027-01-10T10:00:00Z');
const odp = (status, body = {}) => ({ ok: status < 400, status, json: async () => body });
const atrapa = (...odpowiedzi) => {
  const wywolania = [];
  const f = async (url, o) => { wywolania.push({ url, ...o }); return odpowiedzi.shift(); };
  return Object.assign(f, { wywolania });
};

test('czas letni i zimowy', () => {
  assert.equal(naUtc('2027-01-14', '12:00').toISOString(), '2027-01-14T11:00:00.000Z');
  assert.equal(naUtc('2027-07-14', '12:00').toISOString(), '2027-07-14T10:00:00.000Z');
  assert.equal(naUtc('2027-03-28', '10:00').toISOString(), '2027-03-28T08:00:00.000Z');
  assert.equal(naUtc('2027-10-31', '00:00').toISOString(), '2027-10-30T22:00:00.000Z');
  assert.equal(czasLokalny('2027-01-13T23:00:00Z').godzina, '00:00');
});

test('przypomnienie zachowuje godzinę mimo zmiany czasu', () => {
  assert.equal(P.terminPrzypomnienia(naUtc('2027-03-28', '10:00')).toISOString(), naUtc('2027-03-27', '10:00').toISOString());
});

test('przypomnienie nie wychodzi w nocy', () => {
  assert.equal(czasLokalny(P.terminPrzypomnienia(naUtc('2027-01-14', '07:30'))).godzina, '09:00');
  assert.equal(czasLokalny(P.terminPrzypomnienia(naUtc('2027-01-14', '20:30'))).godzina, '20:00');
});

test('numery telefonów', () => {
  for (const n of ['600 100 200', '+48 600-100-200', '0048600100200', '48600100200']) assert.equal(P.numerTelefonu(n), '+48600100200');
  for (const n of ['', null, '123', '60010020a', '+49 151 12345678']) assert.equal(P.numerTelefonu(n), null);
  assert.equal(P.numerTelefonu('481234567'), '+48481234567');
});

test('każdy SMS mieści się w 160 prostych znakach', () => {
  for (const usluga of ['Strzyżenie męskie', 'Żółta ŁÓDŹ – próba 💈 '.repeat(20), '']) {
    for (const r of ['potwierdzenie', 'przypomnienie', 'zmiana', 'odwolanie']) {
      const t = P.trescSms(r, wizyta({ usluga }));
      assert.ok(t.length <= 160, t);
      assert.match(t, /^[\x20-\x7E]*$/);
      assert.match(t, /14\.01 godz\. 12:00/);
    }
  }
});

test('potwierdzona wizyta daje potwierdzenie i przypomnienie', () => {
  const plan = P.zaplanujSms(wizyta(), 'potwierdzenie', teraz);
  assert.deepEqual(plan.map(x => x.rodzaj), ['potwierdzenie', 'przypomnienie']);
  assert.notEqual(plan[0].klucz, plan[1].klucz);
  assert.deepEqual(P.zaplanujSms(wizyta(), 'potwierdzenie', teraz), plan);
});

test('bez zbędnych SMS-ów', () => {
  assert.equal(P.zaplanujSms(wizyta(), 'potwierdzenie', new Date('2027-01-14T08:00:00Z')).length, 1);
  assert.equal(P.zaplanujSms(wizyta(), 'potwierdzenie', new Date('2027-01-15T08:00:00Z')).length, 0);
  assert.equal(P.zaplanujSms(wizyta({ status: 'pending' }), 'potwierdzenie', teraz).length, 0);
  assert.equal(P.zaplanujSms(wizyta({ status: 'cancelled' }), 'potwierdzenie', teraz).length, 0);
  assert.equal(P.zaplanujSms(wizyta({ telefon: 'brak' }), 'potwierdzenie', teraz).length, 0);
  assert.deepEqual(P.zaplanujSms(wizyta({ status: 'cancelled' }), 'odwolanie', teraz).map(x => x.rodzaj), ['odwolanie']);
});

test('przypomnienie przepada po odwołaniu i zmianie terminu', () => {
  const p = P.zaplanujSms(wizyta(), 'potwierdzenie', teraz)[1];
  assert.equal(P.czyNadalWysylac(p, wizyta(), teraz), true);
  assert.equal(P.czyNadalWysylac(p, wizyta({ status: 'cancelled' }), teraz), false);
  assert.equal(P.czyNadalWysylac(p, wizyta({ poczatek: naUtc('2027-01-15', '12:00') }), teraz), false);
});

test('SMSAPI: domyślnie test, prawdziwa wysyłka tylko na wyraźne polecenie', async () => {
  const p = P.zaplanujSms(wizyta(), 'potwierdzenie', teraz)[0];
  const f = atrapa(odp(200, { list: [{ id: 'x' }] }), odp(200, { list: [{ id: 'y' }] }));
  assert.equal((await wyslijSms(p, { token: 't', fetch: f })).stan, 'test');
  assert.equal(f.wywolania[0].body.get('test'), '1');
  assert.equal(f.wywolania[0].body.get('to'), '48600100200');
  assert.equal(f.wywolania[0].body.get('check_idx'), '1');
  assert.equal((await wyslijSms(p, { token: 't', naprawde: true, fetch: f })).stan, 'wyslany');
  assert.equal(f.wywolania[1].body.has('test'), false);
});

test('SMSAPI: powtórka to nie błąd, a awaria jest zgłaszana', async () => {
  const p = P.zaplanujSms(wizyta(), 'potwierdzenie', teraz)[0];
  assert.equal((await wyslijSms(p, { token: 't', fetch: atrapa(odp(200, { error: 53 })) })).stan, 'juz_wyslany');
  await assert.rejects(wyslijSms(p, { token: 't', fetch: atrapa(odp(200, { error: 101, message: 'Zly token' })) }), /Zly token/);
  await assert.rejects(wyslijSms(p, { token: 't', fetch: atrapa(odp(500)) }), /500/);
  await assert.rejects(wyslijSms(p, { fetch: atrapa() }), /Brak tokenu/);
});

test('kalendarz: identyfikator zgodny z zasadami Google', () => {
  assert.match(K.idWydarzenia(wizyta().id), /^[a-v0-9]{5,1024}$/);
  assert.throws(() => K.idWydarzenia(123));
});

test('kalendarz: bez telefonu klienta', () => {
  assert.doesNotMatch(JSON.stringify(K.wydarzenie(wizyta())), /600|telefon/);
});

test('kalendarz: dodanie, zmiana, wyścig, usunięcie, awaria', async () => {
  const uruchom = async (w, ...o) => { const f = atrapa(...o); const wynik = await K.synchronizuj(w, { token: 't', fetch: f }); return [wynik, f.wywolania.map(x => x.method).join()]; };
  assert.deepEqual(await uruchom(wizyta(), odp(200)), ['zmienione', 'PATCH']);
  assert.deepEqual(await uruchom(wizyta(), odp(404), odp(200)), ['dodane', 'PATCH,POST']);
  assert.deepEqual(await uruchom(wizyta(), odp(404), odp(409), odp(200)), ['zmienione', 'PATCH,POST,PATCH']);
  for (const s of [204, 404, 410]) assert.deepEqual(await uruchom(wizyta({ status: 'cancelled' }), odp(s)), ['usuniete', 'DELETE']);
  await assert.rejects(uruchom(wizyta(), odp(403)), /403/);
});

test('kalendarz: tylko prywatne, zajęte wydarzenia blokują godziny', () => {
  const t = { start: { dateTime: '2027-01-14T10:00:00+01:00' }, end: { dateTime: '2027-01-14T11:00:00+01:00' }, summary: 'Lekarz' };
  const wynik = K.zajeteGodziny([
    { start: { date: '2027-07-05' }, end: { date: '2027-07-06' } }, t,
    { ...t, status: 'cancelled' }, { ...t, transparency: 'transparent' }, K.wydarzenie(wizyta()),
  ]);
  assert.deepEqual(wynik, [
    { poczatek: '2027-01-14T09:00:00.000Z', koniec: '2027-01-14T10:00:00.000Z' },
    { poczatek: '2027-07-04T22:00:00.000Z', koniec: '2027-07-05T22:00:00.000Z' },
  ]);
});
