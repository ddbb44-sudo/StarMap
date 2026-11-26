// Network side: atlas tiles, OSRM, OSM API. Works in the browser and in Node 18+.
import {
  tileFor, decodeTile, valueAt, ratioFromCompressed, sky, BANDS, bandOf, pickBest,
  ringCandidates, refineCandidates, wayForSegment, roadType,
} from './core.js';

export const LP_YEAR = 2024;
const TILE_URL = (tx, ty) => `https://djlorenz.github.io/astronomy/binary_tiles/${LP_YEAR}/binary_tile_${tx}_${ty}.dat.gz`;
const OSRM = 'https://router.project-osrm.org/table/v1/driving/';

const tiles = new Map(); // key -> Promise<Int32Array>

async function gunzip(buf) {
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Int8Array(await new Response(stream).arrayBuffer());
}

function loadTile(t) {
  if (!tiles.has(t.key)) {
    tiles.set(t.key, (async () => {
      const r = await fetch(TILE_URL(t.tx, t.ty));
      if (!r.ok) throw new Error(`atlas tile ${t.key}: HTTP ${r.status}`);
      return decodeTile(await gunzip(await r.arrayBuffer()));
    })().catch((e) => { tiles.delete(t.key); throw e; }));
  }
  return tiles.get(t.key);
}

// Sky darkness at many points; loads each needed tile once.
export async function skyAt(points) {
  const ts = points.map((p) => tileFor(p.lat, p.lng));
  const keys = [...new Set(ts.filter(Boolean).map((t) => t.key))];
  const grids = Object.fromEntries(await Promise.all(keys.map(async (k) => [k, await loadTile(ts.find((t) => t?.key === k))])));
  return points.map((p, i) => (ts[i] ? sky(ratioFromCompressed(valueAt(grids[ts[i].key], p.lat, p.lng))) : null));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// One OSRM table call: origin -> dests. OSRM snaps each point to the nearest car road.
async function table(origin, dests) {
  const coords = [origin, ...dests].map((p) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`).join(';');
  const url = `${OSRM}${coords}?sources=0&annotations=duration,distance`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(url);
    if (r.status === 429) { await sleep(1500 * (attempt + 1)); continue; }
    const j = await r.json();
    if (j.code !== 'Ok') throw new Error(`OSRM: ${j.code} ${j.message || ''}`);
    return dests.map((_, i) => {
      const d = j.destinations[i + 1];
      return { lat: d.location[1], lng: d.location[0], snapM: d.distance, duration: j.durations[0][i + 1], distance: j.distances[0][i + 1] };
    });
  }
  throw new Error('OSRM: الخادم مشغول، حاول بعد قليل');
}

async function route(origin, points, onBatch) {
  const out = [];
  for (let i = 0; i < points.length; i += 150) {
    if (i) await sleep(350);
    out.push(...(await table(origin, points.slice(i, i + 150))));
    onBatch?.();
  }
  // Drop unreachable points and duplicates after snapping.
  const seen = new Set();
  return out.filter((p) => {
    const k = `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`;
    if (p.duration == null || seen.has(k)) return false;
    seen.add(k); return true;
  });
}

async function withSky(points) {
  const s = await skyAt(points);
  return points.map((p, i) => ({ ...p, ...s[i] })).filter((p, i) => s[i]);
}

// Road type at each point: OSRM "nearest" gives the two OSM nodes of the road
// segment, then the OSM API gives the ways through those nodes with their tags.
const OSM_API = 'https://api.openstreetmap.org/api/0.6/node/';
const NEAREST = 'https://router.project-osrm.org/nearest/v1/driving/';
const UA = typeof window === 'undefined' ? { 'User-Agent': 'StarMap/1.0 (personal page)' } : {};

async function roadAt(p) {
  try {
    const n = await (await fetch(`${NEAREST}${p.lng.toFixed(6)},${p.lat.toFixed(6)}?number=1`, { signal: AbortSignal.timeout(15000) })).json();
    const w = n.waypoints?.[0];
    if (!w?.nodes?.[0]) return { ...roadType(null), name: w?.name || '' };
    const [a, b] = w.nodes;
    const r = await fetch(`${OSM_API}${a || b}/ways.json`, { headers: UA, signal: AbortSignal.timeout(15000) });
    if (!r.ok) return { ...roadType(null), name: w.name || '' };
    const tags = wayForSegment((await r.json()).elements || [], a, b);
    return { ...roadType(tags), name: w.name || tags?.name || '', ref: tags?.ref || '' };
  } catch {
    return { label: 'غير معروف', how: 'تعذّر الاتصال بخدمة الطرق', name: '' };
  }
}

export async function roadTypes(points) {
  const out = [];
  for (const p of points) out.push(await roadAt(p));
  return out;
}

// The "قارن" button: my place + darkest road point in each driving band.
export async function compare(origin, onProgress = () => {}) {
  const cands = ringCandidates(origin);
  const calls = Math.ceil(cands.length / 150) + 2;
  let done = 0;
  const tick = () => onProgress(++done, calls);

  const [mine] = await skyAt([origin]);
  let pool = await withSky(await route(origin, cands, tick));

  // Refine around the best of each band.
  const first = pickBest(pool).filter(Boolean);
  if (first.length) pool = pool.concat(await withSky(await route(origin, first.flatMap(refineCandidates), tick)));
  const best = pickBest(pool);
  onProgress(calls, calls);

  return {
    mine: { ...origin, ...mine },
    bands: best.map((b, i) => (b ? { ...b, band: BANDS[i] } : { band: BANDS[i], empty: true })),
    checked: pool.length,
  };
}

// Road path from origin to a point, for drawing on the map.
export async function routeLine(from, to) {
  const url = `https://router.project-osrm.org/route/v1/driving/${from.lng.toFixed(5)},${from.lat.toFixed(5)};${to.lng.toFixed(5)},${to.lat.toFixed(5)}?overview=simplified&geometries=geojson`;
  const j = await (await fetch(url, { signal: AbortSignal.timeout(15000) })).json();
  if (j.code !== 'Ok') throw new Error(`OSRM route: ${j.code}`);
  return j.routes[0].geometry.coordinates.map(([lng, lat]) => [lat, lng]);
}

export { bandOf };
