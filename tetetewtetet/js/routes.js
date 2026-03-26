import { state } from './state.js';
import { $, norm, esc, debounce } from './utils.js';
import { getJson, setJson, scopedKey, mustUser } from './storage.js';
import { renderMapFromStops } from './map.js';

function keySavedRoutes(){
  const uid = mustUser(state);
  return scopedKey(uid, 'saved_routes_v1');
}

function todayISO(){
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth()+1).padStart(2,'0');
  const dd = String(d.getDate()).padStart(2,'0');
  return `${yyyy}-${mm}-${dd}`;
}

export function loadSavedRoutes(){
  state.savedRoutes = getJson(keySavedRoutes(), []) || [];
  state.savedRoutesActiveId = String(state.savedRoutesActiveId || '');
}

export function saveSavedRoutes(){
  setJson(keySavedRoutes(), state.savedRoutes || []);
}

export function saveCurrentLastRouteSnapshot(opts){
  const driverId = String(opts?.driverId || state.activeDriverId || '');
  if (!driverId) return false;

  const r = state.lastRoutes?.[driverId] || null;
  if (!r?.stops?.length) return false;

  const id = crypto.randomUUID?.() || String(Date.now()) + Math.random();
  const date = String(opts?.date || todayISO());
  const carId = String(opts?.carId || '');
  const coDriverIds = (opts?.coDriverIds || []).map(x=>String(x)).filter(Boolean);
  // snapshot open invoices from Dispatch page (per driver)
  const invoices = {};
  const meta = (state.dispatchRouteMeta?.[driverId] || {});
  for (const s of (r.stops || [])) {
    const cid = String(s.customerId || s.id || '');
    if (!cid || cid === '__start__') continue;
    const n = Math.max(0, Math.floor(Number(meta?.[cid] || 0)));
    if (n > 0) invoices[cid] = n;
  }


  state.savedRoutes = state.savedRoutes || [];
  state.savedRoutes.unshift({
    id,
    createdAt: Date.now(),
    date,
    driverId,
    carId,
    coDriverIds,
    route: r,
    delivered: {},
    invoices,
  });

  state.savedRoutesActiveId = id;
  saveSavedRoutes();
  return true;
}

function driverLabel(driverId){
  const d = (state.drivers || []).find(x=>String(x.id)===String(driverId));
  return d?.name || 'Fahrer';
}

function carLabel(carId){
  const c = (state.cars || []).find(x=>String(x.id)===String(carId));
  if (!c) return '';
  const a = [c.nickname, c.brand, c.plate].filter(Boolean).join(' • ');
  const t = c.type ? ` (${c.type})` : '';
  return (a || 'Auto') + t;
}

function filtered(){
  const q = norm($('routesSearch')?.value || '').toLowerCase();
  const list = (state.savedRoutes || []);
  if (!q) return list;
  return list.filter(r=>{
    const hay = `${r.date} ${driverLabel(r.driverId)} ${carLabel(r.carId)}`.toLowerCase();
    return hay.includes(q);
  });
}

function setActive(id){
  state.savedRoutesActiveId = String(id || '');
  renderRoutesPage();
}

function renderList(){
  const el = $('routesList');
  if (!el) return;
  el.innerHTML = '';

  const list = filtered();
  if (!list.length){
    el.innerHTML = `<div class="tiny muted">Keine gespeicherten Routen.</div>`;
    return;
  }

  for (const r of list){
    const item = document.createElement('div');
    item.className = 'route-item' + (String(state.savedRoutesActiveId)===String(r.id) ? ' active' : '');
    const title = `${r.date} • ${driverLabel(r.driverId)}`;
    const sub = [carLabel(r.carId), `${(r.route?.stops||[]).length} Stopps`].filter(Boolean).join(' • ');
    item.innerHTML = `<div class="t">${esc(title)}</div><div class="s">${esc(sub)}</div>`;
    item.addEventListener('click', ()=> setActive(r.id));
    el.appendChild(item);
  }
}

function renderDetail(){
  const box = $('routesDetailBox');
  const title = $('routesDetailTitle');
  const meta = $('routesDetailMeta');
  if (!box || !title || !meta) return;

  const r = (state.savedRoutes || []).find(x=>String(x.id)===String(state.savedRoutesActiveId)) || null;
  if (!r){
    title.textContent = 'Route Details';
    meta.textContent = '–';
    box.innerHTML = 'Wähle links eine Route.';
    return;
  }

  title.textContent = `${r.date} • ${driverLabel(r.driverId)}`;
  meta.textContent = [carLabel(r.carId), `${(r.route?.stops||[]).length} Stopps`].filter(Boolean).join(' • ') || '–';

  const stops = r.route?.stops || [];
  if (!stops.length){
    box.innerHTML = `<div class="tiny muted">Keine Stopps.</div>`;
    return;
  }

  const byId = new Map((state.customers || []).map(c=>[String(c.id), c]));

  // Split stops: normal on top, open invoices at bottom
  const rowsSrc = stops.map((s, idx)=>({ s, idx }));
  const openRows = [];
  const normalRows = [];

  for (const it of rowsSrc){
    const cid = String(it.s.customerId || it.s.id || '');
    const invN = Number(r.invoices?.[cid] ?? 0);
    (Number.isFinite(invN) && invN > 0 ? openRows : normalRows).push(it);
  }

  const renderRow = ({s, idx}, kind='normal')=>{
    const cid = String(s.customerId || s.id || '');
    const c = byId.get(cid);
    const name = s.label || c?.firmenname || `Stopp ${idx+1}`;
    const addr = s.address || c?.__address || '';
    const invN = Number(r.invoices?.[cid] ?? 0);
    const inv = (Number.isFinite(invN) && invN > 0) ? `🧾 ${invN}` : '';
    const delivered = !!r.delivered?.[cid];
    return `
      <div class="deliver-row" data-cid="${esc(cid)}">
        <div>
          <div class="name">${esc(String(idx+1) + '. ' + name)}</div>
          <div class="addr">${esc(addr)}</div>
        </div>
        <div class="right">
          ${kind === 'open' ? `
          <div class="row gap8" style="justify-content:flex-end; align-items:center;">
            <label class="tiny muted">Offen</label>
            <input class="input" style="width:84px;" type="number" min="0" step="1" value="${Number.isFinite(invN) ? String(invN) : '0'}" data-inv="${esc(cid)}" />
            ${inv ? `<span class="pill">${esc(inv)}</span>` : ''}
          </div>` : `
          <label class="chk" style="justify-content:flex-end;">
            <input type="checkbox" data-delivered="${esc(cid)}" ${delivered ? 'checked' : ''} />
            <span>Rechnung gebracht</span>
          </label>`}
        </div>
      </div>
    `;

  };

  const rowsNormal = normalRows.map(it=>renderRow(it, 'normal')).join('') || `<div class="tiny muted" style="padding:12px;">Keine normalen Stopps.</div>`;
  const rowsOpen = openRows.map(it=>renderRow(it, 'open')).join('') || `<div class="tiny muted" style="padding:12px;">Keine offenen Rechnungen.</div>`;

  box.innerHTML = `
    <div class="row gap8" style="margin-bottom:10px;">
      <button class="btn" id="btnShowRouteOnMap">🗺️ Auf Karte zeigen</button>
      <button class="btn" id="btnRoutePdfSaved">🖨️ Route als PDF</button>
    </div>
    <div class="section-title">Stopps</div>
    <div class="box" style="padding:0;">${rowsNormal}</div>

    <div class="section-title">Offene Rechnungen</div>
    <div class="box" style="padding:0;">${rowsOpen}</div>
  `;

  $('btnShowRouteOnMap')?.addEventListener('click', ()=>{
    if (r.route?.stops?.length){
      renderMapFromStops(r.route.stops, r.route.geojson);
      // jump to map view
      document.querySelector('[data-view="map"]')?.click();
    }
  });

  $('btnRoutePdfSaved')?.addEventListener('click', ()=>{
    try{
      const w = window.open('', '_blank');
      if (!w) return alert('Popup blockiert.');
      const title = `Route ${driverLabel(r.driverId)} • ${r.date || ''}`;
      const compactRows = [...normalRows, ...openRows].map(({s, idx})=>{
        const cid = String(s.customerId || s.id || '');
        const c = byId.get(cid);
        const name = s.label || c?.firmenname || `Stopp ${idx+1}`;
        const addr = s.address || c?.__address || '';
        const invN = Number(r.invoices?.[cid] ?? 0);
        return `<tr><td>${idx+1}</td><td>${name}</td><td>${addr}</td><td>${invN || ''}</td></tr>`;
      }).join('');
      w.document.write(`<!doctype html><html><head><meta charset='utf-8'><title>${title}</title>
<style>@page{size:A4 portrait;margin:10mm;}body{font-family:Arial,sans-serif;font-size:11px;margin:0;color:#111}h1{font-size:16px;margin:0 0 6px;} .meta{margin-bottom:8px;font-size:10px;color:#444} table{width:100%;border-collapse:collapse;table-layout:fixed} th,td{border:1px solid #ccc;padding:4px 6px;vertical-align:top;word-wrap:break-word} th{background:#f3f3f3} td:first-child,th:first-child{width:28px;text-align:center} td:last-child,th:last-child{width:48px;text-align:center}</style></head><body>
<h1>${title}</h1>
<div class='meta'>${stops.length} Stopps</div>
<table><thead><tr><th>#</th><th>Kunde</th><th>Adresse</th><th>Offen</th></tr></thead><tbody>${compactRows || '<tr><td colspan="4">—</td></tr>'}</tbody></table>
</body></html>`);
      w.document.close();
      w.focus();
      w.print();
    }catch(e){ alert(String(e)); }
  });

  // edit open invoices inside the saved route (Verlauf & Kontrolle)
  box.querySelectorAll('[data-delivered]')?.forEach(inp=>{
    inp.addEventListener('change', ()=>{
      const cid = String(inp.dataset.delivered || '');
      if (!cid) return;
      r.delivered = r.delivered || {};
      if (inp.checked) r.delivered[cid] = true;
      else delete r.delivered[cid];
      saveSavedRoutes();
    });
  });

  box.querySelectorAll('[data-inv]')?.forEach(inp=>{
    inp.addEventListener('change', ()=>{
      const cid = String(inp.dataset.inv || '');
      if (!cid) return;
      const n = Math.max(0, Math.floor(Number(inp.value || 0)));
      r.invoices = r.invoices || {};
      if (n > 0) r.invoices[cid] = n;
      else delete r.invoices[cid];
      saveSavedRoutes();
      // re-render to update pills
      renderDetail();
    });
  });
}

export function renderRoutesPage(){
  renderList();
  renderDetail();
}

export function initRoutesPage(){
  $('routesSearch')?.addEventListener('input', debounce(renderRoutesPage, 120));

  $('btnDeleteSavedRoute')?.addEventListener('click', ()=>{
    const id = String(state.savedRoutesActiveId || '');
    if (!id) return alert('Bitte eine Route auswählen.');
    if (!confirm('Diese gespeicherte Route löschen?')) return;
    state.savedRoutes = (state.savedRoutes || []).filter(r=>String(r.id)!==id);
    state.savedRoutesActiveId = String(state.savedRoutes?.[0]?.id || '');
    saveSavedRoutes();
    renderRoutesPage();
  });

  window.addEventListener('routes:updated', ()=>{
    loadSavedRoutes();
    renderRoutesPage();
  });

  renderRoutesPage();
}
