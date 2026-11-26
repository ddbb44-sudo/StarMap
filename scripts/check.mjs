// Run "قارن" from the terminal: node scripts/check.mjs <lat> <lng>
import { compare, roadTypes } from '../js/engine.js';
import { fmtDuration, fmtKm, fmtStars, navUrl } from '../js/core.js';

const [lat, lng] = process.argv.slice(2).map(Number);
const origin = { lat: lat || 24.4672, lng: lng || 39.6111 };
const t = Date.now();
const r = await compare(origin, (d, n) => process.stderr.write(`\r${d}/${n}`));
const found = r.bands.filter((b) => !b.empty);
(await roadTypes(found)).forEach((road, i) => { found[i].road = road; });
console.error(`\n${r.checked} road points checked in ${((Date.now() - t) / 1000).toFixed(1)} s`);
const row = (name, p) => [name, p.zone, fmtStars(p.stars), p.milkyWay, p.duration != null ? fmtDuration(p.duration) : '—',
  p.distance != null ? fmtKm(p.distance) : '—', p.road?.label || '—', p.snapM != null ? `snap ${Math.round(p.snapM)} m` : '',
  p.road?.how || '', `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`];
console.table([row('مكاني', r.mine), ...r.bands.map((b) => (b.empty ? [b.band.label, 'لا توجد نقطة'] : row(b.band.label, b)))]);
for (const b of r.bands) if (!b.empty) console.log(navUrl(origin, b));
