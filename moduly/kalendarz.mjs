// Wizyta <-> Kalendarz Google. Uruchamiać tylko na serwerze.
import { STREFA, naUtc } from './czas.mjs';

const API = 'https://www.googleapis.com/calendar/v3/calendars';

// Stały identyfikator z UUID wizyty: ponowna próba nie tworzy drugiego wydarzenia.
export function idWydarzenia(idWizyty) {
  const id = String(idWizyty).toLowerCase().replace(/-/g, '');
  if (!/^[0-9a-f]{32}$/.test(id)) throw new Error('Wizyta musi mieć identyfikator UUID');
  return id;
}

export function wydarzenie(wizyta) {
  return {
    status: 'confirmed',
    summary: `${wizyta.status === 'pending' ? '[Do zatwierdzenia] ' : ''}${wizyta.usluga} - ${wizyta.klient}`,
    description: 'Wizyta z aplikacji AMARO. Zmieniaj ją w aplikacji, nie tutaj.',
    start: { dateTime: new Date(wizyta.poczatek).toISOString(), timeZone: STREFA },
    end: { dateTime: new Date(wizyta.koniec).toISOString(), timeZone: STREFA },
    extendedProperties: { private: { amaro: '1' } },
  };
}

export async function synchronizuj(wizyta, { token, kalendarz = 'primary', fetch: pobierz = fetch }) {
  const id = idWydarzenia(wizyta.id);
  const lista = `${API}/${encodeURIComponent(kalendarz)}/events`;
  const wyslij = (method, adres, body) => pobierz(`${adres}?sendUpdates=none`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  const sprawdz = odp => { if (!odp.ok) throw new Error(`Kalendarz Google: błąd HTTP ${odp.status}`); };

  if (wizyta.status === 'cancelled') {
    const odp = await wyslij('DELETE', `${lista}/${id}`);
    if (![404, 410].includes(odp.status)) sprawdz(odp);
    return 'usuniete';
  }
  const tresc = wydarzenie(wizyta);
  let odp = await wyslij('PATCH', `${lista}/${id}`, tresc);
  if (odp.status !== 404) { sprawdz(odp); return 'zmienione'; }
  odp = await wyslij('POST', lista, { id, ...tresc });
  if (odp.status === 409) { // ktoś dodał je w międzyczasie
    sprawdz(await wyslij('PATCH', `${lista}/${id}`, tresc));
    return 'zmienione';
  }
  sprawdz(odp);
  return 'dodane';
}

// Prywatne wydarzenia fryzjera jako zajęte godziny, bez tytułów i opisów.
export function zajeteGodziny(wydarzenia) {
  return wydarzenia
    .filter(w => w.status !== 'cancelled' && w.transparency !== 'transparent')
    .filter(w => w.extendedProperties?.private?.amaro !== '1' && w.start && w.end)
    .map(w => ({
      poczatek: (w.start.date ? naUtc(w.start.date, '00:00') : new Date(w.start.dateTime)).toISOString(),
      koniec: (w.end.date ? naUtc(w.end.date, '00:00') : new Date(w.end.dateTime)).toISOString(),
    }))
    .sort((a, b) => a.poczatek.localeCompare(b.poczatek));
}
