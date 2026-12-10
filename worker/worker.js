// Cloudflare Worker: opóźnienia na żywo z GTFS-Realtime ZTP Kraków dla geoportalu UJ.
// GET /?stops=T:123,A:456  ->  {"ts":..., "u":{"T:trip_id":{"d":opóźnienie_s,"s":{"T:123":czas_unix}}}}
// Dekoder protobuf napisany ręcznie (tylko pola TripUpdate), bez zależności.
const FEEDS = { T: "https://gtfs.ztp.krakow.pl/TripUpdates_T.pb", A: "https://gtfs.ztp.krakow.pl/TripUpdates_A.pb" };

function reader(buf) {
  let p = 0;
  const varint = () => { let r = 0n, s = 0n, b; do { b = buf[p++]; r |= BigInt(b & 0x7f) << s; s += 7n; } while (b & 0x80); return r; };
  return {
    get pos() { return p; }, end: buf.length,
    tag() { const t = Number(varint()); return [t >> 3, t & 7]; },
    varint, int() { let v = varint(); if (v >= 1n << 63n) v -= 1n << 64n; return Number(v); },
    bytes() { const n = Number(varint()); const b = buf.subarray(p, p + n); p += n; return b; },
    skip(w) { if (w === 0) varint(); else if (w === 1) p += 8; else if (w === 2) { const n = Number(varint()); p += n; } else if (w === 5) p += 4; else throw new Error("wire " + w); },
  };
}
const txt = b => new TextDecoder().decode(b);
function msg(buf, fn) { const r = reader(buf); while (r.pos < r.end) { const [f, w] = r.tag(); if (!fn(f, w, r)) r.skip(w); } }

function stEvent(buf) { const e = {}; msg(buf, (f, w, r) => { if (f === 1 && w === 0) { e.delay = r.int(); return 1; } if (f === 2 && w === 0) { e.time = r.int(); return 1; } }); return e; }
function tripUpdate(buf) {
  const tu = { stops: [] };
  msg(buf, (f, w, r) => {
    if (f === 1 && w === 2) { msg(r.bytes(), (g, w2, r2) => { if (g === 1 && w2 === 2) { tu.trip = txt(r2.bytes()); return 1; } }); return 1; }
    if (f === 2 && w === 2) {
      const s = {}; msg(r.bytes(), (g, w2, r2) => {
        if (g === 4 && w2 === 2) { s.stop = txt(r2.bytes()); return 1; }
        if (g === 1 && w2 === 0) { s.seq = r2.int(); return 1; }
        if ((g === 2 || g === 3) && w2 === 2) { const e = stEvent(r2.bytes()); if (g === 3 || !s.ev) s.ev = e; return 1; }
      }); tu.stops.push(s); return 1;
    }
    if (f === 5 && w === 0) { tu.delay = r.int(); return 1; }
  });
  return tu;
}
export function decodeFeed(buf) {
  const out = []; let ts = 0;
  msg(buf, (f, w, r) => {
    if (f === 1 && w === 2) { msg(r.bytes(), (g, w2, r2) => { if (g === 3 && w2 === 0) { ts = r2.int(); return 1; } }); return 1; }
    if (f === 2 && w === 2) { msg(r.bytes(), (g, w2, r2) => { if (g === 3 && w2 === 2) { out.push(tripUpdate(r2.bytes())); return 1; } }); return 1; }
  });
  return { ts, updates: out };
}

export default {
  async fetch(req, env, ctx) {
    const cors = { "Access-Control-Allow-Origin": env?.ALLOW_ORIGIN || "*", "Access-Control-Allow-Methods": "GET", "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=20" };
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    const url = new URL(req.url);
    const want = new Set((url.searchParams.get("stops") || "").split(",").filter(Boolean));
    const cache = caches.default; const key = new Request(url.toString(), req);
    const hit = await cache.match(key); if (hit) return hit;
    const res = { ts: 0, u: {} };
    await Promise.all(Object.entries(FEEDS).map(async ([L, src]) => {
      try {
        const r = await fetch(src, { cf: { cacheTtl: 15 } }); if (!r.ok) return;
        const feed = decodeFeed(new Uint8Array(await r.arrayBuffer()));
        res.ts = Math.max(res.ts, feed.ts);
        for (const tu of feed.updates) {
          if (!tu.trip) continue;
          const s = {}; let d = tu.delay, hit = !want.size;
          for (const st of tu.stops) { const id = `${L}:${st.stop}`; if (want.has(id)) { hit = true; if (st.ev?.time) s[id] = st.ev.time; if (st.ev?.delay !== undefined) d = st.ev.delay; } if (d === undefined && st.ev?.delay !== undefined) d = st.ev.delay; }
          if (hit) res.u[`${L}:${tu.trip}`] = { d: d ?? null, s };
        }
      } catch (e) { res.err = (res.err || []).concat(L); }
    }));
    const out = new Response(JSON.stringify(res), { headers: cors });
    ctx?.waitUntil?.(cache.put(key, out.clone()));
    return out;
  },
};
