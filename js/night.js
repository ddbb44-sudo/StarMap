// «متى؟»: one night = full darkness (sun 18° below the horizon) from the evening of a date
// to the next morning. Pure functions. The sky provider `A` is passed in:
//   A.sunTimes(date, lat, lng) -> { night, nightEnd }   (astronomical dusk / dawn)
//   A.moonAltitude(date, lat, lng) -> radians
//   A.moonFraction(date) -> 0..1 (lit part of the moon)
// In the page A comes from SunCalc. In the tests it is a fake sky.

const MIN = 60e3, DAY = 86400e3;
const valid = (d) => d instanceof Date && !Number.isNaN(d.getTime());

export function datesBetween(from, to, max = 60) {
  const out = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`) && out.length < max; t += DAY) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

// Solar noon of a calendar date at a longitude (no time-zone data needed).
export function localNoon(dateStr, lng) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12) - (lng / 15) * 3600e3);
}

export function nightInfo(dateStr, lat, lng, A, stepMin = 5) {
  const noon = localNoon(dateStr, lng);
  const fraction = A.moonFraction(new Date(noon.getTime() + DAY / 2));
  const start = A.sunTimes(noon, lat, lng).night;
  const end = A.sunTimes(new Date(noon.getTime() + DAY), lat, lng).nightEnd;
  if (!valid(start) || !valid(end) || end <= start) return { date: dateStr, noDark: true, fraction, moonlessMin: 0 };

  const step = stepMin * MIN;
  const samples = [];
  for (let t = start.getTime(); t < end.getTime(); t += step) samples.push({ t, up: A.moonAltitude(new Date(t), lat, lng) > 0 });

  let moonless = 0, best = null, run = null;
  const events = [];
  samples.forEach((s, i) => {
    const len = Math.min(step, end.getTime() - s.t);
    if (i > 0 && s.up !== samples[i - 1].up) events.push({ type: s.up ? 'rise' : 'set', at: new Date(s.t) });
    if (!s.up) {
      moonless += len;
      run = run ? { ...run, to: s.t + len } : { from: s.t, to: s.t + len };
      if (!best || run.to - run.from > best.to - best.from) best = { ...run };
    } else run = null;
  });
  const ups = samples.filter((s) => s.up).length;
  return {
    date: dateStr, noDark: false, fraction,
    darkStart: start, darkEnd: end, darkMin: Math.round((end - start) / MIN),
    moonlessMin: Math.round(moonless / MIN),
    bestStart: best ? new Date(best.from) : null, bestEnd: best ? new Date(best.to) : null,
    moonEvents: events,
    moonState: ups === 0 ? 'down' : ups === samples.length ? 'up' : 'mixed',
  };
}

// Mean cloud cover (%) over a time window. hourly.time is unix seconds (Open-Meteo, timeformat=unixtime).
export function cloudOver(hourly, from, to) {
  const vals = [];
  hourly.time.forEach((sec, i) => {
    const t = sec * 1000;
    if (t < to.getTime() && t + 3600e3 > from.getTime() && hourly.cloud_cover[i] != null) vals.push(hourly.cloud_cover[i]);
  });
  return vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
}

// Score = moonless dark hours × clear part of the sky. Unknown clouds count as clear.
export function rateNight(info, cloud) {
  if (info.noDark) return { score: 0, label: 'لا ظلام كامل', level: 0 };
  const score = (info.moonlessMin / 60) * (cloud == null ? 1 : 1 - cloud / 100);
  const [label, level] = score >= 5 ? ['ممتازة', 4] : score >= 3 ? ['جيدة', 3] : score >= 1.5 ? ['متوسطة', 2] : ['ضعيفة', 1];
  return { score, label, level };
}

// Highest score; on a tie the earlier night.
export function bestNight(nights) {
  return nights.reduce((a, b) => (b.score > a.score ? b : a), nights[0]);
}
