# Geoportal Kampusu 600-lecia UJ

Interaktywna mapa Kampusu 600-lecia Odnowienia Uniwersytetu Jagiellońskiego (Ruczaj, Kraków) dla studentów i gości.

## Co jest na mapie

- budynki UJ z prawdziwymi obrysami, wejścia, ścieżki, parkingi, stojaki rowerowe, jedzenie i usługi (dane OpenStreetMap),
- trasa piesza do wejścia wydziału z przystanku, z Twojej lokalizacji albo z punktu wskazanego na mapie (liczona w przeglądarce, bez serwera),
- rozkład odjazdów z przystanków przy kampusie (oficjalny GTFS ZTP Kraków, odświeżany codziennie przez GitHub Actions),
- opóźnienia na żywo (GTFS-Realtime ZTP Kraków przez Cloudflare Worker),
- bieżąca pogoda (Open-Meteo).

## Pliki

| Plik | Do czego |
|---|---|
| `index.html` | strona portalu |
| `data.js` | dane mapy z OpenStreetMap (stan na 10.12.2026) |
| `config.js` | ustawienia, m.in. adres Workera |
| `departures.json` | rozkład, generowany automatycznie (nie edytuj ręcznie) |
| `scripts/build_schedule.py` | buduje `departures.json` z GTFS ZTP |
| `.github/workflows/rozklad.yml` | codzienne odświeżanie rozkładu |
| `worker/` | Cloudflare Worker z opóźnieniami na żywo |

## Uruchomienie

1. **GitHub Pages**: Settings → Pages → Source: *Deploy from a branch*, gałąź `main`, folder `/ (root)`.
   Pages w repozytorium prywatnym wymaga płatnego planu GitHub. Na darmowym planie zmień repo na publiczne albo użyj Cloudflare Pages.
2. **Pierwszy rozkład**: Actions → *Odśwież rozkład odjazdów* → *Run workflow*. Potem odświeża się sam co noc.
3. **Worker z opóźnieniami** (opcjonalnie, darmowy plan Cloudflare wystarczy):
   ```bash
   cd worker
   npx wrangler login
   npx wrangler deploy
   ```
   Wpisz otrzymany adres (np. `https://uj-odjazdy.twoj-login.workers.dev`) w `config.js` jako `workerUrl`.
   W `wrangler.toml` możesz ustawić `ALLOW_ORIGIN` na adres swojej strony.

Bez Workera portal działa, tylko pokazuje rozkład bez opóźnień.

## Dane i licencje

- Mapa: © współtwórcy OpenStreetMap, licencja ODbL.
- Rozkład i dane na żywo: ZTP Kraków, https://gtfs.ztp.krakow.pl/
- Pogoda: Open-Meteo.com (CC BY 4.0).

Brak czegoś na mapie zwykle znaczy, że nie ma tego w OSM. Najlepiej poprawić to w OpenStreetMap i odświeżyć `data.js`.
