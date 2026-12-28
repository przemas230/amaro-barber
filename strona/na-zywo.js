// Podstrony mają cennik i godziny wpisane przy budowaniu. Tutaj podmieniamy je na aktualne z bazy,
// żeby zmiana w panelu fryzjera była widoczna od razu, bez ponownej publikacji.
import { cennikGrupy, godzinyHtml, telefonyHtml } from './cennik.js';
try {
  const odp = await fetch(`${BAZA_URL}/rest/v1/rpc/public_data`, {
    method: 'POST', body: '{}', headers: { apikey: BAZA_KLUCZ, 'content-type': 'application/json' },
  });
  if (!odp.ok) throw new Error(`Baza odpowiedziała kodem ${odp.status}`);
  const dane = await odp.json();
  document.querySelectorAll('[data-cennik]').forEach(e => { e.innerHTML = cennikGrupy(dane, e.dataset.cennik); });
  document.querySelectorAll('[data-godziny]').forEach(e => { e.innerHTML = godzinyHtml(dane); });
  document.querySelectorAll('[data-telefony]').forEach(e => { e.innerHTML = telefonyHtml(dane); });
} catch (e) {
  console.warn('Nie udało się odświeżyć cennika, zostaje wersja z dnia publikacji:', e);
}
