// Wysyła powiadomienia na telefony fryzjerów. Budzi ją baza: od razu po nowej sprawie i co minutę, gdy coś czeka.
// Nie przyjmuje żadnych danych z zewnątrz, więc wywołanie jej przez obcą osobę niczego nie zmienia.
import webpush from "npm:web-push@3.6.7";
import { trescPowiadomienia } from "./tresc.js";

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
  let klucze = await rpc("push_keys", {});
  if (!klucze) {
    // Pierwsze uruchomienie. Klucz prywatny powstaje na serwerze i nigdy go nie opuszcza.
    const nowe = webpush.generateVAPIDKeys();
    klucze = await rpc("push_keys", { p_public: nowe.publicKey, p_private: nowe.privateKey });
  }
  const strona = Deno.env.get("ADRES_STRONY") || "https://amaro-barber-probna.netlify.app";
  const vapidDetails = { subject: strona, publicKey: klucze.publicKey, privateKey: klucze.privateKey };
  let wyslane = 0, bledy = 0;
  await Promise.all((await rpc("claim_push", { p_limit: 100 })).map(async (w: any) => {
    const dotarlo: string[] = [], nieaktualne: string[] = [];
    let blad: string | null = null;
    const tresc = JSON.stringify(trescPowiadomienia(w));
    await Promise.all(w.devices.map(async (u: any) => {
      try {
        const z = webpush.generateRequestDetails({ endpoint: u.endpoint, keys: u.keys }, tresc, { vapidDetails, TTL: 86400, urgency: "high" });
        const r = await fetch(z.endpoint, { method: "POST", headers: z.headers as HeadersInit, body: z.body, signal: AbortSignal.timeout(10000) });
        const odp = (await r.text()).slice(0, 200);
        if (r.ok) dotarlo.push(u.id);
        else if (r.status === 404 || r.status === 410) nieaktualne.push(u.id); // powiadomienia wyłączone na tym urządzeniu
        else blad = `${new URL(u.endpoint).hostname} ${r.status}: ${odp}`;
      } catch (e) { blad = String(e); }
    }));
    await rpc("finish_push", { p_ids: w.ids, p_sent: dotarlo, p_gone: nieaktualne, p_error: blad });
    wyslane += dotarlo.length;
    if (blad) bledy++;
  }));
  return Response.json({ wyslane, bledy });
});
