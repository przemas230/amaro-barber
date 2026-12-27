// Przeliczanie czasu między UTC a godziną w salonie (Europe/Warsaw), ze zmianą czasu.
export const STREFA = 'Europe/Warsaw';

const format = new Intl.DateTimeFormat('en-CA', {
  timeZone: STREFA, hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
});

export function czasLokalny(chwila) {
  const data = new Date(chwila);
  if (Number.isNaN(data.getTime())) throw new Error('Nieprawidłowa data');
  const p = Object.fromEntries(format.formatToParts(data).map(x => [x.type, x.value]));
  return { data: `${p.year}-${p.month}-${p.day}`, godzina: `${p.hour}:${p.minute}`, sekundy: p.second };
}

// '2027-03-28' + '10:00' w salonie -> Date w UTC
export function naUtc(data, godzina) {
  const cel = Date.parse(`${data}T${godzina}:00Z`);
  if (Number.isNaN(cel)) throw new Error('Nieprawidłowa data lub godzina');
  let wynik = cel;
  for (let i = 0; i < 2; i++) {
    const l = czasLokalny(wynik);
    wynik += cel - Date.parse(`${l.data}T${l.godzina}:${l.sekundy}Z`);
  }
  return new Date(wynik);
}

export function przesunDzien(data, dni) {
  const d = new Date(`${data}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dni);
  return d.toISOString().slice(0, 10);
}
