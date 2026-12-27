// Wysyła SMS-y o wizytach przez SMSAPI. Co minutę uruchamia ją zadanie w bazie, gdy SMS-y są włączone.
// Sekrety funkcji: SMSAPI_TOKEN (wymagany), SMSAPI_NADAWCA (zatwierdzone pole nadawcy),
// SMSAPI_ADRES (adres API, jeśli konto używa innego), SMSAPI_WYSYLKA=tak (bez tego działa tryb testowy).
import { trescSms } from "./tresc.mjs";
import { wyslijSms } from "./smsapi.mjs";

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
  const token = Deno.env.get("SMSAPI_TOKEN");
  // Bez tokenu nie pobieramy kolejki, żeby wiadomości na niego poczekały.
  if (!token) return Response.json({ stan: "brak SMSAPI_TOKEN" });
  const naprawde = Deno.env.get("SMSAPI_WYSYLKA") === "tak";
  const opcje = { token, naprawde, nadawca: Deno.env.get("SMSAPI_NADAWCA"), adres: Deno.env.get("SMSAPI_ADRES") };
  let wyslane = 0, bledy = 0;
  for (const w of await rpc("claim_sms", { p_limit: 20 })) {
    let blad: string | null = null;
    try {
      await wyslijSms({ id: w.notificationId, telefon: w.phone, tresc: trescSms(w) }, opcje);
    } catch (e) { blad = String(e); }
    await rpc("finish_notification", { p_id: w.notificationId, p_ok: !blad, p_error: blad });
    blad ? bledy++ : wyslane++;
  }
  return Response.json({ tryb: naprawde ? "wysyłka" : "test", wyslane, bledy });
});
