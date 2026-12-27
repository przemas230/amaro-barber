// Wpisuje wizyty do Kalendarza Google i pobiera z niego inne zajęcia fryzjera.
// Sekret funkcji: GOOGLE_KONTO_JSON (cały plik klucza konta technicznego Google).
import { pobierzZajete, zapiszWizyte } from "./kalendarz.mjs";
import { tokenGoogle } from "./konto.mjs";

const BAZA = Deno.env.get("SUPABASE_URL")!;
const KLUCZ_SERWERA = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

async function rpc(nazwa: string, dane: unknown = {}) {
  const r = await fetch(`${BAZA}/rest/v1/rpc/${nazwa}`, {
    method: "POST",
    headers: { apikey: KLUCZ_SERWERA, authorization: `Bearer ${KLUCZ_SERWERA}`, "content-type": "application/json" },
    body: JSON.stringify(dane),
  });
  if (!r.ok) throw new Error(`Baza ${nazwa}: ${r.status}`);
  return r.status === 204 ? null : await r.json();
}

Deno.serve(async () => {
  const klucz = Deno.env.get("GOOGLE_KONTO_JSON");
  if (!klucz) return Response.json({ stan: "brak GOOGLE_KONTO_JSON" });
  const token = await tokenGoogle(klucz);
  let zapisane = 0, pobrane = 0, bledy = 0;

  for (const w of await rpc("calendar_jobs", { p_limit: 20 })) {
    let blad: string | null = null;
    try { await zapiszWizyte(w, { token }); zapisane++; } catch (e) { blad = String(e); bledy++; }
    await rpc("calendar_job_done", { p_booking: w.bookingId, p_calendar: w.calendarId, p_version: w.version, p_error: blad });
  }
  for (const k of await rpc("calendars_due")) {
    let zajete = null, blad: string | null = null;
    try { zajete = await pobierzZajete(k.calendarId, new Date(k.from), new Date(k.to), { token }); pobrane++; }
    catch (e) { blad = String(e); bledy++; }
    // Przy błędzie zostają ostatnio pobrane godziny.
    await rpc("calendar_save_busy", { p_staff: k.staffId, p_calendar: k.calendarId, p_busy: zajete, p_error: blad });
  }
  return Response.json({ zapisane, pobrane, bledy });
});
