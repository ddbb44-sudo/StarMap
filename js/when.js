// Tab «متى؟»: rank the nights in a date range for the selected place.
import { datesBetween, nightInfo, cloudOver, rateNight, bestNight } from './night.js';

const $ = (id) => document.getElementById(id);
const SunCalc = window.SunCalc;
const SKY = {
  sunTimes: (d, lat, lng) => SunCalc.getTimes(d, lat, lng),
  moonAltitude: (d, lat, lng) => SunCalc.getMoonPosition(d, lat, lng).altitude,
  moonFraction: (d) => SunCalc.getMoonIllumination(d).fraction,
};
const MAX_NIGHTS = 60;

let place = null, active = false, seq = 0;
const weatherCache = new Map();

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

// Default range: tonight + 13 nights.
const today = new Date();
$('from').value = ymd(today);
$('to').value = ymd(addDays(today, 13));
for (const id of ['from', 'to']) $(id).addEventListener('change', () => active && render());

const escapeHtml = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const timeFmt = (tz) => new Intl.DateTimeFormat('ar-SA-u-nu-latn-ca-gregory', { hour: 'numeric', minute: '2-digit', timeZone: tz });
const dayFmt = new Intl.DateTimeFormat('ar-SA-u-nu-latn-ca-gregory', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const fmtDay = (dateStr) => dayFmt.format(new Date(`${dateStr}T12:00:00Z`));
function fmtHours(min) {
  const h = Math.floor(min / 60), m = min % 60;
  if (!h) return `${m} د`;
  return m ? `${h} س ${m} د` : `${h} س`;
}

// Moon icon: lit part from the fraction (shape only, not the exact side).
function moonIcon(f) {
  const r = 7, cx = 8, cy = 8, rx = Math.abs(1 - 2 * f) * r;
  const lit = f < 0.02 ? '' : f > 0.98 ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#f4f1e6"/>`
    : `<path d="M${cx},${cy - r} A${r},${r} 0 0 1 ${cx},${cy + r} A${rx},${r} 0 0 ${f < 0.5 ? 0 : 1} ${cx},${cy - r}Z" fill="#f4f1e6"/>`;
  return `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="${cx}" cy="${cy}" r="${r}" fill="#2a3360"/>${lit}</svg>`;
}

function moonText(n, t) {
  if (n.moonState === 'down') return 'غائب طوال الليل';
  if (n.moonState === 'up') return 'طالع طوال الليل';
  return n.moonEvents.map((e) => `${e.type === 'rise' ? 'يطلع' : 'يغيب'} ${t.format(e.at)}`).join(' · ');
}

async function weatherFor(p) {
  const key = `${p.lat.toFixed(2)},${p.lng.toFixed(2)}`;
  if (!weatherCache.has(key)) {
    weatherCache.set(key, (async () => {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${p.lat.toFixed(4)}&longitude=${p.lng.toFixed(4)}&hourly=cloud_cover&forecast_days=16&timezone=auto&timeformat=unixtime`;
      const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error(`Open-Meteo ${r.status}`);
      return r.json();
    })().catch(() => { weatherCache.delete(key); return null; }));
  }
  return weatherCache.get(key);
}

function setStatus(text, isError = false) {
  $('status').textContent = text;
  $('status').classList.toggle('error', isError);
}

export function setPlace(p) { place = p; if (active) render(); }
export function setActive(on) { active = on; if (on) render(); }

async function render() {
  const my = ++seq;
  $('best').hidden = true; $('nights').hidden = true; $('when-note').hidden = true;
  if (!place) return setStatus('حدد مكاناً على الخريطة أولاً، أو اضغط «موقعي».');
  if (!SunCalc) return setStatus('تعذّر تحميل مكتبة حساب القمر. أعد تحميل الصفحة.', true);
  const dates = datesBetween($('from').value, $('to').value, MAX_NIGHTS);
  if (!dates.length) return setStatus('تاريخ البداية بعد تاريخ النهاية.', true);

  setStatus('أحسب الليالي…');
  const w = await weatherFor(place);
  if (my !== seq) return;
  const tz = w?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const t = timeFmt(tz);

  const nights = dates.map((d) => {
    const n = nightInfo(d, place.lat, place.lng, SKY);
    const from = n.bestStart || n.darkStart, to = n.bestEnd || n.darkEnd;
    const cloud = w && !n.noDark ? cloudOver(w.hourly, from, to) : null;
    return { ...n, cloud, ...rateNight(n, cloud) };
  });
  const best = bestNight(nights);

  if (best && best.score > 0) {
    $('best').innerHTML = `<div class="label">أفضل ليلة</div>
      <div class="value">${fmtDay(best.date)}</div>
      <div class="sub">من ${t.format(best.bestStart)} إلى ${t.format(best.bestEnd)} · ${fmtHours(best.moonlessMin)} بلا قمر
      · ${best.cloud == null ? 'لا توقع للغيوم' : `غيوم ${best.cloud}%`}</div>`;
    $('best').hidden = false;
  }

  $('nights').querySelector('tbody').innerHTML = nights.map((n) => {
    const window = n.noDark ? 'لا ظلام كامل' : n.bestStart ? `${t.format(n.bestStart)} – ${t.format(n.bestEnd)}` : '—';
    return `<tr class="${n === best && n.score > 0 ? 'top' : ''}">
      <td class="c-dest"><span class="dest">${fmtDay(n.date)}</span></td>
      <td data-label="أفضل وقت" class="c-drive">${window}</td>
      <td data-label="بلا قمر">${n.noDark ? '—' : fmtHours(n.moonlessMin)}<span class="sub">${n.noDark ? '' : `من ${fmtHours(n.darkMin)} ظلام`}</span></td>
      <td data-label="القمر"><span class="moon">${moonIcon(n.fraction)}${Math.round(n.fraction * 100)}%</span><span class="sub">${n.noDark ? '' : escapeHtml(moonText(n, t))}</span></td>
      <td data-label="الغيوم" title="${n.cloud == null ? 'لا يوجد توقع طقس لهذه الليلة' : 'متوسط الغيوم في أفضل وقت'}">${n.cloud == null ? '—' : `${n.cloud}%`}</td>
      <td data-label="التقييم"><span class="rate lv${n.level}"><span class="dots"><i></i><i></i><i></i><i></i></span>${n.label}</span></td>
    </tr>`;
  }).join('');
  $('nights').hidden = false; $('when-note').hidden = false;
  const extra = $('to').value > ymd(addDays(today, 15)) ? ' الغيوم غير متاحة بعد 16 يوماً.' : '';
  setStatus(`${nights.length} ليلة · بتوقيت ${tz}.${w ? '' : ' تعذّر جلب توقع الطقس.'}${extra}`, !w);
}
