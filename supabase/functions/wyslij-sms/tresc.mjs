// Treść SMS-ów. Osobny plik, żeby dało się ją sprawdzić testem bez wysyłania.
const PL = { ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z' };

// Jeden polski znak skraca SMS ze 160 do 70 znaków, więc zostawiamy tylko proste znaki.
export function bezPolskichZnakow(tekst) {
  return String(tekst ?? '')
    .replace(/[ąćęłńóśźż]/gi, z => {
      const m = PL[z.toLowerCase()];
      return z === z.toLowerCase() ? m : m.toUpperCase();
    })
    .replace(/[–—]/g, '-')
    .normalize('NFD').replace(/[^\x20-\x7E]/g, '')
    .replace(/[\^{}\\[\]~|`]/g, '')
    .replace(/\s+/g, ' ').trim();
}

const SZABLONY = {
  confirmed: (u, k) => `AMARO: wizyta potwierdzona. ${u}, ${k}. Do zobaczenia!`,
  reminder: (u, k) => `AMARO: przypominamy o wizycie. ${u}, ${k}. Zmiana planow? Daj nam znac.`,
  changed: (u, k) => `AMARO: nowy termin wizyty. ${u}, ${k}. Nie pasuje? Daj nam znac.`,
  cancelled: (u, k) => `AMARO: wizyta odwolana. ${u}, ${k}. Zapraszamy w innym terminie.`,
};

// w: { kind, date: 'RRRR-MM-DD', time: 'GG:MM', serviceName }
export function trescSms(w) {
  const szablon = SZABLONY[w.kind];
  if (!szablon) throw new Error(`Nieznany rodzaj wiadomości: ${w.kind}`);
  const kiedy = `${w.date.slice(8, 10)}.${w.date.slice(5, 7)} godz. ${w.time}`;
  const usluga = bezPolskichZnakow(w.serviceName);
  const miejsce = 160 - szablon('', kiedy).length;
  return szablon(usluga.length > miejsce ? `${usluga.slice(0, miejsce - 3).trimEnd()}...` : usluga, kiedy);
}
