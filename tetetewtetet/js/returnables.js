import { state } from './state.js';
import { $, esc } from './utils.js';
import { getJson, setJson, scopedKey, mustUser } from './storage.js';

function key(){
  const uid = mustUser(state);
  return scopedKey(uid, 'returnables_v1');
}

function todayISO(){
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth()+1).padStart(2,'0');
  const dd = String(d.getDate()).padStart(2,'0');
  return `${yyyy}-${mm}-${dd}`;
}

export function loadReturnables(){
  state.returnables = getJson(key(), null) || { types: [], logs: [] };
}

function save(){
  setJson(key(), state.returnables);
}

function driverLabel(id){
  const d = (state.drivers || []).find(x=>String(x.id)===String(id));
  return d?.name || 'Fahrer';
}

function typeLabel(id){
  const t = (state.returnables?.types || []).find(x=>String(x.id)===String(id));
  return t?.name || 'Artikel';
}

function computeBalances(){
  const bal = {}; // {driverId:{typeId:count}}
  for (const l of (state.returnables?.logs || [])){
    const did = String(l.driverId || '');
    const tid = String(l.typeId || '');
    if (!did || !tid) continue;
    const delta = Number(l.delta || 0);
    if (!Number.isFinite(delta) || !delta) continue;
    bal[did] = bal[did] || {};
    bal[did][tid] = (bal[did][tid] || 0) + delta;
  }
  return bal;
}

function renderTypes(){
  const host = $('retTypesList');
  const sel = $('retType');
  if (!host || !sel) return;

  host.innerHTML = '';
  sel.innerHTML = '';

  const types = state.returnables?.types || [];
  if (!types.length){
    host.innerHTML = `<div class="tiny muted">Noch keine Artikel-Typen. Erstelle z.B. „Kiste“, „Palette“, „Box“.</div>`;
  }

  for (const t of types){
    const row = document.createElement('div');
    row.className = 'route-item';
    row.innerHTML = `
      <div class="row" style="justify-content:space-between; align-items:center; gap:10px;">
        <div>
          <div class="t">${esc(t.name)}</div>
          <div class="s">ID: ${esc(String(t.id))}</div>
        </div>
        <button class="btn danger" data-del-type="${esc(String(t.id))}">🗑️</button>
      </div>
    `;
    host.appendChild(row);

    const o = document.createElement('option');
    o.value = String(t.id);
    o.textContent = t.name;
    sel.appendChild(o);
  }

  host.querySelectorAll('[data-del-type]')?.forEach(btn=>{
    btn.addEventListener('click', ()=>{
      const id = String(btn.dataset.delType || '');
      if (!id) return;
      if (!confirm('Diesen Artikel-Typ löschen? (Buchungen bleiben, werden aber als „Artikel“ angezeigt)')) return;
      state.returnables.types = (state.returnables.types || []).filter(t=>String(t.id)!==id);
      save();
      renderReturnablesPage();
    });
  });
}

function renderDrivers(){
  const sel = $('retDriver');
  if (!sel) return;
  sel.innerHTML = '';
  const list = state.isDriver && state.driverId
    ? (state.drivers || []).filter(d=>String(d.id)===String(state.driverId))
    : (state.drivers || []);

  for (const d of list){
    const o = document.createElement('option');
    o.value = String(d.id);
    o.textContent = d.name || 'Fahrer';
    sel.appendChild(o);
  }
  if (state.isDriver && state.driverId) sel.value = String(state.driverId);
}

function renderBalances(){
  const host = $('retBalances');
  if (!host) return;
  const bal = computeBalances();

  const driverIds = Object.keys(bal);
  if (!driverIds.length){
    host.innerHTML = `<div class="tiny muted">Keine offenen Rücknahmen.</div>`;
    return;
  }

  const parts = [];
  for (const did of driverIds){
    const entries = bal[did] || {};
    const rows = Object.keys(entries)
      .map(tid=>({ tid, v: entries[tid] }))
      .filter(x=>x.v !== 0)
      .sort((a,b)=>Math.abs(b.v)-Math.abs(a.v));
    if (!rows.length) continue;

    const rhtml = rows.map(r=>{
      const v = r.v;
      const sign = v > 0 ? '+' : '';
      return `<div class="row" style="justify-content:space-between; gap:10px; padding:6px 0; border-bottom:1px solid rgba(255,255,255,.06);">
        <div>${esc(typeLabel(r.tid))}</div>
        <div class="mono">${sign}${esc(String(v))}</div>
      </div>`;
    }).join('');

    parts.push(`
      <div style="padding:10px; border:1px solid rgba(255,255,255,.10); border-radius:14px; background: rgba(0,0,0,.18); margin-bottom:10px;">
        <div style="font-weight:900; margin-bottom:6px;">${esc(driverLabel(did))}</div>
        ${rhtml}
      </div>
    `);
  }

  host.innerHTML = parts.join('') || `<div class="tiny muted">Keine offenen Rücknahmen.</div>`;
}

function renderLogs(){
  const host = $('retLogs');
  if (!host) return;

  const logs = (state.returnables?.logs || []).slice().sort((a,b)=>Number(b.createdAt||0)-Number(a.createdAt||0)).slice(0, 30);
  if (!logs.length){
    host.innerHTML = `<div class="tiny muted">Noch keine Buchungen.</div>`;
    return;
  }

  host.innerHTML = logs.map(l=>{
    const sign = Number(l.delta||0) > 0 ? '+' : '';
    return `
      <div class="row" style="justify-content:space-between; gap:10px; padding:8px 0; border-bottom:1px solid rgba(255,255,255,.06);">
        <div>
          <div style="font-weight:800;">${esc(l.date || '')} • ${esc(driverLabel(l.driverId))}</div>
          <div class="tiny muted">${esc(typeLabel(l.typeId))}${l.note ? ' • ' + esc(l.note) : ''}</div>
        </div>
        <div class="mono">${sign}${esc(String(l.delta || 0))}</div>
      </div>
    `;
  }).join('');
}

export function renderReturnablesPage(){
  renderDrivers();
  renderTypes();
  renderBalances();
  renderLogs();
}

export function initReturnablesPage(){
  loadReturnables();
  $('retDate') && ($('retDate').value = todayISO());

  $('btnAddRetType')?.addEventListener('click', ()=>{
    const name = String($('retTypeName')?.value || '').trim();
    if (!name) return alert('Bitte Namen eingeben.');
    state.returnables.types = state.returnables.types || [];
    const id = crypto.randomUUID?.() || String(Date.now()) + Math.random();
    state.returnables.types.unshift({ id, name });
    $('retTypeName').value = '';
    save();
    renderReturnablesPage();
  });

  $('btnAddRetLog')?.addEventListener('click', ()=>{
    const date = String($('retDate')?.value || todayISO());
    const driverId = String($('retDriver')?.value || '');
    const typeId = String($('retType')?.value || '');
    const qty = Math.max(1, Math.floor(Number($('retQty')?.value || 1)));
    const kind = String($('retKind')?.value || 'out');
    const note = String($('retNote')?.value || '').trim();

    if (!driverId) return alert('Bitte Fahrer wählen.');
    if (!typeId) return alert('Bitte Artikel wählen.');

    const delta = kind === 'in' ? -qty : qty;
    state.returnables.logs = state.returnables.logs || [];
    const id = crypto.randomUUID?.() || String(Date.now()) + Math.random();
    state.returnables.logs.unshift({ id, createdAt: Date.now(), date, driverId, typeId, delta, note });
    $('retNote').value = '';
    save();
    renderReturnablesPage();
  });

  renderReturnablesPage();
}
