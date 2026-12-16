const API = '/api';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

async function api(path, opts = {}) {
  const res = await fetch(API + path, {
    headers: { 'Content-Type': 'application/json' }, ...opts,
  });
  if (!res.ok && res.status >= 500) throw new Error(`${res.status}`);
  return res.json();
}

const money = (n, c = 'USD') => {
  if (n == null || isNaN(n)) return '—';
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: c, maximumFractionDigits: 0 }).format(n); }
  catch { return `${c} ${Number(n).toLocaleString()}`; }
};
const when = (t) => t ? new Date(t).toLocaleString() : '—';
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

// Static service metadata (health/status comes live from the gateway).
const SERVICE_META = {
  shipment: { port: 4001, role: 'Owns shipments · starts the saga' },
  compliance: { port: 4003, role: 'Duty, landed cost & sanctions screening' },
  booking: { port: 4002, role: 'Carrier selection & multimodal routing' },
  documentation: { port: 4004, role: 'B/L, invoice, CoO, packing list' },
  finance: { port: 4005, role: 'Letters of Credit (UCP 600)' },
  tracking: { port: 4006, role: 'Track-and-trace milestones' },
  notification: { port: 4007, role: 'Event fan-out (subscribes to #)' },
  workflow: { port: 4008, role: 'Saga orchestrator & human-task queue' },
};

// ---- Navigation -----------------------------------------------------------
function showView(view) {
  $$('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  $$('.view').forEach((v) => v.classList.remove('active'));
  $('#view-' + view).classList.add('active');
  window.scrollTo(0, 0);
  onView(view);
}
$$('.nav-item').forEach((btn) => btn.addEventListener('click', () => showView(btn.dataset.view)));
// "Start the demo" and any other in-page jump buttons
$$('[data-goto]').forEach((btn) => btn.addEventListener('click', () => showView(btn.dataset.goto)));

function onView(view) {
  if (view === 'assistant') loadAssistant();
  if (view === 'overview') loadHealth();
  if (view === 'customs') loadCustomsDesk();
  if (view === 'finance-desk') loadBankDesk();
  if (view === 'workflow') loadSagaBoard();
  if (view === 'map') loadMap();
  if (view === 'analytics') loadAnalytics();
  if (view === 'shipments') loadShipments();
  if (view === 'events') loadEvents();
}

// ---- Live Map -------------------------------------------------------------
// Port gazetteer (lat, lng) for every port the platform ships through.
const PORTS = {
  'shanghai': [31.23, 121.47], 'hamburg': [53.55, 9.99], 'mumbai': [19.08, 72.88],
  'new york': [40.71, -74.01], 'haiphong': [20.86, 106.68], 'rotterdam': [51.92, 4.48],
  'nagoya': [35.18, 136.91], 'los angeles': [33.74, -118.27], 'santos': [-23.96, -46.33],
  'le havre': [49.49, 0.11], 'singapore': [1.35, 103.82], 'shenzhen': [22.54, 114.06],
  'felixstowe': [51.96, 1.35], 'chicago': [41.88, -87.63], 'tokyo': [35.68, 139.69],
  'chennai': [13.08, 80.27], 'jebel ali': [25.01, 55.06], 'ningbo': [29.87, 121.54],
  'marseille': [43.30, 5.37], 'yokohama': [35.44, 139.64], 'sydney': [-33.87, 151.21],
  'da nang': [16.05, 108.22], 'houston': [29.76, -95.37], 'bremerhaven': [53.54, 8.58],
  'nhava sheva': [18.95, 72.95], 'qingdao': [36.07, 120.38], 'st petersburg': [59.93, 30.34],
  'long beach': [33.75, -118.19], 'bangalore': [12.97, 77.59], 'london': [51.51, -0.13],
  'busan': [35.10, 129.04], 'antwerp': [51.26, 4.40], 'dubai': [25.20, 55.27],
};
// Country-centroid fallback when a city isn't in the gazetteer.
const COUNTRY_LL = {
  CN: [34, 110], DE: [51, 10], IN: [22, 79], US: [39, -98], VN: [16, 108], NL: [52, 5],
  JP: [36, 138], BR: [-10, -52], FR: [46, 2], SG: [1.35, 103.8], GB: [53, -2], AE: [24, 54],
  AU: [-25, 134], RU: [60, 90], KR: [36, 128], IT: [42, 13], ES: [40, -4],
};
function geocode(label) {
  if (!label) return null;
  const parts = String(label).trim().split(/\s+/);
  let cc = null, city = label;
  if (/^[A-Z]{2}$/.test(parts[0])) { cc = parts[0]; city = parts.slice(1).join(' '); }
  const hit = PORTS[city.toLowerCase()];
  if (hit) return hit;
  if (cc && COUNTRY_LL[cc]) return COUNTRY_LL[cc];
  return null;
}
// Build a curved great-circle-ish arc (quadratic bezier, lifted control point).
function arcPts(a, b, n = 28) {
  let [la1, lo1] = a, [la2, lo2] = b;
  while (lo2 - lo1 > 180) lo2 -= 360;   // shortest path across the dateline
  while (lo2 - lo1 < -180) lo2 += 360;
  const mLa = (la1 + la2) / 2, mLo = (lo1 + lo2) / 2;
  const dLa = la2 - la1, dLo = lo2 - lo1;
  const dist = Math.hypot(dLa, dLo);
  const bend = Math.min(0.35, 18 / (dist + 20));
  const cLa = mLa - dLo * bend, cLo = mLo + dLa * bend; // perpendicular lift
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push([u * u * la1 + 2 * u * t * cLa + t * t * la2, u * u * lo1 + 2 * u * t * cLo + t * t * lo2]);
  }
  return out;
}
const MAP_COLOR = (st) => st === 'DELIVERED' ? '#1f7a4d'
  : st === 'ON_HOLD' ? '#bb2d12'
  : ['IN_TRANSIT', 'BOOKED', 'DOCUMENTS_READY'].includes(st) ? '#c5720a' : '#a59c88';

let _map = null, _mapLayer = null, _mapAnim = null, _movers = [];
async function loadMap() {
  const note = $('#mapNote');
  if (!window.L) { note.textContent = 'Map library could not load (no network connection?).'; return; }
  note.textContent = '';
  if (!_map) {
    _map = L.map('worldMap', { zoomControl: false, worldCopyJump: true, minZoom: 2, maxZoom: 7, attributionControl: false })
      .setView([28, 60], 2);
    // Keyless OpenStreetMap tiles, darkened via CSS filter to match the ops aesthetic.
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      { subdomains: 'abc', maxZoom: 7, className: 'map-tiles-dark' }).addTo(_map);
    L.control.zoom({ position: 'bottomright' }).addTo(_map);
    _mapLayer = L.layerGroup().addTo(_map);
  }
  setTimeout(() => _map.invalidateSize(), 60);

  let ships = [];
  try { ships = await api('/shipments'); } catch { /* ignore */ }
  _mapLayer.clearLayers();
  if (_mapAnim) { clearInterval(_mapAnim); _mapAnim = null; }
  _movers = [];
  const ports = {}, bounds = [];

  ships.forEach((s) => {
    const o = geocode(s.origin), d = geocode(s.destination);
    if (!o || !d) return;
    const pts = arcPts(o, d);
    const col = MAP_COLOR(s.status);
    const line = L.polyline(pts, { color: col, weight: 1.7, opacity: 0.8 }).addTo(_mapLayer);
    line.bindTooltip(`${s.reference} · ${s.origin} → ${s.destination} · ${s.status.replace(/_/g, ' ')}`, { sticky: true });
    line.on('click', () => openDrawer(s.id));

    [[o, s.origin], [d, s.destination]].forEach(([p, name]) => {
      bounds.push(pts[p === o ? 0 : pts.length - 1]);
      if (!ports[name]) {
        ports[name] = true;
        L.circleMarker(p, { radius: 3.6, color: '#f0a500', weight: 1, fillColor: '#c5720a', fillOpacity: 0.95 })
          .addTo(_mapLayer).bindTooltip(name, { direction: 'top' });
      }
    });

    if (['IN_TRANSIT', 'BOOKED', 'DOCUMENTS_READY'].includes(s.status) && _movers.length < 18) {
      const m = L.circleMarker(pts[0], { radius: 4, color: '#fff', weight: 1.2, fillColor: col, fillOpacity: 1 }).addTo(_mapLayer);
      _movers.push({ m, pts, i: Math.floor(Math.random() * pts.length) });
    }
  });

  if (bounds.length) _map.fitBounds(bounds, { padding: [34, 34], maxZoom: 4 });
  const delivered = ships.filter((s) => s.status === 'DELIVERED').length;
  const transit = _movers.length;
  $('#mapStats').innerHTML = `<b>${ships.length}</b> shipments · <b>${Object.keys(ports).length}</b> ports · <b>${transit}</b> moving · <b>${delivered}</b> delivered`;

  _mapAnim = setInterval(() => {
    _movers.forEach((mv) => { mv.i = (mv.i + 1) % mv.pts.length; mv.m.setLatLng(mv.pts[mv.i]); });
  }, 110);
}

// ---- Overview / health ----------------------------------------------------
async function loadHealth() {
  let data;
  try { data = await api('/health/services'); }
  catch { data = { services: [] }; }

  const grid = $('#serviceGrid');
  grid.innerHTML = Object.entries(SERVICE_META).map(([key, meta]) => {
    const live = (data.services || []).find((s) => s.service === key);
    const up = live && live.status === 'UP';
    return `<div class="svc">
      <div class="svc-top">
        <span class="svc-name">${key}</span>
        <span class="badge ${up ? 'up' : 'down'}">${up ? 'UP' : 'DOWN'}</span>
      </div>
      <span class="svc-port">:${meta.port}</span>
      <span class="svc-role">${meta.role}</span>
    </div>`;
  }).join('');

  const upCount = (data.services || []).filter((s) => s.status === 'UP').length;
  const total = Object.keys(SERVICE_META).length;
  const dot = $('#globalHealthDot');
  dot.className = upCount === total ? 'dot-ok' : 'dot-bad';
  $('#globalHealthText').textContent = `${upCount}/${total} services up`;

  let ships = [];
  try { ships = await api('/shipments'); } catch { /* ignore */ }
  const inTransit = ships.filter((s) => ['BOOKED', 'IN_TRANSIT', 'DOCUMENTS_READY'].includes(s.status)).length;
  const held = ships.filter((s) => s.status === 'ON_HOLD').length;
  $('#statRow').innerHTML = `
    <div class="stat"><div class="num accent">${total}</div><div class="lbl">Microservices</div></div>
    <div class="stat"><div class="num ok">${upCount}</div><div class="lbl">Services healthy</div></div>
    <div class="stat"><div class="num">${ships.length}</div><div class="lbl">Shipments</div></div>
    <div class="stat"><div class="num ${held ? 'warn' : ''}">${inTransit} <span style="font-size:14px;color:var(--muted)">/ ${held} held</span></div><div class="lbl">Active / on hold</div></div>`;
}

// ---- Reference data (HS codes + incoterms) --------------------------------
let HS_CACHE = [];
async function loadReference() {
  try {
    HS_CACHE = await api('/reference/hs-codes');
    const opts = HS_CACHE.map((h) => `<option value="${h.code}">${h.code} — ${esc(h.description)}</option>`).join('');
    $('#hsSelect').innerHTML = opts;
    $('#lc_hs').innerHTML = opts;
    // Default the create form to laptops so the HS code matches the default description.
    if (HS_CACHE.find((h) => h.code === '8471.30')) $('#hsSelect').value = '8471.30';
  } catch { /* services still booting */ }

  try {
    const inco = await api('/reference/incoterms');
    $('#incotermRef').innerHTML = Object.entries(inco)
      .map(([code, v]) => `<div class="chip"><b>${code}</b> ${esc(v.name)} · freight: ${v.freightBy}</div>`).join('');
  } catch { /* ignore */ }
}

// ---- Example scenarios (one-click form fill) ------------------------------
const SCENARIOS = {
  standard: {
    origin: 'CN Shanghai', destination: 'DE Hamburg', mode: 'OCEAN', incoterm: 'CIF',
    hsCode: '8471.30', goodsValue: 420000, description: 'Portable laptop computers',
    quantity: 500, weightKg: 2200, currency: 'USD', freight: 8500, insurance: 2100,
    shipperName: 'Shenzhen Tech Exports', shipperCountry: 'CN',
    consigneeName: 'Bavaria Imports GmbH', consigneeCountry: 'DE',
  },
  hold: {
    origin: 'CN Shanghai', destination: 'DE Hamburg', mode: 'AIR', incoterm: 'FOB',
    hsCode: '8517.12', goodsValue: 90000, description: 'Smartphones',
    quantity: 300, weightKg: 600, currency: 'USD', freight: 4000, insurance: 800,
    shipperName: 'Darkwater Freight', shipperCountry: 'CN',
    consigneeName: 'Bavaria Imports GmbH', consigneeCountry: 'DE',
  },
};
$$('.scn').forEach((btn) => btn.addEventListener('click', () => {
  const data = SCENARIOS[btn.dataset.scn];
  const f = $('#shipmentForm');
  for (const [k, v] of Object.entries(data)) { if (f[k]) f[k].value = v; }
  $$('.scn').forEach((b) => b.classList.remove('picked'));
  btn.classList.add('picked');
}));

// Keep the goods description in sync with the HS code the user picks, so the
// cargo isn't stuck on the default ("Portable laptop computers").
const hsSelectEl = $('#hsSelect');
if (hsSelectEl) hsSelectEl.addEventListener('change', () => {
  const hs = HS_CACHE.find((h) => h.code === hsSelectEl.value);
  const f = $('#shipmentForm');
  if (hs && f && f.description) f.description.value = hs.description;
});

// ---- New shipment + saga watcher -----------------------------------------
$('#shipmentForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const payload = {
    origin: f.origin.value, destination: f.destination.value, mode: f.mode.value,
    incoterm: f.incoterm.value, hsCode: f.hsCode.value, currency: f.currency.value,
    description: f.description.value, quantity: +f.quantity.value, weightKg: +f.weightKg.value,
    goodsValue: +f.goodsValue.value, freight: +f.freight.value, insurance: +f.insurance.value,
    shipper: { name: f.shipperName.value, country: f.shipperCountry.value },
    consignee: { name: f.consigneeName.value, country: f.consigneeCountry.value },
  };
  const btn = f.querySelector('button');
  btn.disabled = true; btn.textContent = 'Creating…';
  try {
    const created = await api('/shipments', { method: 'POST', body: JSON.stringify(payload) });
    watchSaga(created.id);
  } catch (err) {
    $('#sagaSteps').classList.remove('empty');
    $('#sagaSteps').innerHTML = `<div class="result-bad">Failed: ${esc(err.message)}. Are the services up yet?</div>`;
  } finally {
    btn.disabled = false; btn.textContent = 'Create shipment & run the workflow';
  }
});

function sagaModel(ov) {
  const s = ov.shipment || {};
  const held = s.status === 'ON_HOLD';
  const hasBooking = ov.booking && !ov.booking.error;
  const hasDocs = (ov.documents || []).length > 0;
  const moving = ['IN_TRANSIT', 'DELIVERED'].includes(s.status) ||
    (ov.tracking || []).some((t) => ['BOOKED', 'DOCS_ISSUED', 'IN_TRANSIT', 'DELIVERED'].includes(t.status));
  const cleared = s.status !== 'SCREENING' && s.status !== 'CREATED' && !held;
  return [
    { title: 'Shipment created', sub: s.reference || '', state: 'done' },
    held
      ? { title: 'Compliance — ON HOLD', sub: s.compliance?.reason || 'Blocked by screening', state: 'hold' }
      : { title: 'Compliance cleared', sub: ov.screening ? `Duty ${(ov.screening.duty_rate * 100).toFixed(1)}% · landed ${money(ov.screening.landed_cost, s.currency)}` : 'screening…', state: cleared ? 'done' : 'pending' },
    { title: 'Carrier booked', sub: hasBooking ? `${ov.booking.carrier} (${ov.booking.mode})` : 'waiting…', state: hasBooking ? 'done' : (held ? 'pending' : 'pending') },
    { title: 'Trade documents issued', sub: hasDocs ? `${ov.documents.length} documents` : 'waiting…', state: hasDocs ? 'done' : 'pending' },
    { title: 'In transit / tracking', sub: moving ? s.status : 'waiting…', state: moving ? 'done' : 'pending' },
  ];
}

function renderSaga(ov) {
  const steps = sagaModel(ov);
  $('#sagaSteps').classList.remove('empty');
  $('#sagaSteps').innerHTML = steps.map((st) => `
    <div class="saga-step ${st.state}">
      <div class="tick">${st.state === 'done' ? '✓' : st.state === 'hold' ? '!' : '○'}</div>
      <div><div class="s-title">${esc(st.title)}</div><div class="s-sub">${esc(st.sub)}</div></div>
    </div>`).join('');
}

let sagaTimer = null;
function watchSaga(id) {
  clearInterval(sagaTimer);
  let ticks = 0;
  const poll = async () => {
    ticks++;
    try {
      const ov = await api('/overview/' + id);
      renderSaga(ov);
      const done = ov.shipment?.status === 'ON_HOLD' ||
        (['IN_TRANSIT', 'DELIVERED'].includes(ov.shipment?.status)) ||
        ((ov.documents || []).length > 0 && (ov.booking && !ov.booking.error));
      if (done || ticks > 25) clearInterval(sagaTimer);
    } catch { /* keep trying */ }
  };
  poll();
  sagaTimer = setInterval(poll, 1500);
}

// ---- Shipments table (searchable + filterable ops console) ----------------
let SHIP_CACHE = [];
let shipFilter = 'ALL';
let shipQuery = '';

async function loadShipments() {
  try { SHIP_CACHE = await api('/shipments'); } catch { /* ignore */ }
  renderStatusFilters();
  renderShipTable();
}

function renderStatusFilters() {
  const counts = SHIP_CACHE.reduce((m, s) => { m[s.status] = (m[s.status] || 0) + 1; return m; }, {});
  const order = ['SCREENING', 'COMPLIANCE_CLEARED', 'BOOKED', 'DOCUMENTS_READY', 'IN_TRANSIT', 'DELIVERED', 'ON_HOLD'];
  const present = order.filter((s) => counts[s]);
  const chips = [`<button class="chip-f ${shipFilter === 'ALL' ? 'on' : ''}" data-f="ALL">All <i>${SHIP_CACHE.length}</i></button>`]
    .concat(present.map((s) => `<button class="chip-f ${shipFilter === s ? 'on' : ''}" data-f="${s}">${s.replace(/_/g, ' ')} <i>${counts[s]}</i></button>`));
  const host = $('#statusFilters');
  host.innerHTML = chips.join('');
  $$('#statusFilters .chip-f').forEach((b) => b.addEventListener('click', () => {
    shipFilter = b.dataset.f; renderStatusFilters(); renderShipTable();
  }));
}

function renderShipTable() {
  const q = shipQuery.trim().toLowerCase();
  const rows = SHIP_CACHE.filter((s) => {
    if (shipFilter !== 'ALL' && s.status !== shipFilter) return false;
    if (!q) return true;
    return [s.reference, s.origin, s.destination, s.description, s.mode, s.incoterm, s.shipper?.name, s.consignee?.name]
      .some((v) => String(v ?? '').toLowerCase().includes(q));
  });
  const tb = $('#shipTable tbody');
  if (!rows.length) {
    tb.innerHTML = `<tr><td colspan="8" class="muted">${SHIP_CACHE.length ? 'No shipments match this filter.' : 'No shipments yet. Create one from "Create Shipment".'}</td></tr>`;
    return;
  }
  tb.innerHTML = rows.map((s) => `
    <tr data-id="${s.id}">
      <td><b>${esc(s.reference)}</b></td>
      <td>${esc(s.origin)} → ${esc(s.destination)}</td>
      <td class="muted-cell">${esc(s.description || '—')}</td>
      <td>${esc(s.mode)}</td>
      <td>${esc(s.incoterm)}</td>
      <td>${money(s.goodsValue, s.currency)}</td>
      <td class="muted-cell">${when(s.createdAt).split(',')[0]}</td>
      <td><span class="st ${s.status}">${esc(s.status.replace(/_/g, ' '))}</span></td>
    </tr>`).join('');
  $$('#shipTable tbody tr').forEach((tr) => tr.addEventListener('click', () => openDrawer(tr.dataset.id)));
}

const shipSearchEl = $('#shipSearch');
if (shipSearchEl) shipSearchEl.addEventListener('input', (e) => { shipQuery = e.target.value; renderShipTable(); });

// ---- Analytics dashboard --------------------------------------------------
function bars(data, opts = {}) {
  // data: [{label, value, sub?}] -> horizontal bar rows
  const max = Math.max(1, ...data.map((d) => d.value));
  const fmt = opts.money ? (v) => money(v) : (v) => v.toLocaleString();
  if (!data.length) return '<p class="muted">No data yet.</p>';
  return data.map((d) => `
    <div class="bar-row">
      <div class="bar-label" title="${esc(d.label)}">${esc(d.label)}</div>
      <div class="bar-track"><div class="bar-fill" style="width:${(d.value / max * 100).toFixed(1)}%"></div></div>
      <div class="bar-val">${d.display != null ? esc(d.display) : fmt(d.value)}</div>
    </div>`).join('');
}

async function loadAnalytics() {
  let ships = [];
  try { ships = await api('/shipments'); } catch { /* ignore */ }

  // Fetch full overviews in parallel for duty / carrier / docs / LC depth.
  const overviews = await Promise.all(ships.map((s) =>
    api('/overview/' + s.id).catch(() => null)));
  const ovById = {};
  overviews.forEach((o) => { if (o && o.shipment) ovById[o.shipment.id] = o; });

  let tradeValue = 0, dutyTax = 0, totalLanded = 0, totalGoods = 0, docsTotal = 0, lcTotal = 0;
  const statusCount = {}, modeCount = {}, incoCount = {}, laneValue = {}, dutyByHs = {}, carrierCount = {};

  for (const s of ships) {
    tradeValue += s.goodsValue || 0;
    statusCount[s.status] = (statusCount[s.status] || 0) + 1;
    modeCount[s.mode] = (modeCount[s.mode] || 0) + 1;
    incoCount[s.incoterm] = (incoCount[s.incoterm] || 0) + 1;
    const lane = `${s.origin} → ${s.destination}`;
    laneValue[lane] = (laneValue[lane] || 0) + (s.goodsValue || 0);

    const ov = ovById[s.id];
    const comp = ov && ov.screening && ov.screening.breakdown;
    if (comp && comp.breakdown) {
      const b = comp.breakdown;
      const d = (b.duty || 0) + (b.importVat || 0);
      dutyTax += d;
      dutyByHs[comp.hsDescription || comp.hsCode] = (dutyByHs[comp.hsDescription || comp.hsCode] || 0) + d;
      if (comp.landedCost && s.goodsValue > 1000) { totalLanded += comp.landedCost; totalGoods += s.goodsValue; }
    }
    if (ov && Array.isArray(ov.documents)) docsTotal += ov.documents.length;
    if (ov && ov.letterOfCredit && !ov.letterOfCredit.error) lcTotal++;
    const bk = ov && ov.booking && !ov.booking.error ? ov.booking : null;
    if (bk && bk.carrier) carrierCount[bk.carrier] = (carrierCount[bk.carrier] || 0) + 1;
  }

  const delivered = statusCount['DELIVERED'] || 0;
  const held = statusCount['ON_HOLD'] || 0;
  const transit = (statusCount['IN_TRANSIT'] || 0) + (statusCount['BOOKED'] || 0) + (statusCount['DOCUMENTS_READY'] || 0);
  const lanes = Object.keys(laneValue).length;
  const upliftPct = totalGoods ? (((totalLanded / totalGoods) - 1) * 100).toFixed(1) + '%' : '—';

  const kpis = [
    { num: money(tradeValue), lbl: 'Trade value moved', cls: 'accent' },
    { num: money(dutyTax), lbl: 'Duty & tax collected', cls: 'ok' },
    { num: ships.length, lbl: 'Total shipments' },
    { num: delivered, lbl: 'Delivered', cls: 'ok' },
    { num: transit, lbl: 'In transit' },
    { num: held, lbl: 'On hold', cls: held ? 'warn' : '' },
    { num: docsTotal, lbl: 'Trade documents' },
    { num: lcTotal, lbl: 'Letters of Credit' },
    { num: lanes, lbl: 'Trade lanes' },
    { num: upliftPct, lbl: 'Avg landed-cost uplift' },
  ];
  $('#kpiBand').innerHTML = kpis.map((k) => `
    <div class="kpi"><div class="kpi-num ${k.cls || ''}">${esc(String(k.num))}</div><div class="kpi-lbl">${esc(k.lbl)}</div></div>`).join('');

  const STATUS_ORDER = ['SCREENING', 'COMPLIANCE_CLEARED', 'BOOKED', 'DOCUMENTS_READY', 'IN_TRANSIT', 'DELIVERED', 'ON_HOLD'];
  $('#chartStatus').innerHTML = bars(STATUS_ORDER.filter((s) => statusCount[s])
    .map((s) => ({ label: s.replace(/_/g, ' '), value: statusCount[s], display: String(statusCount[s]) })));

  $('#chartLane').innerHTML = bars(Object.entries(laneValue).sort((a, b) => b[1] - a[1]).slice(0, 6)
    .map(([label, value]) => ({ label, value })), { money: true });

  $('#chartDuty').innerHTML = bars(Object.entries(dutyByHs).sort((a, b) => b[1] - a[1]).slice(0, 6)
    .map(([label, value]) => ({ label, value })), { money: true });

  $('#chartCarrier').innerHTML = bars(Object.entries(carrierCount).sort((a, b) => b[1] - a[1])
    .map(([label, value]) => ({ label, value, display: String(value) })));

  $('#chartInco').innerHTML = bars(Object.entries(incoCount).sort((a, b) => b[1] - a[1])
    .map(([label, value]) => ({ label, value, display: String(value) })));

  renderModeDonut(modeCount);
}

function renderModeDonut(modeCount) {
  const palette = { OCEAN: '#17140f', AIR: '#c5720a', ROAD: '#1f7a4d' };
  const entries = Object.entries(modeCount).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((a, e) => a + e[1], 0) || 1;
  let acc = 0;
  const stops = entries.map(([mode, n]) => {
    const start = acc / total * 100; acc += n; const end = acc / total * 100;
    return `${palette[mode] || '#a59c88'} ${start.toFixed(1)}% ${end.toFixed(1)}%`;
  }).join(', ');
  const legend = entries.map(([mode, n]) => `
    <div class="d-leg"><span class="sw" style="background:${palette[mode] || '#a59c88'}"></span>${esc(mode)} <b>${n}</b> <span class="muted">(${(n / total * 100).toFixed(0)}%)</span></div>`).join('');
  $('#chartMode').innerHTML = `
    <div class="donut" style="background:conic-gradient(${stops})"><div class="donut-hole"><b>${total}</b><span>ships</span></div></div>
    <div class="donut-legend">${legend}</div>`;
}

// ---- Shipment detail drawer ----------------------------------------------
function costBar(breakdown, currency) {
  const parts = [
    ['Goods', breakdown.goodsValue, '#17140f'],
    ['Freight', breakdown.freight, '#c5720a'],
    ['Insurance', breakdown.insurance, '#a59c88'],
    ['Duty', breakdown.duty, '#e2890f'],
    ['Import VAT', breakdown.importVat, '#bb2d12'],
    ['Brokerage', breakdown.brokerageFee, '#1f7a4d'],
  ].filter((p) => p[1] > 0);
  const total = parts.reduce((a, p) => a + p[1], 0) || 1;
  return `
    <div class="cost-bar">${parts.map((p) => `<div class="cost-seg" style="width:${(p[1] / total * 100).toFixed(2)}%;background:${p[2]}" title="${p[0]}"></div>`).join('')}</div>
    <div class="cost-legend">${parts.map((p) => `<span class="k"><span class="sw" style="background:${p[2]}"></span>${p[0]} — ${money(p[1], currency)}</span>`).join('')}</div>`;
}

async function openDrawer(id) {
  $('#drawer').classList.add('open');
  $('#drawerBackdrop').classList.add('open');
  $('#drawerBody').innerHTML = '<p class="muted">Loading…</p>';
  let ov;
  try { ov = await api('/overview/' + id); }
  catch { $('#drawerBody').innerHTML = '<p class="result-bad">Could not load shipment.</p>'; return; }

  const s = ov.shipment;
  const sc = ov.screening;
  const comp = sc?.breakdown; // full costing object stored as JSON
  const bk = ov.booking && !ov.booking.error ? ov.booking : null;
  const lc = ov.letterOfCredit && !ov.letterOfCredit.error ? ov.letterOfCredit : null;

  let compHtml = '<p class="muted">Awaiting compliance screening…</p>';
  if (s.status === 'ON_HOLD') {
    compHtml = `<div class="result-bad">ON HOLD — ${esc(s.compliance?.reason || 'blocked by screening')}</div>`;
  } else if (comp && comp.breakdown) {
    const b = comp.breakdown;
    compHtml = `
      <div class="kv"><span>HS ${esc(comp.hsCode)} — ${esc(comp.hsDescription)}</span></div>
      <div class="kv"><span>Duty rate</span><b>${(comp.dutyRate * 100).toFixed(1)}%</b></div>
      <div class="kv"><span>Import VAT rate</span><b>${(comp.vatRate * 100).toFixed(0)}%</b></div>
      <div class="kv"><span>Customs value (CIF)</span><b>${money(b.customsValue, s.currency)}</b></div>
      ${costBar(b, s.currency)}
      <div class="landed-total">${money(comp.landedCost, s.currency)} <span style="font-size:13px;color:var(--muted)">total landed cost</span></div>`;
  }

  let bookHtml = '<p class="muted">Not booked yet.</p>';
  if (bk) {
    const route = typeof bk.route === 'string' ? JSON.parse(bk.route) : bk.route;
    bookHtml = `
      <div class="kv"><span>Carrier</span><b>${esc(bk.carrier)} · ${esc(bk.service_level || bk.serviceLevel || '')}</b></div>
      <div class="kv"><span>ETD → ETA</span><b>${when(bk.etd).split(',')[0]} → ${when(bk.eta).split(',')[0]}</b></div>
      <div class="kv"><span>Freight</span><b>${money(bk.freight_cost ?? bk.freightCost, s.currency)}</b></div>
      <div class="legs" style="margin-top:12px">${(route?.legs || []).map((l) => `
        <div class="leg"><span class="leg-mode">${esc(l.mode)} · ${esc(l.type)}</span><br>${esc(l.from)} → ${esc(l.to)}${l.carrier ? ' · ' + esc(l.carrier) : ''}</div>`).join('')}</div>`;
  }

  const docs = ov.documents || [];
  const docHtml = docs.length
    ? docs.map((d) => `<span class="doc-pill" data-doc='${esc(JSON.stringify(d.payload))}'>▤ ${esc(d.type.replace(/_/g, ' '))} · ${esc(d.doc_number)}</span>`).join('')
    : '<p class="muted">Documents generate automatically once booked.</p>';

  const tl = ov.tracking || [];
  const tlHtml = tl.length ? tl.map((t, i) => `
    <div class="tl">
      <div class="tl-col"><div class="tl-dot"></div>${i < tl.length - 1 ? '<div class="tl-line"></div>' : ''}</div>
      <div class="tl-body"><div class="t">${esc(t.status.replace(/_/g, ' '))}</div>
        <div class="s">${esc(t.description || '')}${t.location ? ' · ' + esc(t.location) : ''} · ${when(t.event_time)}</div></div>
    </div>`).join('') : '<p class="muted">No tracking events yet.</p>';

  const lcHtml = lc ? `
    <div class="kv"><span>LC Number</span><b>${esc(lc.lc_number)}</b></div>
    <div class="kv"><span>Amount</span><b>${money(lc.amount, lc.currency)}</b></div>
    <div class="kv"><span>Issuing bank</span><b>${esc(lc.issuing_bank)}</b></div>
    <div class="kv"><span>Status</span><b>${esc(lc.status)}</b></div>`
    : `<p class="muted">No Letter of Credit issued.</p>`;

  $('#drawerBody').innerHTML = `
    <button class="close" onclick="closeDrawer()">✕</button>
    <h2>${esc(s.reference)}</h2>
    <div class="muted">${esc(s.origin)} → ${esc(s.destination)} · ${esc(s.mode)} · ${esc(s.incoterm)}
      · <span class="st ${s.status}">${esc(s.status.replace(/_/g, ' '))}</span></div>

    <h3>Compliance &amp; Landed Cost</h3>${compHtml}
    <h3>Booking &amp; Route</h3>${bookHtml}
    <h3>Trade Documents</h3>${docHtml}
    <h3>Trade Finance</h3>${lcHtml}
    <div class="row-actions">
      ${!lc ? `<button class="btn-ghost" onclick="issueLC('${s.id}')">Issue Letter of Credit</button>` : ''}
      <button class="btn-ghost" onclick="advance('${s.id}','${esc(s.reference)}')">Add Tracking Checkpoint</button>
    </div>
    <h3>Track &amp; Trace</h3><div class="timeline">${tlHtml}</div>`;

  $$('.doc-pill').forEach((p) => p.addEventListener('click', () => {
    const body = $('#drawerBody');
    const existing = $('#docJson');
    if (existing) existing.remove();
    const pre = document.createElement('pre');
    pre.className = 'json'; pre.id = 'docJson';
    pre.textContent = JSON.stringify(JSON.parse(p.dataset.doc), null, 2);
    p.after(pre);
  }));
}
function closeDrawer() { $('#drawer').classList.remove('open'); $('#drawerBackdrop').classList.remove('open'); }
$('#drawerBackdrop').addEventListener('click', closeDrawer);

async function issueLC(id) {
  try { await api('/finance/lc', { method: 'POST', body: JSON.stringify({ shipmentId: id }) }); openDrawer(id); }
  catch { alert('Could not issue LC'); }
}

// Advance tracking: pushes the next realistic milestone for this shipment.
const CHECKPOINTS = [
  { status: 'DEPARTED_ORIGIN', location: 'Origin port', description: 'Vessel/aircraft departed' },
  { status: 'IN_TRANSIT', location: 'Main leg', description: 'Cargo in transit' },
  { status: 'ARRIVED_DESTINATION', location: 'Destination port', description: 'Arrived at destination hub' },
  { status: 'DELIVERED', location: 'Consignee', description: 'Delivered to consignee' },
];
const advanceState = {};
async function advance(id, reference) {
  const n = advanceState[id] || 0;
  const cp = CHECKPOINTS[Math.min(n, CHECKPOINTS.length - 1)];
  advanceState[id] = n + 1;
  try {
    await api(`/tracking/${id}/checkpoint`, { method: 'POST', body: JSON.stringify({ ...cp, reference }) });
    openDrawer(id);
  } catch { alert('Could not add checkpoint'); }
}

// ---- Trade tools ----------------------------------------------------------
$('#lc_btn').addEventListener('click', async () => {
  const body = {
    goodsValue: +$('#lc_goods').value, freight: +$('#lc_freight').value, insurance: +$('#lc_ins').value,
    hsCode: $('#lc_hs').value, origin: $('#lc_origin').value, destination: $('#lc_dest').value, incoterm: $('#lc_inco').value,
  };
  try {
    const r = await api('/duty-calculator', { method: 'POST', body: JSON.stringify(body) });
    $('#lc_result').innerHTML = `
      <div class="kv"><span>HS ${esc(r.hsCode)} — ${esc(r.hsDescription)}</span></div>
      <div class="kv"><span>Duty rate / VAT</span><b>${(r.dutyRate * 100).toFixed(1)}% / ${(r.vatRate * 100).toFixed(0)}%</b></div>
      ${costBar(r.breakdown, 'USD')}
      <div class="landed-total">${money(r.landedCost)} <span style="font-size:13px;color:var(--muted)">landed cost · ${esc(r.incotermName)}</span></div>`;
  } catch { $('#lc_result').innerHTML = '<div class="result-bad">Calculation failed.</div>'; }
});

$('#sc_btn').addEventListener('click', async () => {
  const body = {
    shipper: { name: $('#sc_shipper').value }, consignee: { name: $('#sc_consignee').value },
    origin: $('#sc_origin').value, destination: $('#sc_dest').value,
  };
  try {
    const r = await api('/screen', { method: 'POST', body: JSON.stringify(body) });
    $('#sc_result').innerHTML = (r.blocked
      ? `<div class="result-bad">✖ BLOCKED — ${esc(r.reason)}</div>`
      : `<div class="result-ok">✓ CLEARED — no denied-party or sanctions match</div>`)
      + `<div class="chips">${r.checks.map((c) => `<div class="chip">${esc(c.role)}: ${c.deniedPartyMatch || c.sanctioned ? '⚠ hit' : 'ok'}</div>`).join('')}</div>`;
  } catch { $('#sc_result').innerHTML = '<div class="result-bad">Screening failed.</div>'; }
});

// ---- Event feed -----------------------------------------------------------
async function loadEvents() {
  let ev = [];
  try { ev = await api('/notifications?limit=60'); } catch { /* ignore */ }
  const feed = $('#eventFeed');
  if (!ev.length) { feed.innerHTML = '<p class="muted">No events yet.</p>'; return; }
  feed.innerHTML = ev.map((e) => `
    <div class="feed-item">
      <span class="ev">${esc(e.event_type)}</span>
      <span class="msg">${esc(e.message)}</span>
      <span class="tm">${when(e.created_at)}</span>
    </div>`).join('');
}

// ---- Portals: human-task desks + saga monitor -----------------------------
async function resolveTask(taskId, decision, actor) {
  let note = null;
  if (decision === 'REJECT') {
    note = prompt('Reason for rejection (optional):') || 'Rejected via portal';
  }
  try {
    await api(`/workflow/tasks/${taskId}/resolve`, {
      method: 'POST', body: JSON.stringify({ decision, note, actor }),
    });
  } catch { alert('Could not submit decision — is the workflow service up?'); return; }
  // Give the saga a moment to progress, then refresh everything.
  setTimeout(() => { loadCustomsDesk(); loadBankDesk(); refreshBadges(); }, 700);
  loadCustomsDesk(); loadBankDesk();
}
window.resolveTask = resolveTask;

async function loadCustomsDesk() {
  let tasks = [];
  try { tasks = await api('/workflow/tasks?role=CUSTOMS&status=OPEN'); } catch { /* ignore */ }
  const host = $('#customsTasks');
  if (!tasks.length) {
    host.innerHTML = `<div class="task-empty">✓ No shipments awaiting customs review. Create the "Compliance hold" example on <b>Create Shipment</b> to generate one.</div>`;
    return;
  }
  host.innerHTML = tasks.map((t) => {
    const d = t.detail || {};
    return `<div class="task-card hold">
      <div class="task-main">
        <div class="task-top"><span class="task-ref">${esc(t.reference)}</span><span class="task-type">REVIEW HOLD</span></div>
        <div class="task-reason">${esc(d.reason || 'Compliance hold')}</div>
        <div class="task-meta">Raised ${when(t.created_at)}</div>
      </div>
      <div class="task-actions">
        <button class="btn-ok" onclick="resolveTask('${t.id}','CLEAR','customs officer')">✓ Clear &amp; resume</button>
        <button class="btn-danger" onclick="resolveTask('${t.id}','REJECT','customs officer')">✕ Reject (cancel)</button>
      </div>
    </div>`;
  }).join('');
}

async function loadBankDesk() {
  let tasks = [];
  try { tasks = await api('/workflow/tasks?role=BANK&status=OPEN'); } catch { /* ignore */ }
  const host = $('#bankTasks');
  if (!tasks.length) {
    host.innerHTML = `<div class="task-empty">✓ No Letters of Credit awaiting approval. Open any shipment and click <b>Issue Letter of Credit</b> to generate one.</div>`;
    return;
  }
  host.innerHTML = tasks.map((t) => {
    const lc = (t.detail || {}).lc || {};
    return `<div class="task-card bank">
      <div class="task-main">
        <div class="task-top"><span class="task-ref">${esc(t.reference)}</span><span class="task-type">LC APPROVAL</span></div>
        <div class="task-reason">${esc(lc.lcNumber || 'Letter of Credit')} · ${money(lc.amount, lc.currency)}</div>
        <div class="task-meta">Applied ${when(t.created_at)} · governed by UCP 600</div>
      </div>
      <div class="task-actions">
        <button class="btn-ok" onclick="resolveTask('${t.id}','APPROVE','issuing bank')">✓ Approve LC</button>
        <button class="btn-danger" onclick="resolveTask('${t.id}','REJECT','issuing bank')">✕ Reject</button>
      </div>
    </div>`;
  }).join('');
}

const SAGA_STEPS = [
  ['created', 'Created'], ['screening', 'Compliance'], ['booking', 'Booking'],
  ['documentation', 'Documents'], ['finance', 'Finance'], ['tracking', 'Tracking'],
];
function stepClass(v) {
  if (!v) return 'idle';
  if (['DONE', 'CLEARED', 'ACTIVE', 'DELIVERED'].includes(v)) return 'done';
  if (['HELD', 'REJECTED'].includes(v)) return 'bad';
  return 'run'; // RUNNING / PENDING / IN_TRANSIT
}
async function loadSagaBoard() {
  let sagas = [];
  try { sagas = await api('/workflow/sagas'); } catch { /* ignore */ }
  $('#sagaLegend').innerHTML = `
    <span><i class="sl done"></i>done / cleared</span>
    <span><i class="sl run"></i>running / waiting</span>
    <span><i class="sl bad"></i>held / rejected</span>
    <span><i class="sl idle"></i>not started</span>`;
  const board = $('#sagaBoard');
  if (!sagas.length) { board.innerHTML = '<p class="muted">No sagas yet.</p>'; return; }
  const stateBadge = (s) => `<span class="saga-state ${s.toLowerCase()}">${esc(s)}</span>`;
  board.innerHTML = sagas.map((sg) => {
    const steps = sg.steps || {};
    const row = SAGA_STEPS.map(([k, label], i) => {
      const cls = stepClass(steps[k]);
      return `<div class="sstep ${cls}" title="${label}: ${esc(steps[k] || '—')}">
        <div class="sdot"></div><span>${label}</span></div>${i < SAGA_STEPS.length - 1 ? '<div class="sline ' + cls + '"></div>' : ''}`;
    }).join('');
    return `<div class="saga-row" data-id="${sg.shipment_id}">
      <div class="saga-head"><b>${esc(sg.reference || '')}</b> ${stateBadge(sg.state)}
        <span class="muted">${esc(sg.origin || '')} → ${esc(sg.destination || '')}</span></div>
      <div class="saga-track">${row}</div>
    </div>`;
  }).join('');
  $$('#sagaBoard .saga-row').forEach((r) => r.addEventListener('click', () => openDrawer(r.dataset.id)));
}

// Live portal badges (open-task counts) in the sidebar.
async function refreshBadges() {
  let stats = null;
  try { stats = await api('/workflow/stats'); } catch { return; }
  const c = (stats.openByRole && stats.openByRole.CUSTOMS) || 0;
  const b = (stats.openByRole && stats.openByRole.BANK) || 0;
  const setBadge = (el, n) => { if (!el) return; el.textContent = n ? n : ''; el.style.display = n ? 'inline-flex' : 'none'; };
  setBadge($('#badgeCustoms'), c);
  setBadge($('#badgeBank'), b);
}

// ---- Ask HERMES (AI assistant) --------------------------------------------
// A natural-language assistant that answers from the platform's own live data
// (shipments, overviews, health, workflow) plus a knowledge base of the
// architecture. Runs fully in the browser — no external model or API key.
const AI = { ships: [], ovById: {}, health: [], stats: null, loaded: false, loading: null };

async function aiLoadContext(force = false) {
  if (AI.loaded && !force) return AI;
  if (AI.loading) return AI.loading;
  AI.loading = (async () => {
    try { AI.ships = await api('/shipments'); } catch { AI.ships = AI.ships || []; }
    const ovs = await Promise.all(AI.ships.map((s) => api('/overview/' + s.id).catch(() => null)));
    AI.ovById = {}; ovs.forEach((o) => { if (o && o.shipment) AI.ovById[o.shipment.id] = o; });
    try { const h = await api('/health/services'); AI.health = h.services || []; } catch { /* keep */ }
    try { AI.stats = await api('/workflow/stats'); } catch { /* keep */ }
    AI.loaded = true; AI.loading = null;
    return AI;
  })();
  return AI.loading;
}

function aiNum(n) { return `<span class="ai-num">${esc(String(n))}</span>`; }
function aiMoney(n) { return `<span class="ai-num">${money(n)}</span>`; }
function aiLink(id, text) { return `<a class="ai-link" onclick="showView('assistant');openDrawer('${id}')">${esc(text)}</a>`; }

function aiMetrics() {
  const m = { count: AI.ships.length, tradeValue: 0, dutyTax: 0, totalLanded: 0, totalGoods: 0,
    docs: 0, lc: 0, byStatus: {}, byMode: {}, lane: {}, carrier: {}, held: [], delivered: [], transit: [] };
  for (const s of AI.ships) {
    m.tradeValue += s.goodsValue || 0;
    m.byStatus[s.status] = (m.byStatus[s.status] || 0) + 1;
    m.byMode[s.mode] = (m.byMode[s.mode] || 0) + 1;
    const lane = `${s.origin} → ${s.destination}`;
    m.lane[lane] = (m.lane[lane] || 0) + (s.goodsValue || 0);
    if (s.status === 'ON_HOLD') m.held.push(s);
    else if (s.status === 'DELIVERED') m.delivered.push(s);
    else if (['IN_TRANSIT', 'BOOKED', 'DOCUMENTS_READY'].includes(s.status)) m.transit.push(s);
    const ov = AI.ovById[s.id];
    const comp = ov && ov.screening && ov.screening.breakdown;
    if (comp && comp.breakdown) {
      const b = comp.breakdown;
      m.dutyTax += (b.duty || 0) + (b.importVat || 0);
      if (comp.landedCost && s.goodsValue > 1000) { m.totalLanded += comp.landedCost; m.totalGoods += s.goodsValue; }
    }
    if (ov && Array.isArray(ov.documents)) m.docs += ov.documents.length;
    if (ov && ov.letterOfCredit && !ov.letterOfCredit.error) m.lc++;
    const bk = ov && ov.booking && !ov.booking.error ? ov.booking : null;
    if (bk && bk.carrier) m.carrier[bk.carrier] = (m.carrier[bk.carrier] || 0) + 1;
  }
  m.lanes = Object.keys(m.lane).length;
  return m;
}

function aiShipList(arr) {
  if (!arr.length) return '';
  const rows = arr.slice(0, 8).map((s) =>
    `<li><b>${esc(s.reference)}</b> · ${esc(s.origin)} → ${esc(s.destination)} · ${esc(s.description || 'cargo')} · ${money(s.goodsValue, s.currency)} ${aiLink(s.id, 'open')}</li>`).join('');
  return `<ul>${rows}</ul>${arr.length > 8 ? `<span class="muted">…and ${arr.length - 8} more</span>` : ''}`;
}

function aiShipDetail(s) {
  const ov = AI.ovById[s.id] || {};
  const sc = ov.screening && ov.screening.breakdown;
  let cost = '';
  if (s.status === 'ON_HOLD') cost = ` It is <b>ON HOLD</b> — ${esc(s.compliance?.reason || 'blocked by screening')}.`;
  else if (sc && sc.breakdown) cost = ` Landed cost ${aiMoney(sc.landedCost)} (duty ${(sc.dutyRate * 100).toFixed(1)}%, VAT ${(sc.vatRate * 100).toFixed(0)}%).`;
  const bk = ov.booking && !ov.booking.error ? ov.booking : null;
  const lc = ov.letterOfCredit && !ov.letterOfCredit.error ? ov.letterOfCredit : null;
  return `<b>${esc(s.reference)}</b> — ${esc(s.description || 'cargo')}, ${esc(s.origin)} → ${esc(s.destination)} by ${esc(s.mode)} (${esc(s.incoterm)}). ` +
    `Value ${aiMoney(s.goodsValue)}, status <b>${esc(s.status.replace(/_/g, ' '))}</b>.${cost}` +
    `${bk ? ` Carrier: ${esc(bk.carrier)}.` : ''}${lc ? ` LC ${esc(lc.lc_number)} (${esc(lc.status)}).` : ''} ${aiLink(s.id, 'open full detail →')}`;
}

// Architecture knowledge base. `safe:true` answers whenever the term appears;
// others answer only when the question is clearly a definition ("what is…").
const AI_CONCEPTS = [
  { k: ['microservice', 'microservices architecture'], safe: false, a: `A <b>microservice</b> is a small, independently deployable service that owns one business capability and its own data. HERMES is split into 8 of them, so each (shipment, compliance, booking, …) can be built, scaled and deployed on its own and fail without taking the others down.` },
  { k: ['saga'], safe: true, a: `A <b>saga</b> is how HERMES runs one business transaction across many services without a shared database. Creating a shipment publishes an event; each service reacts and publishes the next event (choreography), and the Workflow service orchestrates the steps that need a human. A compliance <b>hold</b> is the saga's compensation path.` },
  { k: ['choreograph'], safe: true, a: `<b>Choreography</b> means no service commands the others — each just reacts to the previous one's event on the bus (shipment.created → compliance.cleared → booking.confirmed …). HERMES uses choreography for the automated happy path.` },
  { k: ['orchestrat'], safe: true, a: `<b>Orchestration</b> is the Workflow service acting as an explicit coordinator for the steps that must wait on a human — it opens Customs and Bank tasks, tracks each saga's state (RUNNING / HELD / COMPLETED / COMPENSATED) and drives it forward on a decision.` },
  { k: ['compensat', 'rollback'], safe: true, a: `A <b>compensating transaction</b> undoes earlier steps when the saga can't complete. In HERMES, if a customs officer rejects a held shipment, <code>customs.rejected</code> is published and the Shipment service cancels the shipment — the distributed equivalent of a rollback.` },
  { k: ['database per service', 'database-per-service', 'data ownership', 'own database'], safe: true, a: `<b>Database-per-service</b>: each microservice owns a private PostgreSQL database and no service reads another's tables. Data crosses boundaries only through events or the API gateway. HERMES runs 8 isolated databases this way.` },
  { k: ['api gateway', 'gateway'], safe: false, a: `The <b>API gateway</b> is the single entry point for the browser. It handles routing to each service, rate-limiting, correlation IDs, circuit breaking, and API composition (e.g. <code>/api/overview/:id</code> stitches together several services into one response).` },
  { k: ['circuit breaker', 'resilience', 'opossum'], safe: true, a: `A <b>circuit breaker</b> stops calling a service that is failing so the failure doesn't cascade. HERMES wires one (opossum) per downstream service in the gateway, alongside retry/back-off on start-up and a <code>/health</code> check on every service.` },
  { k: ['rabbitmq', 'message bus', 'event bus', 'event-driven', 'event driven', 'pub/sub', 'pub sub', 'publish subscribe', 'messaging'], safe: true, a: `<b>RabbitMQ</b> is the message bus. Services publish domain events to a topic exchange called <code>freight.events</code> and subscribe to the ones they care about. The Notification service subscribes to everything (fan-out). This is what makes the system loosely coupled and event-driven.` },
  { k: ['letter of credit', 'letters of credit', 'ucp 600', 'ucp600'], safe: false, a: `A <b>Letter of Credit (LC)</b> is a bank's guarantee to pay the seller once shipping terms are met (governed by UCP 600). In HERMES the Finance service raises an LC as PENDING_APPROVAL; the Trade Finance portal lets the bank approve or reject it, which activates or voids it.` },
  { k: ['incoterm'], safe: true, a: `<b>Incoterms 2020</b> are standard trade terms (FOB, CIF, DDP, …) that define who pays freight and insurance and where risk passes. HERMES uses the Incoterm to decide the customs valuation basis when it computes landed cost.` },
  { k: ['hs code', 'harmonized', 'harmonised', 'hs classification'], safe: true, a: `An <b>HS code</b> (Harmonized System) classifies a product for customs — it sets the duty rate. HERMES looks up the HS code to compute duty and import VAT for each shipment.` },
  { k: ['landed cost'], safe: true, a: `<b>Landed cost</b> is the true total cost of getting goods to the buyer: goods value + freight + insurance + duty + import VAT + brokerage. The Compliance service computes it on a CIF basis for every shipment.` },
  { k: ['denied party', 'sanction', 'screening'], safe: true, a: `<b>Denied-party / sanctions screening</b> checks the shipper and consignee against watch-lists and sanctioned countries. A match makes the Compliance service put the shipment <b>ON HOLD</b> instead of clearing it.` },
  { k: ['human in the loop', 'human-in-the-loop', 'portal', 'customs desk', 'trade finance desk'], safe: true, a: `<b>Human-in-the-loop</b> means some steps need a person. HERMES turns a compliance hold into a task on the <b>Customs Desk</b> and an LC request into a task on the <b>Trade Finance</b> desk; their decisions are published as events that resume or compensate the saga.` },
  { k: ['correlation id'], safe: true, a: `A <b>correlation ID</b> is a request ID the gateway attaches and every service logs, so one shipment's journey can be traced across all 8 services in the logs.` },
  { k: ['bill of lading', 'b/l', 'commercial invoice', 'certificate of origin', 'packing list', 'trade document'], safe: true, a: `The Documentation service generates the standard <b>trade documents</b> once a shipment is booked: Bill of Lading, Commercial Invoice, Certificate of Origin and Packing List.` },
  { k: ['service discovery'], safe: true, a: `<b>Service discovery</b> in HERMES is Docker Compose's built-in DNS — services reach each other by name (e.g. <code>http://shipment:4001</code>), no hard-coded IPs.` },
];

function aiAnswer(raw) {
  const q = raw.toLowerCase().trim();
  const m = aiMetrics();
  const has = (...k) => k.some((w) => q.includes(w));
  const isDef = /(what is|what's|whats|what are|explain|define|how does|how do|tell me about|meaning of|what do you mean)/.test(q);

  if (!q) return { html: `Ask me anything about the platform.` };
  if (/^(hi|hey|hello|yo|hiya|sup|namaste)\b/.test(q) || q === 'help' || has('what can you do', 'what can i ask'))
    return { html: `I'm the HERMES assistant. I can answer about <b>shipments</b> (counts, values, a specific reference), <b>live trade metrics</b> (trade value, duty, lanes), the <b>8 microservices</b>, and how the platform works (saga, gateway, LC, Incoterms…). Try a suggestion below.` };

  // project overview
  if (has('what is hermes', 'what is this project', 'about the project', 'about hermes', 'tell me about hermes', 'what is the project', 'what does hermes', 'describe the project', 'describe hermes'))
    return { html: `<b>HERMES</b> is a Freight, Cargo &amp; Global Trade Management platform built as <b>8 independent microservices</b> that coordinate over a RabbitMQ event bus, each owning its own PostgreSQL database. It runs the full lifecycle of an international shipment — customs screening, duty &amp; landed cost, carrier booking, trade documents, Letters of Credit and tracking — as a <b>saga</b>, with human-in-the-loop <b>Customs</b> and <b>Trade Finance</b> portals and a Workflow orchestrator on top.`, cite: 'HERMES overview' };

  // list / which microservices
  if (has('service', 'services', 'microservice', 'microservices') && has('list', 'what are', 'which', 'name the', 'how many', 'all the'))
    return { html: `HERMES has ${aiNum(8)} microservices:<ul>${Object.entries(SERVICE_META).map(([k, v]) => `<li><b>${k}</b> (:${v.port}) — ${v.role}</li>`).join('')}</ul>`, cite: 'source: service registry' };

  // service health
  if (has('healthy', 'health', ' up', 'are up', 'running', 'are the services', 'services down', 'is everything up', 'all up')) {
    const up = AI.health.filter((s) => s.status === 'UP').length;
    const tot = Object.keys(SERVICE_META).length;
    const down = AI.health.filter((s) => s.status !== 'UP').map((s) => s.service);
    return { html: `${aiNum(up + '/' + tot)} services are healthy right now.${down.length ? ` Down: <b>${esc(down.join(', '))}</b>.` : ' All services are up ✅'}`, cite: 'source: /api/health/services' };
  }

  // a specific service ("what does compliance do")
  for (const [key, meta] of Object.entries(SERVICE_META)) {
    if (q.includes(key) && has('what does', 'what is', 'role', 'responsib', 'handle', 'do', 'does', 'for')) {
      const extra = AI_CONCEPTS.find((c) => key === 'finance' ? c.k.includes('letter of credit') : null);
      return { html: `The <b>${key}</b> service (port :${meta.port}) — ${meta.role}.${extra ? ' ' + extra.a : ''}`, cite: 'source: service registry' };
    }
  }

  // specific shipment by reference
  const refMatch = raw.match(/hms[-\s]?\d{3,4}[-\s]?\d+/i);
  if (refMatch) {
    const norm = (x) => String(x).toUpperCase().replace(/[^A-Z0-9]/g, '');
    const key = norm(refMatch[0]);
    const s = AI.ships.find((x) => norm(x.reference) === key) || AI.ships.find((x) => norm(x.reference).includes(key.replace(/^HMS/, '')));
    if (s) return { html: aiShipDetail(s) };
    return { html: `I couldn't find a shipment matching <b>${esc(refMatch[0])}</b>. It may not be loaded yet.` };
  }

  // ----- live metrics -----
  if (has('trade value', 'value moved', 'total value', 'total trade', 'how much value', 'worth of goods', 'goods value'))
    return { html: `The platform has moved ${aiMoney(m.tradeValue)} of trade value across ${aiNum(m.count)} shipments.`, cite: 'source: /api/shipments' };

  if (has('duty', 'tax', 'tariff', 'customs collected') && (has('how much', 'total', 'collected', 'sum', 'raised', 'revenue') || !isDef))
    return { html: `${aiMoney(m.dutyTax)} in duty &amp; import tax has been computed across all cleared shipments.`, cite: 'source: compliance service' };

  if (has('on hold', 'held', 'hold', 'blocked', 'stuck', 'flagged')) {
    if (!m.held.length) return { html: `Nothing is on hold right now — every shipment cleared compliance ✅` };
    const ask = has('which', 'show', 'list', 'what ship', 'what are', 'name');
    return { html: `${aiNum(m.held.length)} shipment${m.held.length > 1 ? 's are' : ' is'} on hold.${ask || m.held.length <= 5 ? aiShipList(m.held) : ' Ask “which shipments are on hold?” to list them.'}`, cite: 'source: /api/shipments' };
  }

  if (has('delivered')) {
    const ask = has('which', 'show', 'list', 'what');
    return { html: `${aiNum(m.delivered.length)} shipment${m.delivered.length === 1 ? ' has' : 's have'} been delivered.${ask ? aiShipList(m.delivered) : ''}`, cite: 'source: /api/shipments' };
  }

  if (has('in transit', 'transit', 'moving', 'en route', 'on the way', 'shipping now')) {
    const ask = has('which', 'show', 'list', 'what');
    return { html: `${aiNum(m.transit.length)} shipment${m.transit.length === 1 ? ' is' : 's are'} in transit (booked, documents ready or sailing).${ask ? aiShipList(m.transit) : ''}`, cite: 'source: /api/shipments' };
  }

  if (has('letter of credit', 'letters of credit', ' lc', 'lc ', 'credit') && (has('how many', 'number', 'count', 'issued', 'pending', 'active', 'total') || !isDef))
    return { html: `${aiNum(m.lc)} Letter${m.lc === 1 ? '' : 's'} of Credit ${m.lc === 1 ? 'has' : 'have'} been raised. Open the <b>Trade Finance</b> portal to approve or reject the pending ones.`, cite: 'source: finance service' };

  if (has('document', 'documents', 'docs', 'bill of lading', 'invoice', 'paperwork') && (has('how many', 'number', 'count', 'total', 'generated') || !isDef))
    return { html: `${aiNum(m.docs)} trade documents (Bills of Lading, invoices, CoO, packing lists) have been generated across all shipments.`, cite: 'source: documentation service' };

  if (has('lane', 'lanes', 'route', 'routes', 'corridor')) {
    const top = Object.entries(m.lane).sort((a, b) => b[1] - a[1])[0];
    if (has('top', 'busiest', 'biggest', 'highest', 'most') && top)
      return { html: `The top trade lane by value is <b>${esc(top[0])}</b> at ${aiMoney(top[1])}.`, cite: 'source: /api/shipments' };
    return { html: `The platform is running ${aiNum(m.lanes)} distinct trade lanes.${top ? ` The biggest by value is <b>${esc(top[0])}</b> (${money(top[1])}).` : ''}`, cite: 'source: /api/shipments' };
  }

  if (has('highest', 'biggest', 'largest', 'most expensive', 'max value', 'top shipment', 'priciest', 'most valuable')) {
    const top = [...AI.ships].sort((a, b) => (b.goodsValue || 0) - (a.goodsValue || 0))[0];
    if (!top) return { html: `There are no shipments yet.` };
    return { html: `The highest-value shipment is ${aiShipDetail(top)}` };
  }

  if (has('mode', 'ocean', 'air ', 'by sea', 'transport split', 'how do they ship')) {
    const parts = Object.entries(m.byMode).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<b>${esc(k)}</b> ${v}`).join(', ');
    return { html: `Transport mode split: ${parts || '—'}.`, cite: 'source: /api/shipments' };
  }

  if (has('customs', 'awaiting customs', 'customs queue', 'customs desk')) {
    const n = (AI.stats && AI.stats.openByRole && AI.stats.openByRole.CUSTOMS) || m.held.length;
    return { html: `${aiNum(n)} task${n === 1 ? '' : 's'} ${n === 1 ? 'is' : 'are'} waiting on the <b>Customs Desk</b>.${m.held.length ? aiShipList(m.held) : ''}`, cite: 'source: workflow service' };
  }
  if (has('approval', 'approvals', 'pending lc', 'awaiting approval', 'bank queue', 'bank desk')) {
    const n = (AI.stats && AI.stats.openByRole && AI.stats.openByRole.BANK) || 0;
    return { html: `${aiNum(n)} Letter${n === 1 ? '' : 's'} of Credit ${n === 1 ? 'is' : 'are'} awaiting the bank's approval on the <b>Trade Finance</b> desk.`, cite: 'source: workflow service' };
  }

  // generic "how many shipments"
  if (has('shipment', 'shipments', 'consignment', 'consignments') && has('how many', 'number of', 'count', 'total', 'do we have', 'are there'))
    return { html: `There ${m.count === 1 ? 'is' : 'are'} ${aiNum(m.count)} shipment${m.count === 1 ? '' : 's'} in the platform — ${aiNum(m.delivered.length)} delivered, ${aiNum(m.transit.length)} in transit, ${aiNum(m.held.length)} on hold.`, cite: 'source: /api/shipments' };

  // ----- architecture concepts -----
  let best = null, bestScore = 0;
  for (const c of AI_CONCEPTS) {
    const score = c.k.reduce((n, kw) => n + (q.includes(kw) ? kw.length : 0), 0);
    if (score > bestScore && (c.safe || isDef)) { bestScore = score; best = c; }
  }
  if (best) return { html: best.a, cite: 'HERMES architecture' };

  // ----- fuzzy shipment search -----
  const words = q.split(/\s+/).filter((w) => w.length > 2 && !['the', 'how', 'many', 'what', 'show', 'list', 'are', 'and', 'for', 'about', 'with'].includes(w));
  if (words.length) {
    const hits = AI.ships.filter((s) => {
      const hay = [s.reference, s.origin, s.destination, s.description, s.shipper?.name, s.consignee?.name, s.mode, s.incoterm].join(' ').toLowerCase();
      return words.some((w) => hay.includes(w));
    });
    if (hits.length) return { html: `I found ${aiNum(hits.length)} shipment${hits.length > 1 ? 's' : ''} matching that:${aiShipList(hits)}` };
  }

  return { html: `I'm not sure about that one. I answer best on <b>shipments</b>, <b>trade metrics</b>, the <b>microservices</b>, and how the platform works. Try: “how many shipments are on hold?”, “what's the total trade value?”, or “explain the saga pattern”.` };
}

// ---- assistant chat UI ----
function aiScroll() { const c = $('#aiChat'); if (c) c.scrollTop = c.scrollHeight; }
function aiPush(role, html) {
  const c = $('#aiChat'); if (!c) return;
  const el = document.createElement('div');
  el.className = 'ai-msg ' + role;
  el.innerHTML = `<div class="ai-avatar">${role === 'bot' ? '✦' : 'You'}</div><div class="ai-bubble">${html}</div>`;
  c.appendChild(el); aiScroll();
  return el;
}
function aiTyping() {
  const c = $('#aiChat'); if (!c) return null;
  const el = document.createElement('div');
  el.className = 'ai-msg bot';
  el.innerHTML = `<div class="ai-avatar">✦</div><div class="ai-bubble ai-typing"><span></span><span></span><span></span></div>`;
  c.appendChild(el); aiScroll();
  return el;
}
function renderSuggest(list) {
  const host = $('#aiSuggest'); if (!host) return;
  host.innerHTML = list.map((t) => `<button type="button" class="ai-chip">${esc(t)}</button>`).join('');
  $$('#aiSuggest .ai-chip').forEach((b) => b.addEventListener('click', () => aiAsk(b.textContent)));
}
async function aiAsk(raw) {
  const q = String(raw || '').trim();
  if (!q) return;
  aiPush('user', esc(q));
  const input = $('#aiInput'); if (input) input.value = '';
  const typing = aiTyping();
  await aiLoadContext();
  const delay = 420 + Math.random() * 480;
  setTimeout(() => {
    let res;
    try { res = aiAnswer(q); } catch (e) { res = { html: 'Sorry — I hit an error answering that.' }; }
    if (typing) typing.remove();
    aiPush('bot', res.html + (res.cite ? `<span class="ai-cite">${esc(res.cite)}</span>` : ''));
  }, delay);
}
window.aiAsk = aiAsk;

let aiBooted = false;
async function loadAssistant() {
  if (!aiBooted) {
    aiBooted = true;
    aiPush('bot', `Hi! I'm the <b>HERMES assistant</b>. Ask me about any shipment, the live trade metrics, the 8 microservices, or how the platform works.`);
    renderSuggest([
      'How many shipments are on hold?', "What's the total trade value?", 'List the microservices',
      'Explain the saga pattern', 'What is a Letter of Credit?', 'Highest-value shipment', 'Which services are up?',
    ]);
  }
  aiLoadContext(true);
  setTimeout(() => { const i = $('#aiInput'); if (i) i.focus(); }, 80);
}
const aiFormEl = $('#aiForm');
if (aiFormEl) aiFormEl.addEventListener('submit', (e) => { e.preventDefault(); aiAsk($('#aiInput').value); });

// ---- Boot -----------------------------------------------------------------
loadReference();
loadHealth();
refreshBadges();
setInterval(refreshBadges, 5000);
setInterval(() => { if ($('#view-overview').classList.contains('active')) loadHealth(); }, 6000);
setInterval(() => { if ($('#view-events').classList.contains('active')) loadEvents(); }, 4000);
// Retry reference load until services are up.
let refTries = 0;
const refTimer = setInterval(() => { if (HS_CACHE.length || refTries++ > 20) return clearInterval(refTimer); loadReference(); }, 3000);
