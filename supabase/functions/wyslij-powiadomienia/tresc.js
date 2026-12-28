// Treść e-maili. Osobny plik, żeby dało się ją sprawdzić testem bez wysyłania.
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const kwota = (n) => String(n).replace(".", ",");
const SALON = "AMARO Salon & Barber, ul. Kryształowa 28a, Lublin";

const KLIENT = {
  received: ["Przyjęliśmy Twoją rezerwację", "Salon potwierdzi ją w osobnej wiadomości."],
  confirmed: ["Wizyta potwierdzona", "Do zobaczenia w salonie."],
  changed: ["Zmiana terminu wizyty", "Poniżej jest nowy termin. Jeśli Ci nie pasuje, odwołaj wizytę albo zadzwoń do salonu."],
  cancelled: ["Wizyta odwołana", "Salon odwołał tę wizytę. Zadzwoń albo wybierz nowy termin na stronie."],
  reminder: ["Przypomnienie o wizycie", "Jeśli nie możesz przyjść, odwołaj wizytę, żeby zwolnić termin."],
  request: ["Czy możesz przyjść o innej godzinie?", "Salon prosi o zmianę godziny wizyty. Dopóki się nie zgodzisz, obowiązuje dotychczasowy termin."],
};
const PERSONEL = {
  received: ["Nowa rezerwacja", "Zatwierdź ją w panelu."],
  changed: ["Klient przełożył wizytę", "Poniżej jest nowy termin. Zatwierdź go w panelu."],
  cancelled: ["Klient odwołał wizytę", "Termin jest znowu wolny."],
  request_yes: ["Klient zgodził się na nową godzinę", "Grafik jest już zmieniony."],
  request_no: ["Klient zostaje przy swojej godzinie", "Wizyta zostaje bez zmian."],
};

const PORY = { rano: "rano", popoludnie: "po południu", wieczor: "wieczorem" };

export function trescWiadomosci(w, strona) {
  if (w.kind === "callback") return zloz("Klient prosi o telefon", "Oddzwoń i umów wizytę z listy „Do oddzwonienia” w panelu.", w.clientName, [
    ["Klient", `${w.clientName}, ${w.clientPhone}`], ["Usługa", w.serviceName], ["Osoba", w.staffName],
    ...(w.dayparts.length ? [["Pasuje", w.dayparts.map((p) => PORY[p]).join(", ")]] : []), ...(w.note ? [["Wiadomość", w.note]] : [])],
    "Otwórz panel", strona.startsWith("https://") ? strona.replace(/\/+$/, "") + "/" : "");
  const dataSlownie = (d) => new Intl.DateTimeFormat("pl-PL", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
  const [tytul, opis] = (w.recipient === "staff" ? PERSONEL : KLIENT)[w.kind];
  const dzien = dataSlownie(w.date), prosba = w.kind === "request";
  const cena = w.priceFrom === w.priceTo ? `${kwota(w.priceFrom)} zł` : `${kwota(w.priceFrom)}–${kwota(w.priceTo)} zł`;
  const pola = [...(prosba ? [["Nowy termin", `${dataSlownie(w.request.date)}, godz. ${w.request.time}`]] : []), [prosba ? "Teraz" : "Termin", `${dzien}, godz. ${w.time}`], ["Usługa", w.serviceName], ["Osoba", w.staffName], ["Cena", cena]];
  if (w.recipient === "staff") pola.push(["Klient", `${w.clientName}, ${w.clientPhone}`], ...(w.note ? [["Uwagi", w.note]] : []));
  // Identyfikator po znaku # nie trafia do dzienników serwera.
  const link = strona.startsWith("https://") ? strona.replace(/\/+$/, "") + (prosba ? `/#prosba=${w.request.id}` : w.token && w.kind !== "cancelled" ? `/#wizyta=${w.token}` : "/") : "";
  const przycisk = w.recipient === "staff" ? "Otwórz panel" : prosba ? "Odpowiedz salonowi" : w.kind === "cancelled" ? "Wybierz nowy termin" : "Zobacz lub odwołaj wizytę";
  return zloz(tytul, opis, `${dzien}, ${w.time}`, pola, przycisk, link);
}

function zloz(tytul, opis, temat, pola, przycisk, link) {
  return {
    subject: `${tytul}: ${temat}`,
    text: [tytul, opis, "", ...pola.map(([a, b]) => `${a}: ${b}`), ...(link ? ["", `${przycisk}: ${link}`] : []), "", SALON].join("\n"),
    html: `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#1a1a1a"><h1 style="font-size:20px;color:#8c6d32">${esc(tytul)}</h1><p>${esc(opis)}</p><table style="border-collapse:collapse;width:100%">${
      pola.map(([a, b]) => `<tr><td style="padding:6px 12px 6px 0;color:#666;vertical-align:top">${esc(a)}</td><td style="padding:6px 0"><strong>${esc(b)}</strong></td></tr>`).join("")}</table>${
      link ? `<p style="margin:24px 0"><a href="${esc(link)}" style="background:#8c6d32;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none">${esc(przycisk)}</a></p>` : ""}<p style="color:#666;font-size:12px">${esc(SALON)}</p></div>`,
  };
}
