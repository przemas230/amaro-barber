// Składa gotową stronę w katalogu dist/. Uruchamia go Netlify, a ręcznie: npm run build.
//
// ADRES_STRONY=https://twojadomena.pl włącza prawdziwą publikację, widoczną w Google.
// Bez tej zmiennej powstaje wersja próbna z zakazem indeksowania.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import subsetFont from 'subset-font';
import { SALON, ZDJECIA } from './strona/salon.mjs';
import { PODSTRONY, zdjecia } from './strona/podstrony.mjs';
import { cennikOsob, godzinyHtml } from './strona/cennik.mjs';
import { linkiStopki, meta, podstrona } from './strona/szablon.mjs';

process.chdir(import.meta.dirname);
const DIST = 'dist', env = process.env;
const publiczna = !!env.ADRES_STRONY && (env.CONTEXT || 'production') === 'production';
const baza = (publiczna ? env.ADRES_STRONY : env.DEPLOY_PRIME_URL || env.URL || 'https://amarosalon.pl').replace(/\/+$/, '');
if (!/^https:\/\/[a-z0-9.-]+$/.test(baza)) throw new Error(`ADRES_STRONY musi wyglądać tak: https://twojadomena.pl (jest: ${baza})`);
if (publiczna) {
  if (SALON.przyklady.length) throw new Error(`Polityka prywatności ma przykładowe dane. Zmień je w pliku strona/salon.mjs: ${SALON.przyklady.join(', ')}.`);
}

const czytaj = p => fs.readFileSync(p, 'utf8');
const zapisz = (p, tresc) => { const cel = path.join(DIST, p); fs.mkdirSync(path.dirname(cel), { recursive: true }); fs.writeFileSync(cel, tresc); };
const zSuma = (nazwa, tresc) => { const [, p, r] = nazwa.match(/(.*)(\.\w+)$/), plik = `zasoby/${p}.${createHash('sha256').update(tresc).digest('hex').slice(0, 10)}${r}`; zapisz(plik, tresc); return `/${plik}`; };

// Cennik i zespół bierzemy z bazy, a gdy nie odpowiada, z kopii w repozytorium.
async function wczytajDane() {
  const zapas = JSON.parse(czytaj('strona/dane-zapasowe.json'));
  if (env.DANE === 'zapasowe') return zapas;
  try {
    const [url, klucz] = ['BAZA_URL', 'BAZA_KLUCZ'].map(n => czytaj('baza.js').match(new RegExp(`const ${n} = '([^']+)'`))[1]);
    const odp = await fetch(`${url}/rest/v1/rpc/public_data`, { method: 'POST', body: '{}', headers: { apikey: klucz, 'content-type': 'application/json' }, signal: AbortSignal.timeout(10000) });
    if (!odp.ok) throw new Error(`kod ${odp.status}`);
    const dane = await odp.json();
    if (!dane.staff?.length || !dane.services?.length) throw new Error('pusta odpowiedź');
    return dane;
  } catch (e) {
    console.warn(`UWAGA: baza nie odpowiedziała (${e.message}). Używam cennika z pliku strona/dane-zapasowe.json.`);
    return zapas;
  }
}

// Czcionki z własnego serwera: szybciej i bez wysyłania adresów IP klientów do Google.
function czcionka(pakiet, nazwa, wagi) {
  const katalog = `node_modules/@fontsource-variable/${pakiet}`;
  const pliki = {};
  const css = [...czytaj(`${katalog}/index.css`).matchAll(/@font-face \{[^}]*\}/g)].map(m => m[0]).flatMap(blok => {
    const [, plik, zakres] = blok.match(/files\/([\w-]+?-(latin(?:-ext)?)-wght-normal\.woff2)/) || [];
    if (!plik) return [];
    pliki[zakres] = zSuma(plik, fs.readFileSync(`${katalog}/files/${plik}`));
    return `@font-face{font-family:'${nazwa}';font-style:normal;font-display:swap;font-weight:${wagi};src:url(${pliki[zakres]}) format('woff2');unicode-range:${blok.match(/unicode-range: ([^;]+);/)[1]}}`;
  });
  if (css.length !== 2) throw new Error(`Czcionka ${nazwa}: spodziewane 2 pliki, jest ${css.length}.`);
  return { css: css.join('\n'), pliki };
}

// Z Font Awesome (ponad 300 kB) zostają tylko ikony, których strona używa.
async function ikony(tekst) {
  const fa = 'node_modules/@fortawesome/fontawesome-free', cssFa = czytaj(`${fa}/css/all.css`);
  const kody = {};
  for (const [, nazwy, kod] of cssFa.matchAll(/((?:\.fa-[\w-]+(?:,\s*|\s*(?=\{)))+)\{\s*--fa: "([^"]+)";/g))
    for (const n of nazwy.match(/fa-[\w-]+/g)) kody[n] = kod;
  const rodzaje = { 'fa-solid': ['fa-solid-900', 900, 'Font Awesome 6 Free'], 'fa-regular': ['fa-regular-400', 400, 'Font Awesome 6 Free'], 'fa-brands': ['fa-brands-400', 400, 'Font Awesome 6 Brands'] };
  const uzyte = new Set(tekst.match(/\bfa-[a-z][\w-]*/g).filter(n => !rodzaje[n]));
  const nieznane = [...uzyte].filter(n => !kody[n]);
  if (nieznane.length) throw new Error(`Nieznane ikony: ${nieznane.join(', ')}`);
  const znak = n => String.fromCodePoint(parseInt(kody[n].replace('\\', ''), 16));
  const znaki = [...uzyte].map(znak).join('');
  let css = `.fa-solid,.fa-regular,.fa-brands{-moz-osx-font-smoothing:grayscale;-webkit-font-smoothing:antialiased;display:inline-block;font-style:normal;font-variant:normal;line-height:1;text-rendering:auto}`;
  for (const [klasa, [plik, waga, rodzina]] of Object.entries(rodzaje)) {
    const woff = await subsetFont(fs.readFileSync(`${fa}/webfonts/${plik}.woff2`), znaki, { targetFormat: 'woff2' });
    css += `\n@font-face{font-family:'${rodzina}';font-style:normal;font-weight:${waga};font-display:block;src:url(${zSuma(`${plik}.woff2`, woff)}) format('woff2')}.${klasa}{font-family:'${rodzina}';font-weight:${waga}}`;
  }
  return css + '\n' + [...uzyte].map(n => `.${n}::before{content:"${kody[n]}"}`).join('');
}

const znacznik = nazwa => new RegExp(`<!-- BUDOWANIE:${nazwa} -->[\\s\\S]*?<!-- /BUDOWANIE:${nazwa} -->`);
function wstaw(html, nazwa, tresc) {
  if (!znacznik(nazwa).test(html)) throw new Error(`W index.html brakuje znacznika BUDOWANIE:${nazwa}.`);
  return html.replace(znacznik(nazwa), () => tresc);
}

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST);
const index = czytaj('index.html'), dane = await wczytajDane();

const wlasnyCss = index.match(znacznik('STYLE'))[0].match(/<style>([\s\S]*?)<\/style>/)[1];
const cinzel = czcionka('cinzel', 'Cinzel', '400 900'), jakarta = czcionka('plus-jakarta-sans', 'Plus Jakarta Sans', '200 800');
const zrodla = fs.readdirSync('strona').filter(f => /\.m?js$/.test(f)).map(f => czytaj(`strona/${f}`)).join('\n') + czytaj('grafik.js') + czytaj('podpowiedzi.js') + czytaj('telefon.js') + czytaj('powiadomienia.js') + czytaj('konto.js');
fs.writeFileSync(`${DIST}/_wejscie.css`, `${cinzel.css}\n${jakarta.css}\n${await ikony(index + zrodla)}\n${wlasnyCss}\n@tailwind base;@tailwind components;@tailwind utilities;`);
execFileSync(process.execPath, ['node_modules/tailwindcss/lib/cli.js', '-c', 'tailwind.config.js', '-i', `${DIST}/_wejscie.css`, '-o', `${DIST}/_wyjscie.css`, '--minify'], { stdio: 'pipe' });
const arkusz = zSuma('style.css', czytaj(`${DIST}/_wyjscie.css`));
['_wejscie.css', '_wyjscie.css'].forEach(p => fs.rmSync(`${DIST}/${p}`));
const style = `${[jakarta.pliki.latin, cinzel.pliki.latin].map(p => `<link rel="preload" href="${p}" as="font" type="font/woff2" crossorigin>`).join('\n')}\n<link rel="stylesheet" href="${arkusz}">`;

// Strona główna: ta sama aplikacja, ale z gotowymi stylami, danymi dla Google i cennikiem widocznym bez JavaScriptu.
const odkoduj = t => t.replace(/&amp;/g, '&');
const tytul = odkoduj(index.match(/<title>([^<]+)/)[1]), opis = odkoduj(index.match(/<meta name="description" content="([^"]+)/)[1]);
let glowna = wstaw(index, 'META', meta({ baza, adres: '/', tytul, opis, publiczna, dane }));
glowna = wstaw(glowna, 'STYLE', style);
glowna = wstaw(glowna, 'CENNIK', cennikOsob(dane));
glowna = wstaw(glowna, 'GODZINY', godzinyHtml(dane));
glowna = wstaw(glowna, 'LINKI', linkiStopki());
glowna = wstaw(glowna, 'GALERIA', `${zdjecia(ZDJECIA.slice(0, 3))}<p><a href="/galeria/" class="text-accent font-bold hover:underline inline-block py-1">Zobacz całą galerię</a></p>`);
glowna = glowna.replaceAll('src="strona/zasoby/', 'src="/zasoby/');
zapisz('index.html', glowna);

for (const p of PODSTRONY) zapisz(`${p.adres}index.html`, podstrona({ strona: p, dane, style, baza, publiczna }));
zapisz('404.html', podstrona({ dane, style, baza, publiczna: false, strona: {
  adres: '/404.html', grupy: [], menu: null, tytul: 'Nie ma takiej strony | AMARO', opis: 'Ta strona nie istnieje.', h1: 'Nie ma takiej strony',
  wstep: 'Adres mógł się zmienić. Wybierz stronę z menu albo zacznij od strony głównej.', tresc: () => '' } }));

for (const f of ['baza.js', 'wejscie.js', 'grafik.js', 'podpowiedzi.js', 'telefon.js', 'powiadomienia.js', 'powiadomienia-sw.js', 'konto.js']) fs.copyFileSync(f, `${DIST}/${f}`);
fs.cpSync('vendor', `${DIST}/vendor`, { recursive: true });
fs.cpSync('strona/zasoby', `${DIST}/zasoby`, { recursive: true });
// Portrety zespołu zostają pod starym adresem, bo z niego wczytuje je aplikacja.
fs.cpSync('strona/stare', DIST, { recursive: true });
fs.copyFileSync('strona/na-zywo.js', `${DIST}/zasoby/na-zywo.js`);
fs.copyFileSync('strona/cennik.mjs', `${DIST}/zasoby/cennik.js`);

zapisz('manifest.webmanifest', JSON.stringify({ name: SALON.nazwa, short_name: 'AMARO', lang: 'pl', start_url: '/', display: 'standalone', background_color: '#fcfbfa', theme_color: '#0a0a0c',
  icons: [{ src: '/zasoby/ikona-192.png', sizes: '192x192', type: 'image/png' }, { src: '/zasoby/ikona-512.png', sizes: '512x512', type: 'image/png' }] }));
zapisz('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${['/', ...PODSTRONY.map(p => p.adres)].map(a => `<url><loc>${baza}${a}</loc></url>`).join('\n')}\n</urlset>\n`);
// Wersji próbnej nie blokujemy w robots.txt: Google musi ją otworzyć, żeby zobaczyć zakaz indeksowania.
zapisz('robots.txt', `User-agent: *\nAllow: /\n${publiczna ? `\nSitemap: ${baza}/sitemap.xml\n` : ''}`);
zapisz('_headers', `/zasoby/*.woff2\n  Cache-Control: public, max-age=31536000, immutable\n${arkusz}\n  Cache-Control: public, max-age=31536000, immutable\n${publiczna ? '' : '/*\n  X-Robots-Tag: noindex\n'}`);
// Adresy z dotychczasowej strony amarosalon.pl, które nie mają odpowiednika pod tym samym adresem.
zapisz('_redirects', `/oferta/* /cennik/ 301
/page-sitemap.xml /sitemap.xml 301
/sitemap-misc.xml /sitemap.xml 301
/wp-sitemap.xml /sitemap.xml 301
/sitemap.html /sitemap.xml 301
/wp-content/uploads/photo-gallery/* /galeria/ 301
/wp-content/uploads/2023/12/salon.jpg /zasoby/foto/salon-amaro-lublin-krysztalowa.webp 301
`);
console.log(`Gotowe: ${PODSTRONY.length + 1} stron, adres ${baza}, ${publiczna ? 'WIDOCZNA w Google' : 'wersja próbna, ukryta przed Google'}.`);
