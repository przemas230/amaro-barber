// Uruchamia zbudowaną stronę (dist/) w prawdziwej przeglądarce. Zapytania do Supabase trafiają do lokalnej bazy amaro_test.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { chromium } = require('playwright');
const { Pool } = require('pg');
const KATALOG = path.join(__dirname, '../dist'), STRONA = 'https://amaro.test';
const KONTA = { 'admin@example.com': '00000000-0000-0000-0000-00000000000a', 'agata@example.com': '00000000-0000-0000-0000-00000000000b', 'obcy@example.com': '00000000-0000-0000-0000-00000000000c' };
const HASLO = 'dobre-haslo-123', PIKSEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const pool = new Pool({ database: process.env.BAZA_TESTOWA || 'amaro_test', max: 10, host: process.env.PGHOST || '/var/run/postgresql', user: process.env.PGUSER || os.userInfo().username });
const TYPY = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.webmanifest': 'application/manifest+json' };
// Te same zasady bezpieczeństwa, które na serwerze ustawia Netlify.
const CSP = fs.readFileSync(path.join(__dirname, '../netlify.toml'), 'utf8').match(/Content-Security-Policy = "([^"]+)"/)[1];
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };

async function rpc(nazwa, dane, uid) {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query(`select set_config('request.jwt.claim.sub',$1,true)`, [uid || '']);
    await c.query(`set local role ${uid ? 'authenticated' : 'anon'}`);
    const k = Object.keys(dane);
    const r = await c.query(`select public.${nazwa}(${k.map((x, i) => `${x} => $${i + 1}`)}) w`, Object.values(dane));
    await c.query('commit');
    return { status: 200, body: r.rows[0].w };
  } catch (e) { await c.query('rollback'); return { status: 400, body: { code: e.code, message: e.message } }; } finally { c.release(); }
}

let przegladarka;
const siec = { odcieta: false, wgrane: [], logowanie: { phone: true, google: true }, wyslaneKody: [], zmianyHasla: [], google: [], opinie: { blad: 'brak_klucza' } };
// Atrapa kont Supabase: kod SMS to zawsze 123456, a numer trafia do bazy dopiero po podaniu kodu.
const KLIENT = '00000000-0000-0000-0000-00000000000d';
const sesja = user => ({ access_token: `jwt.${user.id}.x`, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r', user });
async function otworz(opcje = {}) {
  przegladarka ??= await chromium.launch();
  const kontekst = await przegladarka.newContext({ viewport: { width: 1280, height: 900 }, locale: 'pl-PL', ...opcje });
  await kontekst.route('**/*', async route => {
    const z = route.request(), u = new URL(z.url());
    const json = (status, body) => route.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(body ?? null) });
    if (u.origin === STRONA) {
      const plik = path.join(KATALOG, u.pathname.endsWith('/') ? u.pathname + 'index.html' : u.pathname);
      return fs.existsSync(plik) ? route.fulfill({ headers: { 'content-security-policy': CSP }, contentType: TYPY[path.extname(plik)] || 'text/plain', body: fs.readFileSync(plik) }) : route.fulfill({ status: 404 });
    }
    if (u.hostname.endsWith('.supabase.co')) {
      if (siec.odcieta) return route.abort();
      if (z.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
      const token = (z.headers().authorization || '').replace('Bearer ', ''), uid = [...Object.values(KONTA), KLIENT].find(x => token === `jwt.${x}.x`);
      if (u.pathname === '/functions/v1/opinie-google') return json(siec.opinie.blad ? 502 : 200, siec.opinie);
      if (u.pathname.startsWith('/rest/v1/rpc/')) { const o = await rpc(u.pathname.split('/').pop(), z.postDataJSON() || {}, uid); return json(o.status, o.body); }
      if (u.pathname === '/auth/v1/token') {
        const d = z.postDataJSON(), id = KONTA[d.email];
        if (!id || d.password !== HASLO) return json(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
        return json(200, { access_token: `jwt.${id}.x`, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r', user: { id, email: d.email } });
      }
      if (u.pathname === '/auth/v1/user' && z.method() === 'PUT') { siec.zmianyHasla.push(z.postDataJSON()); return json(200, { id: uid, email: Object.keys(KONTA).find(e => KONTA[e] === uid) }); }
      if (u.pathname === '/auth/v1/settings') return json(200, { external: siec.logowanie });
      if (u.pathname === '/auth/v1/otp') { siec.wyslaneKody.push(z.postDataJSON().phone); return json(200, {}); }
      if (u.pathname === '/auth/v1/verify') {
        const d = z.postDataJSON(), phone = d.phone.replace('+', '');
        if (d.token !== '123456') return json(403, { code: 403, error_code: 'otp_expired', msg: 'Token has expired or is invalid' });
        await pool.query(`insert into auth.users (id, phone, phone_confirmed_at) values ($1,$2,now()) on conflict (id) do update set phone=$2, phone_confirmed_at=now()`, [KLIENT, phone]);
        return json(200, sesja({ id: KLIENT, phone, phone_confirmed_at: new Date().toISOString(), identities: [{ provider: 'phone', identity_data: {} }] }));
      }
      if (u.pathname === '/auth/v1/authorize') { siec.google.push(u.searchParams); return route.fulfill({ status: 200, contentType: 'text/html', body: 'Google' }); }
      if (u.pathname.startsWith('/storage/v1/object/public/')) return route.fulfill({ contentType: 'image/png', headers: cors, body: PIKSEL });
      if (u.pathname.startsWith('/storage/v1/object/galeria')) { siec.wgrane.push([z.method(), u.pathname]); return json(200, { Id: '1', Key: 'galeria/x' }); }
      return json(200, {});
    }
    if (z.resourceType() === 'image') return route.fulfill({ contentType: 'image/png', body: PIKSEL });
    return route.fulfill({ status: 200, contentType: z.resourceType() === 'stylesheet' ? 'text/css' : 'text/plain', body: '' });
  });
  const s = await kontekst.newPage();
  s.setDefaultTimeout(8000);
  // Zasady strony zabraniają wykonywania kodu z tekstu, więc warunek podany tekstem zamieniamy na funkcję.
  const czekaj = s.waitForFunction.bind(s);
  s.waitForFunction = (w, ...x) => czekaj(typeof w === 'string' ? new Function(`return (${w})`) : w, ...x);
  s.bledy = []; s.on('pageerror', e => s.bledy.push(e.message));
  s.on('console', w => { if (/Content Security Policy/.test(w.text())) s.bledy.push(w.text()); });
  s.on('dialog', d => d.accept());
  await s.goto(STRONA + (opcje.adres || '/'));
  if (!siec.odcieta) await s.waitForFunction('typeof daneWczytane === "undefined" || daneWczytane');
  return s;
}
async function zaloguj(s, email, haslo = HASLO) {
  await s.evaluate(() => handleAdminHeaderClick());
  await s.fill('#admin-email-input', email); await s.fill('#admin-pass-input', haslo);
  await s.click('#admin-login-btn');
}
const zamknij = async () => { await przegladarka?.close(); await pool.end(); };
module.exports = { otworz, zaloguj, zamknij, pool, siec, rpc, KLIENT };
