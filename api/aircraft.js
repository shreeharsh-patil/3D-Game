/**
 * Live aircraft around Goa (ADS-B, api.adsb.lol, ODbL). The source sends no CORS headers, so the
 * browser reads it through this handler. Plain (req, res), shared by Vercel, server.js and Vite.
 */
const SOURCE = 'https://api.adsb.lol/v2/point/15.5/73.95/200';
const FRESH_MS = 10_000;
const KEEP_MS = 90_000;
let last = null; // { at, body }
let running = null;

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v, n) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);

function slim(a) {
  const lat = num(a.lat);
  const lon = num(a.lon);
  const id = str(a.hex, 8);
  if (lat === null || lon === null || !id) return null;
  const ground = a.alt_baro === 'ground';
  return {
    id, lat, lon, ground,
    flight: str(a.flight, 10), reg: str(a.r, 12), type: str(a.t, 6),
    altFt: ground ? 0 : (num(a.alt_baro) ?? num(a.alt_geom)),
    gs: num(a.gs), track: num(a.track) ?? num(a.true_heading), vs: num(a.baro_rate) ?? num(a.geom_rate),
    seen: num(a.seen_pos) ?? 0,
  };
}

async function refresh() {
  const res = await fetch(SOURCE, { headers: { 'User-Agent': 'goa-map-client/1.0', Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`source answered ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data?.ac)) throw new Error('unexpected answer');
  last = { at: Date.now(), ac: data.ac.map(slim).filter(Boolean) };
}

export default async function aircraft(req, res) {
  const send = (code, body, cache) => {
    res.statusCode = code;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', cache);
    res.end(JSON.stringify(body));
  };
  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') return send(405, { error: 'Method not allowed' }, 'no-store');
  if (!last || Date.now() - last.at > FRESH_MS) {
    running ??= refresh().finally(() => { running = null; });
    try {
      await running;
    } catch (err) {
      console.warn('aircraft:', err instanceof Error ? err.message : err);
      if (!last || Date.now() - last.at > KEEP_MS) return send(502, { error: 'Live aircraft are not available right now.' }, 'no-store');
    }
  }
  return send(200, { ageMs: Date.now() - last.at, ac: last.ac }, 'public, max-age=0, s-maxage=10, stale-while-revalidate=20');
}
