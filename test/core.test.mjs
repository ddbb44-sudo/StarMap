import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  tileFor, decodeTile, valueAt, ratioFromCompressed, zoneOf, milkyWay, starsFor,
  BANDS, bandOf, pickBest, roadType, wayForSegment, navUrl, destPoint, ringCandidates,
} from '../js/core.js';

// The atlas author's own lookup (from djlorenz.github.io/astronomy/lp/overlay/dark.html), used as the reference.
function lorenzLookup(data, lat, lng) {
  const lon = ((lng + 180) % 360 + 360) % 360, la = lat + 65;
  const tx = Math.floor(lon / 5) + 1, ty = Math.floor(la / 5) + 1;
  const ix = Math.round(120 * (lon - 5 * (tx - 1) + 1 / 240));
  const iy = Math.round(120 * (la - 5 * (ty - 1) + 1 / 240));
  let change = 0;
  for (let i = 1; i < iy; i++) change += data[600 * i + 1];
  for (let i = 1; i < ix; i++) change += data[600 * (iy - 1) + 1 + i];
  return 128 * data[0] + data[1] + change;
}

test('tileFor matches the atlas tile numbering', () => {
  const t = tileFor(24.4672, 39.6111);
  assert.equal(t.tx, 44);
  assert.equal(t.ty, 18);
  assert.equal(tileFor(80, 0), null); // outside 65S..75N
});

test('decodeTile + valueAt equal the atlas author lookup', () => {
  const data = new Int8Array(360001);
  let s = 7;
  for (let i = 0; i < data.length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; data[i] = (s % 7) - 3; }
  data[0] = 1; data[1] = 20;
  const grid = decodeTile(data);
  for (const [lat, lng] of [[20.0001, 35.0001], [24.4672, 39.6111], [24.99, 39.99], [22.5, 37.3]]) {
    assert.equal(valueAt(grid, lat, lng), lorenzLookup(data, lat, lng), `${lat},${lng}`);
  }
});

test('zoneOf follows the atlas thresholds', () => {
  assert.equal(zoneOf(0.005), '0');
  assert.equal(zoneOf(0.05), '1a');
  assert.equal(zoneOf(0.5), '3a');
  assert.equal(zoneOf(2), '4b');
  assert.equal(zoneOf(50), '7b');
  assert.ok(Math.abs(ratioFromCompressed(0)) < 1e-12);
});

test('milkyWay: clear up to 3b, faint 4a..5a, none from 5b', () => {
  assert.equal(milkyWay('1a'), 'واضحة');
  assert.equal(milkyWay('3b'), 'واضحة');
  assert.equal(milkyWay('4a'), 'باهتة');
  assert.equal(milkyWay('5a'), 'باهتة');
  assert.equal(milkyWay('5b'), 'لا');
  assert.equal(milkyWay('7b'), 'لا');
});

test('starsFor: thousands in the dark, under 100 in a city, always decreasing', () => {
  const dark = starsFor(0.005), city = starsFor(80);
  assert.ok(dark >= 2000 && dark <= 3500, `dark=${dark}`);
  assert.ok(city < 100, `city=${city}`);
  let prev = Infinity;
  for (const r of [0.001, 0.05, 0.3, 1, 3, 9, 27, 60, 150]) { const n = starsFor(r); assert.ok(n <= prev); prev = n; }
});

test('bands are 4 separate rings', () => {
  assert.equal(BANDS.length, 4);
  assert.equal(bandOf(10 * 60), 0);
  assert.equal(bandOf(45 * 60), 1);
  assert.equal(bandOf(90 * 60), 2);
  assert.equal(bandOf(150 * 60), 3);
  assert.equal(bandOf(200 * 60), -1);
});

test('pickBest: darkest per band, ties go to the shorter drive', () => {
  const c = (ratio, dur, id) => ({ ratio, zone: zoneOf(ratio), duration: dur, id });
  const best = pickBest([
    c(5, 600, 'a'), c(3, 1200, 'b'),            // band 0: b is darker
    c(0.02, 3500, 'far'), c(0.021, 2000, 'near'), // band 1: same zone, near wins
    c(0.4, 5000, 'x'),                          // band 2
  ]);
  assert.equal(best[0].id, 'b');
  assert.equal(best[1].id, 'near');
  assert.equal(best[2].id, 'x');
  assert.equal(best[3], null);
});

test('roadType reads OSM tags', () => {
  assert.equal(roadType({ highway: 'primary', surface: 'asphalt' }).label, 'مسفلت');
  assert.equal(roadType({ highway: 'unclassified', surface: 'gravel' }).label, 'ترابي');
  assert.equal(roadType({ highway: 'track' }).label, 'ترابي');
  assert.equal(roadType({ highway: 'trunk' }).label, 'مسفلت');
  assert.equal(roadType({ highway: 'unclassified' }).label, 'غير معروف');
  assert.equal(roadType(null).label, 'غير معروف');
});

test('navUrl opens Google Maps driving directions', () => {
  const u = navUrl({ lat: 24.5, lng: 39.6 }, { lat: 25, lng: 40 });
  assert.match(u, /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1/);
  assert.match(u, /origin=24\.5\d*%2C39\.6/);
  assert.match(u, /destination=25\.?\d*%2C40/);
  assert.match(u, /travelmode=driving/);
});

test('destPoint and ringCandidates', () => {
  const p = destPoint({ lat: 24, lng: 39 }, 0, 111.2);
  assert.ok(Math.abs(p.lat - 25) < 0.01 && Math.abs(p.lng - 39) < 0.01);
  const cs = ringCandidates({ lat: 24.47, lng: 39.61 }, 330);
  assert.ok(cs.length > 200 && cs.length < 700, `n=${cs.length}`);
});

test('wayForSegment picks the way that holds both snapped nodes', () => {
  const ways = [
    { nodes: [1, 2, 3], tags: { highway: 'residential' } },
    { nodes: [5, 2, 9], tags: { highway: 'primary', surface: 'asphalt' } },
    { nodes: [2, 8], tags: { highway: 'footway' } },
  ];
  assert.equal(wayForSegment(ways, 2, 9).highway, 'primary');
  assert.equal(wayForSegment(ways, 2, 2).highway, 'primary'); // same node twice: best car road
  assert.equal(wayForSegment([{ nodes: [1], tags: { highway: 'footway' } }], 1, 1), null);
});
