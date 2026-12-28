// Treść powiadomień na telefon. Osobny plik, żeby dało się ją sprawdzić testem bez wysyłania.
const TYTULY = { received: "Nowa rezerwacja", changed: "Klient zmienił termin", cancelled: "Odwołana wizyta",
  request_yes: "Zgoda na nową godzinę", request_no: "Klient zostaje przy swojej godzinie", callback: "Prośba o telefon" };
const LICZBY = { received: ["nowa rezerwacja", "nowe rezerwacje", "nowych rezerwacji"], changed: ["zmiana terminu", "zmiany terminu", "zmian terminu"],
  cancelled: ["odwołana wizyta", "odwołane wizyty", "odwołanych wizyt"], request_yes: ["zgoda na nową godzinę", "zgody na nową godzinę", "zgód na nową godzinę"],
  request_no: ["odmowa zmiany godziny", "odmowy zmiany godziny", "odmów zmiany godziny"], callback: ["prośba o telefon", "prośby o telefon", "próśb o telefon"] };
const odmiana = (n, [jedna, kilka, wiele]) => `${n} ${n === 1 ? jedna : n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14) ? kilka : wiele}`;
const skroc = (t, ile) => t.length > ile ? `${t.slice(0, ile - 1).trimEnd()}…` : t;

function kiedy(data, godzina, teraz) {
  const dzien = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw" }).format(d);
  const [, m, d] = data.split("-"), krotko = `${Number(d)}.${m}`;
  const jutro = new Date(`${dzien(teraz)}T12:00:00Z`);
  jutro.setUTCDate(jutro.getUTCDate() + 1);
  // Data zostaje zawsze, bo powiadomienie można przeczytać następnego dnia.
  const slowo = data === dzien(teraz) ? "dzisiaj" : data === jutro.toISOString().slice(0, 10) ? "jutro"
    : new Intl.DateTimeFormat("pl-PL", { weekday: "long", timeZone: "UTC" }).format(new Date(`${data}T12:00:00Z`));
  return `${slowo} ${krotko}, ${godzina}`;
}

export function trescPowiadomienia(w, teraz = new Date()) {
  if (w.summary) {
    const ile = {};
    w.events.forEach((e) => { ile[e.kind] = (ile[e.kind] || 0) + 1; });
    return { tytul: `Podsumowanie: ${odmiana(w.events.length, ["nowa sprawa", "nowe sprawy", "nowych spraw"])}`,
      tresc: Object.entries(ile).map(([k, n]) => odmiana(n, LICZBY[k])).join(", "), znacznik: `podsumowanie-${w.ids[0]}`, id: "lista" };
  }
  const e = w.events[0];
  if (!e) return { tytul: "Powiadomienia działają", tresc: "Tak zobaczysz nowe rezerwacje i prośby klientów.", znacznik: "proba", id: "lista" };
  const wspolne = { znacznik: e.id, id: e.id };
  if (w.hide) return { ...wspolne, tytul: TYTULY[e.kind], tresc: "Dotknij, żeby zobaczyć szczegóły." };
  const nr = e.clientPhone.replace(/^\+48(\d{3})(\d{3})(\d{3})$/, "$1 $2 $3");
  const szczegoly = e.kind === "callback" ? [nr, e.serviceName, e.note && `„${skroc(e.note, 100)}”`] : [kiedy(e.date, e.time, teraz), e.serviceName, e.kind === "received" && e.note && `„${skroc(e.note, 100)}”`];
  return { ...wspolne, tytul: `${TYTULY[e.kind]}: ${skroc(e.clientName, 40)}`, tresc: [...szczegoly, e.other && `do: ${e.staffName}`].filter(Boolean).join(" · ") };
}
