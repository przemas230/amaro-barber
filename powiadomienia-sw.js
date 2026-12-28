// Odbiera powiadomienia, także przy zamkniętej stronie. Niczego nie zapisuje w pamięci podręcznej.
const STRONA = self.registration.scope;
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

const oknaPanelu = async () => (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter(o => { const u = new URL(o.url); return u.origin + u.pathname === STRONA; });

self.addEventListener('push', e => {
    let w = {};
    try { w = e.data.json(); } catch { /* pusta wiadomość też musi coś pokazać */ }
    e.waitUntil((async () => {
        await self.registration.showNotification(w.tytul || 'AMARO: nowa sprawa', { body: w.tresc || 'Otwórz panel, żeby zobaczyć szczegóły.', tag: w.znacznik || 'sprawa', lang: 'pl',
            icon: new URL('zasoby/ikona-192.png', STRONA).href, badge: new URL('zasoby/ikona-powiadomien.png', STRONA).href, data: { id: w.id || 'lista' } });
        (await oknaPanelu()).forEach(o => o.postMessage({ typ: 'odswiez' }));
    })());
});

self.addEventListener('notificationclick', e => {
    e.notification.close();
    const id = e.notification.data?.id || 'lista';
    e.waitUntil((async () => {
        const okna = await oknaPanelu(), okno = okna.find(o => o.focused) || okna[0];
        if(okno) try { await okno.focus(); okno.postMessage({ typ: 'sprawa', id }); return; } catch { /* okno zniknęło, otwieramy nowe */ }
        await self.clients.openWindow(`${STRONA}#sprawa=${id}`);
    })());
});
