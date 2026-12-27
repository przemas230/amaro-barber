// Logowanie do Google kontem technicznym (service account).
// Fryzjer udostępnia temu kontu swój kalendarz, więc nie musi podawać hasła ani się logować.
const base64url = dane => btoa(String.fromCharCode(...new Uint8Array(dane))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const tekst = obiekt => base64url(new TextEncoder().encode(JSON.stringify(obiekt)));

export async function tokenGoogle(kluczJson, { fetch: pobierz = fetch, teraz = Date.now() } = {}) {
  const konto = JSON.parse(kluczJson);
  const der = Uint8Array.from(atob(konto.private_key.replace(/-----[^-]+-----|\s/g, '')), z => z.charCodeAt(0));
  const klucz = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const od = Math.floor(teraz / 1000);
  const tresc = `${tekst({ alg: 'RS256', typ: 'JWT' })}.${tekst({
    iss: konto.client_email, scope: 'https://www.googleapis.com/auth/calendar.events',
    aud: 'https://oauth2.googleapis.com/token', iat: od, exp: od + 3600,
  })}`;
  const podpis = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', klucz, new TextEncoder().encode(tresc));
  const odp = await pobierz('https://oauth2.googleapis.com/token', {
    method: 'POST', signal: AbortSignal.timeout(15000),
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${tresc}.${base64url(podpis)}` }),
  });
  if (!odp.ok) throw new Error(`Logowanie Google: błąd HTTP ${odp.status}`);
  return (await odp.json()).access_token;
}
