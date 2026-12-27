// Zamienia godzinę w salonie (Europe/Warsaw) na UTC, ze zmianą czasu.
export const STREFA = 'Europe/Warsaw';

const format = new Intl.DateTimeFormat('en-CA', {
  timeZone: STREFA, hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

function jakoUtc(chwila) {
  const p = Object.fromEntries(format.formatToParts(chwila).map(x => [x.type, x.value]));
  return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`);
}

// '2027-03-28' + '10:00' -> Date
export function naUtc(data, godzina) {
  const cel = Date.parse(`${data}T${godzina}:00Z`);
  if (Number.isNaN(cel)) throw new Error('Nieprawidłowa data lub godzina');
  let wynik = cel;
  for (let i = 0; i < 2; i++) wynik += cel - jakoUtc(wynik);
  return new Date(wynik);
}
