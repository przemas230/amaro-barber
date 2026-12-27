// Wizyta <-> Kalendarz Google.
import { STREFA, naUtc } from './czas.mjs';

const API = 'https://www.googleapis.com/calendar/v3/calendars';
const adresKalendarza = kalendarz => `${API}/${encodeURIComponent(kalendarz)}/events`;
const naglowki = token => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' });
const sprawdz = odp => { if (!odp.ok) throw new Error(`Kalendarz Google: błąd HTTP ${odp.status}`); return odp; };

// Stały identyfikator z UUID wizyty: ponowna próba nie tworzy drugiego wydarzenia.
export function idWydarzenia(idWizyty) {
  const id = String(idWizyty).toLowerCase().replace(/-/g, '');
  if (!/^[0-9a-f]{32}$/.test(id)) throw new Error('Wizyta musi mieć identyfikator UUID');
  return id;
}

export function wydarzenie(w) {
  return {
    status: 'confirmed',
    summary: `${w.status === 'pending' ? '[Do zatwierdzenia] ' : ''}${w.serviceName} - ${w.clientName}`,
    description: 'Wizyta z aplikacji AMARO. Zmieniaj ją w aplikacji, nie tutaj.',
    start: { dateTime: new Date(w.startsAt).toISOString(), timeZone: STREFA },
    end: { dateTime: new Date(w.endsAt).toISOString(), timeZone: STREFA },
    extendedProperties: { private: { amaro: '1' } },
  };
}

// w: { bookingId, calendarId, status, serviceName, clientName, startsAt, endsAt }
export async function zapiszWizyte(w, { token, fetch: pobierz = fetch }) {
  const id = idWydarzenia(w.bookingId);
  const lista = adresKalendarza(w.calendarId);
  const wyslij = (method, adres, body) => pobierz(`${adres}?sendUpdates=none`, {
    method, headers: naglowki(token), body: body && JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });

  if (w.status === 'cancelled') {
    const odp = await wyslij('DELETE', `${lista}/${id}`);
    if (![404, 410].includes(odp.status)) sprawdz(odp);
    return 'usuniete';
  }
  const tresc = wydarzenie(w);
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

// Inne zajęcia fryzjera jako same godziny. O tytuły i opisy nawet nie pytamy Google.
export async function pobierzZajete(kalendarz, od, doKiedy, { token, fetch: pobierz = fetch }) {
  const wydarzenia = [];
  let strona = '';
  do {
    const q = new URLSearchParams({
      singleEvents: 'true', maxResults: '2500', timeMin: od.toISOString(), timeMax: doKiedy.toISOString(),
      fields: 'nextPageToken,items(status,transparency,start,end,extendedProperties/private)',
    });
    if (strona) q.set('pageToken', strona);
    const odp = sprawdz(await pobierz(`${adresKalendarza(kalendarz)}?${q}`, { headers: naglowki(token), signal: AbortSignal.timeout(15000) }));
    const dane = await odp.json();
    wydarzenia.push(...(dane.items ?? []));
    strona = dane.nextPageToken;
  } while (strona);
  return zajeteGodziny(wydarzenia);
}

export function zajeteGodziny(wydarzenia) {
  const chwila = x => (x.date ? naUtc(x.date, '00:00') : new Date(x.dateTime)).toISOString();
  return wydarzenia
    .filter(w => w.status !== 'cancelled' && w.transparency !== 'transparent')
    .filter(w => w.extendedProperties?.private?.amaro !== '1' && w.start && w.end)
    .map(w => ({ start: chwila(w.start), end: chwila(w.end) }))
    .filter(w => w.start < w.end);
}
