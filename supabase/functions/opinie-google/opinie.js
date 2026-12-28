// Zapytanie do Google i odpowiedź dla strony. Osobny plik, żeby dało się to przetestować bez serwera.
const MIEJSCE = 'ChIJpTh52k5ZIkcRTCjRtO-0oak'; // AMARO SALON, Kryształowa 28A, Lublin
const PROBNA = 'https://amaro-barber-probna.netlify.app';

// Kody błędów, które strona tłumaczy na zrozumiałe komunikaty.
function kodBledu(status, blad) {
  const opis = `${blad?.message || ''} ${JSON.stringify(blad?.details || '')}`;
  if (status === 429) return 'limit';
  if (/billing/i.test(opis)) return 'platnosci';
  if (/API_KEY_INVALID|API key not valid|expired/i.test(opis)) return 'zly_klucz';
  if (status === 403) return 'brak_dostepu';
  return 'google';
}

export async function opinie(zapytanie, { klucz, strona, pobierz = fetch }) {
  const skad = zapytanie.headers.get('origin');
  const dozwolone = [strona, PROBNA].filter(Boolean).map(a => a.replace(/\/+$/, ''));
  // Regulamin Google zabrania przechowywania opinii, więc nikt po drodze nie może ich zapamiętać.
  const naglowki = { 'cache-control': 'no-store', vary: 'Origin' };
  const json = (dane, status = 200) => Response.json(dane, { status, headers: naglowki });
  if (!dozwolone.includes(skad)) return json({ blad: 'obca_strona' }, 403);
  naglowki['access-control-allow-origin'] = skad;
  if (zapytanie.method !== 'GET') return json({ blad: 'metoda' }, 405);
  if (!klucz) return json({ blad: 'brak_klucza' }, 503);
  try {
    const r = await pobierz(`https://places.googleapis.com/v1/places/${MIEJSCE}?languageCode=pl&regionCode=PL`, {
      headers: { 'X-Goog-Api-Key': klucz.trim(), 'X-Goog-FieldMask': 'rating,userRatingCount,reviews' },
      signal: AbortSignal.timeout(10000),
    });
    const d = await r.json();
    if (!r.ok) {
      console.error('Google Places', r.status, d.error?.message);
      return json({ blad: kodBledu(r.status, d.error) }, 502);
    }
    return json({
      ocena: d.rating ?? null,
      liczba: d.userRatingCount ?? null,
      opinie: (d.reviews || []).map(o => ({
        autor: o.authorAttribution?.displayName || '', profil: o.authorAttribution?.uri || '', zdjecie: o.authorAttribution?.photoUri || '',
        ocena: o.rating ?? 0, kiedy: o.relativePublishTimeDescription || '', tresc: o.text?.text || '',
      })),
    });
  } catch (e) {
    console.error('Google Places', String(e));
    return json({ blad: 'google' }, 502);
  }
}
