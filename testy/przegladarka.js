// Uruchamia index.html w prawdziwej przeglądarce. Zapytania do Supabase trafiają do lokalnej bazy amaro_test.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { chromium } = require('playwright');
const { Pool } = require('pg');
const KATALOG = path.join(__dirname, '..'), STRONA = 'https://amaro.test';
const KONTA = { 'admin@example.com': '00000000-0000-0000-0000-00000000000a', 'agata@example.com': '00000000-0000-0000-0000-00000000000b', 'obcy@example.com': '00000000-0000-0000-0000-00000000000c' };
const HASLO = 'dobre-haslo-123', PIKSEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const pool = new Pool({ database: 'amaro_test', max: 10, host: process.env.PGHOST || '/var/run/postgresql', user: process.env.PGUSER || os.userInfo().username });
const TYPY = { '.html': 'text/html', '.js': 'text/javascript' };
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
const siec = { odcieta: false, wgrane: [] };
async function otworz(opcje = {}) {
  przegladarka ??= await chromium.launch();
  const kontekst = await przegladarka.newContext({ viewport: { width: 1280, height: 900 }, locale: 'pl-PL', ...opcje });
  await kontekst.route('**/*', async route => {
    const z = route.request(), u = new URL(z.url());
    const json = (status, body) => route.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(body ?? null) });
    if (u.origin === STRONA) {
      const plik = path.join(KATALOG, u.pathname === '/' ? 'index.html' : u.pathname);
      return fs.existsSync(plik) ? route.fulfill({ contentType: TYPY[path.extname(plik)] || 'text/plain', body: fs.readFileSync(plik) }) : route.fulfill({ status: 404 });
    }
    if (u.hostname.endsWith('.supabase.co')) {
      if (siec.odcieta) return route.abort();
      if (z.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
      const token = (z.headers().authorization || '').replace('Bearer ', ''), uid = Object.values(KONTA).find(x => token === `jwt.${x}.x`);
      if (u.pathname.startsWith('/rest/v1/rpc/')) { const o = await rpc(u.pathname.split('/').pop(), z.postDataJSON() || {}, uid); return json(o.status, o.body); }
      if (u.pathname === '/auth/v1/token') {
        const d = z.postDataJSON(), id = KONTA[d.email];
        if (!id || d.password !== HASLO) return json(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
        return json(200, { access_token: `jwt.${id}.x`, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r', user: { id, email: d.email } });
      }
      if (u.pathname.startsWith('/storage/v1/object/public/')) return route.fulfill({ contentType: 'image/png', headers: cors, body: PIKSEL });
      if (u.pathname.startsWith('/storage/v1/object/galeria')) { siec.wgrane.push([z.method(), u.pathname]); return json(200, { Id: '1', Key: 'galeria/x' }); }
      return json(200, {});
    }
    if (u.hostname === 'cdn.tailwindcss.com') {
      const css = process.env.TAILWIND_CSS ? fs.readFileSync(process.env.TAILWIND_CSS, 'utf8') : '.hidden{display:none!important}.fixed{position:fixed}.inset-0{inset:0}.flex{display:flex}.items-center{align-items:center}.justify-center{justify-content:center}.z-50{z-index:50}.z-\\[60\\]{z-index:60}.max-h-\\[90vh\\]{max-height:90vh}.overflow-y-auto{overflow-y:auto}';
      return route.fulfill({ contentType: 'text/javascript', body: `window.tailwind={};document.head.append(Object.assign(document.createElement('style'),{textContent:${JSON.stringify(css)}}))` });
    }
    if (process.env.FA_KATALOG && u.hostname === 'cdnjs.cloudflare.com') return route.fulfill({ path: path.join(process.env.FA_KATALOG, u.pathname.split('6.4.0/')[1]) });
    if (z.resourceType() === 'image') return route.fulfill({ contentType: 'image/png', body: PIKSEL });
    return route.fulfill({ status: 200, contentType: z.resourceType() === 'stylesheet' ? 'text/css' : 'text/plain', body: '' });
  });
  const s = await kontekst.newPage();
  s.setDefaultTimeout(8000);
  s.bledy = []; s.on('pageerror', e => s.bledy.push(e.message));
  s.on('dialog', d => d.accept());
  await s.goto(STRONA + (opcje.adres || '/'));
  if (!siec.odcieta) await s.waitForFunction('daneWczytane');
  return s;
}
async function zaloguj(s, email, haslo = HASLO) {
  await s.evaluate(() => handleAdminHeaderClick());
  await s.fill('#admin-email-input', email); await s.fill('#admin-pass-input', haslo);
  await s.click('#admin-login-btn');
}
const zamknij = async () => { await przegladarka?.close(); await pool.end(); };
module.exports = { otworz, zaloguj, zamknij, pool, siec, rpc };
