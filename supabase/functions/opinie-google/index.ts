// Pobiera ocenę salonu i do 5 opinii z Google. Dzięki temu klucz Google zostaje na serwerze i nie trafia do przeglądarki.
// Sekrety funkcji: GOOGLE_PLACES_KEY (wymagany), ADRES_STRONY (prawdziwa strona; wersja próbna działa bez niego).
// Funkcję wdrażamy z verify_jwt = false, bo opinie oglądają też niezalogowani.
import { opinie } from "./opinie.js";

Deno.serve((zapytanie) => opinie(zapytanie, { klucz: Deno.env.get("GOOGLE_PLACES_KEY"), strona: Deno.env.get("ADRES_STRONY") }));
