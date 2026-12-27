// Wysyłka przez SMSAPI. Uruchamiać tylko na serwerze, token nie może trafić do przeglądarki.
// Domyślnie tryb testowy: SMSAPI sprawdza wiadomość, ale jej nie wysyła i nie pobiera opłaty.
const JUZ_WYSLANY = 53;

export async function wyslijSms(pozycja, { token, nadawca, naprawde = false, adres = 'https://api.smsapi.com/sms.do', fetch: pobierz = fetch }) {
  if (!token) throw new Error('Brak tokenu SMSAPI');
  const dane = new URLSearchParams({
    to: pozycja.telefon.replace('+', ''), message: pozycja.tresc,
    format: 'json', encoding: 'utf-8',
    idx: pozycja.klucz, check_idx: '1', // blokuje powtórkę tej samej wiadomości przez 24 godziny
  });
  if (nadawca) dane.set('from', nadawca);
  if (!naprawde) dane.set('test', '1');

  const odp = await pobierz(adres, {
    method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: dane,
    signal: AbortSignal.timeout(15000),
  });
  const wynik = await odp.json().catch(() => null);
  if (Number(wynik?.error) === JUZ_WYSLANY) return { stan: 'juz_wyslany' };
  if (!odp.ok || !wynik || wynik.error) {
    throw new Error(`SMSAPI: ${wynik?.message ?? `błąd HTTP ${odp.status}`}`);
  }
  return { stan: naprawde ? 'wyslany' : 'test', id: wynik.list?.[0]?.id };
}
