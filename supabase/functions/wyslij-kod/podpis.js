// Sprawdza, czy zapytanie naprawdę przyszło z logowania Supabase (podpis Standard Webhooks).
const naBajty = (b64) => Uint8Array.from(atob(b64), (z) => z.charCodeAt(0));

export async function podpisPoprawny(tresc, naglowki, sekret, teraz = Date.now()) {
  const id = naglowki.get("webhook-id"), czas = naglowki.get("webhook-timestamp"), podpisy = naglowki.get("webhook-signature");
  if (!sekret || !id || !czas || !podpisy) return false;
  if (!(Math.abs(teraz / 1000 - Number(czas)) < 300)) return false; // starego zapytania nie da się powtórzyć
  const klucz = await crypto.subtle.importKey("raw", naBajty(sekret.replace("v1,whsec_", "")), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const dane = new TextEncoder().encode(`${id}.${czas}.${tresc}`);
  for (const p of podpisy.split(" ")) {
    const [wersja, podpis] = p.split(",");
    try { if (wersja === "v1" && await crypto.subtle.verify("HMAC", klucz, naBajty(podpis), dane)) return true; } catch { /* zły zapis podpisu */ }
  }
  return false;
}
