// Wysyła e-maile o wizytach przez Resend. Co minutę uruchamia ją zadanie w bazie.
// Sekrety funkcji: RESEND_API_KEY (wymagany), EMAIL_FROM (nadawca), ADRES_STRONY (link do wizyty, domyślnie wersja próbna).
import { trescWiadomosci } from "./tresc.js";

const BAZA = Deno.env.get("SUPABASE_URL")!;
const KLUCZ_SERWERA = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

async function rpc(nazwa: string, dane: unknown) {
  const r = await fetch(`${BAZA}/rest/v1/rpc/${nazwa}`, {
    method: "POST",
    headers: { apikey: KLUCZ_SERWERA, authorization: `Bearer ${KLUCZ_SERWERA}`, "content-type": "application/json" },
    body: JSON.stringify(dane),
  });
  if (!r.ok) throw new Error(`Baza ${nazwa}: ${r.status}`);
  return r.status === 204 ? null : await r.json();
}

Deno.serve(async () => {
  const klucz = Deno.env.get("RESEND_API_KEY");
  // Bez klucza nie pobieramy kolejki, żeby wiadomości na niego poczekały.
  if (!klucz) return Response.json({ stan: "brak RESEND_API_KEY" });
  const nadawca = Deno.env.get("EMAIL_FROM") || "AMARO Salon <onboarding@resend.dev>";
  const strona = Deno.env.get("ADRES_STRONY") || "https://amaro-barber-probna.netlify.app";
  const kolejka = await rpc("claim_notifications", { p_limit: 20 });
  let wyslane = 0, bledy = 0;
  for (const w of kolejka) {
    let ok = true, blad: string | null = null;
    if (w.to.length) {
      try {
        const r = await fetch("https://api.resend.com/emails", {
          method: "POST",
          // Ten sam klucz przy ponowieniu sprawia, że Resend nie wyśle wiadomości drugi raz.
          headers: { authorization: `Bearer ${klucz}`, "content-type": "application/json", "idempotency-key": w.notificationId },
          body: JSON.stringify({ from: nadawca, to: w.to, ...trescWiadomosci(w, strona) }),
        });
        if (!r.ok) { ok = false; blad = `Resend ${r.status}: ${(await r.text()).slice(0, 200)}`; }
      } catch (e) { ok = false; blad = String(e); }
    }
    await rpc("finish_notification", { p_id: w.notificationId, p_ok: ok, p_error: blad });
    ok ? wyslane++ : bledy++;
    await new Promise((r) => setTimeout(r, 600)); // Resend przyjmuje kilka wiadomości na sekundę
  }
  return Response.json({ wyslane, bledy });
});
