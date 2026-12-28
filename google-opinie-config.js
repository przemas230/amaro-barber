// Połączenie strony z opiniami Google.
// Wklej klucz między apostrofy w linii apiKey i zapisz plik.
//
// Ten klucz jest widoczny dla każdego, kto otworzy stronę. Dlatego w Google Cloud ustaw przy nim:
//  1. Ograniczenie do witryn: https://amaro-barber-probna.netlify.app/*
//     oraz, po publikacji, prawdziwy adres strony
//  2. Ograniczenie do interfejsów: Maps JavaScript API oraz Places API (New)
// Nigdy nie wklejaj tu innych kluczy ani haseł.
window.AMARO_GOOGLE = {
    apiKey: 'AIzaSyBHANarlxIpUS3HBe9nfTkMctw66ntUssA',
    placeId: 'ChIJpTh52k5ZIkcRTCjRtO-0oak' // AMARO SALON, Kryształowa 28A, Lublin
};
