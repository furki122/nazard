import { state } from './state.js';
import { $, norm, debounce } from './utils.js';
import { getJson, setJson, scopedKey, mustUser } from './storage.js';
import { getTodayCustomers, saveCustomers } from './customers.js';
import { buildOptimizedRoute } from './route.js';
import { renderMapFromStops } from './map.js';
import { saveCurrentLastRouteSnapshot } from './routes.js';

// ---------------- storage keys ----------------
function keyAssignments(){
  const uid = mustUser(state);
  return scopedKey(uid, 'assignments_v1');
}

function keyRouteMeta(){
  const uid = mustUser(state);
  return scopedKey(uid, 'dispatch_route_meta_v1');
}

export function loadRouteMeta(){
  const raw = getJson(keyRouteMeta(), {}) || {};
  // Backward compatibility: older versions stored { open:boolean, qty:number }
  const fixed = {};
  for (const driverId of Object.keys(raw || {})){
    const m = raw[driverId] || {};
    fixed[String(driverId)] = {};
    for (const cid of Object.keys(m || {})){
      const v = m[cid];
      if (typeof v === 'number') fixed[String(driverId)][String(cid)] = Math.max(0, Math.floor(v));
      else if (v && typeof v === 'object'){
        // if open was checked, default to 1
        if (v.open) fixed[String(driverId)][String(cid)] = 1;
      }
    }
  }
  state.dispatchRouteMeta = fixed;
}

function saveRouteMeta(){
  setJson(keyRouteMeta(), state.dispatchRouteMeta || {});
}
function keyLastRoutes(){
  const uid = mustUser(state);
  return scopedKey(uid, 'lastroutes_v1');
}
function keyActiveDriver(){
  const uid = mustUser(state);
  return scopedKey(uid, 'active_driver_v1');
}

function keyDailyCars(){
  const uid = mustUser(state);
  return scopedKey(uid, 'daily_cars_v1');
}

function getSelectedDriverIds(){
  return Array.isArray(state.activeDriverIds) ? state.activeDriverIds.map(String).filter(Boolean) : [];
}

function getPrimaryDriverId(){
  return getSelectedDriverIds()[0] || '';
}

function todayISO(){
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth()+1).padStart(2,'0');
  const dd = String(d.getDate()).padStart(2,'0');
  return `${yyyy}-${mm}-${dd}`;
}

function isInvoiceMode(){
  return false;
}

function syncDispatchModeUI(){
  const btn = $('btnAssignSelected');
  const hint = $('dispatchListHint');
  if (btn) btn.textContent = '✅ Zuweisen';
  if (hint) hint.textContent = 'Wähle hier die Kunden aus, die dem Fahrer zugewiesen werden sollen.';
}

function showDispatchPopup(title, text){
  return new Promise((resolve)=>{
    const overlay = $('dispatchPopupOverlay');
    const t = $('dispatchPopupTitle');
    const sub = $('dispatchPopupText');
    const ok = $('dispatchPopupOk');
    if (!overlay || !t || !sub || !ok){
      alert(text || title);
      return resolve();
    }
    t.textContent = title || 'Erfolgreich';
    sub.textContent = text || '';
    const close = ()=>{
      overlay.classList.add('hidden');
      ok.onclick = null;
      overlay.onclick = null;
      resolve();
    };
    ok.onclick = close;
    overlay.onclick = (e)=>{ if (e.target === overlay) close(); };
    overlay.classList.remove('hidden');
  });
}

// ---------------- Start address modal ----------------
let dispatchStartPicked = null;

function updateStartAddressDisplay(){
  const value = norm(state.settings?.startAddress || '');
  const input = $('startAddress');
  const display = $('startAddressDisplay');
  if (input) input.value = value;
  if (display) display.textContent = value || 'Depot Adresse wählen…';
}

function initDispatchStartAddressModal(onAnyChange){
  const overlay = $('dispatchStartOverlay');
  const auto = $('dispatchStartAuto');
  const save = $('dispatchStartSave');
  const cancel = $('dispatchStartCancel');
  const status = $('dispatchStartStatus');
  const trigger = $('btnStartAddress');
  if (!overlay || !auto || !save || !cancel || !status || !trigger) return;
  if (overlay.dataset.bound === '1') return;
  overlay.dataset.bound = '1';

  const setStatus = (msg)=>{ status.textContent = msg; };
  const getManual = ()=>{
    if (typeof auto.value === 'string') return norm(auto.value);
    return norm(auto.getAttribute('value') || '');
  };
  const setManual = (v)=>{
    if (typeof auto.value === 'string') auto.value = v;
    else auto.setAttribute('value', v);
  };
  const open = ()=>{
    dispatchStartPicked = null;
    const current = norm(state.settings?.startAddress || '');
    setManual(current);
    save.disabled = !current;
    setStatus(current ? 'Aktuelle Adresse geladen.' : 'Warte auf Auswahl…');
    overlay.classList.remove('hidden');
  };
  const close = ()=>{
    overlay.classList.add('hidden');
    dispatchStartPicked = null;
  };

  trigger.addEventListener('click', open);
  cancel.addEventListener('click', close);
  overlay.addEventListener('click', (e)=>{ if (e.target === overlay) close(); });
  window.addEventListener('keydown', (e)=>{
    if (e.key === 'Escape' && !overlay.classList.contains('hidden')) close();
  });

  const manualWatcher = ()=>{
    if (overlay.classList.contains('hidden')) return;
    const val = getManual();
    if (val && !dispatchStartPicked){
      save.disabled = false;
      setStatus('✍️ Manuell eingegeben – Speichern möglich');
    } else if (!val && !dispatchStartPicked){
      save.disabled = true;
      setStatus('Warte auf Auswahl…');
    }
  };
  auto.addEventListener('input', manualWatcher);
  auto.addEventListener('change', manualWatcher);
  auto.addEventListener('gmp-placeselect', async (ev)=>{
    try{
      dispatchStartPicked = null;
      save.disabled = true;
      setStatus('⏳ Adresse wird geladen…');
      const place = ev?.place;
      if (!place){
        setStatus('⚠️ Keine Place-Daten');
        save.disabled = !getManual();
        return;
      }
      let details = place;
      if (typeof place.fetchFields === 'function'){
        try{
          const r = await place.fetchFields({ fields: ['formattedAddress'] });
          details = r || place;
        }catch(err){
          console.warn('dispatch start fetchFields failed', err);
        }
      }
      const formatted = norm(details?.formattedAddress || details?.formatted_address || getManual());
      dispatchStartPicked = formatted || null;
      save.disabled = !dispatchStartPicked;
      setStatus(dispatchStartPicked ? '✅ Adresse gewählt' : '⚠️ Bitte Adresse auswählen oder eintippen');
    }catch(err){
      console.warn('dispatch start place select error', err);
      dispatchStartPicked = null;
      save.disabled = !getManual();
      setStatus('⚠️ Fehler bei Auswahl – bitte manuell eingeben');
    }
  });

  save.addEventListener('click', ()=>{
    const value = dispatchStartPicked || getManual();
    if (!value) return;
    state.settings = state.settings || {};
    state.settings.startAddress = value;
    updateStartAddressDisplay();
    onAnyChange?.();
    close();
  });
}

// ---------------- load/save ----------------
export function loadAssignments(){
  // assignments: { driverId: [customerId,...] }
  const raw = getJson(keyAssignments(), {});
  const fixed = {};
  for (const k of Object.keys(raw || {})) fixed[String(k)] = (raw[k] || []).map(String);
  state.assignments = fixed;

  // lastRoutes: { driverId: routeResult }
  const rawRoutes = getJson(keyLastRoutes(), {}) || {};
  // normalize keys to strings (older versions may have stored numeric keys)
  const fixedRoutes = {};
  for (const k of Object.keys(rawRoutes || {})) fixedRoutes[String(k)] = rawRoutes[k];
  state.lastRoutes = fixedRoutes;

  // active driver
  state.activeDriverId = String(getJson(keyActiveDriver(), '') || '');

  // daily cars
  state.dailyCars = getJson(keyDailyCars(), {}) || {};

  // convenience: lastRoute = active driver's route
  state.lastRoute = state.activeDriverId ? (state.lastRoutes?.[state.activeDriverId] || null) : null;

  // selection memory for dispatch list
  if (!state.dispatchSelectedIds) state.dispatchSelectedIds = new Set();
}

export function saveAssignments(){
  setJson(keyAssignments(), state.assignments || {});
}

export function saveLastRoutes(){
  setJson(keyLastRoutes(), state.lastRoutes || {});
}

export function saveActiveDriver(){
  setJson(keyActiveDriver(), state.activeDriverId || '');
}

function saveDailyCars(){
  setJson(keyDailyCars(), state.dailyCars || {});
}

function getSelectedCarId(){
  const driverId = String(getPrimaryDriverId() || state.activeDriverId || '');
  if (!driverId) return '';
  const day = todayISO();
  return String(state.dailyCars?.[day]?.[driverId] || '');
}

function setSelectedCarId(carId){
  const driverId = String(getPrimaryDriverId() || state.activeDriverId || '');
  if (!driverId) return;
  const day = todayISO();
  state.dailyCars = state.dailyCars || {};
  state.dailyCars[day] = state.dailyCars[day] || {};
  state.dailyCars[day][driverId] = String(carId || '');
  saveDailyCars();
}


function handleDriverSelectionChange(){
  const menu = $('dispatchDriverMenu');
  const trigger = $('dispatchDriverTrigger');
  const picked = Array.from(menu?.querySelectorAll('input[type="checkbox"]:checked') || []).map(x=>String(x.value));
  state.activeDriverIds = picked;
  state.activeDriverId = picked[0] || '';
  state.activeCoDriverIds = picked.slice(1);
  saveActiveDriver();

  if (trigger){
    if (!picked.length) trigger.textContent = 'Fahrer wählen…';
    else {
      const names = (state.drivers || []).filter(d=>picked.includes(String(d.id))).map(d=>d.name || 'Fahrer');
      trigger.textContent = names.length <= 2 ? names.join(', ') : `${names.length} Fahrer ausgewählt`;
      trigger.title = names.join(', ');
    }
  }

  state.dispatchSelectedIds?.clear?.();
  if (state.openInvSelectedIds) state.openInvSelectedIds.clear();

  renderTodayList();
  state.lastRoute = state.activeDriverId ? (state.lastRoutes?.[state.activeDriverId] || null) : null;
  renderRouteResult();
  renderCarSelect();

  const r = state.lastRoutes?.[state.activeDriverId];
  if (r?.stops?.length){
    renderMapFromStops(r.stops, r.geojson);
    $('mapStatusPill').textContent = 'Route angezeigt';
  } else {
    $('mapStatusPill').textContent = 'bereit';
  }

  window.dispatchEvent(new CustomEvent('route:updated', { detail: { driverId: state.activeDriverId } }));
}

// ---------------- UI: driver selects ----------------
export function renderDriverSelects(){
  const menu = $('dispatchDriverMenu');
  const trigger = $('dispatchDriverTrigger');
  const selChat = $('chatDriver');
  if (!menu || !trigger) return;

  menu.innerHTML = '';
  if (selChat) selChat.innerHTML = '';

  if (selChat){
    const og = document.createElement('option');
    og.value = '__all__';
    og.textContent = '🌍 Team-Chat (Alle)';
    selChat.appendChild(og);

    const oc0 = document.createElement('option');
    oc0.value = '';
    oc0.textContent = 'Fahrer wählen…';
    selChat.appendChild(oc0);
  }

  const drivers = (state.drivers || []);
  const visibleDrivers = state.isDriver
    ? drivers.filter(d => String(d.id) === String(state.driverId || ''))
    : drivers;

  for (const d of visibleDrivers){
    const label = `${d.name || '(ohne name)'}${d.car ? ' • ' + d.car : ''}`;
    const row = document.createElement('label');
    row.className = 'multi-option';
    row.innerHTML = `<input type="checkbox" value="${String(d.id)}" /> <span>${label}</span>`;
    row.querySelector('input')?.addEventListener('change', handleDriverSelectionChange);
    menu.appendChild(row);

    if (selChat){
      const c = document.createElement('option');
      c.value = String(d.id);
      c.textContent = label;
      selChat.appendChild(c);
    }
  }

  trigger.textContent = 'Fahrer wählen…';
  if (!trigger.dataset.bound){
    trigger.dataset.bound = '1';
    trigger.addEventListener('click', (e)=>{
      e.stopPropagation();
      menu.classList.toggle('hidden');
      trigger.classList.toggle('open', !menu.classList.contains('hidden'));
    });
    document.addEventListener('click', (e)=>{
      const wrap = $('dispatchDriverDropdown');
      if (wrap && !wrap.contains(e.target)){
        menu.classList.add('hidden');
        trigger.classList.remove('open');
      }
    });
  }

  if (selChat){
    if (state.isDriver && state.driverId){
      selChat.value = String(state.driverId);
    } else if (!selChat.value){
      selChat.value = '__all__';
    }
  }

  renderCarSelect();
}

export function renderCarSelect(){
  const sel = $('dispatchCar');
  if (!sel) return;

  sel.innerHTML = '';
  const opt0 = document.createElement('option');
  opt0.value = '';
  opt0.textContent = 'Auto wählen…';
  sel.appendChild(opt0);

  for (const c of (state.cars || [])){
    const label = [c.brand, c.plate].filter(Boolean).join(' • ') || 'Auto';
    const o = document.createElement('option');
    o.value = String(c.id);
    o.textContent = c.type ? `${label} (${c.type})` : label;
    sel.appendChild(o);
  }

  const cur = getSelectedCarId();
  if (cur) sel.value = cur;

  sel.onchange = ()=> setSelectedCarId(sel.value);
}

// ---------------- Today list rendering ----------------
function renderTodayList(){
  const lb = $('todayList');
  if (!lb) return;

  const prevScroll = lb.scrollTop;
  const q = norm($('dispatchSearch')?.value || '').toLowerCase();

  const list = (state.customers || [])
    .slice()
    .filter(c => {
      if (!q) return true;
      const hay = `${c.firmenname || ''} ${c.adresse || ''} ${c.postleitzahl || ''} ${c.ort || ''}`.toLowerCase();
      return hay.includes(q);
    })
    .sort((a,b)=>{
      const an = (a.firmenname||'').localeCompare(b.firmenname||'', 'de', { sensitivity:'base' });
      if (an) return an;
      const ap = String(a.postleitzahl||'').localeCompare(String(b.postleitzahl||''), 'de', { sensitivity:'base' });
      if (ap) return ap;
      const ao = (a.ort||'').localeCompare(b.ort||'', 'de', { sensitivity:'base' });
      if (ao) return ao;
      return (a.adresse||'').localeCompare(b.adresse||'', 'de', { sensitivity:'base' });
    });

  const driverId = String(getPrimaryDriverId() || '');
  const assignedSet = new Set((state.assignments?.[driverId] || []).map(String));

  lb.innerHTML = '';

  if (!list.length){
    const opt = document.createElement('option');
    opt.disabled = true;
    opt.value = '';
    opt.textContent = q
      ? 'Keine Treffer. Suche löschen, um alle zu sehen.'
      : 'Keine Kunden vorhanden. Bitte zuerst Excel importieren oder Kunden anlegen.';
    lb.appendChild(opt);
    $('dispatchCountPill').textContent = '0';
    lb.scrollTop = 0;
    return;
  }

  for (const c of list){
    const id = String(c.id);
    const opt = document.createElement('option');
    opt.value = id;

    const name = c.firmenname || '(ohne Name)';
    const city = [c.postleitzahl, c.ort].filter(Boolean).join(' ').trim();
    const addr = c.adresse || '';

    const storedOpen = Math.max(0, Number(c.openInvoices || 0));
    const invoiceHint = isInvoiceMode() && storedOpen > 0 ? ` 🧾 ${storedOpen}` : '';
    opt.textContent = `${assignedSet.has(id) ? '✅ ' : ''}${name}${invoiceHint} — ${city}${addr ? ' — ' + addr : ''}`;

    // selection restore (cross-search)
    if (state.dispatchSelectedIds?.has(id)) opt.selected = true;

    lb.appendChild(opt);
  }

  // restore scroll (kills jump)
  lb.scrollTop = prevScroll;
  requestAnimationFrame(() => { lb.scrollTop = prevScroll; });

  $('dispatchCountPill').textContent = `${list.length} Alle`;
}


function renderOpenInvList(){
  const lb = $('openInvList');
  if (!lb) return;

  if (!state.openInvSelectedIds) state.openInvSelectedIds = new Set();

  const driverId = String(getPrimaryDriverId() || '');
  const assigned = new Set((state.assignments?.[driverId] || []).map(String));
  const q = norm($('openInvSearch')?.value || '').toLowerCase();

  const invMap = (state.dispatchRouteMeta?.[driverId] || {});

  const list = (state.customers || [])
    .filter(c => assigned.has(String(c.id)))
    .filter(c => {
      if (!q) return true;
      const hay = `${c.firmenname||''} ${c.adresse||''} ${c.postleitzahl||''} ${c.ort||''}`.toLowerCase();
      return hay.includes(q);
    })
    .sort((a,b)=>(a.firmenname||'').localeCompare(b.firmenname||'', 'de', {sensitivity:'base'}));

  lb.innerHTML='';
  for (const c of list){
    const id = String(c.id);
    const n = Math.max(0, Math.floor(Number(invMap?.[id] || 0)));
    const opt=document.createElement('option');
    opt.value=id;
    const city=[c.postleitzahl,c.ort].filter(Boolean).join(' ').trim();
    const addr=c.adresse||'';
    opt.textContent = `${n>0 ? '🧾 '+n+' — ' : ''}${c.firmenname||'(ohne Name)'} — ${city}${addr ? ' — '+addr : ''}`;
    if (state.openInvSelectedIds.has(id)) opt.selected = true
    lb.appendChild(opt);
  }

  $('openInvCountPill').textContent = String(list.length);
}

// ---------------- Route result box ----------------
export function renderRouteResult(){
  const box = $("routeBox");
  const st = $("routeStatus");
  if (!box || !st) return;

  updateStartAddressDisplay();

  const driverId = String(getPrimaryDriverId() || "");
  const assignedIds = (state.assignments?.[driverId] || []).map(String);
  // dispatchRouteMeta is now invoices-count map: { driverId: { customerId: number } }
  const invForDriver = (state.dispatchRouteMeta?.[driverId] || {});
  const invOf = (cid) => Math.max(0, Math.floor(Number(invForDriver?.[String(cid)] || 0)));


  // Keine Route berechnet → zeig Zuweisungen hübsch/kompakt
  if (!state.lastRoute){
    if (!driverId){
      st.textContent = "Bereit";
      box.className = 'route-stops';
      box.innerHTML = `
        <div class="route-empty">
          <div class="route-empty-title">Noch keine Route</div>
          <div class="route-empty-sub">Wähle zuerst einen Fahrer.</div>
        </div>`;
      return;
    }

    if (!assignedIds.length){
      st.textContent = "Bereit";
      box.className = 'route-stops';
      box.innerHTML = `
        <div class="route-empty">
          <div class="route-empty-title">Keine Zuweisungen</div>
          <div class="route-empty-sub">Markiere links Kunden und klicke „Zuweisen“.</div>
        </div>`;
      return;
    }

    const byId = new Map((state.customers || []).map(c => [String(c.id), c]));

    const normalParts = [];
    const openParts = [];

    for (const c of assignedIds
      .map(id => byId.get(id))
      .filter(Boolean)) {
      const i = normalParts.length + openParts.length;
      const name = c.firmenname || "(ohne Name)";
      const city = [c.postleitzahl, c.ort].filter(Boolean).join(" \ ").trim();
      const addr = c.adresse || "";
      const right = [city, addr].filter(Boolean).join(" — \ ");

      const cid = String(c.id);
      const invN = invOf(cid);
      const invBadge = invN > 0 ? `<span class="pill">🧾 ${invN}</span>` : '';

      const row = `
          <div class="route-stop" data-cid="${escapeHtml(cid)}">
            <div class="route-stop-idx">${i+1}</div>
            <div class="route-stop-main">
              <div class="route-stop-line">
                <div class="route-stop-name">${escapeHtml(name)}</div>${invBadge}
                <div class="route-stop-sep">|</div>
                <div class="route-stop-addr">${escapeHtml(right)}</div>
              </div>
            </div>
            <button class="btn icon danger" title="Entfernen" data-remove="${escapeHtml(cid)}">✕</button>
          </div>
        `;

      (invN > 0 ? openParts : normalParts).push(row);
    }

    const rowsNormal = normalParts.join('') || `<div class="tiny muted" style="padding:10px;">Keine normalen Stopps.</div>`;
    const rowsOpen = openParts.join('') || `<div class="tiny muted" style="padding:10px;">Keine offenen Rechnungen.</div>`;

    st.textContent = "Bereit";
    box.className = 'route-stops route-box-grid';
    box.innerHTML = `
      <div class="route-box-topline">
        <div class="route-box-chip ok">✅ Zugewiesen</div>
        <div class="route-box-chip">${assignedIds.length} Stopps</div>
      </div>
      <div class="route-section">
        <div class="route-section-title">Stopps</div>
        <div class="route-list">${rowsNormal}</div>
      </div>
      <div class="route-section">
        <div class="route-section-title strong">Offene Rechnungen</div>
        <div class="route-list">${rowsOpen}</div>
      </div>
    `;

    // wire remove + meta controls
    box.querySelectorAll('[data-remove]')?.forEach(btn=>{
      btn.addEventListener('click', ()=>{
        const cid = String(btn.dataset.remove || '');
        if (!cid) return;
        if (!confirm('Diesen Kunden aus der Route/Zuweisung entfernen?')) return;
        // remove from assignments
        const cur = new Set((state.assignments?.[driverId] || []).map(String));
        cur.delete(cid);
        state.assignments = state.assignments || {};
        state.assignments[driverId] = Array.from(cur);
        setJson(keyAssignments(), state.assignments || {});
        // remove meta
        if (state.dispatchRouteMeta?.[driverId]){
          delete state.dispatchRouteMeta[driverId][cid];
          saveRouteMeta();
        }
        // clear route so user recalculates
        if (state.lastRoutes) delete state.lastRoutes[driverId];
        state.lastRoute = null;
        saveLastRoutes();
        renderTodayList();
        renderRouteResult();
      });
    });
    return;
  }

  // Route vorhanden → zeig Summary + Stopps (kompakt)
  const km = ((state.lastRoute.distance_m || 0) / 1000).toFixed(1);
  const min = Math.round((state.lastRoute.duration_s || 0) / 60);

  const carId = getSelectedCarId();
  const car = (state.cars || []).find(x=>String(x.id)===String(carId));
  const carLabel = car ? ([car.nickname, car.brand, car.plate].filter(Boolean).join(' • ') || 'Auto') : '';

  st.textContent = 'Abgeschlossen';

  const normalParts2 = [];
  const openParts2 = [];

  for (const [i,s] of (state.lastRoute.stops || []).entries()) {
    const cid = String(s.id || s.customerId || '');
    const isStart = cid === '__start__';
    if (isStart) continue;
    const left = s.label || "";
    const right = s.address || "";
    const invN = cid ? invOf(cid) : 0;
    const invBadge = (invN > 0) ? `<span class="pill">🧾 ${invN}</span>` : '';

    const row = `
      <div class="route-stop" data-cid="${escapeHtml(cid)}">
        <div class="route-stop-idx">${i+1}</div>
        <div class="route-stop-main">
          <div class="route-stop-line">
            <div class="route-stop-name">${escapeHtml(left)}</div>${invBadge}
            <div class="route-stop-sep">|</div>
            <div class="route-stop-addr">${escapeHtml(right)}</div>
          </div>
        </div>
        <button class="btn icon danger" title="Entfernen" data-remove="${escapeHtml(cid)}">✕</button>
      </div>
    `;

    (invN > 0 ? openParts2 : normalParts2).push(row);
  }

  const rowsNormal2 = normalParts2.join('') || `<div class="tiny muted" style="padding:10px;">Keine normalen Stopps.</div>`;
  const rowsOpen2 = openParts2.join('') || `<div class="tiny muted" style="padding:10px;">Keine offenen Rechnungen.</div>`;

  box.className = 'route-stops route-box-grid';
  box.innerHTML = `
    <div class="route-box-topline">
      <div class="route-box-chip ok">✅ Route berechnet</div>
      <div class="route-box-chip">${(state.lastRoute.stops || []).filter(s => String(s.id || s.customerId || '') !== '__start__').length} Stopps</div>
      <div class="route-box-chip">${km} km</div>
      <div class="route-box-chip">${min} min</div>
      ${carLabel ? `<div class="route-box-chip">${escapeHtml(carLabel)}</div>` : ''}
    </div>
    <div class="route-section">
      <div class="route-section-title">Stopps</div>
      <div class="route-list">${rowsNormal2}</div>
    </div>
    <div class="route-section">
      <div class="route-section-title strong">Offene Rechnungen</div>
      <div class="route-list">${rowsOpen2}</div>
    </div>
  `;

  // wire remove + meta controls (same as oben)
  box.querySelectorAll('[data-remove]')?.forEach(btn=>{
    btn.addEventListener('click', ()=>{
      const cid = String(btn.dataset.remove || '');
      if (!cid) return;
      if (!confirm('Diesen Kunden aus der Route/Zuweisung entfernen?')) return;
      const cur = new Set((state.assignments?.[driverId] || []).map(String));
      cur.delete(cid);
      state.assignments = state.assignments || {};
      state.assignments[driverId] = Array.from(cur);
      setJson(keyAssignments(), state.assignments || {});
      if (state.dispatchRouteMeta?.[driverId]){
        delete state.dispatchRouteMeta[driverId][cid];
        saveRouteMeta();
      }
      if (state.lastRoutes) delete state.lastRoutes[driverId];
      state.lastRoute = null;
      saveLastRoutes();
      renderTodayList();
      renderRouteResult();
    });
  });
}

function escapeHtml(str){
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

// ---------------- Google Maps open ----------------
export function openGoogleMapsForLastRoute(){
  const driverId = String(getPrimaryDriverId() || '');
  const r = state.lastRoutes?.[driverId] || null;
  if (!r?.stops?.length) return alert('Bitte zuerst „⚡ Schnellste Route“ berechnen.');

  const toPoint = (s) => {
    const lat = s.lat ?? s.latitude ?? s.y;
    const lng = s.lng ?? s.lon ?? s.longitude ?? s.x;
    if (Number.isFinite(lat) && Number.isFinite(lng)) return `${lat},${lng}`;
    return s.address;
  };

  const stops = r.stops;
  const origin = encodeURIComponent(toPoint(stops[0]));
  const destination = encodeURIComponent(toPoint(stops[stops.length - 1]));
  const waypoints = stops.slice(1, -1).map(s => encodeURIComponent(toPoint(s)));
  const wp = waypoints.slice(0, 20).join('%7C');

  const url =
    `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${destination}` +
    (wp ? `&waypoints=${wp}` : '') +
    `&travelmode=driving`;

  const w = window.open('about:blank', '_blank');
  if (!w) return alert('Popup blockiert. Bitte Popup-Blocker erlauben.');
  w.location.href = url;
}


function askInvoicesCount({ customerLabel, current = 0 }){
  return new Promise((resolve)=>{
    const overlay = $('invOverlay');
    const hint = $('invHint');
    const inp = $('invCountInput');
    const ok = $('invOk');
    const cancel = $('invCancel');
    if (!overlay || !hint || !inp || !ok || !cancel) return resolve(null);

    hint.textContent = `Kunde: ${customerLabel} – Wie viele offene Rechnungen?`;
    inp.value = String(Math.max(0, Math.floor(Number(current || 0))));

    const close = (val)=>{
      overlay.classList.add('hidden');
      ok.onclick = null;
      cancel.onclick = null;
      overlay.onclick = null;
      resolve(val);
    };

    overlay.classList.remove('hidden');
    inp.focus();
    inp.select();

    ok.onclick = ()=>{
      const n = Math.max(0, Math.floor(Number(inp.value || 0)));
      close(n);
    };
    cancel.onclick = ()=> close(null);
    overlay.onclick = (e)=>{ if (e.target === overlay) close(null); };
  });
}

// ---------------- init page ----------------
export function initDispatchPage(onAnyChange){
  if (!state.dispatchSelectedIds) state.dispatchSelectedIds = new Set();
  initDispatchStartAddressModal(onAnyChange);
  state.activeDriverIds = [];
  state.activeDriverId = '';
  state.activeCoDriverIds = [];

  $('dispatchSearch')?.addEventListener('input', debounce(renderTodayList, 120));


  $('btnSelectAllToday')?.addEventListener('click', ()=>{
    const lb = $('todayList');
    if (!lb) return;
    Array.from(lb.options).forEach(o=>{
      if (!o.disabled && o.value){
        o.selected = true;
        state.dispatchSelectedIds.add(String(o.value));
      }
    });
  });

  $('btnUnselectAllToday')?.addEventListener('click', ()=>{
    const lb = $('todayList');
    if (!lb) return;
    Array.from(lb.options).forEach(o=> o.selected = false);
    state.dispatchSelectedIds.clear();
  });

  // Multi-select without CTRL + no scroll jump
  const listEl = $('todayList');
  if (listEl){
    const keepScroll = (prev)=>{
      listEl.scrollTop = prev;
      requestAnimationFrame(()=>{ listEl.scrollTop = prev; });
      setTimeout(()=>{ listEl.scrollTop = prev; }, 0);
    };
    const toggleOpt = (opt)=>{
      if (!opt || opt.tagName !== 'OPTION') return;
      const prevScroll = listEl.scrollTop;
      const id = String(opt.value || '');
      if (!id) return;
      const next = !opt.selected;
      opt.selected = next;
      if (next) state.dispatchSelectedIds.add(id);
      else state.dispatchSelectedIds.delete(id);
      keepScroll(prevScroll);
    };
    listEl.addEventListener('mousedown', (e)=>{
      const opt = e.target;
      if (!opt || opt.tagName !== 'OPTION') return;
      e.preventDefault();
      toggleOpt(opt);
    });
    listEl.addEventListener('click', (e)=>{
      const opt = e.target;
      if (!opt || opt.tagName !== 'OPTION') return;
      e.preventDefault();
    });
    listEl.addEventListener('change', ()=>{
      const prevScroll = listEl.scrollTop;
      Array.from(listEl.options).forEach(o=>{
        const id = String(o.value || '');
        if (!id) return;
        if (o.selected) state.dispatchSelectedIds.add(id);
      });
      keepScroll(prevScroll);
    });
  }

  // Multi-select for offene Rechnungen list (no CTRL)
  const invEl = $('openInvList');
  if (invEl){
    invEl.addEventListener('pointerdown', (e)=>{
      const opt = e.target;
      if (!opt || opt.tagName !== 'OPTION') return;
      e.preventDefault();
      const prevScroll = invEl.scrollTop;
      const id = String(opt.value || '');
      if (!id) return;

      const next = !opt.selected;
      opt.selected = next;
      state.openInvSelectedIds = state.openInvSelectedIds || new Set();
      if (next) state.openInvSelectedIds.add(id);
      else state.openInvSelectedIds.delete(id);

      invEl.scrollTop = prevScroll;
      requestAnimationFrame(()=>{ invEl.scrollTop = prevScroll; });
    });
  }

  $('btnAssignSelected')?.addEventListener('click', async ()=>{
    const driverId = String(getPrimaryDriverId() || '');
    if (!driverId) return alert('Bitte Fahrer wählen.');

    const ids = Array.from($('todayList')?.selectedOptions || [])
      .map(o => String(o.value))
      .filter(Boolean);

    if (!ids.length) return alert('Bitte Kunden markieren.');

    state.assignments = state.assignments || {};
    const cur = new Set((state.assignments[driverId] || []).map(String));
    const invoiceMode = isInvoiceMode();

    if (invoiceMode){
      state.dispatchRouteMeta = state.dispatchRouteMeta || {};
      state.dispatchRouteMeta[driverId] = state.dispatchRouteMeta[driverId] || {};
      const byId = new Map((state.customers || []).map(c=>[String(c.id), c]));
      for (const cid of ids){
        const c = byId.get(String(cid));
        const label = c?.firmenname || ('Kunde ' + cid);
        const current = Number(state.dispatchRouteMeta[driverId][cid] || c?.openInvoices || 0);
        const n = await askInvoicesCount({ customerLabel: label, current });
        if (n === null) continue;
        cur.add(cid);
        if (n > 0) state.dispatchRouteMeta[driverId][cid] = n;
        else delete state.dispatchRouteMeta[driverId][cid];
      }
      saveRouteMeta();
    } else {
      ids.forEach(id => cur.add(id));
    }

    state.assignments[driverId] = Array.from(cur);
    saveAssignments();

    renderTodayList();
    renderOpenInvList();
    renderRouteResult();
    onAnyChange?.();

    await showDispatchPopup(
      invoiceMode ? 'Offene Rechnungen zugewiesen' : 'Route-Zuweisung gespeichert',
      invoiceMode
        ? `${ids.length} Kunde(n) wurden mit Rechnungsanzahl gespeichert und zugewiesen.`
        : `${ids.length} Kunde(n) wurden dem Fahrer erfolgreich zugewiesen.`
    );
  });

  $('btnSetOpenInvoices')?.addEventListener('click', async ()=>{
    const driverId = String(getPrimaryDriverId() || '');
    if (!driverId) return alert('Bitte Fahrer wählen.');

    const ids = Array.from($('openInvList')?.selectedOptions || []).map(o=>String(o.value)).filter(Boolean);
    if (!ids.length) return alert('Bitte Kunden markieren.');

    state.dispatchRouteMeta = state.dispatchRouteMeta || {};
    state.dispatchRouteMeta[driverId] = state.dispatchRouteMeta[driverId] || {};
    const byId = new Map((state.customers || []).map(c=>[String(c.id), c]));

    for (const cid of ids){
      const c = byId.get(String(cid));
      const label = c?.firmenname || ('Kunde ' + cid);
      const cur = Number(state.dispatchRouteMeta[driverId][cid] || 0);
      const n = await askInvoicesCount({ customerLabel: label, current: cur });
      if (n === null) continue;
      if (n > 0) state.dispatchRouteMeta[driverId][cid] = n;
      else delete state.dispatchRouteMeta[driverId][cid];
      saveRouteMeta();
    }

    renderOpenInvList();
    renderRouteResult();
  });

  $('btnUnassignDriver')?.addEventListener('click', ()=>{
    const driverId = String(getPrimaryDriverId() || '');
    if (!driverId) return alert('Bitte Fahrer wählen.');
    if (!confirm('Alle Zuweisungen für diesen Fahrer löschen?')) return;

    if (state.assignments) delete state.assignments[driverId];
    saveAssignments();

    if (state.lastRoutes) delete state.lastRoutes[driverId];
    saveLastRoutes();

    state.dispatchSelectedIds.clear();

    renderTodayList();
    renderOpenInvList();
    renderRouteResult();
    onAnyChange?.();

    window.dispatchEvent(new CustomEvent('route:updated', { detail: { driverId } }));
    alert('❌ Zuweisung gelöscht');
  });

  $('btnBuildRoute')?.addEventListener('click', async ()=>{
    const driverId = String(getPrimaryDriverId() || '');
    if (!driverId) return alert('Bitte Fahrer wählen.');

    const ids = (state.assignments?.[driverId] || []).map(String);
    if (!ids.length) return alert('Dieser Fahrer hat keine zugewiesenen Kunden.');

    $('routeStatus').textContent = 'Route wird berechnet…';

    try{
      const result = await buildOptimizedRoute(driverId, ids);

      state.lastRoutes = state.lastRoutes || {};
      state.lastRoutes[driverId] = result;
      saveLastRoutes();

      state.lastRoute = result;

      renderRouteResult();
      renderMapFromStops(result.stops, result.geojson);
      $('mapStatusPill').textContent = 'Route angezeigt';

      onAnyChange?.();
      window.dispatchEvent(new CustomEvent('route:updated', { detail: { driverId } }));

    }catch(e){
      const msg = e?.message || String(e);
      $('routeStatus').textContent = 'Fehler: ' + msg;
      alert(msg);
    }
  });

  $('btnOpenGoogleMaps')?.addEventListener('click', ()=>{
    openGoogleMapsForLastRoute();
  });


  $('btnRoutePdf')?.addEventListener('click', ()=>{
    const driverId = String(getPrimaryDriverId() || '');
    const r = state.lastRoutes?.[driverId] || null;
    if (!r?.stops?.length) return alert('Keine Route.');

    const invMap = (state.dispatchRouteMeta?.[driverId] || {});
    const invOf = (cid)=>Math.max(0, Math.floor(Number(invMap?.[cid] || 0)));
    const byId = new Map((state.customers || []).map(c=>[String(c.id), c]));

    const stops = (r.stops || []).filter(s=>String(s.customerId||s.id||'') !== '__start__');
    const rows = stops.map((s,i)=>{
      const cid = String(s.customerId||s.id||'');
      const n = invOf(cid);
      const name = s.label || byId.get(cid)?.firmenname || cid;
      const addr = s.address || byId.get(cid)?.__address || '';
      return `<tr><td>${i+1}</td><td>${name}</td><td>${addr}</td><td>${n || ''}</td></tr>`;
    }).join('');

    const w = window.open('', '_blank');
    if (!w) return alert('Popup blockiert.');
    const title = `Route ${driverId}`;
    w.document.write(`<!doctype html><html><head><meta charset='utf-8'><title>${title}</title>
<style>@page{size:A4 portrait;margin:10mm;}body{font-family:Arial,sans-serif;font-size:11px;margin:0;color:#111}h1{font-size:16px;margin:0 0 6px;} .meta{margin-bottom:8px;font-size:10px;color:#444} table{width:100%;border-collapse:collapse;table-layout:fixed} th,td{border:1px solid #ccc;padding:4px 6px;vertical-align:top;word-wrap:break-word} th{background:#f3f3f3} td:first-child,th:first-child{width:28px;text-align:center} td:last-child,th:last-child{width:48px;text-align:center}</style></head><body>
<h1>${title}</h1>
<div class='meta'>${stops.length} Stopps</div>
<table><thead><tr><th>#</th><th>Kunde</th><th>Adresse</th><th>Offen</th></tr></thead><tbody>${rows || '<tr><td colspan="4">—</td></tr>'}</tbody></table>
</body></html>`);
    w.document.close();
    w.focus();
    w.print();
  });

  $('btnCopyStops')?.addEventListener('click', ()=>{
    const driverId = String(getPrimaryDriverId() || '');
    const r = state.lastRoutes?.[driverId] || null;
    if (!r?.stops?.length) return alert('Keine Route.');
    const lines = r.stops.map((s,i)=>`${i+1}. ${s.address}`);
    navigator.clipboard?.writeText(lines.join('\n'))
      .then(()=>alert('📋 Copied'))
      .catch(()=>alert('Copy nicht möglich.'));
  });

  $('btnSaveRoute')?.addEventListener('click', ()=>{
    const driverId = String(getPrimaryDriverId() || '');
    if (!driverId) return alert('Bitte Fahrer wählen.');
    const ok = saveCurrentLastRouteSnapshot({ driverId, carId: getSelectedCarId(), coDriverIds: (state.activeCoDriverIds||[]) });
    if (!ok) return alert('Keine Route vorhanden. Bitte zuerst „⚡ Schnellste Route“ berechnen.');
    alert('💾 Route gespeichert (Routen Archiv).');
    window.dispatchEvent(new CustomEvent('routes:updated'));
  });

  // Offene Rechnungen / Menge werden pro Route im Route-Ergebnis gesetzt (nicht in der Kundenliste)

  $('startAddress')?.addEventListener('blur', ()=>{
    state.settings = state.settings || {};
    state.settings.startAddress = norm($('startAddress').value) || state.settings.startAddress;
    onAnyChange?.();
  });

  // initial render
  syncDispatchModeUI();
  renderTodayList();
  renderRouteResult();
  renderCarSelect();
}