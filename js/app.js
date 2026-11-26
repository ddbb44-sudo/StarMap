import { ZONES, fmtDuration, fmtKm, fmtStars, navUrl } from './core.js';
import { compare, roadTypes, routeLine, skyAt, LP_YEAR } from './engine.js';
import * as when from './when.js';

const $ = (id) => document.getElementById(id);
const L = window.L;

// ---------- Map ----------
const map = L.map('map', { center: [24.4672, 39.6111], zoom: 8, zoomControl: true, worldCopyJump: true });
const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);
const lp = L.tileLayer(`https://djlorenz.github.io/astronomy/image_tiles/tiles${LP_YEAR}/tile_{z}_{x}_{y}.png`, {
  minZoom: 2, maxNativeZoom: 8, maxZoom: 19, tileSize: 1024, zoomOffset: -2, opacity: 0.5,
  attribution: `<a href="https://djlorenz.github.io/astronomy/lp/">Light Pollution Atlas ${LP_YEAR}</a>`,
  errorTileUrl: `https://djlorenz.github.io/astronomy/image_tiles/tiles${LP_YEAR}/black.png`,
}).addTo(map);
L.control.layers({ 'OpenStreetMap': osm }, { 'ظلام السماء': lp }, { position: 'topright' }).addTo(map);
L.control.scale({ metric: true, imperial: false, position: 'bottomright' }).addTo(map);
// Keep Leaflet's idea of the map size right when the layout changes (phone rotation, panel switch).
new ResizeObserver(() => map.invalidateSize()).observe($('map'));
if (location.search.includes('debug')) window.starmap = map;

$('legend-bar').innerHTML = ZONES.map(([z, , c]) => `<span style="background:${c}" title="${z}"></span>`).join('');

const pinIcon = (text, color) => L.divIcon({
  className: '', iconSize: [28, 28], iconAnchor: [14, 28], popupAnchor: [0, -26],
  html: `<div class="pin" style="background:${color}"><span>${text}</span></div>`,
});
const ME_COLOR = '#ffd479', DEST_COLOR = '#7aa2ff';

let tab = 'where';
let origin = null, originMarker = null, destLayer = L.layerGroup().addTo(map), destMarkers = [], routeLines = [], running = false;
const ROUTE_STYLE = { color: '#7aa2ff', weight: 3, opacity: 0.55 };
const ROUTE_ACTIVE = { color: '#ffd479', weight: 5, opacity: 0.95 };
const isPhone = () => window.matchMedia('(max-width: 860px)').matches;

function status(text, isError = false) {
  $('status').textContent = text;
  $('status').classList.toggle('error', isError);
}
function progress(done, total) {
  const bar = $('progress');
  bar.style.display = total ? 'block' : 'none';
  bar.firstElementChild.style.width = total ? `${Math.round((done / total) * 100)}%` : '0';
}

const escapeHtml = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const skyLine = (s) => `${fmtStars(s.stars)} نجمة · درب التبانة: ${s.milkyWay} · النطاق ${s.zone}`;

async function setOrigin(latlng, { pan = false } = {}) {
  origin = { lat: +latlng.lat.toFixed(5), lng: +L.Util.wrapNum(latlng.lng, [-180, 180], true).toFixed(5) };
  history.replaceState(null, '', `#${origin.lat},${origin.lng}${tab === 'when' ? '/when' : ''}`);
  when.setPlace(origin);
  if (!originMarker) originMarker = L.marker(origin, { icon: pinIcon('★', ME_COLOR), zIndexOffset: 1000 }).addTo(map);
  else originMarker.setLatLng(origin);
  if (pan) map.setView(origin, Math.max(map.getZoom(), 9));
  destLayer.clearLayers(); destMarkers = []; routeLines = [];
  $('results').hidden = true; $('note').hidden = true;
  $('compare').disabled = running;
  $('here-text').textContent = 'جاري قراءة ظلام السماء…';
  try {
    const [s] = await skyAt([origin]);
    if (!s) { $('here-text').textContent = 'هذا المكان خارج الأطلس (65° جنوباً إلى 75° شمالاً).'; $('compare').disabled = true; return; }
    $('here-text').innerHTML = `<div class="stats"><span><b class="stars">${fmtStars(s.stars)}</b> نجمة</span>
      <span>درب التبانة: <span class="chip mw-${s.milkyWay}">${s.milkyWay}</span></span>
      <span><span class="zone-dot" style="background:${s.color}"></span>النطاق ${s.zone}</span></div>
      <span class="sub">${origin.lat}, ${origin.lng}</span>`;
    originMarker.bindPopup(`<b>مكاني</b><br>${skyLine(s)}`);
    if (tab === 'where') status('');
  } catch (e) {
    $('here-text').textContent = 'تعذّر تحميل بيانات الأطلس.';
    status(String(e.message || e), true);
  }
}

map.on('click', (e) => { if (!running) setOrigin(e.latlng); });

$('locate').addEventListener('click', () => {
  if (!navigator.geolocation) return status('المتصفح لا يدعم تحديد الموقع.', true);
  status('جاري تحديد موقعك…');
  navigator.geolocation.getCurrentPosition(
    (p) => setOrigin({ lat: p.coords.latitude, lng: p.coords.longitude }, { pan: true }),
    (err) => status(err.code === 1 ? 'لم يُسمح بالوصول إلى الموقع. اضغط على الخريطة بدلاً منه.' : 'تعذّر تحديد الموقع. اضغط على الخريطة بدلاً منه.', true),
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
  );
});

// ---------- Compare ----------
function rowHtml(i, p, isMine, prev) {
  const name = isMine ? 'مكاني' : p.band.label;
  const num = isMine ? '<span class="num me">★</span>' : `<span class="num">${i}</span>`;
  if (p.empty) {
    return `<tr class="empty-row"><td class="c-dest" data-label=""><span class="dest">${num}${name}</span></td>
      <td colspan="5" data-label="">لا توجد نقطة طريق في هذه المدة.</td></tr>`;
  }
  return `<tr data-i="${i}" class="${isMine ? 'mine' : ''}">
    <td class="c-dest"><span class="dest">${num}<span>${name}<span class="sub"><span class="zone-dot" style="background:${p.color}"></span>النطاق ${p.zone}${prev && !prev.empty && prev.zone === p.zone ? '<span class="hint">ليست أظلم من السابقة</span>' : ''}</span></span></span></td>
    <td data-label="النجوم"><span class="stars">${fmtStars(p.stars)}</span></td>
    <td data-label="درب التبانة"><span class="chip mw-${p.milkyWay}">${p.milkyWay}</span></td>
    <td data-label="بالسيارة" class="c-drive">${isMine ? '—' : `${fmtDuration(p.duration)}<span class="sub">${fmtKm(p.distance)} بالطريق</span>`}</td>
    <td data-label="الطريق" class="c-road">${isMine ? '—' : '<span class="road-wait">…</span>'}</td>
    <td class="c-nav">${isMine ? '' : `<a class="btn nav" href="${navUrl(origin, p)}" target="_blank" rel="noopener">ملاحة ↗</a>`}</td>
  </tr>`;
}

$('compare').addEventListener('click', async () => {
  if (!origin || running) return;
  running = true;
  $('compare').disabled = true; $('locate').disabled = true;
  destLayer.clearLayers(); destMarkers = []; routeLines = [];
  $('results').hidden = true; $('note').hidden = true;
  status('أبحث عن أظلم نقطة على الطرق حولك…');
  const from = { ...origin };
  try {
    const r = await compare(from, (d, n) => progress(d, n));
    const tbody = $('results').querySelector('tbody');
    tbody.innerHTML = rowHtml(0, r.mine, true) + r.bands.map((b, i) => rowHtml(i + 1, b, false, r.bands[i - 1])).join('');
    $('results').hidden = false; $('note').hidden = false;

    const found = [];
    r.bands.forEach((b, i) => {
      if (b.empty) return;
      const m = L.marker(b, { icon: pinIcon(String(i + 1), DEST_COLOR) })
        .bindPopup(`<b>${i + 1} · ${b.band.label}</b><br>${skyLine(b)}<br>${fmtDuration(b.duration)} · ${fmtKm(b.distance)}<br><a href="${navUrl(from, b)}" target="_blank" rel="noopener">ملاحة في خرائط Google ↗</a>`)
        .addTo(destLayer);
      destMarkers[i + 1] = m;
      found.push({ b, i: i + 1 });
    });
    destMarkers[0] = originMarker;
    map.invalidateSize();
    map.fitBounds(L.latLngBounds([from, ...found.map((f) => f.b)]).pad(0.15));
    status(`فحصت ${r.checked} نقطة على الطرق. اضغط أي صف لترى طريقه على الخريطة.`);
    progress(0, 0);
    if (isPhone()) $('results').scrollIntoView({ behavior: 'smooth', block: 'start' });

    // Draw the road path to each point, so it is clear the times are by car on roads.
    for (const f of found) {
      try {
        routeLines[f.i] = L.polyline(await routeLine(from, f.b), ROUTE_STYLE).addTo(destLayer).bringToBack();
      } catch { /* the marker is still there */ }
    }

    // Road surface arrives later (Overpass is slow).
    const roads = await roadTypes(found.map((f) => f.b));
    found.forEach((f, k) => {
      const cell = tbody.querySelector(`tr[data-i="${f.i}"] .c-road`);
      if (!cell) return;
      const name = [roads[k].ref, roads[k].name].filter(Boolean).join(' · ');
      cell.innerHTML = `${roads[k].label}${name ? `<span class="sub">${escapeHtml(name)}</span>` : ''}`;
      cell.title = roads[k].how;
    });
  } catch (e) {
    status(`تعذّرت المقارنة: ${e.message || e}`, true);
    progress(0, 0);
  } finally {
    running = false;
    $('compare').disabled = !origin; $('locate').disabled = false;
  }
});

$('results').querySelector('tbody').addEventListener('click', (e) => {
  if (e.target.closest('a')) return;
  const tr = e.target.closest('tr[data-i]');
  const m = tr && destMarkers[+tr.dataset.i];
  if (!m) return;
  const i = +tr.dataset.i, line = routeLines[i];
  routeLines.forEach((l) => l?.setStyle(ROUTE_STYLE));
  if (line) { line.setStyle(ROUTE_ACTIVE).bringToFront(); map.flyToBounds(line.getBounds(), { paddingTopLeft: [30, 120], paddingBottomRight: [30, 30], duration: 0.6 }); }
  else map.flyTo(m.getLatLng(), Math.max(map.getZoom(), 10), { duration: 0.6 });
  m.openPopup();
  if (isPhone()) $('map').scrollIntoView({ behavior: 'smooth' });
});

// ---------- Tabs ----------
function showTab(name) {
  tab = name;
  document.querySelectorAll('[data-tab]').forEach((el) => { el.hidden = el.dataset.tab !== name; });
  document.querySelectorAll('.tab[data-go]').forEach((b) => b.toggleAttribute('aria-current', b.dataset.go === name));
  document.querySelectorAll('.tab[aria-current]').forEach((b) => b.setAttribute('aria-current', 'page'));
  if (origin) history.replaceState(null, '', `#${origin.lat},${origin.lng}${name === 'when' ? '/when' : ''}`);
  if (!running) status('');
  when.setActive(name === 'when');
}
document.querySelectorAll('.tab[data-go]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.go)));

// Restore from the link: #lat,lng or #lat,lng/when
const m = location.hash.match(/^#(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(\/when)?/);
if (m?.[3]) tab = 'when';
if (m) setOrigin({ lat: +m[1], lng: +m[2] }, { pan: true });
showTab(tab);
