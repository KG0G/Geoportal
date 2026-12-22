#!/usr/bin/env python3
"""Pobiera dane OpenStreetMap dla Kampusu 600-lecia UJ i buduje warstwy GIS oraz graf tras pieszych.

Wynik (katalog data/):
  layers/*.geojson  warstwy tematyczne z pełnymi tagami OSM (do tabeli atrybutów i eksportu)
  graph.json        graf sieci pieszej z prawdziwą topologią OSM (wspólne węzły = skrzyżowania)
  meta.json         data pobrania, zasięg, liczności, raport spójności sieci

Tylko biblioteka standardowa. Uruchamiane przez GitHub Actions (.github/workflows/osm.yml).
Użycie: python scripts/build_osm.py [--input zrzut_overpass.json] [--out data]
"""
import argparse, json, math, os, sys, time, urllib.parse, urllib.request
from collections import defaultdict

# Zasięg: kampus z otoczeniem (przystanki, parkingi, dojścia od ulic)
BBOX = (50.0190, 19.8900, 50.0345, 19.9175)  # S, W, N, E
CAMPUS_WAY = 360810864  # amenity=university "Kampus 600-lecia Odnowienia UJ"
MIRRORS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
]
UA = "uj-campus-geoportal/2.0 (+https://github.com/KG0G/geoportal)"


def query():
    b = "{},{},{},{}".format(*BBOX)
    return f"""[out:json][timeout:180];
(
  way["highway"]({b});
  node["highway"]({b});
  node["barrier"]({b});
  way["barrier"]({b});
  way["building"]({b});
  relation["building"]({b});
  way["building:part"]({b});
  nwr["amenity"]({b});
  nwr["shop"]({b});
  node["entrance"]({b});
  node["door"]({b});
  nwr["public_transport"]({b});
  node["railway"="tram_stop"]({b});
  way["railway"]({b});
  nwr["leisure"]({b});
  nwr["landuse"]({b});
  nwr["natural"]({b});
  nwr["tourism"]({b});
  way({CAMPUS_WAY});
);
out body geom qt;"""


def fetch_overpass():
    data = urllib.parse.urlencode({"data": query()}).encode()
    for url in MIRRORS:
        try:
            req = urllib.request.Request(url, data=data, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=150) as r:
                j = json.load(r)
            if j.get("elements"):
                print(f"Pobrano {len(j['elements'])} obiektów z {url}", file=sys.stderr)
                return j
            print(f"Pusta odpowiedź z {url}: {j.get('remark', '')}", file=sys.stderr)
        except Exception as e:  # noqa: BLE001 - próbujemy kolejnego serwera
            print(f"Overpass {url} nie odpowiedział: {e}", file=sys.stderr)
    return None


def fetch_osm_api():
    """Zapas: główne API OSM (/map) w kafelkach, przeliczone do formatu Overpass (out geom)."""
    import xml.etree.ElementTree as ET
    S, W, N, E = BBOX
    nodes, ways, rels = {}, {}, {}
    steps = 3
    for i in range(steps):
        for k in range(steps):
            s = S + (N - S) * i / steps
            n = S + (N - S) * (i + 1) / steps
            w = W + (E - W) * k / steps
            e = W + (E - W) * (k + 1) / steps
            url = f"https://api.openstreetmap.org/api/0.6/map?bbox={w:.5f},{s:.5f},{e:.5f},{n:.5f}"
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=180) as r:
                root = ET.fromstring(r.read())
            for el in root:
                tags = {t.get("k"): t.get("v") for t in el.findall("tag")}
                oid = int(el.get("id", 0))
                if el.tag == "node":
                    nodes[oid] = {"type": "node", "id": oid, "lat": float(el.get("lat")), "lon": float(el.get("lon")), **({"tags": tags} if tags else {})}
                elif el.tag == "way":
                    ways[oid] = {"type": "way", "id": oid, "nodes": [int(nd.get("ref")) for nd in el.findall("nd")], "tags": tags}
                elif el.tag == "relation":
                    rels[oid] = {"type": "relation", "id": oid, "members": [{"type": m.get("type"), "ref": int(m.get("ref")), "role": m.get("role")} for m in el.findall("member")], "tags": tags}
            print(f"API OSM: kafelek {i},{k} gotowy", file=sys.stderr)
            time.sleep(1)
    for w in ways.values():
        w["geometry"] = [{"lat": nodes[n]["lat"], "lon": nodes[n]["lon"]} if n in nodes else None for n in w["nodes"]]
    for r in rels.values():
        for m in r["members"]:
            if m["type"] == "way" and m["ref"] in ways:
                m["geometry"] = [g for g in ways[m["ref"]]["geometry"] if g]
    keep_nodes = [n for n in nodes.values() if n.get("tags")]
    els = keep_nodes + list(ways.values()) + list(rels.values())
    print(f"Pobrano {len(els)} obiektów z API OSM", file=sys.stderr)
    return {"elements": els, "osm3s": {"timestamp_osm_base": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}}


def fetch():
    j = fetch_overpass()
    if j:
        return j
    print("Przechodzę na główne API OSM.", file=sys.stderr)
    return fetch_osm_api()


def hav(a, b):
    R = 6371008.8
    la1, lo1, la2, lo2 = map(math.radians, (a[1], a[0], b[1], b[0]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * R * math.asin(math.sqrt(h))


def r6(c):
    return [round(c[0], 7), round(c[1], 7)]


def in_poly(p, ring):
    x, y, c = p[0], p[1], False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            c = not c
        j = i
    return c


def centroid(ring):
    a = cx = cy = 0.0
    for i in range(len(ring) - 1):
        x0, y0 = ring[i]
        x1, y1 = ring[i + 1]
        f = x0 * y1 - x1 * y0
        a += f
        cx += (x0 + x1) * f
        cy += (y0 + y1) * f
    if abs(a) < 1e-15:
        xs = [p[0] for p in ring]
        ys = [p[1] for p in ring]
        return [sum(xs) / len(xs), sum(ys) / len(ys)]
    return [cx / (3 * a), cy / (3 * a)]


def area_m2(ring):
    if len(ring) < 4:
        return 0.0
    lat0 = math.radians(ring[0][1])
    k = 111320 * math.cos(lat0)
    pts = [(p[0] * k, p[1] * 110540) for p in ring]
    s = 0.0
    for i in range(len(pts) - 1):
        s += pts[i][0] * pts[i + 1][1] - pts[i + 1][0] * pts[i][1]
    return abs(s) / 2


def join_rings(segs):
    """Skleja fragmenty obrysu (drogi relacji multipolygon) w zamknięte pierścienie."""
    segs = [list(s) for s in segs if len(s) > 1]
    rings = []
    while segs:
        cur = segs.pop(0)
        changed = True
        while cur[0] != cur[-1] and changed:
            changed = False
            for i, s in enumerate(segs):
                if s[0] == cur[-1]:
                    cur += s[1:]
                elif s[-1] == cur[-1]:
                    cur += s[::-1][1:]
                elif s[-1] == cur[0]:
                    cur = s + cur[1:]
                elif s[0] == cur[0]:
                    cur = s[::-1] + cur[1:]
                else:
                    continue
                segs.pop(i)
                changed = True
                break
        if cur[0] == cur[-1] and len(cur) >= 4:
            rings.append(cur)
    return rings


# ---------- klasyfikacja ----------
FOOT_OK = {"footway", "path", "pedestrian", "steps", "living_street", "residential", "service", "unclassified",
           "tertiary", "tertiary_link", "secondary", "secondary_link", "primary", "primary_link", "track",
           "cycleway", "corridor", "crossing", "elevator", "bridleway", "road"}
NO = {"no", "private"}
# klasy krawędzi w grafie (indeks w KLASY)
KLASY = ["chodnik", "ścieżka", "deptak", "schody", "ulica osiedlowa", "droga wewnętrzna", "ulica", "ulica główna",
         "droga rowerowa", "korytarz", "przejście", "winda"]


def edge_class(t):
    h = t.get("highway")
    if h == "footway":
        return 10 if t.get("footway") == "crossing" else 0
    if h in ("path", "track", "bridleway"):
        return 1
    if h == "pedestrian":
        return 2
    if h == "steps":
        return 3
    if h == "living_street" or h == "residential":
        return 4
    if h == "service":
        return 5
    if h in ("unclassified", "tertiary", "tertiary_link", "road"):
        return 6
    if h in ("secondary", "secondary_link", "primary", "primary_link"):
        return 7
    if h == "cycleway":
        return 8
    if h == "corridor":
        return 9
    if h == "crossing":
        return 10
    if h == "elevator":
        return 11
    return 1


def foot_allowed(t):
    h = t.get("highway")
    if h not in FOOT_OK:
        return False
    if t.get("area") == "yes" and h not in ("pedestrian", "footway"):
        return False
    foot = t.get("foot")
    if foot in ("no", "use_sidepath"):
        return False
    if t.get("access") == "no" and foot not in ("yes", "designated", "permissive"):
        return False
    if h == "cycleway" and foot not in ("yes", "designated", "permissive"):
        return t.get("segregated") is not None  # wspólna ścieżka pieszo-rowerowa
    if t.get("indoor") == "yes" and h != "corridor":
        return False
    return True


# flagi krawędzi (bitowe)
F_STEPS, F_ROUGH, F_PRIVATE, F_NOWHEEL, F_CAR, F_LIT, F_COVERED, F_CROSSING = 1, 2, 4, 8, 16, 32, 64, 128
ROUGH = {"unpaved", "gravel", "fine_gravel", "dirt", "ground", "grass", "mud", "sand", "earth", "pebblestone", "woodchips"}


def edge_flags(t, cls):
    f = 0
    if t.get("highway") == "steps":
        f |= F_STEPS
    if t.get("surface") in ROUGH or t.get("highway") in ("track", "path") and t.get("surface") is None:
        f |= F_ROUGH
    if t.get("access") in NO and t.get("foot") not in ("yes", "designated", "permissive"):
        f |= F_PRIVATE
    if t.get("wheelchair") == "no" or t.get("highway") == "steps":
        f |= F_NOWHEEL
    if cls in (4, 5, 6, 7) and t.get("sidewalk") in (None, "no", "none"):
        f |= F_CAR
    if t.get("lit") == "yes":
        f |= F_LIT
    if t.get("covered") == "yes" or t.get("tunnel") in ("yes", "building_passage"):
        f |= F_COVERED
    if cls == 10:
        f |= F_CROSSING
    return f


def barrier_blocks(t):
    b = t.get("barrier")
    if not b:
        return False
    if t.get("foot") in ("yes", "designated", "permissive"):
        return False
    if t.get("access") == "no" or t.get("foot") == "no":
        return True
    return b in ("fence", "wall", "hedge", "turnstile_locked")


def kat_poi(t):
    a = t.get("amenity")
    if t.get("public_transport") == "platform" or t.get("highway") == "bus_stop" or t.get("railway") == "tram_stop":
        return "przystanki"
    if a in ("parking", "parking_entrance"):
        return "parkingi"
    if a in ("bicycle_parking", "bicycle_repair_station", "bicycle_rental"):
        return "rowery"
    if a in ("restaurant", "fast_food", "cafe", "food_court", "bar", "pub", "ice_cream", "vending_machine") or t.get("shop") in ("bakery", "convenience", "supermarket"):
        return "gastronomia"
    if a in ("library", "atm", "bank", "pharmacy", "doctors", "post_office", "post_box", "parcel_locker", "toilets",
             "drinking_water", "charging_station", "clinic", "dentist", "kindergarten", "place_of_worship", "printer",
             "copy_shop", "studio", "theatre", "community_centre", "university", "college", "research_institute"):
        return "uslugi"
    if t.get("shop"):
        return "uslugi"
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input")
    ap.add_argument("--out", default="data")
    a = ap.parse_args()
    raw = json.load(open(a.input)) if a.input else fetch()
    els = raw["elements"]
    os.makedirs(os.path.join(a.out, "layers"), exist_ok=True)
    if not a.input:
        with open(os.path.join(a.out, "osm_raw.json"), "w") as f:
            json.dump(raw, f, separators=(",", ":"))

    nodes = {}  # id -> [lon, lat]
    ntags = {}
    ways = {}
    rels = []
    for e in els:
        if e["type"] == "node":
            nodes[e["id"]] = [e["lon"], e["lat"]]
            if e.get("tags"):
                ntags[e["id"]] = e["tags"]
        elif e["type"] == "way" and e.get("geometry"):
            for nid, g in zip(e["nodes"], e["geometry"]):
                if g:
                    nodes.setdefault(nid, [g["lon"], g["lat"]])
            ways[e["id"]] = e
        elif e["type"] == "relation":
            rels.append(e)

    def way_coords(w):
        return [r6(nodes[n]) for n in w["nodes"] if n in nodes]

    def feat(geom, otype, oid, tags, **extra):
        p = {"osm": f"{otype}/{oid}", **extra, **{k: v for k, v in tags.items()}}
        return {"type": "Feature", "geometry": geom, "properties": p}

    # granica kampusu
    campus = None
    if CAMPUS_WAY in ways:
        campus = way_coords(ways[CAMPUS_WAY])
    if not campus:
        sys.exit("Brak obrysu kampusu (way %d)" % CAMPUS_WAY)

    def on_campus(pt, margin_ring=None):
        return in_poly(pt, campus)

    L = defaultdict(list)
    L["kampus"].append(feat({"type": "Polygon", "coordinates": [campus]}, "way", CAMPUS_WAY, ways[CAMPUS_WAY].get("tags", {})))

    # punkty z nazwami jednostek UJ (amenity=university jako węzły)
    uni_pts = [(r6(nodes[i]), t) for i, t in ntags.items() if t.get("amenity") in ("university", "college", "research_institute", "library") and i in nodes]

    # ---------- budynki ----------
    buildings = []  # (rings_outer, rings_inner, otype, oid, tags)
    used_ways = set()
    for r in rels:
        t = r.get("tags", {})
        if t.get("type") != "multipolygon":
            continue
        outer = [[r6([g["lon"], g["lat"]]) for g in m.get("geometry", []) if g] for m in r.get("members", []) if m["type"] == "way" and m.get("role") != "inner"]
        inner = [[r6([g["lon"], g["lat"]]) for g in m.get("geometry", []) if g] for m in r.get("members", []) if m["type"] == "way" and m.get("role") == "inner"]
        for m in r.get("members", []):
            if m["type"] == "way" and m["ref"] in ways and not ways[m["ref"]].get("tags", {}).get("building"):
                used_ways.add(m["ref"])
        oR, iR = join_rings(outer), join_rings(inner)
        if not oR:
            continue
        if t.get("building"):
            buildings.append((oR, iR, "relation", r["id"], t))
        elif t.get("landuse") or t.get("leisure") or t.get("natural") or t.get("amenity"):
            for ring in oR:
                cls = poly_class(t)
                if cls:
                    L[cls].append(feat({"type": "Polygon", "coordinates": [ring] + [ir for ir in iR if in_poly(ir[0], ring)]}, "relation", r["id"], t))
    for wid, w in ways.items():
        t = w.get("tags", {})
        c = way_coords(w)
        if len(c) < 4 or c[0] != c[-1]:
            continue
        if t.get("building") and wid not in used_ways:
            buildings.append(([c], [], "way", wid, t))
        elif t.get("building:part"):
            continue
        elif wid != CAMPUS_WAY and not t.get("highway"):
            cls = poly_class(t)
            if cls:
                L[cls].append(feat({"type": "Polygon", "coordinates": [c]}, "way", wid, t))

    bld_index = []
    for oR, iR, otype, oid, t in buildings:
        main = max(oR, key=area_m2)
        cen = centroid(main)
        uj = on_campus(cen) and t.get("building") not in ("roof", "shed", "garage", "garages", "kiosk", "service") or "Jagiello" in (t.get("operator", "") + t.get("name", ""))
        names = [pt[1].get("name") for pt in uni_pts if any(in_poly(pt[0], ring) for ring in oR) and pt[1].get("name")]
        props = {"uj": bool(uj), "pow_m2": round(sum(area_m2(r) for r in oR) - sum(area_m2(r) for r in iR)),
                 "jednostki": "; ".join(dict.fromkeys(n for n in names if n != t.get("name")))}
        if t.get("name"):
            props["nazwa"] = t["name"]
        elif names:
            props["nazwa"] = names[0]
        geom = {"type": "Polygon", "coordinates": [main] + [ir for ir in iR if in_poly(ir[0], main)]} if len(oR) == 1 else \
               {"type": "MultiPolygon", "coordinates": [[ring] + [ir for ir in iR if in_poly(ir[0], ring)] for ring in oR]}
        f = feat(geom, otype, oid, t, **props)
        L["budynki_uj" if uj else "budynki"].append(f)
        bld_index.append((oR, f))

    # ---------- wejścia ----------
    for nid, t in ntags.items():
        if not (t.get("entrance") or t.get("door")) or nid not in nodes:
            continue
        p = r6(nodes[nid])
        bname, bosm = "", ""
        for oR, f in bld_index:
            for ring in oR:
                if p in ring or in_poly(p, ring):
                    bname, bosm = f["properties"].get("nazwa", ""), f["properties"]["osm"]
                    break
            if bosm:
                break
        if not bosm:  # wejście tuż przy obrysie (do 3 m)
            best = (3.0, None)
            for oR, f in bld_index:
                for ring in oR:
                    for q in ring:
                        d = hav(p, q)
                        if d < best[0]:
                            best = (d, f)
            if best[1]:
                bname, bosm = best[1]["properties"].get("nazwa", ""), best[1]["properties"]["osm"]
        L["wejscia"].append(feat({"type": "Point", "coordinates": p}, "node", nid, t, budynek=bname, budynek_osm=bosm))

    # ---------- punkty (POI, przystanki, parkingi) ----------
    for nid, t in ntags.items():
        k = kat_poi(t)
        if k and nid in nodes and not t.get("entrance"):
            L[k].append(feat({"type": "Point", "coordinates": r6(nodes[nid])}, "node", nid, t))
    for wid, w in ways.items():
        t = w.get("tags", {})
        k = kat_poi(t)
        if not k or t.get("highway") and k != "przystanki":
            continue
        c = way_coords(w)
        if len(c) >= 4 and c[0] == c[-1]:
            L[k].append(feat({"type": "Polygon", "coordinates": [c]}, "way", wid, t, pow_m2=round(area_m2(c))))
        elif c:
            L[k].append(feat({"type": "Point", "coordinates": c[len(c) // 2]}, "way", wid, t))

    # ---------- sieć dróg/ścieżek (warstwa) i tramwaj ----------
    for wid, w in ways.items():
        t = w.get("tags", {})
        c = way_coords(w)
        if len(c) < 2:
            continue
        if t.get("highway") and not (t.get("area") == "yes"):
            L["drogi"].append(feat({"type": "LineString", "coordinates": c}, "way", wid, t, klasa=KLASY[edge_class(t)], pieszo="tak" if foot_allowed(t) else "nie"))
        elif t.get("railway") in ("tram", "rail", "light_rail"):
            L["tramwaj"].append(feat({"type": "LineString", "coordinates": c}, "way", wid, t))
        elif t.get("barrier") and c[0] != c[-1]:
            L["bariery"].append(feat({"type": "LineString", "coordinates": c}, "way", wid, t))
    for nid, t in ntags.items():
        if t.get("barrier") and nid in nodes:
            L["bariery"].append(feat({"type": "Point", "coordinates": r6(nodes[nid])}, "node", nid, t))

    # ---------- graf pieszy ----------
    gidx, gnodes, edges, names = {}, [], [], {}
    blocked = {i for i, t in ntags.items() if barrier_blocks(t)}
    ent_nodes = {i for i, t in ntags.items() if t.get("entrance") or t.get("door")}

    def gi(nid):
        if nid not in gidx:
            gidx[nid] = len(gnodes)
            gnodes.append(r6(nodes[nid]))
        return gidx[nid]

    for wid, w in ways.items():
        t = w.get("tags", {})
        if not t.get("highway") or not foot_allowed(t):
            continue
        cls = edge_class(t)
        fl = edge_flags(t, cls)
        nm = t.get("name") or t.get("ref") or ""
        ni = names.setdefault(nm, len(names))
        ns = [n for n in w["nodes"] if n in nodes]
        for u, v in zip(ns, ns[1:]):
            if u in blocked or v in blocked or u == v:
                continue
            d = hav(nodes[u], nodes[v])
            # [a, b, długość w dm, klasa, nazwa, flagi, id drogi]
            edges.append([gi(u), gi(v), max(1, round(d * 10)), cls, ni, fl, wid])
    # spójność
    adj = defaultdict(list)
    for e in edges:
        adj[e[0]].append(e[1])
        adj[e[1]].append(e[0])
    comp = [-1] * len(gnodes)
    sizes = []
    for s in range(len(gnodes)):
        if comp[s] >= 0:
            continue
        st, comp[s], n = [s], len(sizes), 0
        while st:
            u = st.pop()
            n += 1
            for v in adj[u]:
                if comp[v] < 0:
                    comp[v] = len(sizes)
                    st.append(v)
        sizes.append(n)
    main_c = max(range(len(sizes)), key=lambda i: sizes[i]) if sizes else -1
    tags_of_node = {gidx[i]: t for i, t in ntags.items() if i in gidx and (t.get("highway") in ("crossing", "traffic_signals", "elevator") or t.get("barrier") or t.get("entrance") or t.get("kerb") or t.get("crossing"))}
    graph = {
        "klasy": KLASY,
        "nazwy": [k for k, _ in sorted(names.items(), key=lambda kv: kv[1])],
        "wezly": gnodes,
        "krawedzie": edges,
        "skladowa": comp,
        "glowna": main_c,
        "tagi_wezlow": {str(k): v for k, v in tags_of_node.items()},
        "wejscia_w_sieci": [gidx[i] for i in ent_nodes if i in gidx],
    }
    with open(os.path.join(a.out, "graph.json"), "w", encoding="utf-8") as f:
        json.dump(graph, f, ensure_ascii=False, separators=(",", ":"))

    # ---------- zapis warstw ----------
    counts = {}
    for k, fs in L.items():
        counts[k] = len(fs)
        with open(os.path.join(a.out, "layers", f"{k}.geojson"), "w", encoding="utf-8") as f:
            json.dump({"type": "FeatureCollection", "name": k, "features": fs}, f, ensure_ascii=False, separators=(",", ":"))
    small = sorted(sizes, reverse=True)
    meta = {
        "pobrano": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "osm_base": raw.get("osm3s", {}).get("timestamp_osm_base", ""),
        "bbox": BBOX,
        "warstwy": counts,
        "graf": {"wezly": len(gnodes), "krawedzie": len(edges), "skladowe": len(sizes), "najwieksze": small[:10]},
    }
    with open(os.path.join(a.out, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=1)
    print(json.dumps(meta, ensure_ascii=False), file=sys.stderr)


def poly_class(t):
    lu, le, na, am = t.get("landuse"), t.get("leisure"), t.get("natural"), t.get("amenity")
    if na == "water" or t.get("water") or lu in ("reservoir", "basin"):
        return "woda"
    if lu in ("grass", "meadow", "forest", "village_green", "recreation_ground", "allotments", "orchard", "flowerbed") or \
       le in ("park", "garden", "pitch", "playground", "sports_centre", "dog_park") or na in ("wood", "scrub", "grassland", "heath", "wetland"):
        return "zielen"
    if am in ("parking",):
        return None
    if lu in ("construction",):
        return "budowy"
    return None


if __name__ == "__main__":
    main()
