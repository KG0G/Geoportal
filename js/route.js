/* Silnik tras pieszych geoportalu UJ.
 * Graf z data/graph.json (prawdziwa topologia OSM). Działa w przeglądarce i w Node (testy).
 * Współrzędne: [lon, lat]. Długości w metrach.
 */
(function (root) {
  'use strict';
  const R = 6371008.8, RAD = Math.PI / 180;
  const hav = (a, b) => {
    const dl = (b[1] - a[1]) * RAD, dn = (b[0] - a[0]) * RAD;
    const h = Math.sin(dl / 2) ** 2 + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(dn / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  };
  const bearing = (a, b) => {
    const y = Math.sin((b[0] - a[0]) * RAD) * Math.cos(b[1] * RAD);
    const x = Math.cos(a[1] * RAD) * Math.sin(b[1] * RAD) - Math.sin(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.cos((b[0] - a[0]) * RAD);
    return (Math.atan2(y, x) / RAD + 360) % 360;
  };
  // flagi krawędzi (zgodne ze scripts/build_osm.py)
  const F = { STEPS: 1, ROUGH: 2, PRIVATE: 4, NOWHEEL: 8, CAR: 16, LIT: 32, COVERED: 64, CROSSING: 128 };

  const PROFILE = {
    pieszo: {
      nazwa: 'Pieszo', speed: 1.3,
      cost(cls, fl) {
        let k = 1;
        if (fl & F.STEPS) k *= 1.25;          // schody wolniej, ale dozwolone
        if (fl & F.CAR) k *= 1.35;            // jezdnia bez chodnika
        if (cls === 7) k *= 1.5;              // ulica główna
        if (fl & F.PRIVATE) k *= 1.4;
        if (fl & F.ROUGH) k *= 1.1;
        return k;
      },
      time(len, cls, fl) { return len / ((fl & F.STEPS) ? 0.6 : 1.3); },
    },
    bez_schodow: {
      nazwa: 'Bez schodów (wózek, wózek dziecięcy, walizka)', speed: 1.0,
      cost(cls, fl) {
        if (fl & (F.STEPS | F.NOWHEEL)) return Infinity;
        let k = 1;
        if (fl & F.ROUGH) k *= 2.5;
        if (fl & F.CAR) k *= 1.5;
        if (cls === 7) k *= 1.6;
        if (fl & F.PRIVATE) k *= 1.4;
        return k;
      },
      time(len) { return len / 1.0; },
      nodeBlocked(t) { return t && (t.kerb === 'raised' || t.wheelchair === 'no'); },
    },
    oswietlone: {
      nazwa: 'Po zmroku (preferuj oświetlone)', speed: 1.3,
      cost(cls, fl) {
        let k = (fl & F.LIT) ? 1 : 1.6;
        if (fl & F.STEPS) k *= 1.25;
        if (fl & F.CAR) k *= 1.35;
        if (fl & F.ROUGH) k *= 1.3;
        if (fl & F.PRIVATE) k *= 1.4;
        return k;
      },
      time(len, cls, fl) { return len / ((fl & F.STEPS) ? 0.6 : 1.3); },
    },
  };

  class Router {
    constructor(g) {
      this.g = g;
      const N = g.wezly.length, E = g.krawedzie.length;
      this.N = N;
      this.len = new Float64Array(E);
      const deg = new Int32Array(N + 1);
      g.krawedzie.forEach((e, i) => { this.len[i] = e[2] / 10; deg[e[0] + 1]++; deg[e[1] + 1]++; });
      for (let i = 0; i < N; i++) deg[i + 1] += deg[i];
      this.off = deg; this.adj = new Int32Array(deg[N] || 0);
      const fill = deg.slice();
      g.krawedzie.forEach((e, i) => { this.adj[fill[e[0]]++] = i; this.adj[fill[e[1]]++] = i; });
      // rozmiary składowych, żeby nie przyciągać do odciętych kawałków
      const cs = {}; g.skladowa.forEach(c => { cs[c] = (cs[c] || 0) + 1; });
      this.compSize = cs;
      this.nodeTags = {}; for (const k in (g.tagi_wezlow || {})) this.nodeTags[+k] = g.tagi_wezlow[k];
      // siatka do szybkiego szukania najbliższej krawędzi (~30 m)
      this.cell = 0.0004;
      this.grid = new Map();
      g.krawedzie.forEach((e, i) => {
        const a = g.wezly[e[0]], b = g.wezly[e[1]];
        const x0 = Math.floor(Math.min(a[0], b[0]) / this.cell), x1 = Math.floor(Math.max(a[0], b[0]) / this.cell);
        const y0 = Math.floor(Math.min(a[1], b[1]) / this.cell), y1 = Math.floor(Math.max(a[1], b[1]) / this.cell);
        for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
          const k = x + ':' + y; let l = this.grid.get(k); if (!l) this.grid.set(k, l = []); l.push(i);
        }
      });
    }

    // rzut punktu na odcinek (lokalnie płasko, dokładne na krótkich odcinkach)
    static project(p, a, b) {
      const kx = Math.cos(p[1] * RAD);
      const ax = (a[0] - p[0]) * kx, ay = a[1] - p[1], bx = (b[0] - p[0]) * kx, by = b[1] - p[1];
      const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
      let t = L2 ? -(ax * dx + ay * dy) / L2 : 0; t = Math.max(0, Math.min(1, t));
      return { t, pt: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] };
    }

    usable(i, prof) {
      const e = this.g.krawedzie[i];
      if (!isFinite(prof.cost(e[3], e[5]))) return false;
      if (prof.nodeBlocked && (prof.nodeBlocked(this.nodeTags[e[0]]) || prof.nodeBlocked(this.nodeTags[e[1]]))) return false;
      return true;
    }

    /* Najbliższy punkt sieci dostępnej w danym profilu. Pomija małe odcięte fragmenty (< minComp węzłów). */
    snap(p, profName = 'pieszo', { maxDist = 400, minComp = 25 } = {}) {
      const prof = PROFILE[profName];
      const cx = Math.floor(p[0] / this.cell), cy = Math.floor(p[1] / this.cell);
      let best = null;
      for (let r = 0; r <= 12; r++) {
        for (let x = cx - r; x <= cx + r; x++) for (let y = cy - r; y <= cy + r; y++) {
          if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) !== r) continue;
          const l = this.grid.get(x + ':' + y); if (!l) continue;
          for (const i of l) {
            const e = this.g.krawedzie[i];
            if (this.compSize[this.g.skladowa[e[0]]] < minComp || !this.usable(i, prof)) continue;
            const pr = Router.project(p, this.g.wezly[e[0]], this.g.wezly[e[1]]);
            const d = hav(p, pr.pt);
            if (!best || d < best.d) best = { edge: i, t: pr.t, pt: pr.pt, d };
          }
        }
        // komórka ma ~30-44 m: po znalezieniu kandydata sprawdzamy jeszcze jeden pierścień
        if (best && best.d < (r) * 28) break;
      }
      return best && best.d <= maxDist ? best : null;
    }

    /* A* z punktami wirtualnymi na krawędziach. Zwraca trasę z geometrią i wskazówkami. */
    route(from, to, profName = 'pieszo', opts = {}) {
      const r = this.route1(from, to, profName, opts);
      // Punkt przyciągnięty do małego odciętego fragmentu sieci (np. dziedziniec): ponów, przyciągając tylko do głównej sieci.
      if (r.error === 'brak' && !opts.minComp) {
        const big = this.compSize[this.g.glowna];
        const r2 = this.route1(from, to, profName, Object.assign({}, opts, { minComp: Math.max(25, Math.floor(big * 0.5)) }));
        if (!r2.error) return r2;
      }
      return r;
    }

    route1(from, to, profName, opts) {
      const prof = PROFILE[profName];
      const s = from.edge !== undefined ? from : this.snap(from, profName, opts);
      const t = to.edge !== undefined ? to : this.snap(to, profName, opts);
      if (!s || !t) return { error: !s ? 'start' : 'cel' };
      const g = this.g, E = g.krawedzie, W = g.wezly;
      const S = this.N, T = this.N + 1;           // węzły wirtualne
      const extra = new Map();                    // dodatkowe łuki z/do węzłów wirtualnych
      const addX = (u, v, edge, part, geom) => { if (!extra.has(u)) extra.set(u, []); extra.get(u).push({ v, edge, part, geom }); };
      const lenE = i => this.len[i];
      const se = E[s.edge], te = E[t.edge];
      addX(S, se[0], s.edge, s.t, [s.pt, W[se[0]]]);
      addX(S, se[1], s.edge, 1 - s.t, [s.pt, W[se[1]]]);
      addX(se[0], S, s.edge, s.t, null); addX(se[1], S, s.edge, 1 - s.t, null);
      addX(te[0], T, t.edge, t.t, [W[te[0]], t.pt]);
      addX(te[1], T, t.edge, 1 - t.t, [W[te[1]], t.pt]);
      if (s.edge === t.edge) addX(S, T, s.edge, Math.abs(s.t - t.t), [s.pt, t.pt]);

      const tgt = t.pt, maxSpeedK = 1;
      const h = u => hav(u === S ? s.pt : u === T ? t.pt : W[u], tgt) * maxSpeedK;
      const dist = new Map(), prev = new Map(), done = new Set();
      dist.set(S, 0);
      const heap = [[h(S), S]];
      const push = x => { heap.push(x); let i = heap.length - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
      const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
      const relax = (u, v, c, info) => { const nd = dist.get(u) + c; if (nd < (dist.has(v) ? dist.get(v) : Infinity)) { dist.set(v, nd); prev.set(v, { u, ...info }); push([nd + h(v), v]); } };
      let found = false;
      while (heap.length) {
        const [, u] = pop();
        if (done.has(u)) continue; done.add(u);
        if (u === T) { found = true; break; }
        if (u < this.N) {
          if (prof.nodeBlocked && u !== S && prof.nodeBlocked(this.nodeTags[u])) continue;
          for (let k = this.off[u]; k < this.off[u + 1]; k++) {
            const i = this.adj[k], e = E[i];
            if (i === s.edge || i === t.edge) { /* krawędzie z punktami wirtualnymi obsługują łuki extra, ale pełne przejście też jest dozwolone */ }
            const c = prof.cost(e[3], e[5]); if (!isFinite(c)) continue;
            const v = e[0] === u ? e[1] : e[0];
            relax(u, v, lenE(i) * c, { edge: i, part: 1 });
          }
        }
        for (const x of (extra.get(u) || [])) {
          const e = E[x.edge]; const c = prof.cost(e[3], e[5]); if (!isFinite(c)) continue;
          relax(u, x.v, lenE(x.edge) * x.part * c, { edge: x.edge, part: x.part, geom: x.geom });
        }
      }
      if (!found) return { error: 'brak' };
      // odtworzenie
      const legs = [];
      for (let v = T; v !== S;) { const p = prev.get(v); legs.push({ ...p, v }); v = p.u; }
      legs.reverse();
      const coords = [s.pt];
      const segs = [];
      let total = 0, time = 0;
      for (const l of legs) {
        const e = E[l.edge];
        let geom = l.geom;
        if (!geom) geom = [l.u === S ? s.pt : W[l.u], l.v === T ? t.pt : W[l.v]];
        if (l.u === S && l.geom) geom = l.geom;
        const len = this.len[l.edge] * l.part;
        total += len; time += prof.time(len, e[3], e[5]);
        const last = coords[coords.length - 1];
        if (hav(last, geom[0]) > 0.05) coords.push(geom[0]);
        coords.push(geom[geom.length - 1]);
        segs.push({ a: geom[0], b: geom[geom.length - 1], len, cls: e[3], name: g.nazwy[e[4]], fl: e[5], way: e[6] });
      }
      return {
        coords: dedupe(coords), dist: total, time, profile: profName,
        start: { pt: s.pt, off: s.d }, end: { pt: t.pt, off: t.d },
        steps: instructions(segs, g.klasy), segs,
        steps_count: segs.filter(x => x.fl & F.STEPS).length,
      };
    }
  }

  function dedupe(c) { const o = []; for (const p of c) { const l = o[o.length - 1]; if (!l || hav(l, p) > 0.05) o.push(p); } return o; }

  const OPIS = ['chodnikiem', 'ścieżką', 'deptakiem', 'schodami', 'ulicą osiedlową', 'drogą wewnętrzną', 'ulicą', 'ulicą', 'drogą pieszo-rowerową', 'korytarzem', 'przejściem dla pieszych', 'windą'];
  function turnText(delta) {
    const a = Math.abs(delta);
    if (a < 25) return 'Idź prosto';
    const side = delta > 0 ? 'w prawo' : 'w lewo';
    if (a < 55) return 'Skręć lekko ' + side;
    if (a < 130) return 'Skręć ' + side;
    return 'Zawróć ' + (delta > 0 ? 'przez prawo' : 'przez lewo');
  }
  /* Łączy odcinki w kroki: zmiana nazwy ulicy, rodzaju drogi albo wyraźny zakręt (> 40°) tworzy nowy krok. */
  function instructions(segs, klasy) {
    const steps = [];
    let cur = null;
    const label = s => s.name ? (s.cls === 3 ? 'schodami (' + s.name + ')' : (s.cls >= 4 && s.cls <= 7 ? 'ul. ' : '') + s.name) : OPIS[s.cls] || 'dalej';
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i]; if (s.len < 0.3) continue;
      const br = bearing(s.a, s.b);
      if (cur) {
        const d = ((br - cur.lastBr + 540) % 360) - 180;
        const same = label(s) === cur.label && Math.abs(d) < 40;
        if (same) { cur.dist += s.len; cur.lastBr = br; continue; }
        steps.push(cur);
        cur = { text: s.cls === 10 ? 'Przejdź przez przejście dla pieszych' : s.cls === 3 ? (Math.abs(d) < 25 ? 'Dalej ' : turnText(d) + ', dalej ') + label(s) : turnText(d) + ', ' + label(s), label: label(s), dist: s.len, at: s.a, lastBr: br, cls: s.cls };
      } else {
        cur = { text: 'Ruszaj: ' + label(s), label: label(s), dist: s.len, at: s.a, lastBr: br, cls: s.cls };
      }
    }
    if (cur) steps.push(cur);
    // scal bardzo krótkie kroki (< 8 m) z następnym, żeby nie mnożyć drobnych zakrętów
    const out = [];
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      if (s.dist < 8 && i + 1 < steps.length && s.cls !== 10 && s.cls !== 3) { steps[i + 1].dist += s.dist; continue; }
      out.push({ text: s.text, dist: s.dist, at: s.at, cls: s.cls });
    }
    out.push({ text: 'Jesteś na miejscu', dist: 0, at: segs.length ? segs[segs.length - 1].b : null, cls: -1 });
    return out;
  }

  root.UJRoute = { Router, PROFILE, F, hav, bearing };
  if (typeof module !== 'undefined') module.exports = root.UJRoute;
})(typeof globalThis !== 'undefined' ? globalThis : this);
