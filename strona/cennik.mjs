// Wygląd cennika i godzin. Ten sam kod działa przy budowaniu strony i w przeglądarce klienta (na-zywo.js).
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const kwota = n => String(Math.round(Number(n) * 100) / 100).replace('.', ',');
export const cena = s => Number(s.priceFrom) === Number(s.priceTo) ? `${kwota(s.priceFrom)} zł` : `${kwota(s.priceFrom)} – ${kwota(s.priceTo)} zł`;
export const czas = min => { const h = Math.floor(min / 60), m = min % 60; return h ? (m ? `${h} godz. ${m} min` : `${h} godz.`) : `${m} min`; };

export const GRUPY = {
  meskie: 'Strzyżenie męskie i broda',
  damskie: 'Strzyżenie damskie i stylizacja',
  koloryzacja: 'Koloryzacja',
  pielegnacja: 'Pielęgnacja włosów i skóry głowy',
};
export function grupa(s) {
  if (s.category === 'spa') return 'pielegnacja';
  if (s.specialistId === 'arek') return 'meskie';
  return /kolor|color|sombre|pasem|tonow|balej/i.test(s.name) ? 'koloryzacja' : 'damskie';
}

export function kartyUslug(uslugi, naglowek = 'h3') {
  return uslugi.map(s => `<div class="t-card p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 w-full min-w-0">
    <div class="space-y-0.5 min-w-0">
      <${naglowek} class="font-brand font-bold text-sm sm:text-base break-words">${esc(s.name)}</${naglowek}>
      <p class="text-sm t-muted break-words">${esc(s.desc)}</p>
    </div>
    <div class="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0 border-t sm:border-t-0 pt-2.5 sm:pt-0" style="border-color: var(--border-col);">
      <div class="text-left sm:text-right">
        <span class="text-base font-brand font-bold text-accent block">${cena(s)}</span>
        <span class="text-[12px] t-muted block"><i class="fa-regular fa-clock mr-1" aria-hidden="true"></i>${czas(s.durationMin)}</span>
      </div>
      <a href="/#usluga-${Number(s.id)}" aria-label="Wybierz termin: ${esc(s.name)}" class="touch-scale px-4 py-3 rounded-xl btn-accent font-bold text-sm shadow-sm shrink-0">Wybierz termin</a>
    </div>
  </div>`).join('');
}
export const cennikGrupy = (dane, g) => kartyUslug(dane.services.filter(s => grupa(s) === g));

// Cennik na stronie głównej: podział na osoby, tak jak rysuje go aplikacja po wczytaniu.
export const cennikOsob = dane => dane.staff.map(o => `<div class="space-y-2.5">
  <h3 class="font-brand text-xs sm:text-sm font-bold text-accent uppercase tracking-wider border-b pb-1" style="border-color: var(--border-col);">${esc(o.name)} (${esc(o.role)})</h3>
  ${kartyUslug(dane.services.filter(s => s.specialistId === o.id), 'h4')}</div>`).join('');

const DNI = [[1, 'Poniedziałek', 'Monday'], [2, 'Wtorek', 'Tuesday'], [3, 'Środa', 'Wednesday'], [4, 'Czwartek', 'Thursday'], [5, 'Piątek', 'Friday'], [6, 'Sobota', 'Saturday'], [0, 'Niedziela', 'Sunday']];
// Salon jest otwarty, gdy pracuje przynajmniej jedna osoba.
export const godziny = dane => DNI.map(([nr, dzien, en]) => {
  const g = dane.staff.map(o => o.schedule[nr]).filter(x => x?.open);
  return { dzien, en, od: g.map(x => x.start).sort()[0] || null, do: g.map(x => x.end).sort().at(-1) || null };
});
export const godzinyHtml = dane => godziny(dane).map(g => `<li class="flex justify-between py-1 border-b" style="border-color: var(--border-col);"><span>${g.dzien}</span>${g.od ? `<span class="font-semibold">${esc(g.od)}–${esc(g.do)}</span>` : '<span class="t-muted">Zamknięte</span>'}</li>`).join('');
export const telefonyHtml = dane => dane.staff.filter(o => o.phone).map(o => `<div class="p-2.5 t-sub rounded-xl border flex justify-between items-center">
  <span class="font-bold">${esc(o.name)}</span>
  <a href="tel:${esc(o.phone.replace(/[^+\d]/g, ''))}" class="text-accent font-bold hover:underline py-1"><i class="fa-solid fa-phone mr-1" aria-hidden="true"></i>${esc(o.phone)}</a></div>`).join('');
