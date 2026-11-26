import { test } from 'node:test';
import assert from 'node:assert/strict';
import { datesBetween, localNoon, nightInfo, cloudOver, rateNight, bestNight } from '../js/night.js';

const H = 3600e3;
// Fake sky at longitude 0: full dark 19:00 → 05:00. Moon is up 22:00 → 02:00.
const hourOfDay = (t) => ((t.getTime() / H) % 24 + 24) % 24;
const fake = (moonUp = (h) => h >= 22 || h < 2, fraction = 0.5) => ({
  sunTimes: (noon) => ({ night: new Date(noon.getTime() + 7 * H), nightEnd: new Date(noon.getTime() - 7 * H) }),
  moonAltitude: (t) => (moonUp(hourOfDay(t)) ? 0.3 : -0.3),
  moonFraction: () => fraction,
});

test('datesBetween is inclusive and capped', () => {
  assert.deepEqual(datesBetween('2026-11-30', '2026-12-02'), ['2026-11-30', '2026-12-01', '2026-12-02']);
  assert.equal(datesBetween('2026-01-01', '2027-01-01', 60).length, 60);
  assert.deepEqual(datesBetween('2026-12-05', '2026-12-01'), []);
});

test('localNoon shifts by longitude (15° = 1 hour)', () => {
  assert.equal(localNoon('2026-12-01', 0).toISOString(), '2026-12-01T12:00:00.000Z');
  assert.equal(localNoon('2026-12-01', 45).toISOString(), '2026-12-01T09:00:00.000Z');
});

test('nightInfo: dark window, moonless time, best window and moon events', () => {
  const n = nightInfo('2026-12-01', 24, 0, fake());
  assert.equal(n.noDark, false);
  assert.equal(n.darkStart.toISOString(), '2026-12-01T19:00:00.000Z');
  assert.equal(n.darkEnd.toISOString(), '2026-12-02T05:00:00.000Z');
  assert.equal(n.darkMin, 600);
  assert.ok(Math.abs(n.moonlessMin - 360) <= 10, `moonless=${n.moonlessMin}`);
  assert.equal(n.bestStart.toISOString(), '2026-12-01T19:00:00.000Z');
  assert.ok(Math.abs(n.bestEnd - new Date('2026-12-01T22:00:00Z')) <= 5 * 60e3);
  assert.deepEqual(n.moonEvents.map((e) => e.type), ['rise', 'set']);
  assert.equal(n.moonState, 'mixed');
});

test('nightInfo: moon down all night / up all night / no full darkness', () => {
  assert.equal(nightInfo('2026-12-01', 24, 0, fake(() => false)).moonState, 'down');
  assert.equal(nightInfo('2026-12-01', 24, 0, fake(() => false)).moonlessMin, 600);
  const up = nightInfo('2026-12-01', 24, 0, fake(() => true, 0.99));
  assert.equal(up.moonState, 'up');
  assert.equal(up.moonlessMin, 0);
  assert.equal(up.bestStart, null);
  const noDark = nightInfo('2026-06-21', 60, 0, { ...fake(), sunTimes: () => ({ night: new Date(NaN), nightEnd: new Date(NaN) }) });
  assert.equal(noDark.noDark, true);
});

test('cloudOver averages the hours that overlap the window', () => {
  const t0 = Date.UTC(2026, 11, 1, 18) / 1000;
  const hourly = { time: [t0, t0 + 3600, t0 + 7200, t0 + 10800], cloud_cover: [100, 20, 40, 90] };
  assert.equal(cloudOver(hourly, new Date('2026-12-01T19:00:00Z'), new Date('2026-12-01T21:00:00Z')), 30);
  assert.equal(cloudOver(hourly, new Date('2026-12-05T19:00:00Z'), new Date('2026-12-05T21:00:00Z')), null);
});

test('rateNight and bestNight', () => {
  assert.equal(rateNight({ noDark: false, moonlessMin: 600 }, 0).label, 'ممتازة');
  assert.equal(rateNight({ noDark: false, moonlessMin: 600 }, 60).label, 'جيدة');
  assert.equal(rateNight({ noDark: false, moonlessMin: 120 }, null).label, 'متوسطة');
  assert.equal(rateNight({ noDark: false, moonlessMin: 30 }, 0).label, 'ضعيفة');
  assert.equal(rateNight({ noDark: true }, 0).label, 'لا ظلام كامل');
  const nights = [{ date: 'a', score: 2 }, { date: 'b', score: 6 }, { date: 'c', score: 6 }];
  assert.equal(bestNight(nights).date, 'b');
});
