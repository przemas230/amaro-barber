// Link z podstrony (/#usluga-52) otwiera od razu rezerwację wybranej usługi.
function otworzUslugeZLinku(){
    const link = location.hash.match(/^#usluga-(\d+)$/);
    if(!link) return;
    history.replaceState(null, '', location.pathname);
    const start = Date.now(), czekaj = setInterval(() => {
        if(!daneWczytane && Date.now() - start < 15000) return;
        clearInterval(czekaj);
        if(services.some(s => s.id === Number(link[1]))) openBookingModal(Number(link[1]));
        else document.getElementById('uslugi').scrollIntoView();
    }, 100);
}
window.addEventListener('DOMContentLoaded', otworzUslugeZLinku);
window.addEventListener('hashchange', otworzUslugeZLinku);
