// Wysyłka jednej wiadomości przez SMSAPI.
// Domyślnie tryb testowy: SMSAPI sprawdza wiadomość, ale jej nie wysyła i nie pobiera opłaty.
const JUZ_WYSLANY = 53;

export async function wyslijSms({ id, telefon, tresc }, { token, nadawca, naprawde = false, adres, fetch: pobierz = fetch }) {
  if (!token) throw new Error('Brak tokenu SMSAPI');
  const dane = new URLSearchParams({
    to: telefon.replace('+', ''), message: tresc, format: 'json', encoding: 'utf-8',
    idx: id, check_idx: '1', // blokuje powtórkę tej samej wiadomości przez 24 godziny
  });
  if (nadawca) dane.set('from', nadawca);
  if (!naprawde) dane.set('test', '1');

  const odp = await pobierz(adres || 'https://api.smsapi.com/sms.do', {
    method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: dane,
    signal: AbortSignal.timeout(15000),
  });
  const wynik = await odp.json().catch(() => null);
  if (Number(wynik?.error) === JUZ_WYSLANY) return 'juz_wyslany';
  if (!odp.ok || !wynik || wynik.error) {
    throw new Error(`SMSAPI: ${wynik?.message ?? `błąd HTTP ${odp.status}`}`);
  }
  return naprawde ? 'wyslany' : 'test';
}
