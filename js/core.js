// Pure calculations. No network, no DOM. Tested by test/core.test.mjs.

// ---------- Light Pollution Atlas (David J. Lorenz) binary tiles ----------
// Each tile covers 5°×5° at 1/120° (600×600 points), latitudes 65S..75N.
// Byte 0-1: first value (128*b0+b1). Then each row: 1 byte change in latitude
// (first column), then 599 bytes change in longitude along the row.
const mod = (n, m) => ((n % m) + m) % m;

export function tileFor(lat, lng) {
  const lon = mod(lng + 180, 360), la = lat + 65;
  const tx = Math.floor(lon / 5) + 1, ty = Math.floor(la / 5) + 1;
  if (ty < 1 || ty > 28) return null;
  return { tx, ty, lon, la, key: `${tx}_${ty}` };
}

export function decodeTile(bytes) {
  const g = new Int32Array(600 * 600);
  let col0 = 128 * bytes[0] + bytes[1];
  for (let r = 0; r < 600; r++) {
    if (r > 0) col0 += bytes[600 * r + 1];
    let v = col0;
    g[600 * r] = v;
    for (let c = 1; c < 600; c++) { v += bytes[600 * r + 1 + c]; g[600 * r + c] = v; }
  }
  return g;
}

export function valueAt(grid, lat, lng) {
  const t = tileFor(lat, lng);
  const ix = Math.round(120 * (t.lon - 5 * (t.tx - 1) + 1 / 240));
  const iy = Math.round(120 * (t.la - 5 * (t.ty - 1) + 1 / 240));
  const c = Math.min(599, Math.max(0, ix - 1)), r = Math.min(599, Math.max(0, iy - 1));
  return grid[600 * r + c];
}

// Artificial brightness / natural sky brightness.
export const ratioFromCompressed = (x) => (5 / 195) * (Math.exp(0.0195 * x) - 1);
export const mpsasFrom = (ratio) => 22 - 2.5 * Math.log10(1 + ratio);

// Zone thresholds and colours, as in the atlas popup.
export const ZONES = [
  ['0', 0.01, '#000000'], ['1a', 0.06, '#222222'], ['1b', 0.11, '#424242'],
  ['2a', 0.19, '#142f72'], ['2b', 0.33, '#2154d8'], ['3a', 0.58, '#0f5714'],
  ['3b', 1.00, '#1fa12a'], ['4a', 1.73, '#6e641e'], ['4b', 3.00, '#b8a625'],
  ['5a', 5.20, '#bf641e'], ['5b', 9.00, '#fd9650'], ['6a', 15.59, '#fb5a49'],
  ['6b', 27.00, '#fb998a'], ['7a', 46.77, '#a0a0a0'], ['7b', Infinity, '#f2f2f2'],
];
export const zoneOf = (ratio) => ZONES.find(([, max]) => ratio < max)[0];
export const zoneColor = (zone) => ZONES.find(([z]) => z === zone)[2];

const CLEAR = new Set(['0', '1a', '1b', '2a', '2b', '3a', '3b']);
const FAINT = new Set(['4a', '4b', '5a']);
export const milkyWay = (zone) => (CLEAR.has(zone) ? 'واضحة' : FAINT.has(zone) ? 'باهتة' : 'لا');

// Naked-eye limiting magnitude from sky brightness (common SQM→NELM formula),
// then stars brighter than that over the whole sky (bright-star catalogue counts),
// × 0.3 for the part above the horizon that is not lost to haze near the horizon.
const STAR_COUNTS = [[0, 4], [1, 15], [2, 48], [3, 171], [4, 513], [5, 1602], [6, 4800], [7, 14000]];
export function nelmFrom(mpsas) {
  return 7.93 - 5 * Math.log10(Math.pow(10, 4.316 - mpsas / 5) + 1);
}
export function starsFor(ratio) {
  const m = Math.max(0, Math.min(7, nelmFrom(mpsasFrom(ratio))));
  const i = Math.min(6, Math.floor(m));
  const [m0, n0] = STAR_COUNTS[i], [, n1] = STAR_COUNTS[i + 1];
  const n = Math.pow(10, Math.log10(n0) + (m - m0) * (Math.log10(n1) - Math.log10(n0))) * 0.3;
  if (n < 100) return Math.round(n / 5) * 5;
  if (n < 1000) return Math.round(n / 50) * 50;
  return Math.round(n / 100) * 100;
}

export function sky(ratio) {
  const zone = zoneOf(ratio);
  return { ratio, zone, color: zoneColor(zone), mpsas: mpsasFrom(ratio), stars: starsFor(ratio), milkyWay: milkyWay(zone) };
}

// ---------- Driving bands ----------
export const BANDS = [
  { min: 0, max: 1800, label: 'حتى 30 دقيقة' },
  { min: 1800, max: 3600, label: '30 د – ساعة' },
  { min: 3600, max: 7200, label: '1 – 2 ساعة' },
  { min: 7200, max: 10800, label: '2 – 3 ساعات' },
];
export const bandOf = (sec) => BANDS.findIndex((b) => sec >= b.min && sec < b.max);

// Darkest candidate per band. Among the candidates that are about as dark
// (same zone, within 25%), take the shortest drive.
export function pickBest(cands) {
  return BANDS.map((_, i) => {
    const inBand = cands.filter((c) => c.duration != null && bandOf(c.duration) === i);
    if (!inBand.length) return null;
    const darkest = inBand.reduce((a, b) => (b.ratio < a.ratio ? b : a));
    const limit = darkest.ratio * 1.25 + 0.002;
    return inBand
      .filter((c) => c.zone === darkest.zone && c.ratio <= limit)
      .reduce((a, b) => (b.duration < a.duration ? b : a));
  });
}

// ---------- Geometry ----------
const R = 6371;
const rad = (d) => (d * Math.PI) / 180, deg = (r) => (r * 180) / Math.PI;
export function destPoint(p, bearingDeg, km) {
  const d = km / R, b = rad(bearingDeg), la1 = rad(p.lat), lo1 = rad(p.lng);
  const la2 = Math.asin(Math.sin(la1) * Math.cos(d) + Math.cos(la1) * Math.sin(d) * Math.cos(b));
  const lo2 = lo1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la1), Math.cos(d) - Math.sin(la1) * Math.sin(la2));
  return { lat: deg(la2), lng: ((deg(lo2) + 540) % 360) - 180 };
}

export const RINGS_KM = [6, 12, 20, 30, 42, 55, 70, 86, 103, 121, 140, 160, 181, 203, 226, 250, 275, 302, 330];
export function ringCandidates(origin, maxKm = 330) {
  const out = [];
  RINGS_KM.filter((d) => d <= maxKm).forEach((d, k) => {
    const n = Math.max(8, Math.min(40, Math.round((2 * Math.PI * d) / 22)));
    for (let i = 0; i < n; i++) out.push(destPoint(origin, (360 / n) * (i + (k % 2 ? 0.5 : 0)), d));
  });
  return out;
}

export function refineCandidates(center) {
  const out = [];
  for (const km of [3, 8, 15]) for (let i = 0; i < 8; i++) out.push(destPoint(center, i * 45 + (km === 8 ? 22.5 : 0), km));
  return out;
}

// ---------- Road type from OSM tags ----------
const PAVED = new Set(['paved', 'asphalt', 'concrete', 'concrete:plates', 'concrete:lanes', 'paving_stones', 'sett', 'chipseal', 'metal']);
const UNPAVED = new Set(['unpaved', 'gravel', 'fine_gravel', 'dirt', 'earth', 'ground', 'sand', 'compacted', 'mud', 'grass', 'pebblestone', 'rock', 'salt', 'gravel;sand']);
const MAJOR = new Set(['motorway', 'trunk', 'primary', 'secondary', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link']);
export function roadType(tags) {
  if (!tags) return { label: 'غير معروف', how: 'لا توجد بيانات للطريق' };
  if (PAVED.has(tags.surface)) return { label: 'مسفلت', how: `OSM: surface=${tags.surface}` };
  if (UNPAVED.has(tags.surface)) return { label: 'ترابي', how: `OSM: surface=${tags.surface}` };
  if (tags.highway === 'track') return tags.tracktype === 'grade1'
    ? { label: 'مسفلت', how: 'OSM: track grade1' } : { label: 'ترابي', how: 'OSM: highway=track' };
  if (MAJOR.has(tags.highway)) return { label: 'مسفلت', how: `استنتاج من تصنيف الطريق (${tags.highway})` };
  return { label: 'غير معروف', how: `OSM: highway=${tags.highway || '?'} بلا surface` };
}

const ROAD_RANK = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'motorway_link', 'trunk_link', 'primary_link',
  'secondary_link', 'tertiary_link', 'unclassified', 'residential', 'living_street', 'service', 'track'];
export function pickWay(ways) {
  const car = ways.filter((w) => ROAD_RANK.includes(w.tags?.highway));
  if (!car.length) return null;
  return car.sort((a, b) => ROAD_RANK.indexOf(a.tags.highway) - ROAD_RANK.indexOf(b.tags.highway))[0].tags;
}

// The OSM way that OSRM snapped to: it holds both nodes of the snapped segment.
export function wayForSegment(ways, a, b) {
  const both = ways.filter((w) => w.nodes.includes(a) && w.nodes.includes(b));
  return pickWay(both.length ? both : ways);
}

// ---------- Formatting ----------
export function navUrl(from, to) {
  const q = new URLSearchParams({
    api: '1', origin: `${from.lat.toFixed(6)},${from.lng.toFixed(6)}`,
    destination: `${to.lat.toFixed(6)},${to.lng.toFixed(6)}`, travelmode: 'driving',
  });
  return `https://www.google.com/maps/dir/?${q}`;
}

export function fmtDuration(sec) {
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} د`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} س ${r} د` : `${h} س`;
}
export const fmtKm = (m) => `${Math.round(m / 1000)} كم`;
export const fmtStars = (n) => `~${n.toLocaleString('en-US')}`;
