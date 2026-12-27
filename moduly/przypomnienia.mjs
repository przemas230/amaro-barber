// Treść i terminy SMS-ów o wizycie. Moduł niczego nie wysyła.
import { czasLokalny, naUtc, przesunDzien } from './czas.mjs';

const CISZA_DO = '09:00', CISZA_OD = '20:00';
const PL = { ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z' };

// Jeden polski znak skraca SMS ze 160 do 70 znaków, więc zostawiamy tylko proste znaki.
export function bezPolskichZnakow(tekst) {
  return String(tekst)
    .replace(/[ąćęłńóśźż]/gi, z => {
      const m = PL[z.toLowerCase()];
      return z === z.toLowerCase() ? m : m.toUpperCase();
    })
    .replace(/[–—]/g, '-')
    .normalize('NFD').replace(/[^\x20-\x7E]/g, '')
    .replace(/[\^{}\\[\]~|`]/g, '')
    .replace(/\s+/g, ' ').trim();
}

// Zwraca '+48600100200' albo null
export function numerTelefonu(tekst) {
  let cyfry = String(tekst ?? '').replace(/[\s()-]/g, '').replace(/^\+/, '').replace(/^00/, '');
  if (/^48\d{9}$/.test(cyfry)) cyfry = cyfry.slice(2);
  return /^[1-9]\d{8}$/.test(cyfry) ? `+48${cyfry}` : null;
}

const SZABLONY = {
  potwierdzenie: (u, k) => `AMARO: wizyta potwierdzona. ${u}, ${k}. Do zobaczenia!`,
  przypomnienie: (u, k) => `AMARO: przypominamy o wizycie. ${u}, ${k}. Zmiana planow? Daj nam znac.`,
  zmiana: (u, k) => `AMARO: nowy termin wizyty. ${u}, ${k}.`,
  odwolanie: (u, k) => `AMARO: wizyta odwolana. ${u}, ${k}. Zapraszamy w innym terminie.`,
};

export function trescSms(rodzaj, wizyta) {
  const szablon = SZABLONY[rodzaj];
  if (!szablon) throw new Error(`Nieznany rodzaj wiadomości: ${rodzaj}`);
  const l = czasLokalny(wizyta.poczatek);
  const kiedy = `${l.data.slice(8, 10)}.${l.data.slice(5, 7)} godz. ${l.godzina}`;
  const usluga = bezPolskichZnakow(wizyta.usluga);
  const miejsce = 160 - szablon('', kiedy).length;
  return szablon(usluga.length > miejsce ? `${usluga.slice(0, miejsce - 3).trimEnd()}...` : usluga, kiedy);
}

// Ten sam klucz oznacza tę samą wiadomość. W bazie ma być unikalny.
export function klucz(wizyta, rodzaj, kanal = 'sms') {
  return `${wizyta.id}:${rodzaj}:${kanal}:${new Date(wizyta.poczatek).toISOString()}`;
}

// Dzień przed wizytą o tej samej godzinie, ale tylko między 9:00 a 20:00.
export function terminPrzypomnienia(poczatek) {
  const l = czasLokalny(poczatek);
  let godzina = l.godzina;
  if (godzina < CISZA_DO) godzina = CISZA_DO;
  if (godzina > CISZA_OD) godzina = CISZA_OD;
  return naUtc(przesunDzien(l.data, -1), godzina);
}

// zdarzenie: 'potwierdzenie' | 'zmiana' | 'odwolanie'
export function zaplanujSms(wizyta, zdarzenie, teraz = new Date()) {
  const telefon = numerTelefonu(wizyta.telefon);
  if (!telefon || new Date(wizyta.poczatek) <= teraz) return [];
  if ((wizyta.status === 'cancelled') !== (zdarzenie === 'odwolanie')) return [];
  if (!['confirmed', 'cancelled'].includes(wizyta.status)) return [];

  const pozycja = (rodzaj, wyslijO) => ({
    klucz: klucz(wizyta, rodzaj), rodzaj, kanal: 'sms', telefon,
    tresc: trescSms(rodzaj, wizyta), wyslijO: wyslijO.toISOString(),
  });
  const plan = [pozycja(zdarzenie, teraz)];
  const przypomnienie = terminPrzypomnienia(wizyta.poczatek);
  if (zdarzenie !== 'odwolanie' && przypomnienie > teraz) plan.push(pozycja('przypomnienie', przypomnienie));
  return plan;
}

// Sprawdzane tuż przed wysyłką: wizyta mogła zostać odwołana albo przełożona.
export function czyNadalWysylac(pozycja, wizyta, teraz = new Date()) {
  if (pozycja.klucz !== klucz(wizyta, pozycja.rodzaj, pozycja.kanal)) return false;
  if (new Date(wizyta.poczatek) <= teraz) return false;
  return wizyta.status === (pozycja.rodzaj === 'odwolanie' ? 'cancelled' : 'confirmed');
}
