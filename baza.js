// Połączenie aplikacji z bazą Supabase.
// Adres i klucz poniżej są publiczne z założenia: klucz pozwala wywołać tylko funkcje,
// które baza udostępnia każdemu. Kluczy "secret" i "service_role" nigdy tu nie wpisuj.
const BAZA_URL = 'https://iiyqnonogdvhrkujvogx.supabase.co';
const BAZA_KLUCZ = 'sb_publishable_blZlv7yjw-SWO0l-m92bEQ_2lcCMmtR';

const baza = window.supabase ? window.supabase.createClient(BAZA_URL, BAZA_KLUCZ, { auth: { flowType: 'pkce' } }) : null;
const BRAK_POLACZENIA = 'Brak połączenia z grafikiem salonu. Sprawdź internet i spróbuj ponownie albo zadzwoń do salonu.';

// Wywołuje funkcję w bazie. Przy błędzie rzuca wyjątek z komunikatem gotowym dla człowieka.
async function bazaRpc(nazwa, dane){
    if(!baza) throw new Error(BRAK_POLACZENIA);
    const { data, error } = await baza.rpc(nazwa, dane);
    if(!error) return data;
    console.error(`Baza, ${nazwa}:`, error.code || '', error.message);
    // P0001 i 42501 to komunikaty napisane przez nas w bazie. Reszta jest techniczna.
    if(error.code === 'P0001') throw new Error(error.message);
    if(error.code === '42501') throw new Error('Nie masz uprawnień do tej zmiany. Zaloguj się ponownie do panelu.');
    if(!error.code) throw new Error(BRAK_POLACZENIA);
    throw new Error('Nie udało się zapisać. Sprawdź wpisane dane i spróbuj ponownie.');
}

// ===== CENY =====
const kwota = n => String(Math.round(Number(n) * 100) / 100).replace('.', ',');
const cenaTekst = (od, doIlu) => Number(od) === Number(doIlu) ? `${kwota(od)} zł` : `${kwota(od)} – ${kwota(doIlu)} zł`;
// "120 / 130 / 140 zł" daje {od:120, do:140}. Tekst bez liczby daje null.
function cenaZTekstu(tekst){
    const liczby = (String(tekst).match(/\d+(?:[.,]\d+)?/g) || []).map(x => Number(x.replace(',', '.')));
    return liczby.length ? { od: Math.min(...liczby), do: Math.max(...liczby) } : null;
}
// Cena dla długich włosów z opisu usługi, na przykład „Krótkie: 120 zł | Długie: 140 zł”.
// Gdy opis jej nie podaje albo nie pasuje do ceny w cenniku, zostają pełne widełki. Ta sama zasada jest w bazie (private.long_hair_price_from).
function cenaDlugich(u){
    const m = String(u.desc).match(/[Dd]ługie\s*:\s*([0-9]+(?:[.,][0-9]+)?)(?:\s*[-–]\s*([0-9]+(?:[.,][0-9]+)?))?\s*zł/);
    const [od, doIlu] = m ? [m[1], m[2] || m[1]].map(x => Number(x.replace(',', '.'))) : [];
    return m && od >= Number(u.priceFrom) && doIlu === Number(u.priceTo) ? cenaTekst(od, doIlu) : u.price;
}
const telefonTekst = t => String(t || '').replace(/^\+48(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3');

// ===== CZAS SALONU =====
// Klient może mieć w telefonie inną strefę, a wizyty są zawsze w czasie polskim.
function czasSalonu(){
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone:'Europe/Warsaw', year:'numeric', month:'2-digit',
        day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23' }).formatToParts(new Date()).map(x => [x.type, x.value]));
    return { data:`${p.year}-${p.month}-${p.day}`, minuty:Number(p.hour) * 60 + Number(p.minute) };
}
function dzisWSalonie(){ const [r, m, d] = czasSalonu().data.split('-').map(Number); return new Date(r, m - 1, d); }
function terminMinal(data, godzina){
    const t = czasSalonu(), [g, m] = godzina.split(':').map(Number);
    return data < t.data || (data === t.data && g * 60 + m <= t.minuty);
}

// ===== WIZYTY KLIENTA NA TYM URZĄDZENIU =====
// Klient nie zakłada konta. Tajny identyfikator wizyty zapisany w przeglądarce pozwala ją zobaczyć i odwołać.
const TOKENY = 'amaro_tokeny_wizyt';
function mojeTokeny(){ try { return JSON.parse(localStorage.getItem(TOKENY)) || []; } catch { return []; } }
function dodajToken(t){
    if(!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(t)) return false;
    localStorage.setItem(TOKENY, JSON.stringify([t, ...mojeTokeny().filter(x => x !== t)].slice(0, 100)));
    return true;
}

// ===== ZDJĘCIA GALERII =====
async function wgrajZdjecie(blob){
    const nazwa = `${crypto.randomUUID()}.jpg`;
    const { error } = await baza.storage.from('galeria').upload(nazwa, blob, { contentType:'image/jpeg' });
    if(error){ console.error('Baza, zdjęcie:', error.message); throw new Error('Nie udało się wgrać zdjęcia. Spróbuj ponownie.'); }
    return baza.storage.from('galeria').getPublicUrl(nazwa).data.publicUrl;
}
async function usunZdjecia(adresy){
    const poczatek = `${BAZA_URL}/storage/v1/object/public/galeria/`;
    const nazwy = adresy.filter(a => a.startsWith(poczatek)).map(a => a.slice(poczatek.length));
    if(nazwy.length) await baza.storage.from('galeria').remove(nazwy);
}
