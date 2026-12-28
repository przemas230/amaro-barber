// Wspólny wygląd podstron oraz dane dla Google (schema.org).
import { SALON } from './salon.mjs';
import { PODSTRONY } from './podstrony.mjs';
import { cena, esc, godziny, grupa } from './cennik.mjs';

// Znak < w JSON-LD zamieniamy, żeby tekst z bazy nie mógł zamknąć znacznika <script>.
const jsonLd = dane => `<script type="application/ld+json">${JSON.stringify(dane).replace(/</g, '\\u003c')}</script>`;

export function salonDlaGoogle(baza, dane) {
  const ceny = dane.services.flatMap(s => [Number(s.priceFrom), Number(s.priceTo)]);
  const otwarte = godziny(dane).filter(g => g.od);
  // Nie dodajemy tu ocen z Google ani Booksy: Google nie pozwala firmie oznaczać w ten sposób ocen samej siebie.
  return {
    '@context': 'https://schema.org', '@type': 'HairSalon', '@id': `${baza}/#salon`,
    name: SALON.nazwa, url: `${baza}/`, image: [`${baza}/zasoby/foto/salon-amaro-lublin-krysztalowa.webp`, `${baza}/zasoby/udostepnianie.png`], logo: `${baza}/zasoby/ikona-512.png`,
    telephone: dane.staff.map(o => o.phone.replace(/\s/g, '')), priceRange: `${Math.min(...ceny)}–${Math.max(...ceny)} zł`, currenciesAccepted: 'PLN',
    address: { '@type': 'PostalAddress', streetAddress: SALON.ulica, postalCode: SALON.kod, addressLocality: SALON.miasto, addressRegion: 'lubelskie', addressCountry: 'PL' },
    openingHoursSpecification: otwarte.map(g => ({ '@type': 'OpeningHoursSpecification', dayOfWeek: g.en, opens: g.od, closes: g.do })),
    employee: dane.staff.map(o => ({ '@type': 'Person', name: o.name, jobTitle: o.role })),
    hasMap: SALON.mapa, sameAs: [SALON.booksy],
  };
}
const uslugiDlaGoogle = (baza, p, dane) => dane.services.filter(s => p.grupy.includes(grupa(s))).map(s => ({
  '@type': 'Service', name: s.name, description: s.desc, areaServed: SALON.miasto, provider: { '@id': `${baza}/#salon` },
  offers: { '@type': 'Offer', url: `${baza}${p.adres}`, priceSpecification: { '@type': 'PriceSpecification', minPrice: Number(s.priceFrom), maxPrice: Number(s.priceTo), priceCurrency: 'PLN' }, description: cena(s) },
}));

export function meta({ baza, adres, tytul, opis, publiczna, dane, strona }) {
  const okruszki = strona && { '@type': 'BreadcrumbList', itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Strona główna', item: `${baza}/` }, { '@type': 'ListItem', position: 2, name: strona.h1, item: baza + adres }] };
  const wpisy = [salonDlaGoogle(baza, dane), ...(strona ? [okruszki, ...uslugiDlaGoogle(baza, strona, dane)] : [])].map(({ '@context': _, ...x }) => x);
  return `<link rel="canonical" href="${baza}${adres}">
<meta name="robots" content="${publiczna ? 'index, follow, max-image-preview:large' : 'noindex'}">
<meta name="theme-color" content="#0a0a0c">
<link rel="icon" href="/zasoby/ikona.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/zasoby/ikona-180.png">
<link rel="manifest" href="/manifest.webmanifest">
<meta property="og:type" content="website">
<meta property="og:locale" content="pl_PL">
<meta property="og:site_name" content="${esc(SALON.nazwa)}">
<meta property="og:title" content="${esc(tytul)}">
<meta property="og:description" content="${esc(opis)}">
<meta property="og:url" content="${baza}${adres}">
<meta property="og:image" content="${baza}/zasoby/udostepnianie.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
${jsonLd({ '@context': 'https://schema.org', '@graph': wpisy })}`;
}

export const linkiStopki = () => [...PODSTRONY.map(p => [p.adres, p.menu || 'Polityka prywatności'])]
  .map(([a, t]) => `<a href="${a}" class="inline-block py-1.5 font-semibold hover:underline">${t}</a>`).join('');

export function podstrona({ strona: p, dane, style, ...reszta }) {
  const menu = PODSTRONY.filter(x => x.menu).map(x => `<a href="${x.adres}"${x === p ? ' aria-current="page"' : ''} class="py-2 whitespace-nowrap ${x === p ? 'text-accent' : 'hover:text-accent'}">${x.menu}</a>`).join('');
  return `<!DOCTYPE html>
<html lang="pl" style="--accent: #86662a; --na-akcencie: #fff;">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(p.tytul)}</title>
<meta name="description" content="${esc(p.opis)}">
${meta({ ...reszta, adres: p.adres, tytul: p.tytul, opis: p.opis, dane, strona: p })}
${style}
</head>
<body class="min-h-screen flex flex-col">
<a href="#tresc" class="sr-only focus:not-sr-only focus:p-3">Przejdź do treści</a>
<header class="sticky top-0 z-40 border-b w-full" style="background-color: #0a0a0c; color: #fff; --accent: #c5a059; --accent-text: #c5a059;">
  <div class="max-w-6xl mx-auto px-4 pt-3 xl:pb-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
    <a href="/" class="shrink-0"><span class="font-brand text-xl tracking-[0.12em] font-bold block leading-none">AMARO</span><span class="text-[12px] tracking-[0.12em] text-accent font-semibold uppercase block mt-1">Salon &amp; Barber Lublin</span></a>
    <a href="/#uslugi" class="touch-scale xl:order-last px-4 py-2.5 rounded-xl font-bold text-sm" style="background-color: var(--accent); color: #141414;">Umów wizytę</a>
    <nav aria-label="Główne menu" class="flex w-full xl:w-auto gap-5 text-sm font-semibold overflow-x-auto no-scrollbar">${menu}</nav>
  </div>
</header>
<main id="tresc" class="max-w-3xl mx-auto px-4 py-8 sm:py-12 space-y-10 flex-grow w-full">
  <div class="space-y-4">
    <nav aria-label="Okruszki" class="text-sm t-muted"><a href="/" class="underline inline-block py-1">Strona główna</a> <span aria-hidden="true">/</span> ${p.h1}</nav>
    <h1 class="font-brand text-3xl sm:text-4xl font-bold leading-tight">${p.h1}</h1>
    <p class="text-lg leading-relaxed t-muted">${p.wstep}</p>
  </div>
  ${p.tresc(dane)}
  ${p.menu && p.adres !== '/kontakt/' ? `<section class="t-sub border rounded-3xl p-6 text-center space-y-3"><h2 class="font-brand text-xl font-bold">Zarezerwuj wizytę</h2><p>Wolne godziny zobaczysz od razu, bez zakładania konta.</p><p><a href="/#uslugi" class="btn-accent touch-scale inline-block px-6 py-3 rounded-2xl font-bold">Zobacz wolne terminy</a></p></section>` : ''}
</main>
<footer class="t-sub border-t py-6 text-sm t-muted">
  <div class="max-w-5xl mx-auto px-4 space-y-3 text-center">
    <nav aria-label="Stopka" class="flex flex-wrap justify-center gap-x-5 gap-y-1"><a href="/" class="inline-block py-1.5 font-semibold hover:underline">Strona główna</a>${linkiStopki()}</nav>
    <p>© Salon fryzjerski AMARO, ${SALON.ulica}, ${SALON.kod} ${SALON.miasto}</p>
  </div>
</footer>
<script src="/baza.js" defer></script>
<script src="/zasoby/na-zywo.js" type="module"></script>
</body>
</html>
`;
}
