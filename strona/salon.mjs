// Stałe informacje o salonie. Cennik, godziny i zespół NIE są tutaj: pochodzą z bazy (panel fryzjera).
export const SALON = {
  nazwa: 'AMARO Salon & Barber',
  ulica: 'ul. Kryształowa 28a',
  kod: '20-582',
  miasto: 'Lublin',
  booksy: 'https://booksy.com/pl-pl/88472_amaro-salon_fryzjer_6832_lublin',
  mapa: 'https://www.google.com/maps/search/?api=1&query=AMARO+Salon&query_place_id=ChIJpTh52k5ZIkcRTCjRtO-0oak',
  dojazd: 'https://www.google.com/maps/dir/?api=1&destination=AMARO+Salon&destination_place_id=ChIJpTh52k5ZIkcRTCjRtO-0oak',
  mapaOsadzona: 'https://maps.google.com/maps?q=AMARO%20Salon%20Fryzjerski%20Kryszta%C5%82owa%2028a,%20Lublin&z=15&output=embed',

  // Dane do polityki prywatności.
  administrator: 'Amaro Salon Agata Płonkowska, ul. Kryształowa 28a, 20-582 Lublin, NIP 000-000-00-00',
  emailKontaktowy: 'przyklad@example.com',
  okresDanych: '12 miesięcy od ostatniej wizyty',
  // Pola, w których jest jeszcze przykład. Po wpisaniu prawdziwej wartości usuń nazwę pola z tej listy.
  // Dopóki lista nie jest pusta, prawdziwej publikacji nie da się zbudować.
  przyklady: ['administrator', 'emailKontaktowy', 'okresDanych'],
};

// Zdjęcia prac salonu, pliki w strona/zasoby/foto/. Opis czytają Google i czytniki ekranu.
export const ZDJECIA = [
  ['dlugie-proste-wlosy-bezowy-blond', 'Długie proste włosy w chłodnym, beżowym blondzie', 600, 800],
  ['dlugie-ciemne-wlosy-czerwone-konce', 'Długie ciemne włosy z czerwonymi końcami', 640, 800],
  ['bob-ciemny-burgund', 'Gładki bob w kolorze ciemnego burgundu', 525, 787],
  ['krotkie-fale-blond', 'Fale na krótszych włosach w ciepłym blondzie', 534, 800],
  ['fale-braz-z-refleksami', 'Brązowe fale z jaśniejszymi i bordowymi refleksami', 628, 800],
  ['dlugie-wlosy-jasny-blond', 'Długie proste włosy w bardzo jasnym blondzie', 533, 800],
];
