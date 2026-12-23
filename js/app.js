/* Geoportal Kampusu 600-lecia UJ – aplikacja mapowa (OpenLayers). */
(function () {
'use strict';
const CFG = Object.assign({ workerUrl: '', departures: 'departures.json', data: 'data/' }, window.UJ_CONFIG || {});
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l');
const store = { get(k, d) { try { const v = JSON.parse(localStorage.getItem('ujgis.' + k)); return v ?? d; } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem('ujgis.' + k, JSON.stringify(v)); } catch (e) {} } };
const fmtLen = m => m < 1000 ? Math.round(m) + ' m' : (m / 1000).toFixed(m < 10000 ? 2 : 1).replace('.', ',') + ' km';
const fmtArea = a => a < 10000 ? Math.round(a).toLocaleString('pl-PL') + ' m²' : (a / 10000).toFixed(2).replace('.', ',') + ' ha';
const fmtMin = s => { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min'; };
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const dur = reduceMotion ? 0 : 450;
const toast = (t, ms = 2600) => { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => el.hidden = true, ms); };
const hint = t => { const el = $('#hint'); el.textContent = t || ''; el.hidden = !t; };
const isDark = () => { const a = document.documentElement.dataset.theme; return a ? a === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches; };

/* ---------- Układy współrzędnych ---------- */
proj4.defs('EPSG:2180', '+proj=tmerc +lat_0=0 +lon_0=19 +k=0.9993 +x_0=500000 +y_0=-5300000 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs');
proj4.defs('EPSG:2178', '+proj=tmerc +lat_0=0 +lon_0=21 +k=0.999923 +x_0=7500000 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs');
ol.proj.proj4.register(proj4);
const p2180 = ol.proj.get('EPSG:2180');
p2180.setExtent([144907.16, 129171.69, 877196.67, 908358.53]);
const toLL = c => ol.proj.toLonLat(c), fromLL = ll => ol.proj.fromLonLat(ll);
const CRS = [
  { id: 'wgs', name: 'WGS 84', f: ll => `${ll[1].toFixed(6)}° N, ${ll[0].toFixed(6)}° E` },
  { id: 'dms', name: 'WGS 84 (DMS)', f: ll => `${dms(ll[1], 'N', 'S')}, ${dms(ll[0], 'E', 'W')}` },
  { id: '2180', name: 'PUWG 1992', f: ll => { const p = proj4('EPSG:4326', 'EPSG:2180', ll); return `x: ${p[1].toFixed(2)}  y: ${p[0].toFixed(2)}`; } },
  { id: '2178', name: 'PUWG 2000/7', f: ll => { const p = proj4('EPSG:4326', 'EPSG:2178', ll); return `x: ${p[1].toFixed(2)}  y: ${p[0].toFixed(2)}`; } },
];
function dms(v, pos, neg) { const s = v < 0 ? neg : pos; v = Math.abs(v); const d = Math.floor(v), m = Math.floor((v - d) * 60), sec = ((v - d) * 60 - m) * 60; return `${d}°${String(m).padStart(2, '0')}′${sec.toFixed(2).padStart(5, '0')}″${s}`; }
let crsI = Math.min(store.get('crs', 0), CRS.length - 1);

/* ---------- Mapa i podkłady ---------- */
const CAMPUS_CENTER = [19.9045, 50.0276];
const view = new ol.View({ center: fromLL(CAMPUS_CENTER), zoom: 16.4, minZoom: 12, maxZoom: 21, constrainResolution: false, enableRotation: true });
const basemapDefs = [
  { id: 'osm', name: 'OpenStreetMap', note: 'mapa ogólna', src: () => new ol.source.OSM({ crossOrigin: 'anonymous', maxZoom: 19 }) },
  { id: 'jasny', name: 'Jasny (CARTO)', note: 'spokojne tło', src: () => new ol.source.XYZ({ url: 'https://{a-d}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', crossOrigin: 'anonymous', maxZoom: 20, attributions: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> © <a href="https://carto.com/attributions">CARTO</a>' }) },
  { id: 'orto', name: 'Ortofotomapa', note: 'GUGiK', src: () => new ol.source.TileWMS({ url: 'https://mapy.geoportal.gov.pl/wss/service/PZGIK/ORTO/WMS/StandardResolution', params: { LAYERS: 'Raster', VERSION: '1.1.1', FORMAT: 'image/jpeg' }, projection: 'EPSG:2180', crossOrigin: 'anonymous', attributions: 'Ortofotomapa © <a href="https://www.geoportal.gov.pl">GUGiK</a>' }) },
  { id: 'sat', name: 'Satelita', note: 'Esri', src: () => new ol.source.XYZ({ url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', crossOrigin: 'anonymous', maxZoom: 19, attributions: 'Zdjęcia © Esri, Maxar, Earthstar Geographics' }) },
  { id: 'topo', name: 'Topograficzna', note: 'GUGiK', src: () => new ol.source.TileWMS({ url: 'https://mapy.geoportal.gov.pl/wss/service/img/guest/TOPO/MapServer/WMSServer', params: { LAYERS: 'Raster', VERSION: '1.1.1', FORMAT: 'image/png' }, projection: 'EPSG:2180', crossOrigin: 'anonymous', attributions: 'Mapa topograficzna © <a href="https://www.geoportal.gov.pl">GUGiK</a>' }) },
  { id: 'plan', name: 'Plan wektorowy', note: 'tylko dane OSM', src: null },
];
const baseLayer = new ol.layer.Tile({ zIndex: 0, preload: 1 });
const map = new ol.Map({
  target: 'map', view, layers: [baseLayer],
  controls: ol.control.defaults.defaults({ attributionOptions: { collapsible: true, collapsed: false }, rotateOptions: { tipLabel: 'Północ u góry' }, zoomOptions: { zoomInTipLabel: 'Przybliż', zoomOutTipLabel: 'Oddal' } }).extend([
    new ol.control.ScaleLine({ units: 'metric', bar: false }),
    new ol.control.FullScreen({ tipLabel: 'Pełny ekran', source: 'app' }),
    new (class extends ol.control.ZoomToExtent { handleZoomToExtent() { this.getMap().getView().fit(this.extent, { padding: innerWidth > 820 ? [30, 100, 30, 430] : [20, 74, 170, 14], duration: dur }); } })({ label: '⌂', tipLabel: 'Pokaż cały kampus', extent: ol.proj.transformExtent([19.8975, 50.0232, 19.9128, 50.0326], 'EPSG:4326', 'EPSG:3857') }),
    new ol.control.OverviewMap({ collapsed: true, tipLabel: 'Mapa poglądowa', layers: [new ol.layer.Tile({ source: new ol.source.OSM() })] }),
  ]),
});
let baseId = 'osm', baseFail = 0, baseOk = 0;
function setBase(id) {
  const d = basemapDefs.find(b => b.id === id) || basemapDefs[0];
  baseId = d.id; baseFail = 0; baseOk = 0;
  const src = d.src ? d.src() : null;
  baseLayer.setSource(src); baseLayer.setVisible(!!src);
  if (src) {
    src.on('tileloadend', () => baseOk++);
    src.on('tileloaderror', () => { baseFail++; if (baseFail === 6 && !baseOk) { toast(`Podkład „${d.name}” się nie ładuje. Przełączam na plan wektorowy.`, 4000); setBase('plan'); syncBaseUI(); } });
  }
  document.querySelector('.map').style.background = d.id === 'plan' ? (isDark() ? '#121c22' : '#e7ece8') : '';
  store.set('base2', baseId); applyThemeStyles(); permalink();
}

/* ---------- Style warstw ---------- */
const C = () => isDark()
  ? { green: '#1b2e25', water: '#1b3c4d', bld: '#25323a', bldTop: '#2e3d46', road: '#33434d', casing: '#0c1418', path: '#3c4d57', pathCase: '#0c1418', text: '#e8eef4', halo: '#121c22', campus: '#8fb2ff', constr: '#2d2a22', steps: '#9fb0bf' }
  : { green: '#cadcc1', water: '#a7cfe0', bld: '#bfc8c4', bldTop: '#d4dbd7', road: '#ffffff', casing: '#c9d1cd', path: '#ffffff', pathCase: '#d3dbd6', text: '#14284b', halo: '#ffffff', campus: '#2350a0', constr: '#e2ddd0', steps: '#55657c' };
/* Kolor budynku = wydział, jak w systemie oznakowania kampusu */
const FACULTY = [
  [/Biochemii/, '#0e9a97'], [/Matematyki/, '#2f6bd8'], [/Fizyki/, '#6a4bc4'], [/Chemii/, '#d6453d'],
  [/Biologii|Zoologii|Botaniki|Przyrodnicz/, '#2f9e5b'], [/Geolog/, '#a0662e'], [/Zarządzania|Komunikacji/, '#dd7a1f'],
  [/Innowacji|Biotechnologii/, '#c23d8a'],
];
const facultyColor = f => { const t = (f.get('nazwa') || '') + ' ' + (f.get('jednostki') || '') + ' ' + (f.get('name') || ''); for (const [re, c] of FACULTY) if (re.test(t)) return c; return '#5b6f8f'; };
const shade = (hex, k) => { const n = parseInt(hex.slice(1), 16); const ch = i => Math.max(0, Math.min(255, Math.round(((n >> i) & 255) * k))); return '#' + [16, 8, 0].map(i => ch(i).toString(16).padStart(2, '0')).join(''); };
/* „Wysokość” budynku: przesunięty w górę dach na ciemniejszej podstawie (efekt 2,5D) */
const lifted = (f, res, px) => { const g = f.getGeometry().clone(); g.translate(0, res * px); return g; };
const styleCache = new Map();
const cached = (k, f) => { let s = styleCache.get(k); if (!s) { s = f(); styleCache.set(k, s); } return s; };
function applyThemeStyles() { styleCache.clear(); Object.values(LAYERS).forEach(l => l.ol && l.ol.changed()); }
const txt = (text, o = {}) => new ol.style.Text({ text, font: `${o.w || 600} ${o.size || 12}px "Atkinson Hyperlegible Next", "Atkinson Hyperlegible", sans-serif`, fill: new ol.style.Fill({ color: o.color || C().text }), stroke: new ol.style.Stroke({ color: o.halo || C().halo, width: 3 }), overflow: !!o.overflow, placement: o.placement || 'point', offsetY: o.dy || 0, maxAngle: 0.6, textBaseline: o.base || 'middle', padding: [2, 2, 2, 2] });
const badge = (letter, color, r = 10, txtColor = '#fff') => cached('b' + letter + color + r, () => new ol.style.Style({
  image: new ol.style.Circle({ radius: r, fill: new ol.style.Fill({ color }), stroke: new ol.style.Stroke({ color: '#fff', width: 2 }) }),
  text: new ol.style.Text({ text: letter, font: `800 ${Math.round(r * 1.1)}px "Atkinson Hyperlegible Next", "Atkinson Hyperlegible", sans-serif`, fill: new ol.style.Fill({ color: txtColor }) }),
}));
const ptOrCentroid = new ol.style.Style({ geometry: f => { const g = f.getGeometry(); const t = g.getType(); return t === 'Polygon' ? g.getInteriorPoint() : t === 'MultiPolygon' ? g.getInteriorPoints().getPoint(0) : g; } });
const zoomOf = r => view.getZoomForResolution(r);

const ROADW = { 'ulica główna': 11, 'ulica': 8, 'ulica osiedlowa': 6, 'droga wewnętrzna': 4.5 };
function roadStyle(f, res) {
  const k = f.get('klasa'), z = zoomOf(res), c = C(), sc = Math.pow(2, z - 17);
  const name = f.get('name');
  if (ROADW[k]) {
    const w = Math.max(1.5, ROADW[k] * sc);
    const st = [new ol.style.Style({ zIndex: 1, stroke: new ol.style.Stroke({ color: c.casing, width: w + 2.5 }) }), new ol.style.Style({ zIndex: 2, stroke: new ol.style.Stroke({ color: c.road, width: w }) })];
    if (name && z >= 15.8) st.push(new ol.style.Style({ zIndex: 9, text: txt(name, { placement: 'line', size: z >= 18 ? 13 : 12, w: 700, color: isDark() ? '#b8c6d3' : '#55657c' }) }));
    return st;
  }
  if (z < 15.5) return null;
  const pw = Math.max(1.3, Math.min(4, 2.2 * sc));
  if (k === 'przejście') return cached('cross' + Math.round(z * 2), () => [new ol.style.Style({ zIndex: 4, stroke: new ol.style.Stroke({ color: isDark() ? '#d0dae3' : '#14284b', width: Math.max(3, 6 * sc), lineDash: [1.5, 2.5], lineCap: 'butt' }) })]);
  if (k === 'schody') return cached('steps' + Math.round(z * 2), () => [new ol.style.Style({ zIndex: 3, stroke: new ol.style.Stroke({ color: c.pathCase, width: pw + 3 }) }), new ol.style.Style({ zIndex: 3, stroke: new ol.style.Stroke({ color: c.steps, width: pw + 2, lineDash: [1.2, 2], lineCap: 'butt' }) })]);
  if (k === 'droga pieszo-rowerowa') return cached('cyc' + Math.round(z * 2), () => [new ol.style.Style({ zIndex: 3, stroke: new ol.style.Stroke({ color: c.pathCase, width: pw + 2 }) }), new ol.style.Style({ zIndex: 3, stroke: new ol.style.Stroke({ color: isDark() ? '#4f8f6a' : '#bfe0c9', width: pw }) })]);
  if (f.get('pieszo') === 'nie') return null;
  const unpaved = ['ground', 'dirt', 'grass', 'earth', 'mud', 'unpaved', 'compacted', 'fine_gravel', 'gravel'].includes(f.get('surface')) || f.get('highway') === 'path' && !f.get('surface');
  if (unpaved) return cached('trail' + Math.round(z * 2), () => [new ol.style.Style({ zIndex: 3, stroke: new ol.style.Stroke({ color: isDark() ? '#7a8b6c' : '#8fa47f', width: Math.max(1.2, pw * 0.7), lineDash: [4, 3] }) })]);
  return cached('path' + Math.round(z * 2), () => [new ol.style.Style({ zIndex: 3, stroke: new ol.style.Stroke({ color: c.pathCase, width: pw + 2 }) }), new ol.style.Style({ zIndex: 3, stroke: new ol.style.Stroke({ color: c.path, width: pw }) })]);
}
const polyFill = (fill, stroke, w = 1, dash) => new ol.style.Style({ fill: new ol.style.Fill({ color: fill }), stroke: stroke ? new ol.style.Stroke({ color: stroke, width: w, lineDash: dash }) : undefined });
function ujStyle(f, res) {
  const z = zoomOf(res), col = facultyColor(f), h = z >= 18 ? 5 : z >= 16.5 ? 3 : 0;
  const st = [cached('ujb' + col, () => polyFill(shade(col, 0.62), null))];
  st.push(h ? new ol.style.Style({ geometry: lifted(f, res, h), fill: new ol.style.Fill({ color: col }), stroke: new ol.style.Stroke({ color: shade(col, 1.25), width: 1 }) }) : cached('ujt' + col, () => polyFill(col, null)));
  const n = f.get('nazwa');
  if (n && z >= 15.8) st.push(new ol.style.Style({ geometry: (() => { const g = ptOrCentroid.getGeometry()(f).clone(); g.translate(0, res * h); return g; })(), text: txt(shorten(n, z), { size: z > 17.5 ? 14 : 12.5, w: 800, color: '#ffffff', halo: shade(col, 0.55), overflow: z > 18.3 }) }));
  return st;
}
function bldStyle(f, res) {
  const z = zoomOf(res), c = C();
  if (z < 17) return cached('bldflat', () => polyFill(c.bldTop, c.bld, 0.8));
  return [cached('bldbase', () => polyFill(c.bld, null)), new ol.style.Style({ geometry: lifted(f, res, z >= 18 ? 2.5 : 1.5), fill: new ol.style.Fill({ color: c.bldTop }), stroke: new ol.style.Stroke({ color: isDark() ? '#3a4a54' : '#e6ebe8', width: 0.8 }) })];
}
function shorten(n, z) {
  n = n.replace(/ Uniwersytetu Jagiellońskiego$/, '');
  if (z > 18.3) return n;
  return n.replace('Biblioteka Wydziału ', 'Bibl. W. ').replace('Wydział ', 'W. ').replace('Instytut ', 'Inst. ').replace('Biochemii, Biofizyki i Biotechnologii', 'Biochemii, Biofiz. i Biotech.').replace('Fizyki, Astronomii i Informatyki Stosowanej', 'FAIS').replace('Zarządzania i Komunikacji Społecznej', 'Zarządzania i KS').replace('Matematyki i Informatyki', 'Mat. i Inf.');
}
function entranceStyle(f, res) {
  const z = zoomOf(res); const inside = inCampus(f); if (z < (inside ? 17 : 18.6)) return null;
  const e = f.get('entrance') || (f.get('door') ? 'yes' : '');
  const main = e === 'main' && inside, svc = e === 'service' || e === 'emergency' || e === 'exit';
  const wh = f.get('wheelchair') === 'yes';
  const r = main ? 6 : svc ? 3.5 : 4.5;
  return cached('ent' + e + wh + Math.round(z), () => {
    const s = [new ol.style.Style({ zIndex: 20, image: new ol.style.RegularShape({ points: 4, radius: r * 1.3, angle: Math.PI / 4, fill: new ol.style.Fill({ color: main ? '#f2a900' : svc ? '#9aa6b4' : '#14284b' }), stroke: new ol.style.Stroke({ color: wh ? '#1f8a4c' : main ? '#14284b' : '#fff', width: wh ? 2.5 : 1.5 }) }) })];
    if (main && z >= 18.5) s.push(new ol.style.Style({ zIndex: 21, text: txt('wejście', { size: 11, dy: -13 }) }));
    return s;
  });
}
function stopStyle(f, res) {
  const z = zoomOf(res);
  const tram = f.get('tram') === 'yes' || f.get('railway') === 'tram_stop' || /tram/i.test(f.get('route_ref') || '') && !f.get('bus');
  const s = [badge(tram ? 'T' : 'A', tram ? '#c8177a' : '#2350a0', z >= 17 ? 12 : 8.5)];
  if (z >= 17.3 && f.get('name')) s.push(new ol.style.Style({ text: txt(f.get('name'), { size: 12.5, dy: 20, w: 800 }) }));
  return s;
}
function inCampus(f) { let v = f.get('_in'); if (v === undefined) { const k = LAYERS.kampus.src.getFeatures()[0]; v = k ? k.getGeometry().intersectsCoordinate(ol.extent.getCenter(f.getGeometry().getExtent())) : true; f.set('_in', v, true); } return v; }
function poiStyle(letter, color, zin = 16.5, zout = 17.8) {
  return (f, res) => {
    const z = zoomOf(res); if (z < (inCampus(f) ? zin : zout)) return null;
    const g = f.getGeometry().getType();
    const s = [];
    if (g === 'Polygon' || g === 'MultiPolygon') s.push(cached('pp' + color, () => polyFill(color + '22', color + 'aa', 1)));
    const b = badge(letter, color, z >= 18 ? 10 : 8);
    s.push(new ol.style.Style({ geometry: ptOrCentroid.getGeometry(), image: b.getImage(), text: b.getText() }));
    if (z >= 18.3 && f.get('name')) s.push(new ol.style.Style({ geometry: ptOrCentroid.getGeometry(), text: txt(f.get('name'), { size: 11, dy: 16 }) }));
    return s;
  };
}
function parkingStyle(f, res) {
  const z = zoomOf(res); if (z < 15.5) return null;
  const acc = f.get('access'), kind = f.get('parking');
  const priv = ['private', 'no', 'permit'].includes(acc), cust = acc === 'customers';
  const col = priv ? '#8a97a8' : cust ? '#5f8fe0' : '#3a6fd1';
  if (f.get('amenity') === 'parking_entrance') return z >= 18 ? [badge('↓', col, 7)] : null;
  const poly = f.getGeometry().getType() !== 'Point';
  const side = kind === 'street_side' || kind === 'lane';
  const big = (f.get('pow_m2') || 0) >= 600 || kind === 'multi-storey' || (kind === 'underground' && !priv);
  // ważność: duże i publiczne parkingi widać wcześniej, miejsca przy ulicy dopiero z bliska
  const minZ = big && !priv ? 15.5 : side ? 18.6 : priv ? 18.2 : 17;
  const s = [];
  if (poly) s.push(cached('pk' + col + side, () => polyFill(col + (side ? '1c' : '26'), col + (side ? '88' : ''), side ? 0.8 : 1.2)));
  if (z >= minZ) { const b = badge('P', col, z >= 17.5 && big ? 10 : 7.5); s.push(new ol.style.Style({ geometry: ptOrCentroid.getGeometry(), image: b.getImage(), text: b.getText() })); }
  return s;
}

/* ---------- Definicje warstw ---------- */
const GROUPS = [['kampus', 'Kampus UJ'], ['dojazd', 'Dojazd i odwiedzający'], ['tlo', 'Plan (dane OSM)'], ['urzedowe', 'Dane urzędowe (GUGiK)'], ['analizy', 'Analizy']];
const LAYERS = {
  zielen: { t: 'Zieleń', g: 'tlo', z: 1, on: true, sw: () => C().green, style: f => ['forest', 'wood'].includes(f.get('landuse') || f.get('natural')) ? cached('las', () => polyFill(isDark() ? '#1a3024' : '#b9d3ad', null)) : cached('zielen', () => polyFill(C().green, null)) },
  woda: { t: 'Woda', g: 'tlo', z: 2, on: true, sw: () => C().water, style: () => cached('woda', () => polyFill(C().water, null)) },
  budowy: { t: 'Place budowy', g: 'tlo', z: 2, on: true, sw: () => C().constr, style: () => cached('budowy', () => polyFill(C().constr, isDark() ? '#5a5442' : '#c9bfa6', 1, [4, 3])) },
  drogi: { t: 'Ulice i ścieżki', g: 'tlo', z: 4, on: true, sw: () => '#ffffff', kind: 'ln', style: roadStyle, legend: [['ulica, chodnik', '#ffffff'], ['ścieżka gruntowa', '#8fa47f'], ['schody', '#55657c'], ['rowerowa', '#bfe0c9']] },
  tramwaj: { t: 'Torowisko', g: 'tlo', z: 5, on: true, sw: () => '#5a6a72', kind: 'ln', style: () => cached('tram', () => [new ol.style.Style({ stroke: new ol.style.Stroke({ color: isDark() ? '#7e8f9c' : '#8a97a8', width: 3 }) }), new ol.style.Style({ stroke: new ol.style.Stroke({ color: isDark() ? '#121c22' : '#e7ece8', width: 1.2, lineDash: [5, 5] }) })]) },
  budynki: { t: 'Pozostałe budynki', g: 'tlo', z: 6, on: true, sw: () => C().bldTop, style: bldStyle },
  kampus: { t: 'Granica kampusu', g: 'kampus', z: 3, on: true, sw: () => C().campus, kind: 'ln', style: () => cached('camp', () => polyFill(isDark() ? 'rgba(143,178,255,.03)' : 'rgba(255,255,255,.18)', isDark() ? 'rgba(143,178,255,.55)' : 'rgba(35,80,160,.5)', 2.5)) },
  budynki_uj: { t: 'Budynki UJ', g: 'kampus', z: 8, on: true, sw: () => '#2f6bd8', style: ujStyle, label: 'nazwa', note: 'kolor = wydział' },
  wejscia: { t: 'Wejścia', g: 'kampus', z: 20, on: true, sw: () => '#f2a900', kind: 'pt', style: entranceStyle, note: 'od zoomu 17', legend: [['główne', '#f2a900'], ['zwykłe', '#14284b'], ['boczne, techniczne', '#9aa6b4'], ['bez barier', '#1f8a4c']] },
  przystanki: { t: 'Przystanki', g: 'dojazd', z: 30, on: true, sw: () => '#c8177a', kind: 'pt', style: stopStyle, legend: [['tramwaj', '#c8177a'], ['autobus', '#2350a0']] },
  parkingi: { t: 'Parkingi', g: 'dojazd', z: 15, on: true, sw: () => '#3a6fd1', kind: 'pt', style: parkingStyle, legend: [['publiczny', '#3a6fd1'], ['dla klientów', '#5f8fe0'], ['prywatny', '#8a97a8']] },
  rowery: { t: 'Rowery', g: 'dojazd', z: 16, on: true, sw: () => '#2f9e5b', kind: 'pt', style: poiStyle('R', '#2f9e5b', 17.6, 18.4) },
  gastronomia: { t: 'Jedzenie i sklepy', g: 'dojazd', z: 17, on: true, sw: () => '#dd7a1f', kind: 'pt', style: poiStyle('J', '#dd7a1f') },
  uslugi: { t: 'Usługi', g: 'dojazd', z: 17, on: true, sw: () => '#55657c', kind: 'pt', style: poiStyle('U', '#55657c', 17, 18) },
  bariery: { t: 'Bariery (płoty, bramy)', g: 'analizy', z: 7, on: false, sw: () => '#b91c1c', kind: 'ln', style: () => cached('bar', () => new ol.style.Style({ stroke: new ol.style.Stroke({ color: '#b91c1c', width: 1.5 }), image: new ol.style.RegularShape({ points: 4, radius: 4, angle: Math.PI / 4, fill: new ol.style.Fill({ color: '#b91c1c' }) }) })) },
  siec: { t: 'Sieć piesza (graf tras)', g: 'analizy', z: 9, on: false, sw: () => '#f2a900', kind: 'ln', graph: true, note: 'kolor = spójność' },
  dzialki: { t: 'Działki ewidencyjne', g: 'urzedowe', z: 10, on: false, sw: () => '#e11d48', kind: 'ln', wms: { url: 'https://integracja.gugik.gov.pl/cgi-bin/KrajowaIntegracjaEwidencjiGruntow', params: { LAYERS: 'dzialki,numery_dzialek', VERSION: '1.1.1', FORMAT: 'image/png', TRANSPARENT: true } }, note: 'KIEG, od zoomu 16' },
  budynki_egib: { t: 'Budynki z ewidencji', g: 'urzedowe', z: 10, on: false, sw: () => '#9333ea', kind: 'ln', wms: { url: 'https://integracja.gugik.gov.pl/cgi-bin/KrajowaIntegracjaEwidencjiGruntow', params: { LAYERS: 'budynki', VERSION: '1.1.1', FORMAT: 'image/png', TRANSPARENT: true } }, note: 'KIEG' },
};
const savedVis = store.get('vis', null);
for (const [id, L] of Object.entries(LAYERS)) {
  L.id = id; L.vis = savedVis && id in savedVis ? savedVis[id] : L.on; L.opacity = 1;
  if (L.wms) {
    L.ol = new ol.layer.Tile({ zIndex: 50 + L.z, visible: L.vis, minZoom: 15.5, source: new ol.source.TileWMS({ url: L.wms.url, params: L.wms.params, projection: 'EPSG:2180', crossOrigin: 'anonymous', attributions: 'Dane ewidencyjne © <a href="https://www.geoportal.gov.pl">GUGiK</a>' }) });
  } else {
    L.src = new ol.source.Vector();
    L.ol = new ol.layer.Vector({ source: L.src, style: L.style, zIndex: 10 + L.z, visible: L.vis, declutter: false, updateWhileInteracting: false });
  }
  L.ol.set('lid', id);
  map.addLayer(L.ol);
}
// etykiety budynków i ulic osobno, z odrzucaniem kolizji
const labelLayer = new ol.layer.Vector({ source: LAYERS.budynki_uj.src, zIndex: 90, declutter: true, style: (f, r) => ujStyle(f, r).slice(2) });
LAYERS.budynki_uj.ol.setStyle((f, r) => ujStyle(f, r).slice(0, 2));
map.addLayer(labelLayer);
const streetLbl = new ol.layer.Vector({ source: LAYERS.drogi.src, zIndex: 89, declutter: true, minZoom: 16, style: (f, r) => { const s = roadStyle(f, r); return s ? s.filter(x => x.getText()) : null; } });
LAYERS.drogi.ol.setStyle((f, r) => { const s = roadStyle(f, r); return s ? s.filter(x => !x.getText()) : null; });
map.addLayer(streetLbl);

/* Warstwy robocze: zaznaczenie, trasa, pomiary, lokalizacja */
const selSrc = new ol.source.Vector();
map.addLayer(new ol.layer.Vector({ source: selSrc, zIndex: 95, style: f => {
  const t = f.getGeometry().getType();
  if (t === 'Point') return new ol.style.Style({ image: new ol.style.Circle({ radius: 14, stroke: new ol.style.Stroke({ color: '#f2a900', width: 4 }), fill: new ol.style.Fill({ color: 'rgba(255,176,0,.15)' }) }) });
  return [new ol.style.Style({ stroke: new ol.style.Stroke({ color: '#fff', width: 7 }) }), new ol.style.Style({ stroke: new ol.style.Stroke({ color: '#f2a900', width: 4 }), fill: new ol.style.Fill({ color: 'rgba(255,176,0,.12)' }) })];
} }));
const routeSrc = new ol.source.Vector();
const routeLayer = new ol.layer.Vector({ source: routeSrc, zIndex: 96, updateWhileAnimating: true, updateWhileInteracting: true, style: f => {
  const k = f.get('k');
  if (k === 'line') return [new ol.style.Style({ stroke: new ol.style.Stroke({ color: '#14284b', width: 11, lineCap: 'round', lineJoin: 'round' }) }), new ol.style.Style({ stroke: new ol.style.Stroke({ color: '#f2a900', width: 6.5, lineCap: 'round', lineJoin: 'round' }) })];
  if (k === 'steps') return new ol.style.Style({ stroke: new ol.style.Stroke({ color: '#7a3d12', width: 4, lineDash: [2, 4] }) });
  if (k === 'off') return new ol.style.Style({ stroke: new ol.style.Stroke({ color: '#f2a900', width: 3, lineDash: [2, 6], lineCap: 'round' }) });
  if (k === 'step') return new ol.style.Style({ image: new ol.style.Circle({ radius: 9, fill: new ol.style.Fill({ color: '#f2a900' }), stroke: new ol.style.Stroke({ color: '#fff', width: 3 }) }) });
  if (k === 'A' || k === 'B') return new ol.style.Style({ zIndex: 100, image: new ol.style.Circle({ radius: 12, fill: new ol.style.Fill({ color: k === 'A' ? '#1f8a4c' : '#d23a2f' }), stroke: new ol.style.Stroke({ color: '#fff', width: 3 }) }), text: new ol.style.Text({ text: k, font: '800 13px "Atkinson Hyperlegible Next", "Atkinson Hyperlegible", sans-serif', fill: new ol.style.Fill({ color: '#fff' }) }) });
  if (k === 'ent') return new ol.style.Style({ image: new ol.style.RegularShape({ points: 4, radius: 9, angle: Math.PI / 4, fill: new ol.style.Fill({ color: '#dc2626' }), stroke: new ol.style.Stroke({ color: '#fff', width: 2.5 }) }) });
} });
map.addLayer(routeLayer);
const measSrc = new ol.source.Vector();
map.addLayer(new ol.layer.Vector({ source: measSrc, zIndex: 97, style: new ol.style.Style({ stroke: new ol.style.Stroke({ color: '#f2a900', width: 3, lineDash: [8, 5] }), fill: new ol.style.Fill({ color: 'rgba(242,169,0,.15)' }), image: new ol.style.Circle({ radius: 4, fill: new ol.style.Fill({ color: '#f2a900' }) }) }) }));
const geoSrc = new ol.source.Vector();
map.addLayer(new ol.layer.Vector({ source: geoSrc, zIndex: 98, style: f => f.get('k') === 'acc' ? new ol.style.Style({ fill: new ol.style.Fill({ color: 'rgba(37,99,235,.12)' }), stroke: new ol.style.Stroke({ color: 'rgba(37,99,235,.5)', width: 1 }) }) : new ol.style.Style({ image: new ol.style.Circle({ radius: 8, fill: new ol.style.Fill({ color: '#2563eb' }), stroke: new ol.style.Stroke({ color: '#fff', width: 3 }) }) }) }));

/* ---------- Wczytanie danych ---------- */
const fmtGeo = new ol.format.GeoJSON({ featureProjection: 'EPSG:3857' });
let META = null, router = null, GRAPH = null;
const ALL = [];   // indeks wyszukiwania
async function getJSON(u) { const r = await fetch(u, { cache: 'no-cache' }); if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); }
async function loadData() {
  try { META = await getJSON(CFG.data + 'meta.json'); } catch (e) { META = null; }
  const ids = Object.keys(LAYERS).filter(id => !LAYERS[id].wms && !LAYERS[id].graph);
  await Promise.all(ids.map(async id => {
    try {
      const j = await getJSON(CFG.data + 'layers/' + id + '.geojson');
      const fs = fmtGeo.readFeatures(j);
      fs.forEach(f => f.set('_lid', id));
      if (id === 'przystanki') dedupeStops(fs);
      LAYERS[id].src.addFeatures(fs);
    } catch (e) { LAYERS[id].missing = true; }
  }));
  buildIndex(); renderTree(); fillRouteSelects(); renderQuick();
  try {
    GRAPH = await getJSON(CFG.data + 'graph.json');
    router = new UJRoute.Router(GRAPH);
    if (LAYERS.siec.vis) drawGraph();
    if (pendingRoute) { const p = pendingRoute; pendingRoute = null; p(); }
  } catch (e) { toast('Nie udało się wczytać sieci tras.'); }
  renderInfo();
  applyHashSelection();
}
/* Przystanek bywa w OSM dwa razy: peron (platform) i punkt zatrzymania na torze/jezdni. Zostawiamy perony. */
function dedupeStops(fs) {
  const plat = fs.filter(f => f.get('public_transport') === 'platform' || f.get('highway') === 'bus_stop' || f.get('railway') === 'platform');
  for (let i = fs.length - 1; i >= 0; i--) {
    const f = fs[i]; if (plat.includes(f)) continue;
    const ll = anchorLL(f);
    if (plat.some(p => (p.get('name') || '') === (f.get('name') || '') && UJRoute.hav(ll, anchorLL(p)) < 80)) fs.splice(i, 1);
  }
}
function drawGraph() {
  if (LAYERS.siec.src) return;
  LAYERS.siec.src = new ol.source.Vector();
  const g = GRAPH, cs = {}; g.skladowa.forEach(c => cs[c] = (cs[c] || 0) + 1);
  const fs = g.krawedzie.map(e => {
    const f = new ol.Feature(new ol.geom.LineString([fromLL(g.wezly[e[0]]), fromLL(g.wezly[e[1]])]));
    f.setProperties({ klasa: g.klasy[e[3]], nazwa: g.nazwy[e[4]], dlugosc_m: e[2] / 10, glowna: g.skladowa[e[0]] === g.glowna, skladowa_wezly: cs[g.skladowa[e[0]]], schody: !!(e[5] & 1), oswietlenie: !!(e[5] & 32), osm: 'way/' + e[6], _lid: 'siec' });
    return f;
  });
  LAYERS.siec.src.addFeatures(fs);
  LAYERS.siec.ol.setSource(LAYERS.siec.src);
  LAYERS.siec.ol.setStyle(f => cached('g' + f.get('glowna') + f.get('schody'), () => new ol.style.Style({ stroke: new ol.style.Stroke({ color: !f.get('glowna') ? '#dc2626' : f.get('schody') ? '#7a3d12' : '#f2a900', width: f.get('glowna') ? 2 : 3.5 }) })));
}
LAYERS.siec.ol = new ol.layer.Vector({ zIndex: 19, visible: false }); LAYERS.siec.ol.set('lid', 'siec'); map.addLayer(LAYERS.siec.ol);

/* ---------- Nazwy, opisy i indeks wyszukiwania ---------- */
const KIND = {
  przystanki: 'Przystanek', parkingi: 'Parking', rowery: 'Rowery', gastronomia: 'Jedzenie', uslugi: 'Usługa', budynki_uj: 'Budynek UJ', budynki: 'Budynek', wejscia: 'Wejście', drogi: 'Ulica / ścieżka', kampus: 'Kampus', zielen: 'Zieleń', woda: 'Woda', tramwaj: 'Torowisko', bariery: 'Bariera', budowy: 'Plac budowy', siec: 'Odcinek sieci pieszej',
};
const AMEN = { restaurant: 'restauracja', fast_food: 'szybka gastronomia', cafe: 'kawiarnia', food_court: 'strefa gastronomiczna', bar: 'bar', pub: 'pub', ice_cream: 'lody', vending_machine: 'automat', library: 'biblioteka', atm: 'bankomat', bank: 'bank', pharmacy: 'apteka', doctors: 'przychodnia', clinic: 'przychodnia', dentist: 'dentysta', post_office: 'poczta', post_box: 'skrzynka pocztowa', parcel_locker: 'paczkomat', toilets: 'toaleta', drinking_water: 'woda pitna', charging_station: 'ładowarka EV', bicycle_parking: 'stojak rowerowy', bicycle_repair_station: 'stacja naprawy rowerów', bicycle_rental: 'wypożyczalnia rowerów', parking: 'parking', parking_entrance: 'wjazd na parking', kindergarten: 'przedszkole', place_of_worship: 'świątynia', university: 'jednostka uczelni', research_institute: 'instytut badawczy', theatre: 'teatr', community_centre: 'dom kultury', printer: 'drukarka', copy_shop: 'punkt ksero' };
const ENT = { main: 'Wejście główne', yes: 'Wejście', service: 'Wejście techniczne/boczne', emergency: 'Wyjście ewakuacyjne', exit: 'Wyjście', staircase: 'Wejście na klatkę', home: 'Wejście', secondary: 'Wejście boczne' };
function titleOf(f) {
  const lid = f.get('_lid'), p = f.getProperties();
  if (lid === 'budynki_uj') return ((p.jednostki || '').split(';').map(x => x.trim()).find(x => /^Wydział /.test(x) && x !== p.nazwa && /^Biblioteka/.test(p.nazwa || '')) || (p.nazwa || '').replace(/ Uniwersytetu Jagiellońskiego$/, '')) || (p['addr:street'] ? `Budynek UJ, ${p['addr:street']} ${p['addr:housenumber'] || ''}`.trim() : 'Budynek UJ');
  if (lid === 'wejscia') return (ENT[p.entrance] || 'Wejście') + (p.budynek ? ' – ' + p.budynek : '');
  if (lid === 'parkingi') return p.name || (p.access === 'private' ? 'Parking prywatny' : p.access === 'customers' ? 'Parking dla klientów' : 'Parking');
  if (lid === 'przystanki') return p.name || 'Przystanek';
  if (lid === 'siec') return p.nazwa || p.klasa;
  return p.name || p.nazwa || (p.amenity && AMEN[p.amenity] ? cap(AMEN[p.amenity]) : p.shop ? 'Sklep' : KIND[lid] || 'Obiekt');
}
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;
function subOf(f) {
  const lid = f.get('_lid'), p = f.getProperties();
  const bits = [];
  if (lid === 'budynki_uj') { if (p.jednostki) bits.push(p.jednostki); if (p['addr:street']) bits.push(`ul. ${p['addr:street']} ${p['addr:housenumber'] || ''}`); }
  else if (lid === 'przystanki') bits.push(isTram(f) ? 'tramwaj' : 'autobus');
  else if (lid === 'parkingi') { bits.push({ private: 'prywatny', customers: 'dla klientów', yes: 'publiczny', permissive: 'udostępniony' }[p.access] || 'dostęp: brak danych'); if (p.capacity) bits.push(p.capacity + ' miejsc'); if (p.fee) bits.push(p.fee === 'yes' ? 'płatny' : 'bezpłatny'); }
  else if (p.amenity && AMEN[p.amenity] && p.name) bits.push(AMEN[p.amenity]);
  if (p.opening_hours) bits.push(hours(p.opening_hours));
  return bits.join(', ');
}
const isTram = f => f.get('tram') === 'yes' || f.get('railway') === 'tram_stop' || (!f.get('bus') && /t$/i.test(f.get('ref') || ''));
const hours = s => String(s).replace(/Mo-Fr/g, 'pn–pt').replace(/Mo-Sa/g, 'pn–sob').replace(/Mo-Su/g, 'codziennie').replace(/\bSa\b/g, 'sob').replace(/\bSu\b/g, 'nd').replace(/\bPH\b/g, 'święta').replace(/\boff\b/g, 'zamknięte').replace(/;/g, ',');
function buildIndex() {
  ALL.length = 0;
  const seenStreet = new Set();
  for (const id of ['budynki_uj', 'przystanki', 'parkingi', 'gastronomia', 'uslugi', 'rowery', 'wejscia', 'budynki', 'drogi']) {
    const L = LAYERS[id]; if (!L.src) continue;
    for (const f of L.src.getFeatures()) {
      const p = f.getProperties();
      if (id === 'drogi') { const n = p.name; if (!n || seenStreet.has(n)) continue; seenStreet.add(n); }
      if (id === 'budynki' && !p.name && !p['addr:housenumber']) continue;
      if (id === 'wejscia' && !p.budynek && !p.name && !p.ref) continue;
      if (['gastronomia', 'uslugi', 'rowery'].includes(id) && !p.name && !p.amenity) continue;
      const title = titleOf(f);
      ALL.push({ f, id, title, sub: subOf(f), key: norm([title, p.jednostki, p.name, p.nazwa, p.amenity && AMEN[p.amenity], p['addr:street'], p['addr:housenumber'], p.ref, p.operator, p.short_name, p.alt_name, p.budynek].filter(Boolean).join(' ')) });
    }
  }
}

/* ---------- Szukaj ---------- */
const $q = $('#q'), $res = $('#results');
const QUICK = [['Budynki UJ', 'budynki_uj'], ['Przystanki', 'przystanki'], ['Parkingi', 'parkingi'], ['Jedzenie', 'gastronomia'], ['Biblioteki', 'q:biblioteka'], ['Bankomaty', 'q:bankomat'], ['Toalety', 'q:toaleta'], ['Rowery', 'rowery']];
function renderQuick() { $('#quick').innerHTML = QUICK.map(([n, v]) => `<button data-v="${esc(v)}">${esc(n)}</button>`).join(''); if (!$q.value) { const items = ALL.filter(x => x.id === 'budynki_uj' && x.f.get('nazwa')).sort((a, b) => a.title.localeCompare(b.title, 'pl')); renderResults(items, 'Wydziały i instytuty'); } }
$('#quick').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const v = b.dataset.v; if (v.startsWith('q:')) { $q.value = v.slice(2); search(); } else { $q.value = ''; listLayer(v); } });
function listLayer(id) {
  const items = ALL.filter(x => x.id === id).sort((a, b) => a.title.localeCompare(b.title, 'pl'));
  renderResults(items, LAYERS[id].t);
}
function swHtml(id, f) { const L = LAYERS[id]; const col = id === 'budynki_uj' && f ? facultyColor(f) : L.sw(); return `<i class="sw ${id === 'drogi' ? 'ln' : L.kind || ''}" style="background:${col}${id === 'drogi' ? ';box-shadow:inset 0 0 0 1.5px #c9d1cd' : ''}"></i>`; }
function renderResults(items, head) {
  $res.innerHTML = (head ? `<div class="h2">${esc(head)} (${items.length})</div>` : '') + (items.length ? items.slice(0, 80).map((x, i) => `<button class="res" data-i="${ALL.indexOf(x)}">${swHtml(x.id, x.f)}<span><b>${esc(x.title)}</b><small>${esc(x.sub && x.sub !== x.title && !x.sub.startsWith(x.title) ? x.sub.replace(x.title + '; ', '') : KIND[x.id])}</small></span></button>`).join('') : '<p class="muted">Nic nie znaleziono. Spróbuj innej nazwy, numeru budynku albo wpisz współrzędne, np. 50.0276, 19.9045.</p>');
}
function parseCoords(s) {
  const m = s.replace(/,(?=\d)/g, '.').match(/(-?\d+(?:\.\d+)?)[\s;,]+(-?\d+(?:\.\d+)?)/); if (!m) return null;
  let a = +m[1], b = +m[2];
  if (Math.abs(a) <= 90 && Math.abs(b) <= 180) { if (a < 30 && b > 40) [a, b] = [b, a]; return [b, a]; }
  // PUWG 1992: x (północ) i y (wschód) w metrach
  if (a > 100000 && b > 100000) { const [x, y] = a > b ? [a, b] : [b, a]; const ll = proj4('EPSG:2180', 'EPSG:4326', [y, x]); if (ll[1] > 48 && ll[1] < 55.5) return ll; }
  return null;
}
function search() {
  const s = $q.value.trim();
  if (!s) { renderQuick(); return; }
  const ll = parseCoords(s);
  if (ll) { $res.innerHTML = `<button class="res" data-ll="${ll[0]},${ll[1]}"><i class="sw pt" style="background:#ff8a00"></i><span><b>Przejdź do współrzędnych</b><small>${esc(CRS[0].f(ll))}</small></span></button>`; return; }
  const q = norm(s), words = q.split(/\s+/).filter(Boolean);
  const hit = ALL.map(x => { let sc = 0; for (const w of words) { const i = x.key.indexOf(w); if (i < 0) return null; sc += i === 0 ? 3 : x.key.includes(' ' + w) ? 2 : 1; } if (norm(x.title).startsWith(q)) sc += 5; sc += { budynki_uj: 3, przystanki: 2, parkingi: 1 }[x.id] || 0; return [sc, x]; }).filter(Boolean).sort((a, b) => b[0] - a[0]).map(x => x[1]);
  renderResults(hit);
}
$q.addEventListener('input', () => { if (currentTab !== 'szukaj') switchTab('szukaj'); search(); });
$q.addEventListener('keydown', e => { if (e.key === 'Enter') { const b = $res.querySelector('.res'); if (b) b.click(); } });
$res.addEventListener('click', e => {
  const b = e.target.closest('.res'); if (!b) return;
  if (b.dataset.ll) { const ll = b.dataset.ll.split(',').map(Number); goTo(ll, 18.5); showPoint(ll); return; }
  const x = ALL[+b.dataset.i]; if (x) selectFeature(x.f, true);
});
function goTo(ll, z) { view.animate({ center: fromLL(ll), zoom: z ?? Math.max(view.getZoom(), 18), duration: dur }); }
function fitFeature(f, maxZoom = 19) { const ext = f.getGeometry().getExtent(); view.fit(ol.extent.buffer(ext, 30), { maxZoom, duration: dur, padding: fitPad() }); }
const fitPad = () => innerWidth <= 820 ? [70, 30, Math.round(innerHeight * 0.48), 30] : [80, 60, 60, 60];

/* ---------- Drzewo warstw i podkłady ---------- */
function syncBaseUI() { $$('#basemaps input').forEach(i => i.checked = i.value === baseId); }
function renderBase() {
  $('#basemaps').innerHTML = basemapDefs.map(b => `<label title="${esc(b.note)}"><input type="radio" name="base" value="${b.id}" ${b.id === baseId ? 'checked' : ''}><span class="thumb ${b.id}"></span>${esc(b.name)}<small>${esc(b.note)}</small></label>`).join('');
}
$('#basemaps').addEventListener('change', e => setBase(e.target.value));
const ICO = { table: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M9 4v16"/></svg>', zoom: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/></svg>', op: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 010 16z" class="fill"/></svg>' };
function renderTree() {
  const html = GROUPS.map(([g, gn]) => {
    const ls = Object.values(LAYERS).filter(L => L.g === g);
    return `<details class="grp" ${g === 'urzedowe' || g === 'analizy' ? '' : 'open'}><summary>${esc(gn)}</summary>${ls.map(L => {
      const n = L.src && !L.graph ? L.src.getFeatures().length : null;
      return `<div class="lay" data-id="${L.id}"><input type="checkbox" id="ly-${L.id}" ${L.vis ? 'checked' : ''} aria-label="${esc(L.t)}"><i class="sw ${L.kind || ''}" style="background:${L.sw()}"></i><label class="nm" for="ly-${L.id}">${esc(L.t)}${n !== null ? `<small>${n}</small>` : ''}${L.note ? `<small>· ${esc(L.note)}</small>` : ''}${L.missing ? '<small>· brak danych</small>' : ''}</label><span class="act">${L.src && !L.graph ? `<button data-a="table" title="Tabela atrybutów" aria-label="Tabela atrybutów: ${esc(L.t)}">${ICO.table}</button><button data-a="zoom" title="Przybliż do warstwy" aria-label="Przybliż do warstwy">${ICO.zoom}</button>` : ''}<button data-a="op" title="Przezroczystość" aria-label="Przezroczystość">${ICO.op}</button></span><input type="range" min="0" max="100" value="${Math.round(L.opacity * 100)}" aria-label="Przezroczystość: ${esc(L.t)}">${L.legend ? `<div class="legend">${L.legend.map(([a, c]) => `<span><i style="background:${c};border:1px solid #0002"></i>${esc(a)}</span>`).join('')}</div>` : ''}</div>`;
    }).join('')}</details>`;
  }).join('');
  $('#tree').innerHTML = html;
}
$('#tree').addEventListener('change', e => {
  const row = e.target.closest('.lay'); if (!row) return; const L = LAYERS[row.dataset.id];
  if (e.target.type === 'checkbox') { setVis(L.id, e.target.checked); }
});
$('#tree').addEventListener('input', e => { if (e.target.type !== 'range') return; const L = LAYERS[e.target.closest('.lay').dataset.id]; L.opacity = e.target.value / 100; L.ol.setOpacity(L.opacity); });
$('#tree').addEventListener('click', e => {
  const b = e.target.closest('button[data-a]'); if (!b) return; const row = b.closest('.lay'); const L = LAYERS[row.dataset.id];
  if (b.dataset.a === 'op') row.classList.toggle('op');
  if (b.dataset.a === 'zoom' && L.src && L.src.getFeatures().length) { setVis(L.id, true); view.fit(L.src.getExtent(), { padding: fitPad(), duration: dur, maxZoom: 19 }); }
  if (b.dataset.a === 'table') openTable(L.id);
});
function setVis(id, v) {
  const L = LAYERS[id]; L.vis = v; L.ol.setVisible(v);
  if (id === 'budynki_uj') labelLayer.setVisible(v);
  if (id === 'drogi') streetLbl.setVisible(v);
  if (id === 'siec' && v && GRAPH) drawGraph();
  const cb = $('#ly-' + id); if (cb) cb.checked = v;
  store.set('vis', Object.fromEntries(Object.values(LAYERS).map(l => [l.id, l.vis]))); permalink();
}

/* ---------- Tabela atrybutów ---------- */
let TBL = { id: null, rows: [], cols: [], sort: null, dir: 1 };
function openTable(id) {
  const L = LAYERS[id]; const fs = L.src.getFeatures();
  const freq = {};
  fs.forEach(f => Object.keys(f.getProperties()).forEach(k => { if (k !== 'geometry' && !k.startsWith('_')) freq[k] = (freq[k] || 0) + 1; }));
  const pref = ['nazwa', 'name', 'jednostki', 'amenity', 'entrance', 'budynek', 'access', 'capacity', 'fee', 'opening_hours', 'addr:street', 'addr:housenumber', 'building', 'building:levels', 'klasa', 'highway', 'surface', 'wheelchair', 'pow_m2', 'operator'];
  const cols = ['osm', ...pref.filter(k => freq[k]), ...Object.keys(freq).filter(k => !pref.includes(k) && k !== 'osm' && k !== 'uj' && k !== 'budynek_osm').sort((a, b) => freq[b] - freq[a])].slice(0, 16);
  TBL = { id, rows: fs, cols, sort: null, dir: 1 };
  $('#tblTitle').textContent = 'Tabela atrybutów: ' + L.t; $('#tblFilter').value = ''; $('#table').hidden = false; drawTable();
}
function tblRows() {
  const q = norm($('#tblFilter').value.trim());
  let r = TBL.rows.filter(f => !q || norm(TBL.cols.map(c => f.get(c)).join(' ')).includes(q));
  if (TBL.sort) r = r.slice().sort((a, b) => { const x = a.get(TBL.sort) ?? '', y = b.get(TBL.sort) ?? ''; return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'pl', { numeric: true })) * TBL.dir; });
  return r;
}
function drawTable() {
  const r = tblRows();
  $('#tblCount').textContent = `${r.length} z ${TBL.rows.length}`;
  $('#tbl').innerHTML = `<thead><tr>${TBL.cols.map(c => `<th data-c="${esc(c)}">${esc(c)}${TBL.sort === c ? (TBL.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}</tr></thead><tbody>${r.slice(0, 1000).map((f, i) => `<tr data-i="${TBL.rows.indexOf(f)}">${TBL.cols.map(c => `<td title="${esc(f.get(c))}">${esc(f.get(c))}</td>`).join('')}</tr>`).join('')}</tbody>`;
}
$('#tblFilter').addEventListener('input', drawTable);
$('#tbl').addEventListener('click', e => {
  const th = e.target.closest('th'); if (th) { const c = th.dataset.c; TBL.dir = TBL.sort === c ? -TBL.dir : 1; TBL.sort = c; drawTable(); return; }
  const tr = e.target.closest('tr[data-i]'); if (tr) { $$('#tbl tr.on').forEach(x => x.classList.remove('on')); tr.classList.add('on'); selectFeature(TBL.rows[+tr.dataset.i], true); }
});
$('#tblClose').addEventListener('click', () => $('#table').hidden = true);
function download(name, text, type) {
  const blob = new Blob([text], { type }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
$('#tblCsv').addEventListener('click', () => {
  const r = tblRows(); const q = v => { v = v ?? ''; v = String(v); return /[",;\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const lines = [[...TBL.cols, 'lon', 'lat'].join(';'), ...r.map(f => { const ll = toLL(ol.extent.getCenter(f.getGeometry().getExtent())); return [...TBL.cols.map(c => q(f.get(c))), ll[0].toFixed(7), ll[1].toFixed(7)].join(';'); })];
  download(`uj-${TBL.id}.csv`, '\ufeff' + lines.join('\n'), 'text/csv');
});
$('#tblGeo').addEventListener('click', () => { const r = tblRows(); download(`uj-${TBL.id}.geojson`, fmtGeo.writeFeatures(r.map(f => { const c = f.clone(); c.unset('_lid'); return c; }), { featureProjection: 'EPSG:3857', decimals: 7 }), 'application/geo+json'); });

/* ---------- Karta obiektu (identyfikacja) ---------- */
let selected = null;
const $card = $('#card');
function selectFeature(f, fit) {
  selected = f; selSrc.clear();
  const sf = new ol.Feature(f.getGeometry().clone()); selSrc.addFeature(sf);
  if (fit) fitFeature(f, f.getGeometry().getType() === 'Point' ? 19 : 18.8);
  showCard(f);
  if (innerWidth <= 820) $('#side').classList.remove('collapsed');
}
function geomInfo(f) {
  const g = f.getGeometry(), t = g.getType();
  if (t === 'Polygon' || t === 'MultiPolygon') return ['Powierzchnia (geodezyjna)', fmtArea(ol.sphere.getArea(g))];
  if (t === 'LineString' || t === 'MultiLineString') return ['Długość (geodezyjna)', fmtLen(ol.sphere.getLength(g))];
  return null;
}
function anchorLL(f) { const g = f.getGeometry(); const t = g.getType(); const c = t === 'Point' ? g.getCoordinates() : t === 'Polygon' ? g.getInteriorPoint().getCoordinates() : t === 'MultiPolygon' ? g.getInteriorPoints().getPoint(0).getCoordinates() : g.getClosestPoint(ol.extent.getCenter(g.getExtent())); return toLL(c.slice(0, 2)); }
function showCard(f) {
  const p = f.getProperties(), lid = p._lid, ll = anchorLL(f);
  const skip = new Set(['geometry', '_lid', 'osm', 'uj']);
  const rows = Object.entries(p).filter(([k, v]) => !skip.has(k) && k[0] !== '_' && v !== '' && v !== null && v !== undefined);
  const gi = geomInfo(f);
  const osm = p.osm ? `https://www.openstreetmap.org/${p.osm}` : null;
  const canRoute = ['budynki_uj', 'budynki', 'przystanki', 'parkingi', 'gastronomia', 'uslugi', 'rowery', 'wejscia'].includes(lid);
  const ents = lid === 'budynki_uj' || lid === 'budynki' ? entrancesOf(f) : [];
  const heroCol = lid === 'budynki_uj' ? facultyColor(f) : (LAYERS[lid] && LAYERS[lid].sw ? LAYERS[lid].sw() : 'var(--acc)');
  $card.innerHTML = `<div class="hero" style="background:${heroCol}"></div><button class="iconbtn close" aria-label="Zamknij"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
  <h3>${esc(titleOf(f))}</h3><div class="kind">${esc(KIND[lid] || '')}${subOf(f) ? ', ' + esc(subOf(f)) : ''}</div>
  ${lid === 'przystanki' ? '<div id="cardDeps"></div>' : ''}
  ${lid === 'budynki_uj' || lid === 'budynki' ? `<p class="muted">${ents.length ? `Wejścia w OSM: ${ents.length} (${ents.filter(e => e.get('entrance') === 'main').length} główne${ents.some(e => e.get('wheelchair') === 'yes') ? ', w tym bez barier' : ''}).` : 'Brak wejść opisanych w OSM: trasa prowadzi do najbliższego punktu przy budynku.'}</p>` : ''}
  <div class="btns">${canRoute ? `<button class="pri" data-c="to">Prowadź tutaj</button><button data-c="from">Start stąd</button>` : ''}<button data-c="table">W tabeli</button>${osm ? `<a href="${osm}" target="_blank" rel="noopener">OSM</a>` : ''}<a href="https://www.google.com/maps/dir/?api=1&destination=${ll[1].toFixed(6)},${ll[0].toFixed(6)}&travelmode=walking" target="_blank" rel="noopener">Google Maps</a></div>
  <details${lid === 'przystanki' || lid === 'budynki_uj' ? '' : ' open'}><summary>Atrybuty i współrzędne</summary><table class="attrs"><tbody>
  <tr><th>współrzędne</th><td class="coordline">${esc(CRS[0].f(ll))}<br>${esc(CRS[2].f(ll))} (PUWG 1992)</td></tr>
  ${gi ? `<tr><th>${esc(gi[0])}</th><td>${esc(gi[1])}</td></tr>` : ''}
  ${p.osm ? `<tr><th>osm</th><td>${esc(p.osm)}</td></tr>` : ''}
  ${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${/^https?:\/\//.test(String(v)) ? `<a href="${esc(v)}" target="_blank" rel="noopener">${esc(v)}</a>` : esc(v)}</td></tr>`).join('')}
  </tbody></table></details>`;
  $card.hidden = false;
  $card.querySelector('.close').onclick = closeCard;
  $card.querySelector('.btns').onclick = e => {
    const c = e.target.closest('button')?.dataset.c; if (!c) return;
    if (c === 'to') { setEnd({ f }); switchTab('trasa'); }
    if (c === 'from') { setStart({ f }); switchTab('trasa'); }
    if (c === 'table') { openTable(lid); const i = TBL.rows.indexOf(f); setTimeout(() => { const tr = $(`#tbl tr[data-i="${i}"]`); if (tr) { tr.classList.add('on'); tr.scrollIntoView({ block: 'center' }); } }, 50); }
  };
  if (lid === 'przystanki') showStopDeps(f);
}
function showPoint(ll) {
  selected = null; selSrc.clear(); selSrc.addFeature(new ol.Feature(new ol.geom.Point(fromLL(ll))));
  $card.innerHTML = `<button class="iconbtn close" aria-label="Zamknij"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button><div class="hero" style="background:var(--route)"></div><h3>Wskazany punkt</h3><div class="kind">Współrzędne w czterech układach</div>
  <details open><summary>Współrzędne</summary><table class="attrs"><tbody>${CRS.map(c => `<tr><th>${esc(c.name)}</th><td class="coordline">${esc(c.f(ll))}</td></tr>`).join('')}</tbody></table></details>
  <div class="btns"><button class="pri" data-c="to">Prowadź tutaj</button><button data-c="from">Start stąd</button><button data-c="copy">Kopiuj współrzędne</button>${LAYERS.dzialki.vis ? '<button data-c="dz">Działka (KIEG)</button>' : ''}</div><div id="gfi"></div>`;
  $card.hidden = false;
  $card.querySelector('.close').onclick = closeCard;
  $card.querySelector('.btns').onclick = async e => {
    const c = e.target.closest('button')?.dataset.c; if (!c) return;
    if (c === 'to') { setEnd({ ll }); switchTab('trasa'); }
    if (c === 'from') { setStart({ ll }); switchTab('trasa'); }
    if (c === 'copy') { try { await navigator.clipboard.writeText(`${ll[1].toFixed(6)}, ${ll[0].toFixed(6)}`); toast('Skopiowano.'); } catch (err) { toast('Nie udało się skopiować.'); } }
    if (c === 'dz') parcelInfo(ll);
  };
}
async function parcelInfo(ll) {
  const box = $('#gfi'); box.innerHTML = '<p class="muted">Pobieranie z KIEG…</p>';
  const src = LAYERS.dzialki.ol.getSource();
  const url = src.getFeatureInfoUrl(fromLL(ll), view.getResolution(), 'EPSG:3857', { INFO_FORMAT: 'text/html', QUERY_LAYERS: 'dzialki' });
  try { const r = await fetch(url); const t = await r.text(); const d = new DOMParser().parseFromString(t, 'text/html'); const cells = [...d.querySelectorAll('td,th')].map(x => x.textContent.trim()).filter(Boolean); box.innerHTML = cells.length ? `<table class="attrs"><tbody>${pairs(cells).map(([a, b]) => `<tr><th>${esc(a)}</th><td>${esc(b)}</td></tr>`).join('')}</tbody></table>` : `<p class="muted">Brak działki w tym miejscu.</p>`; }
  catch (e) { box.innerHTML = `<p class="muted">Serwis KIEG nie odpowiedział z tej strony. <a href="${esc(url)}" target="_blank" rel="noopener">Otwórz informację o działce</a>.</p>`; }
}
const pairs = a => { const o = []; for (let i = 0; i + 1 < a.length; i += 2) o.push([a[i], a[i + 1]]); return o; };
function closeCard() { $card.hidden = true; selSrc.clear(); selected = null; clearInterval(depTimer); }

/* ---------- Narzędzia mapy ---------- */
let tool = 'info', draw = null, pickFor = null;
const tips = [];
function setTool(t) {
  if (draw) { map.removeInteraction(draw); draw = null; }
  tool = t; pickFor = null; hint('');
  $$('#toolbar [data-tool]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tool === t));
  $('#map').classList.toggle('picking', t !== 'info');
  if (t === 'line' || t === 'area') startMeasure(t);
  if (t === 'route') { hint('Kliknij na mapie start (A), a potem cel (B).'); routeClicks = 0; switchTab('trasa'); }
}
$('#toolbar').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.tool) setTool(b.dataset.tool === tool && tool !== 'info' ? 'info' : b.dataset.tool);
  if (b.dataset.act === 'clear') { measSrc.clear(); tips.forEach(o => map.removeOverlay(o)); tips.length = 0; clearRoute(); if (tool !== 'info') setTool('info'); }
  if (b.dataset.act === 'png') exportPNG();
  if (b.dataset.act === 'link') { permalink(true); navigator.clipboard?.writeText(location.href).then(() => toast('Link do widoku skopiowany.'), () => toast(location.href, 5000)); }
});
function startMeasure(t) {
  draw = new ol.interaction.Draw({ source: measSrc, type: t === 'line' ? 'LineString' : 'Polygon', style: new ol.style.Style({ stroke: new ol.style.Stroke({ color: '#f2a900', width: 3, lineDash: [8, 5] }), fill: new ol.style.Fill({ color: 'rgba(242,169,0,.12)' }), image: new ol.style.Circle({ radius: 5, fill: new ol.style.Fill({ color: '#f2a900' }), stroke: new ol.style.Stroke({ color: '#fff', width: 2 }) }) }) });
  map.addInteraction(draw);
  hint(t === 'line' ? 'Klikaj kolejne punkty. Dwuklik kończy pomiar.' : 'Obrysuj obszar. Dwuklik zamyka wielokąt.');
  let tipEl, tip, lis;
  draw.on('drawstart', ev => {
    tipEl = document.createElement('div'); tipEl.className = 'measure-tip';
    tip = new ol.Overlay({ element: tipEl, offset: [0, -14], positioning: 'bottom-center', stopEvent: false }); map.addOverlay(tip); tips.push(tip);
    lis = ev.feature.getGeometry().on('change', e => {
      const g = e.target;
      if (g.getType() === 'Polygon') { const a = ol.sphere.getArea(g); const ring = new ol.geom.LineString(g.getLinearRing(0).getCoordinates()); tipEl.innerHTML = `${fmtArea(a)} · obwód ${fmtLen(ol.sphere.getLength(ring))}`; tip.setPosition(g.getInteriorPoint().getCoordinates()); }
      else { tipEl.textContent = fmtLen(ol.sphere.getLength(g)); tip.setPosition(g.getLastCoordinate()); }
    });
  });
  draw.on('drawend', () => { tipEl.className = 'measure-tip static'; ol.Observable.unByKey(lis); });
}
function exportPNG() {
  map.once('rendercomplete', () => {
    const size = map.getSize(); const out = document.createElement('canvas'); out.width = size[0] * devicePixelRatio; out.height = size[1] * devicePixelRatio;
    const ctx = out.getContext('2d'); ctx.fillStyle = isDark() ? '#0f1c23' : '#f4f3ec'; ctx.fillRect(0, 0, out.width, out.height);
    $$('#map .ol-layer canvas').forEach(c => { if (c.width > 0) { const o = c.parentNode.style.opacity || c.style.opacity; ctx.globalAlpha = o === '' ? 1 : +o; const tr = c.style.transform; const m = tr && tr.match(/^matrix\(([^(]*)\)$/); if (m) ctx.setTransform(...m[1].split(',').map(Number)); else ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(c, 0, 0); } });
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1;
    ctx.font = `${12 * devicePixelRatio}px "Atkinson Hyperlegible Next", "Atkinson Hyperlegible", sans-serif`; ctx.fillStyle = '#13242e'; ctx.fillText('Geoportal Kampusu 600-lecia UJ · © OpenStreetMap', 10 * devicePixelRatio, out.height - 10 * devicePixelRatio);
    try { out.toBlob(b => { if (!b) return toast('Nie udało się zapisać obrazu.'); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'kampus-uj-mapa.png'; a.click(); }); }
    catch (e) { toast('Ten podkład nie pozwala na zapis obrazu. Przełącz na OpenStreetMap lub plan wektorowy.', 4500); }
  });
  map.renderSync();
}

/* klik na mapie */
let routeClicks = 0;
map.on('singleclick', e => {
  const ll = toLL(e.coordinate);
  if (tool === 'line' || tool === 'area') return;
  if (pickFor) { const w = pickFor; pickFor = null; hint(''); $('#map').classList.remove('picking'); (w === 'A' ? setStart : setEnd)({ ll }); return; }
  if (tool === 'route') {
    if (routeClicks === 0) { setStart({ ll }); routeClicks = 1; hint('Teraz kliknij cel (B).'); }
    else { setEnd({ ll }); routeClicks = 0; hint(''); setTool('info'); }
    return;
  }
  const order = ['wejscia', 'przystanki', 'parkingi', 'gastronomia', 'uslugi', 'rowery', 'budynki_uj', 'budynki', 'bariery', 'siec', 'drogi', 'tramwaj', 'kampus', 'budowy', 'zielen', 'woda'];
  const hits = [];
  map.forEachFeatureAtPixel(e.pixel, (f, l) => { const id = l && l.get('lid'); if (id && LAYERS[id]) hits.push(f); }, { hitTolerance: 6 });
  hits.sort((a, b) => order.indexOf(a.get('_lid')) - order.indexOf(b.get('_lid')));
  const best = hits.find(f => f.get('_lid') !== 'kampus') || hits[0];
  if (best) selectFeature(best, false); else showPoint(ll);
});
map.on('pointermove', e => {
  if (e.dragging) return;
  $('#coords').textContent = CRS[crsI].f(toLL(e.coordinate));
  const hit = tool === 'info' && map.hasFeatureAtPixel(e.pixel, { hitTolerance: 6, layerFilter: l => { const id = l.get('lid'); return id && LAYERS[id] && !['zielen', 'woda', 'kampus', 'drogi', 'tramwaj', 'budowy'].includes(id); } });
  map.getTargetElement().style.cursor = hit ? 'pointer' : '';
});
$('#crsBtn').addEventListener('click', () => { crsI = (crsI + 1) % CRS.length; store.set('crs', crsI); $('#crsBtn').textContent = CRS[crsI].name; const c = view.getCenter(); $('#coords').textContent = CRS[crsI].f(toLL(c)); });
$('#crsBtn').textContent = CRS[crsI].name;
function updateScale() {
  const res = view.getResolution(), c = toLL(view.getCenter());
  const ground = res * Math.cos(c[1] * Math.PI / 180);
  const scale = ground * 96 / 0.0254;
  $('#scaleTxt').textContent = `1:${(Math.round(scale / 10) * 10 >= 10000 ? Math.round(scale / 100) * 100 : Math.round(scale / 10) * 10).toLocaleString('pl-PL')}`;
}
view.on('change:resolution', updateScale); view.on('change:center', updateScale);

/* ---------- Lokalizacja ---------- */
const geo = new ol.Geolocation({ projection: view.getProjection(), trackingOptions: { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 } });
let lastPos = null, geoWaiters = [];
geo.on('change:position', () => {
  const c = geo.getPosition(); if (!c) return; lastPos = toLL(c);
  geoSrc.clear(); const acc = geo.getAccuracyGeometry(); if (acc) { const f = new ol.Feature(acc); f.set('k', 'acc'); geoSrc.addFeature(f); } geoSrc.addFeature(new ol.Feature(new ol.geom.Point(c)));
  const w = geoWaiters; geoWaiters = []; w.forEach(fn => fn(lastPos));
});
geo.on('error', err => { const w = geoWaiters; geoWaiters = []; w.forEach(fn => fn(null, err)); });
function locate(cb) {
  if (!('geolocation' in navigator)) { cb(null, { message: 'brak obsługi' }); return; }
  if (lastPos && geo.getTracking()) { cb(lastPos); return; }
  geoWaiters.push(cb); geo.setTracking(true);
  setTimeout(() => { if (geoWaiters.includes(cb)) { geoWaiters = geoWaiters.filter(x => x !== cb); cb(null, { message: 'timeout' }); } }, 12000);
}
class LocateCtl extends ol.control.Control {
  constructor() { const b = document.createElement('button'); b.innerHTML = '◎'; b.title = 'Moja lokalizacja'; const el = document.createElement('div'); el.className = 'ol-locate ol-unselectable ol-control'; el.appendChild(b); super({ element: el }); b.addEventListener('click', () => locate((ll, err) => { if (!ll) return toast('Nie udało się ustalić lokalizacji' + (err && err.code === 1 ? ': brak zgody przeglądarki.' : '.'), 4000); goTo(ll, 18); })); }
}
map.addControl(new LocateCtl());

/* ---------- Trasy ---------- */
let A = null, B = null, profile = store.get('profile', 'pieszo'), pendingRoute = null, lastRoute = null;
const routeMarkers = { A: new ol.Feature(), B: new ol.Feature() };
routeMarkers.A.set('k', 'A'); routeMarkers.B.set('k', 'B');
const translate = new ol.interaction.Translate({ layers: [routeLayer], filter: f => f === routeMarkers.A || f === routeMarkers.B, hitTolerance: 6 });
translate.on('translateend', e => { e.features.forEach(f => { const ll = toLL(f.getGeometry().getCoordinates()); if (f === routeMarkers.A) setStart({ ll }, true); else setEnd({ ll }, true); }); });
map.addInteraction(translate);
function placeLabel(pt) { if (pt.f) return titleOf(pt.f); if (pt.label) return pt.label; return `Punkt ${pt.ll[1].toFixed(5)}, ${pt.ll[0].toFixed(5)}`; }
function setStart(pt, silent) { A = pt; $('#rtFrom').value = placeLabel(pt); computeRoute(!silent); }
function setEnd(pt, silent) { B = pt; $('#rtTo').value = placeLabel(pt); computeRoute(!silent); }
function clearRoute() { A = B = null; lastRoute = null; routeSrc.clear(); $('#rtFrom').value = ''; $('#rtTo').value = ''; $('#rtResult').innerHTML = '<p class="muted">Wybierz start i cel.</p>'; }
function entrancesOf(f) {
  const osm = f.get('osm'); const ents = LAYERS.wejscia.src.getFeatures().filter(e => e.get('budynek_osm') === osm);
  return ents;
}
/* Punkty docelowe dla obiektu: budynek -> jego wejścia wg profilu; obiekt powierzchniowy -> punkt wewnątrz */
function targetsFor(pt, prof) {
  if (pt.ll) return [{ ll: pt.ll, label: null }];
  const f = pt.f, lid = f.get('_lid');
  if (lid === 'budynki_uj' || lid === 'budynki') {
    let ents = entrancesOf(f);
    if (prof === 'bez_schodow') { const nb = ents.filter(e => e.get('wheelchair') === 'yes'); ents = nb.length ? nb : ents.filter(e => e.get('wheelchair') !== 'no'); }
    const rank = e => ({ main: 0, yes: 1, secondary: 1, home: 1, staircase: 2, service: 3, exit: 4, emergency: 5 }[e.get('entrance')] ?? 2);
    if (ents.length) {
      const best = Math.min(...ents.map(rank));
      // dopuszczamy wejścia o randze najlepszej i o jeden gorszej; wybieramy najkrótszą trasę
      return ents.filter(e => rank(e) <= Math.min(best + 1, 2) || rank(e) === best).map(e => ({ ll: toLL(e.getGeometry().getCoordinates()), label: ENT[e.get('entrance')] || 'Wejście', ent: e }));
    }
    // brak własnych wejść: wejścia budynku pod tym samym adresem (kompleks, np. Gronostajowa 7)
    const st = f.get('addr:street'), hn = f.get('addr:housenumber');
    if (st && hn) {
      const mates = Object.values({ a: LAYERS.budynki_uj, b: LAYERS.budynki }).flatMap(L => L.src.getFeatures()).filter(x => x !== f && x.get('addr:street') === st && x.get('addr:housenumber') === hn);
      const me = mates.flatMap(entrancesOf).filter(e => ['main', 'yes'].includes(e.get('entrance')) && (prof !== 'bez_schodow' || e.get('wheelchair') !== 'no'));
      if (me.length) return me.map(e => ({ ll: toLL(e.getGeometry().getCoordinates()), label: `${ENT[e.get('entrance')] || 'Wejście'} do kompleksu ${st} ${hn}`, ent: e }));
    }
    // brak wejść: punkty obrysu najbliższe sieci
    const ring = (f.getGeometry().getType() === 'Polygon' ? f.getGeometry() : f.getGeometry().getPolygon(0)).getLinearRing(0).getCoordinates();
    const step = Math.max(1, Math.floor(ring.length / 16));
    // wejście zwykle jest od strony ulicy z adresu: punkty obrysu bliżej tej ulicy dostają mniejszą karę
    const street = f.get('addr:street');
    const sl = street ? LAYERS.drogi.src.getFeatures().filter(d => d.get('name') === street) : [];
    return ring.filter((_, i) => i % step === 0).map(c => {
      let pen = 0;
      if (sl.length) { const dmin = Math.min(...sl.map(d => UJRoute.hav(toLL(c), toLL(d.getGeometry().getClosestPoint(c))))); pen = dmin * 0.6; }
      return { ll: toLL(c), label: 'Obrys budynku (brak wejść w OSM)', pen };
    });
  }
  return [{ ll: anchorLL(f), label: null }];
}
function computeRoute(fit = true) {
  routeSrc.clear();
  if (A) { routeMarkers.A.setGeometry(new ol.geom.Point(fromLL(A.ll || anchorLL(A.f)))); routeSrc.addFeature(routeMarkers.A); }
  if (B) { routeMarkers.B.setGeometry(new ol.geom.Point(fromLL(B.ll || anchorLL(B.f)))); routeSrc.addFeature(routeMarkers.B); }
  if (!A || !B) { if (A && !B) $('#rtResult').innerHTML = '<p class="muted">Teraz wybierz cel: kliknij budynek na mapie i „Prowadź tutaj”, wybierz z listy albo wskaż punkt.</p>'; return; }
  if (!router) { pendingRoute = () => computeRoute(fit); $('#rtResult').innerHTML = '<p class="muted">Wczytywanie sieci tras…</p>'; return; }
  const starts = targetsFor(A, profile).slice(0, 1).map(t => t.ll);
  if (A.f && ['budynki_uj', 'budynki'].includes(A.f.get('_lid'))) { const t = targetsFor(A, profile); starts.splice(0, 1, ...t.map(x => x.ll)); }
  const ends = targetsFor(B, profile);
  let best = null;
  for (const s of starts.slice(0, 8)) for (const t of ends.slice(0, 20)) {
    const r = router.route(s, t.ll, profile);
    if (r.error) continue;
    let tot = r.time + (r.start.off + r.end.off * (t.ent ? 1 : 2.5)) / 1.2 + (t.pen || 0);
    // bez opisanych wejść: nie prowadź „od zaplecza” leśną ścieżką, wolimy stronę z chodnikiem lub placem
    if (!t.ent && t.label && r.segs.length) { const ls = r.segs[r.segs.length - 1]; if (ls.cls === 1 || ls.cls === 8 || (ls.fl & 2) || (ls.fl & 4)) tot += 120; }
    if (!best || tot < best.tot) best = { r, t, s, tot };
  }
  if (!best) {
    const probe = router.route(starts[0], ends[0].ll, profile);
    $('#rtResult').innerHTML = `<div class="warnbox">${probe.error === 'start' ? 'Start jest za daleko od sieci ścieżek (ponad 400 m).' : probe.error === 'cel' ? 'Cel jest za daleko od sieci ścieżek.' : profile === 'bez_schodow' ? 'Nie ma trasy bez schodów i krawężników według danych OSM. Spróbuj profilu „Pieszo”.' : 'Nie znaleziono trasy między tymi punktami.'}</div>`;
    return;
  }
  lastRoute = best;
  const r = best.r;
  const sLL = starts.length > 1 ? best.s : (A.ll || anchorLL(A.f));
  const line = new ol.Feature(new ol.geom.LineString(r.coords.map(fromLL))); line.set('k', 'line'); routeSrc.addFeature(line);
  r.segs.filter(s => s.fl & 1).forEach(s => { const f = new ol.Feature(new ol.geom.LineString([fromLL(s.a), fromLL(s.b)])); f.set('k', 'steps'); routeSrc.addFeature(f); });
  [[sLL, r.start.pt], [r.end.pt, best.t.ll]].forEach(([a, b]) => { if (UJRoute.hav(a, b) > 1) { const f = new ol.Feature(new ol.geom.LineString([fromLL(a), fromLL(b)])); f.set('k', 'off'); routeSrc.addFeature(f); } });
  if (best.t.ent) { const f = new ol.Feature(new ol.geom.Point(fromLL(best.t.ll))); f.set('k', 'ent'); routeSrc.addFeature(f); }
  routeMarkers.A.setGeometry(new ol.geom.Point(fromLL(sLL)));
  if (B.ll) routeMarkers.B.setGeometry(new ol.geom.Point(fromLL(B.ll)));
  else routeMarkers.B.setGeometry(new ol.geom.Point(fromLL(best.t.ll)));
  const offTot = r.start.off + r.end.off;
  const dist = r.dist + offTot, time = r.time + offTot / 1.2;
  const steps = r.steps;
  const destTxt = best.t.ent ? `do: ${esc(best.t.label)}${best.t.ent.get('wheelchair') === 'yes' ? ' (bez barier)' : ''}` : best.t.label ? esc(best.t.label) : '';
  $('#rtResult').innerHTML = `<div class="sum"><span class="big">${fmtMin(time)}</span><span class="mid">${fmtLen(dist)}</span><span class="muted">${esc(UJRoute.PROFILE[profile].nazwa)}</span></div>
  ${destTxt ? `<p class="muted">Cel trasy ${destTxt}</p>` : ''}
  ${r.steps_count && profile !== 'bez_schodow' ? `<div class="warnbox">Na trasie są schody (${r.steps_count} odc.). Jeśli ich nie chcesz, wybierz „Bez schodów”.</div>` : ''}
  ${r.start.off > 25 ? `<div class="warnbox">Start leży ${fmtLen(r.start.off)} od najbliższej ścieżki z mapy. Pierwszy odcinek jest w linii prostej.</div>` : ''}
  <ol class="steps">${steps.map((s, i) => `<li data-i="${i}"><span>${esc(s.text)}</span><span>${s.dist ? fmtLen(s.dist) : ''}</span></li>`).join('')}</ol>
  <div class="rt-actions"><button class="txtbtn" id="rtGpx">Pobierz GPX</button><button class="txtbtn" id="rtFit">Pokaż całą trasę</button></div>`;
  $('#rtResult .steps').onclick = e => { const li = e.target.closest('li'); if (!li) return; const s = steps[+li.dataset.i]; if (!s.at) return; routeSrc.getFeatures().filter(f => f.get('k') === 'step').forEach(f => routeSrc.removeFeature(f)); const f = new ol.Feature(new ol.geom.Point(fromLL(s.at))); f.set('k', 'step'); routeSrc.addFeature(f); view.animate({ center: fromLL(s.at), zoom: Math.max(view.getZoom(), 18.5), duration: dur }); };
  $('#rtGpx').onclick = () => download('trasa-kampus-uj.gpx', `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Geoportal Kampusu UJ" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${esc($('#rtFrom').value)} → ${esc($('#rtTo').value)}</name><trkseg>${[sLL, ...r.coords, best.t.ll].map(c => `<trkpt lat="${c[1].toFixed(7)}" lon="${c[0].toFixed(7)}"/>`).join('')}</trkseg></trk></gpx>`, 'application/gpx+xml');
  $('#rtFit').onclick = () => view.fit(line.getGeometry().getExtent(), { padding: fitPad(), duration: dur, maxZoom: 19 });
  if (fit) view.fit(ol.extent.extend(line.getGeometry().getExtent(), routeMarkers.A.getGeometry().getExtent()), { padding: fitPad(), duration: dur, maxZoom: 19 });
  permalink();
}
$('#rtProfile').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; profile = b.dataset.p; store.set('profile', profile); $$('#rtProfile button').forEach(x => x.setAttribute('aria-checked', x === b)); computeRoute(false); });
$$('#rtProfile button').forEach(x => x.setAttribute('aria-checked', x.dataset.p === profile));
$('#rtSwap').addEventListener('click', () => { [A, B] = [B, A]; $('#rtFrom').value = A ? placeLabel(A) : ''; $('#rtTo').value = B ? placeLabel(B) : ''; computeRoute(); });
$('#rtFromPick').addEventListener('click', () => { pickFor = 'A'; hint('Kliknij na mapie punkt startowy.'); $('#map').classList.add('picking'); if (innerWidth <= 820) $('#side').classList.add('collapsed'); });
$('#rtToPick').addEventListener('click', () => { pickFor = 'B'; hint('Kliknij na mapie cel.'); $('#map').classList.add('picking'); if (innerWidth <= 820) $('#side').classList.add('collapsed'); });
$('#rtFromLoc').addEventListener('click', () => {
  hint('Ustalanie lokalizacji…');
  locate((ll, err) => {
    hint('');
    if (!ll) { toast('Nie udało się ustalić lokalizacji. Wskaż start na mapie.', 4000); pickFor = 'A'; hint('Kliknij na mapie punkt startowy.'); return; }
    const far = UJRoute.hav(ll, CAMPUS_CENTER) > 2500;
    if (far) { const st = nearestStop(ll); toast(`Jesteś poza kampusem. Trasa zaczyna się od przystanku ${st ? titleOf(st) : ''}.`, 5000); if (st) return setStart({ f: st }); }
    setStart({ ll, label: 'Moja lokalizacja' });
  });
});
function nearestStop(ll) { let b = null, bd = 1e9; LAYERS.przystanki.src.getFeatures().forEach(f => { const d = UJRoute.hav(ll, anchorLL(f)); if (d < bd) { bd = d; b = f; } }); return b; }
function fillRouteSelects() {
  const opt = (id, lab) => { const fs = ALL.filter(x => x.id === id).sort((a, b) => a.title.localeCompare(b.title, 'pl')); return fs.length ? `<optgroup label="${esc(lab)}">${fs.map(x => `<option value="${ALL.indexOf(x)}">${esc(x.title)}${x.id === 'przystanki' ? ' (' + (isTram(x.f) ? 'tramwaj' : 'autobus') + ')' : ''}</option>`).join('')}</optgroup>` : ''; };
  const dest = opt('budynki_uj', 'Budynki UJ') + opt('przystanki', 'Przystanki') + opt('parkingi', 'Parkingi') + opt('gastronomia', 'Jedzenie');
  $('#rtDest').innerHTML = '<option value="">— budynek, przystanek, parking —</option>' + dest;
  $('#rtStartSel').innerHTML = '<option value="">— przystanek, parking, budynek —</option>' + opt('przystanki', 'Przystanki') + opt('parkingi', 'Parkingi') + opt('budynki_uj', 'Budynki UJ');
}
$('#rtDest').addEventListener('change', e => { const x = ALL[+e.target.value]; if (x) setEnd({ f: x.f }); e.target.value = ''; });
$('#rtStartSel').addEventListener('change', e => { const x = ALL[+e.target.value]; if (x) setStart({ f: x.f }); e.target.value = ''; });

/* ---------- Odjazdy (rozkład GTFS ZTP + opóźnienia z Workera) ---------- */
const DEP = { ok: false, data: null, rt: {}, rtAt: 0, rtOk: false };
let depTimer = null;
const warsawNow = () => { const f = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(new Date()); const g = t => f.find(x => x.type === t).value; return { day: `${g('year')}-${g('month')}-${g('day')}`, secs: (+g('hour') % 24) * 3600 + +g('minute') * 60 + +g('second') }; };
const addDay = (d, n) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const hhmm = s => { s = ((s % 86400) + 86400) % 86400; return String(Math.floor(s / 3600)).padStart(2, '0') + ':' + String(Math.floor(s / 60) % 60).padStart(2, '0'); };
function gtfsFor(f) { if (!DEP.ok) return []; const ll = anchorLL(f), tram = isTram(f); return Object.entries(DEP.data.stops).filter(([, s]) => (s.mode === 'tramwaj') === tram && UJRoute.hav(ll, [s.lon, s.lat]) < 45).map(([id]) => id); }
function nextDeps(ids, n) {
  if (!DEP.ok || !ids.length) return [];
  const now = warsawNow(), set = new Set(ids), res = [];
  [[now.day, 0], [addDay(now.day, 1), 86400]].forEach(([d, off]) => (DEP.data.deps[d] || []).forEach(([sid, secs, ti]) => { if (set.has(sid)) { const t = secs + off; if (t >= now.secs - 120) res.push({ sid, t, trip: DEP.data.trips[ti] }); } }));
  const nowU = Date.now() / 1000;
  return res.map(r => { const u = DEP.rt[r.trip[0]]; let eta = r.t, live = false, delay = null; if (u) { if (u.s && u.s[r.sid]) { eta = now.secs + (u.s[r.sid] - nowU); live = true; delay = Math.round((eta - r.t) / 60); } else if (typeof u.d === 'number') { eta = r.t + u.d; live = true; delay = Math.round(u.d / 60); } } return { ...r, eta, live, delay, in: Math.round((eta - now.secs) / 60), tram: r.sid.startsWith('T:') }; })
    .filter(r => r.in >= -1).sort((a, b) => a.eta - b.eta).slice(0, n);
}
async function refreshRT(ids) { if (!CFG.workerUrl || !ids.length) return; if (Date.now() - DEP.rtAt < 15000 && DEP.rtIds === ids.join()) return; try { const r = await fetch(CFG.workerUrl + '?stops=' + encodeURIComponent(ids.join(','))); if (!r.ok) throw 0; const j = await r.json(); DEP.rt = Object.assign({}, DEP.rt, j.u || {}); DEP.rtAt = Date.now(); DEP.rtIds = ids.join(); DEP.rtOk = true; } catch (e) { DEP.rtOk = false; } }
function depList(list) {
  if (!DEP.ok) return '<p class="muted">Rozkład jest dostępny w wersji na GitHub Pages.</p>';
  if (!list.length) return '<p class="muted">Brak odjazdów w najbliższym czasie.</p>';
  return `<ol class="deps">${list.map(d => `<li><b class="line ${d.tram ? '' : 'bus'}">${esc(d.trip[1])}</b><span class="dir">${esc(d.trip[2])}</span><span class="when">${d.in <= 0 ? 'teraz' : d.in < 60 ? 'za ' + d.in + ' min' : hhmm(d.eta)}<small>${d.in > 0 && d.in < 60 ? hhmm(d.eta) : ''}${d.live ? `<span class="live"> ● ${d.delay ? (d.delay > 0 ? '+' : '') + d.delay + ' min' : 'na czas'}</span>` : ''}</small></span></li>`).join('')}</ol>`;
}
async function showStopDeps(f) {
  const box = () => $('#cardDeps'); if (!box()) return;
  const ids = gtfsFor(f); const draw = () => { if (box()) box().innerHTML = depList(nextDeps(ids, 8)) + `<p class="muted">${DEP.rtOk ? '● opóźnienia na żywo, ZTP Kraków' : DEP.ok ? 'Rozkład ZTP Kraków' : ''}</p>`; };
  draw(); clearInterval(depTimer); depTimer = setInterval(async () => { if (!box()) return clearInterval(depTimer); await refreshRT(ids); draw(); }, 30000); await refreshRT(ids); draw();
}
function renderBoard() {
  const el = $('#board');
  if (!DEP.ok) { el.innerHTML = '<p class="muted">Rozkład odjazdów jest dostępny w wersji opublikowanej na GitHub Pages.</p>'; return; }
  const groups = {};
  LAYERS.przystanki.src.getFeatures().forEach(f => { const n = (f.get('name') || '').replace(/\s\d+$/, ''); if (!n) return; (groups[n] = groups[n] || []).push(f); });
  const order = ['Kampus UJ', 'Ruczaj', 'Norymberska', 'Rostworowskiego', 'Zachodnia', 'Kampus UP JP II'];
  const names = Object.keys(groups).sort((a, b) => ((order.indexOf(a) + 1) || 99) - ((order.indexOf(b) + 1) || 99));
  el.innerHTML = names.map(n => { const ids = [...new Set(groups[n].flatMap(gtfsFor))]; return `<div class="stopgrp"><h3>${esc(n)} <button class="txtbtn" data-n="${esc(n)}">na mapie</button></h3>${depList(nextDeps(ids, 5))}</div>`; }).join('') + `<p class="muted">Rozkład: ZTP Kraków (${esc((DEP.data.generated || '').slice(0, 16).replace('T', ' '))})${CFG.workerUrl ? (DEP.rtOk ? ' · ● opóźnienia na żywo' : ' · brak danych na żywo') : ''}.</p>`;
}
$('#board').addEventListener('click', e => { const b = e.target.closest('button[data-n]'); if (!b) return; const f = LAYERS.przystanki.src.getFeatures().find(x => (x.get('name') || '').startsWith(b.dataset.n)); if (f) selectFeature(f, true); });
(async () => { try { const j = await getJSON(CFG.departures); if (!j.stops) return; DEP.data = j; DEP.ok = true; } catch (e) {} const wait = () => LAYERS.przystanki.src.getFeatures().length ? Promise.resolve() : new Promise(r => setTimeout(() => r(wait()), 300)); await wait(); const ids = [...new Set(LAYERS.przystanki.src.getFeatures().flatMap(gtfsFor))]; await refreshRT(ids); renderBoard(); setInterval(async () => { if (currentTab === 'odjazdy') { await refreshRT(ids); renderBoard(); } }, 30000); })();

/* ---------- Pogoda ---------- */
const WMO = { 0: 'bezchmurnie', 1: 'przeważnie pogodnie', 2: 'częściowe zachmurzenie', 3: 'pochmurno', 45: 'mgła', 48: 'szadź', 51: 'lekka mżawka', 53: 'mżawka', 55: 'gęsta mżawka', 56: 'marznąca mżawka', 57: 'marznąca mżawka', 61: 'słaby deszcz', 63: 'deszcz', 65: 'ulewa', 66: 'marznący deszcz', 67: 'marznący deszcz', 71: 'słaby śnieg', 73: 'śnieg', 75: 'intensywny śnieg', 77: 'ziarna śniegu', 80: 'przelotny deszcz', 81: 'przelotny deszcz', 82: 'gwałtowna ulewa', 85: 'przelotny śnieg', 86: 'śnieżyca', 95: 'burza', 96: 'burza z gradem', 99: 'burza z gradem' };
(async () => { try { const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=50.028&longitude=19.905&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,precipitation&timezone=Europe%2FWarsaw`); if (!r.ok) return; const w = (await r.json()).current; if (!w) return; const el = $('#wx'); el.hidden = false; el.textContent = `${Math.round(w.temperature_2m)}°C, ${WMO[w.weather_code] || '—'} · odczuwalna ${Math.round(w.apparent_temperature)}°C · wiatr ${Math.round(w.wind_speed_10m)} km/h`; el.title = 'Open-Meteo, ' + String(w.time).replace('T', ' '); } catch (e) {} })();

/* ---------- Info ---------- */
function renderInfo() {
  const m = META;
  $('#info').innerHTML = `<h2 class="h2">O mapie</h2><p>Geoportal pokazuje Kampus 600-lecia Odnowienia UJ na Ruczaju. Kliknij obiekt, żeby zobaczyć jego atrybuty z OpenStreetMap, albo użyj narzędzi u góry mapy: pomiaru odległości i powierzchni, trasy i zapisu widoku.</p>
  <h2 class="h2">Dane</h2><table class="attrs"><tbody>
  <tr><th>Mapa i trasy</th><td>© współtwórcy <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> (ODbL)${m ? `, stan na ${esc((m.osm_base || m.pobrano).slice(0, 10))}` : ''}</td></tr>
  ${m ? `<tr><th>Sieć piesza</th><td>${m.graf.wezly} węzłów, ${m.graf.krawedzie} odcinków, ${m.graf.skladowe} fragmentów (największy: ${m.graf.najwieksze[0]} węzłów)</td></tr>` : ''}
  <tr><th>Odjazdy</th><td><a href="https://gtfs.ztp.krakow.pl/" target="_blank" rel="noopener">GTFS ZTP Kraków</a>${DEP.ok ? ', ' + esc(DEP.data.generated.slice(0, 10)) : ''}</td></tr>
  <tr><th>Podkłady urzędowe</th><td>Ortofotomapa, mapa topograficzna, działki i budynki: <a href="https://www.geoportal.gov.pl" target="_blank" rel="noopener">GUGiK</a></td></tr>
  <tr><th>Pogoda</th><td><a href="https://open-meteo.com" target="_blank" rel="noopener">Open-Meteo</a> (CC BY 4.0)</td></tr>
  </tbody></table>
  <h2 class="h2">Układy współrzędnych</h2><p class="muted">Pasek u dołu pokazuje współrzędne kursora. Kliknij nazwę układu, żeby przełączyć: WGS 84, WGS 84 w stopniach i minutach, PUWG 1992 (EPSG:2180) i PUWG 2000 strefa 7 (EPSG:2178). Wyszukiwarka przyjmuje współrzędne WGS 84 i PUWG 1992.</p>
  <h2 class="h2">Czegoś brakuje?</h2><p class="muted">Mapa korzysta z OpenStreetMap i odświeża się co tydzień. Brakujące wejście albo ścieżkę najlepiej <a href="https://www.openstreetmap.org/note/new#map=18/50.0276/19.9045" target="_blank" rel="noopener">zgłosić lub poprawić w OSM</a>.</p>`;
}

/* ---------- Zakładki, panel, permalink ---------- */
let currentTab = 'szukaj';
function switchTab(t) {
  currentTab = t;
  $$('#tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.t === t));
  $$('.pane').forEach(p => p.hidden = p.id !== 'pane-' + t);
  if (t === 'odjazdy') renderBoard();
  if (innerWidth <= 820) $('#side').classList.remove('collapsed');
}
$('#tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) switchTab(b.dataset.t); });
$('#tabs').addEventListener('keydown', e => { if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return; const bs = $$('#tabs button'); const i = bs.findIndex(b => b.dataset.t === currentTab); const n = bs[(i + (e.key === 'ArrowRight' ? 1 : bs.length - 1)) % bs.length]; switchTab(n.dataset.t); n.focus(); });
$('#sheetToggle').addEventListener('click', () => $('#side').classList.toggle('collapsed'));
let plTimer = null;
function permalink(now) {
  const run = () => { const c = toLL(view.getCenter()); const pt = x => x.f && x.f.get('osm') ? x.f.get('osm').replace('/', '-') : (x.ll || anchorLL(x.f)).map(v => v.toFixed(6)).reverse().join(',');
    const rt = A && B ? `?trasa=${pt(A)};${pt(B)};${profile}` : routeParamDone ? '' : location.search;
    const h = `${location.pathname}${rt}#${view.getZoom().toFixed(2)}/${c[1].toFixed(5)}/${c[0].toFixed(5)}/${baseId}${selected && selected.get('osm') ? '/' + selected.get('osm').replace('/', '-') : ''}`; try { history.replaceState(null, '', h); } catch (e) {} };
  clearTimeout(plTimer); if (now) run(); else plTimer = setTimeout(run, 400);
}
view.on('change', () => permalink());
let hashSel = null;
(function readHash() {
  const m = location.hash.match(/^#([\d.]+)\/([\d.]+)\/([\d.]+)(?:\/(\w+))?(?:\/((?:node|way|relation)-\d+))?/);
  if (m) { view.setZoom(+m[1]); view.setCenter(fromLL([+m[3], +m[2]])); baseId = m[4] && basemapDefs.some(b => b.id === m[4]) ? m[4] : store.get('base2', CFG.base || 'plan'); hashSel = m[5] ? m[5].replace('-', '/') : null; }
  else baseId = store.get('base2', CFG.base || 'plan');
})();
function findOsm(id) { for (const L of Object.values(LAYERS)) { if (!L.src || L.graph) continue; const f = L.src.getFeatures().find(x => x.get('osm') === id); if (f) return f; } return null; }
var routeParamDone = false;
function applyRouteParam() {
  routeParamDone = true;
  const m = new URLSearchParams(location.search).get('trasa'); if (!m) return;
  const [a, b, p] = m.split(';');
  const parse = s => { if (!s) return null; const o = s.match(/^(node|way|relation)-(\d+)$/); if (o) { const f = findOsm(o[1] + '/' + o[2]); return f ? { f } : null; } const ll = s.split(',').map(Number); return ll.length === 2 && ll.every(isFinite) ? { ll: [ll[1], ll[0]] } : null; };
  if (p && UJRoute.PROFILE[p]) { profile = p; $$('#rtProfile button').forEach(x => x.setAttribute('aria-checked', x.dataset.p === profile)); }
  const pa = parse(a), pb = parse(b);
  if (pa && pb) { A = pa; B = pb; $('#rtFrom').value = placeLabel(A); $('#rtTo').value = placeLabel(B); switchTab('trasa'); computeRoute(!location.hash); }
}
function applyHashSelection() {
  applyRouteParam(); if (!hashSel) return; for (const L of Object.values(LAYERS)) { if (!L.src || L.graph) continue; const f = L.src.getFeatures().find(x => x.get('osm') === hashSel); if (f) { selectFeature(f, false); break; } } }
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyThemeStyles);
new MutationObserver(applyThemeStyles).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
addEventListener('keydown', e => { if (e.key === 'Escape') { if (tool !== 'info') setTool('info'); else if (!$card.hidden) closeCard(); pickFor = null; hint(''); } });
if (innerWidth <= 820) $('#side').classList.add('collapsed');

renderBase(); setBase(baseId); updateScale(); renderTree(); loadData();
if (!location.hash) view.fit(ol.proj.transformExtent([19.8985, 50.0236, 19.9120, 50.0322], 'EPSG:4326', 'EPSG:3857'), { padding: innerWidth > 820 ? [30, 100, 30, 430] : [20, 74, 170, 14] });
window.UJGIS = { map, LAYERS, get router() { return router; }, setStart, setEnd, computeRoute, get lastRoute() { return lastRoute; }, ALL, titleOf, setBase, setTool, openTable, selectFeature };
})();
