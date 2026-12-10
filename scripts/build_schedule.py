#!/usr/bin/env python3
"""Buduje departures.json: rozkład odjazdów z przystanków Kampusu 600-lecia UJ.

Źródło: oficjalne GTFS ZTP Kraków (https://gtfs.ztp.krakow.pl/).
Uruchamiane codziennie przez GitHub Actions. Bez zależności poza biblioteką standardową.
Użycie: python build_schedule.py [--src KATALOG_Z_ZIPAMI] [--out departures.json] [--days 3]
"""
import argparse, csv, io, json, sys, urllib.request, zipfile
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

FEEDS = {"T": "tramwaj", "A": "autobus"}
URL = "https://gtfs.ztp.krakow.pl/GTFS_KRK_{}.zip"
# obszar kampusu z otoczeniem (przystanki do ok. 600 m od budynków)
BBOX = (50.0200, 19.8930, 50.0345, 19.9165)
TZ = ZoneInfo("Europe/Warsaw")


def rows(z, name):
    try:
        f = z.open(name)
    except KeyError:
        return
    yield from csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig"))


def load_zip(letter, src):
    if src:
        return zipfile.ZipFile(f"{src}/GTFS_KRK_{letter}.zip")
    req = urllib.request.Request(URL.format(letter), headers={"User-Agent": "uj-campus-geoportal/1.0"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return zipfile.ZipFile(io.BytesIO(r.read()))


def active_services(z, dates):
    act = {d: set() for d in dates}
    wd = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
    for r in rows(z, "calendar.txt"):
        s, e = r["start_date"], r["end_date"]
        for d in dates:
            ds = d.strftime("%Y%m%d")
            if s <= ds <= e and r[wd[d.weekday()]] == "1":
                act[d].add(r["service_id"])
    for r in rows(z, "calendar_dates.txt"):
        for d in dates:
            if r["date"] == d.strftime("%Y%m%d"):
                (act[d].add if r["exception_type"] == "1" else act[d].discard)(r["service_id"])
    return act


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src")
    ap.add_argument("--out", default="departures.json")
    ap.add_argument("--days", type=int, default=3)
    a = ap.parse_args()

    today = datetime.now(TZ).date()
    # dzień wcześniej też, bo kursy po północy mają godziny > 24:00
    dates = [today + timedelta(days=i) for i in range(-1, a.days)]
    out = {"generated": datetime.now(TZ).isoformat(timespec="seconds"), "source": "ZTP Kraków GTFS",
           "stops": {}, "trips": [], "deps": {}}
    trip_idx = {}
    for L, mode in FEEDS.items():
        z = load_zip(L, a.src)
        stops = {}
        for r in rows(z, "stops.txt"):
            lat, lon = float(r["stop_lat"]), float(r["stop_lon"])
            if BBOX[0] <= lat <= BBOX[2] and BBOX[1] <= lon <= BBOX[3]:
                sid = f"{L}:{r['stop_id']}"
                stops[r["stop_id"]] = sid
                out["stops"][sid] = {"name": r["stop_name"], "code": r.get("stop_code", ""), "lat": round(lat, 6), "lon": round(lon, 6), "mode": mode}
        routes = {r["route_id"]: r.get("route_short_name") or r.get("route_long_name", "") for r in rows(z, "routes.txt")}
        trips = {r["trip_id"]: (r["service_id"], routes.get(r["route_id"], "?"), r.get("trip_headsign", "")) for r in rows(z, "trips.txt")}
        act = active_services(z, dates)
        n = 0
        for r in rows(z, "stop_times.txt"):
            sid = stops.get(r["stop_id"])
            if not sid:
                continue
            t = r.get("departure_time") or r.get("arrival_time")
            tr = trips.get(r["trip_id"])
            if not t or not tr:
                continue
            h, m, s = (int(x) for x in t.split(":"))
            secs = h * 3600 + m * 60 + s
            for d in dates:
                if tr[0] not in act[d]:
                    continue
                dt = datetime(d.year, d.month, d.day, tzinfo=TZ) + timedelta(seconds=secs)
                if dt.date() < today:
                    continue
                key = f"{L}:{r['trip_id']}"
                if key not in trip_idx:
                    trip_idx[key] = len(out["trips"])
                    out["trips"].append([key, tr[1], tr[2]])
                day = dt.date().isoformat()
                out["deps"].setdefault(day, []).append([sid, dt.hour * 3600 + dt.minute * 60 + dt.second, trip_idx[key], int(r.get("stop_sequence") or 0)])
                n += 1
        print(f"{L}: {len(stops)} przystanków, {n} odjazdów", file=sys.stderr)
    for v in out["deps"].values():
        v.sort(key=lambda x: (x[0], x[1]))
    if not out["stops"]:
        sys.exit("Nie znaleziono przystanków w obszarze kampusu: sprawdź BBOX lub format GTFS.")
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print(f"Zapisano {a.out}", file=sys.stderr)


if __name__ == "__main__":
    main()
