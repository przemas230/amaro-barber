// Wysyła kod logowania SMS-em przez SMSAPI. Wywołuje ją Supabase Auth (Authentication > Hooks > Send SMS).
// Sekrety funkcji: SEND_SMS_HOOK_SECRET (z ekranu Hooks), SMSAPI_TOKEN, SMSAPI_NADAWCA (zatwierdzone pole nadawcy).
import { podpisPoprawny } from "./podpis.js";

const BAZA = Deno.env.get("SUPABASE_URL")!;
const KLUCZ_SERWERA = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const odmowa = (kod: number, message: string) => Response.json({ error: { http_code: kod, message } }, { status: kod });

Deno.serve(async (zapytanie) => {
  const tresc = await zapytanie.text();
  if (!await podpisPoprawny(tresc, zapytanie.headers, Deno.env.get("SEND_SMS_HOOK_SECRET"))) return odmowa(401, "Zły podpis");
  const token = Deno.env.get("SMSAPI_TOKEN");
  if (!token) return odmowa(500, "Brak SMSAPI_TOKEN");
  const { user, sms } = JSON.parse(tresc);
  // Konto Google bez numeru dostaje kod na dodawany numer (new_phone). Jeśli konto ma już numer, kod idzie zawsze na niego,
  // żeby niedokończona zmiana numeru nie skierowała kodu logowania do kogoś innego.
  const telefon = String(sms.phone || user.phone || user.new_phone || "").replace("+", "");

  const limit = await fetch(`${BAZA}/rest/v1/rpc/claim_sms_code`, {
    method: "POST",
    headers: { apikey: KLUCZ_SERWERA, authorization: `Bearer ${KLUCZ_SERWERA}`, "content-type": "application/json" },
    body: JSON.stringify({ p_phone: telefon }),
  });
  if (!limit.ok) return odmowa(500, "Baza nie odpowiada");
  if (await limit.json() !== true) return odmowa(429, "Limit SMS");

  const dane = new URLSearchParams({ to: telefon, message: `AMARO: Twoj kod to ${sms.otp}. Nie podawaj go nikomu.`, format: "json", encoding: "utf-8" });
  const nadawca = Deno.env.get("SMSAPI_NADAWCA");
  if (nadawca) dane.set("from", nadawca);
  try {
    const odp = await fetch("https://api.smsapi.pl/sms.do", {
      method: "POST", headers: { authorization: `Bearer ${token}` }, body: dane, signal: AbortSignal.timeout(4000),
    });
    const wynik = await odp.json();
    if (odp.ok && !wynik.error) return Response.json({});
    console.error("SMSAPI:", wynik.error, wynik.message);
  } catch (e) { console.error("SMSAPI:", String(e)); }
  return odmowa(502, "SMS nie wyszedł");
});
