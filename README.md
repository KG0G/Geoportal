# Geoportal Kampusu 600-lecia UJ

Mapa GIS Kampusu 600-lecia Odnowienia Uniwersytetu Jagiellońskiego (Ruczaj, Kraków) dla studentów i gości.
Strona: https://kg0g.github.io/geoportal/

## Co potrafi

- **Podkłady**: OpenStreetMap, jasny (CARTO), ortofotomapa i mapa topograficzna GUGiK, zdjęcia satelitarne Esri, plan wektorowy bez podkładu.
- **Warstwy tematyczne** z danych OpenStreetMap: budynki UJ, wejścia, przystanki, parkingi, rowery, jedzenie i sklepy, usługi, ulice i ścieżki, zieleń, bariery, sieć piesza. Każda warstwa ma przełącznik, przezroczystość, legendę, przybliżenie do zasięgu i tabelę atrybutów.
- **Dane urzędowe** (WMS GUGiK, KIEG): działki ewidencyjne i budynki z ewidencji, z informacją o działce po kliknięciu.
- **Identyfikacja**: kliknięcie obiektu pokazuje wszystkie atrybuty OSM, powierzchnię lub długość geodezyjną i współrzędne.
- **Tabela atrybutów** z filtrowaniem, sortowaniem i eksportem do CSV oraz GeoJSON.
- **Pomiary** odległości i powierzchni (geodezyjne), zapis widoku do PNG, link do widoku i do trasy.
- **Współrzędne** kursora w WGS 84, WGS 84 (DMS), PUWG 1992 (EPSG:2180) i PUWG 2000 strefa 7 (EPSG:2178). Wyszukiwarka przyjmuje współrzędne.
- **Trasy piesze** liczone w przeglądarce na pełnej sieci ścieżek OSM (A*): do najlepszego wejścia budynku, profile „Pieszo”, „Bez schodów” i „Po zmroku”, wskazówki krok po kroku, przeciąganie punktów A i B, eksport GPX, link `?trasa=…`.
- **Odjazdy** z przystanków (GTFS ZTP Kraków, odświeżane co noc) i opcjonalnie opóźnienia na żywo przez Cloudflare Worker.
- **Pogoda** (Open-Meteo) i lokalizacja użytkownika.

## Pliki

| Plik | Do czego |
|---|---|
| `index.html`, `css/app.css`, `js/app.js` | aplikacja mapowa (OpenLayers) |
| `js/route.js` | silnik tras (A* na grafie OSM, działa też w Node) |
| `lib/` | OpenLayers 10.11 i proj4 2.23 (kopie lokalne, bez CDN) |
| `data/layers/*.geojson`, `data/graph.json`, `data/meta.json` | dane z OSM, generowane automatycznie |
| `scripts/build_osm.py` | pobiera OSM (Overpass, zapasowo API OSM) i buduje warstwy oraz graf tras |
| `.github/workflows/osm.yml` | cotygodniowe odświeżanie danych OSM (można też uruchomić ręcznie) |
| `departures.json`, `scripts/build_schedule.py`, `.github/workflows/rozklad.yml` | rozkład odjazdów, odświeżany co noc |
| `config.js` | ustawienia, m.in. adres Workera |
| `worker/` | Cloudflare Worker z opóźnieniami na żywo |

## Uruchomienie

1. **GitHub Pages**: Settings → Pages → *Deploy from a branch*, gałąź `main`, folder `/ (root)`.
2. **Dane mapy**: Actions → *Odśwież dane mapy (OpenStreetMap)* → *Run workflow*. Potem odświeżają się co poniedziałek.
3. **Rozkład**: Actions → *Odśwież rozkład odjazdów* → *Run workflow*. Potem odświeża się co noc.
4. **Worker z opóźnieniami** (opcjonalnie):
   ```bash
   cd worker
   npx wrangler login
   npx wrangler deploy
   ```
   Adres Workera wpisz w `config.js` jako `workerUrl`.

Lokalnie: `python3 -m http.server` w katalogu repo i http://localhost:8000.

## Dane i licencje

- Mapa i trasy: © współtwórcy OpenStreetMap, licencja ODbL.
- Ortofotomapa, mapa topograficzna, działki i budynki z ewidencji: GUGiK (geoportal.gov.pl).
- Rozkład i dane na żywo: ZTP Kraków, https://gtfs.ztp.krakow.pl/
- Pogoda: Open-Meteo.com (CC BY 4.0).

Jakość tras zależy od OSM. Brakujące wejście albo ścieżkę najlepiej dodać w OpenStreetMap: po najbliższym odświeżeniu danych pojawi się na mapie i w trasach.
