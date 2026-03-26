import { state } from './state.js';
import { $, esc, norm } from './utils.js';
import { geocodeAddress, saveGeoCache } from './geocode.js';

let map = null;
let markersLayer = null;
let routeLayer = null;

let pinGeocodeAbort = { stop:false };

export function initMap(){
  map = L.map('map', { zoomControl:true }).setView([48.2082, 16.3738], 11);
  // Better looking basemap (Carto Dark)
  L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
    maxZoom: 20,
    attribution: '&copy; OpenStreetMap contributors &copy; CARTO'
  }).addTo(map);

  markersLayer = L.layerGroup().addTo(map);
  routeLayer = L.geoJSON(null, {
    weight: 6,
    opacity: 0.9,
  }).addTo(map);
}

export function refreshMapSize(){
  if (!map) return;
  // Leaflet sometimes renders only part when container size changes (view switch)
  setTimeout(()=>{
    try{ map.invalidateSize(true); }catch{}
  }, 80);
}

export function clearMap(){
  markersLayer?.clearLayers();
  routeLayer?.clearLayers();
  updateMapList([], []);
  pinGeocodeAbort.stop = true;
}

export function zoomVienna(){
  map.setView([48.2082, 16.3738], 11, { animate:true });
}

export function renderMapFromStops(stops, geojson=null){
  if (!map) return;
  markersLayer.clearLayers();
  routeLayer.clearLayers();

  const markers = [];
  for (let i=0;i<stops.length;i++){
    const s = stops[i];
    if (Number.isFinite(s.lat) && Number.isFinite(s.lon)){
      const m = L.marker([s.lat, s.lon]).addTo(markersLayer);
      m.bindTooltip(`${i+1}. ${s.label || ""}`, { permanent:false });
      markers.push(m);
    } else {
      markers.push(null);
    }
  }

  if (geojson){
    routeLayer.addData(geojson);
    try{
      const b = routeLayer.getBounds();
      if (b.isValid()) map.fitBounds(b.pad(0.2));
    }catch{}
  }else{
    // fit to markers
    const latlngs = markers.filter(Boolean).map(m=>m.getLatLng());
    if (latlngs.length){
      const b = L.latLngBounds(latlngs);
      map.fitBounds(b.pad(0.2));
    }
  }

  updateMapList(stops, markers);
}

// Show customers as pins (used on Start map when no driver/route is selected)
export function renderMapFromCustomers(customers){
  if (!map) return;
  markersLayer.clearLayers();
  routeLayer.clearLayers();

  // stop any previous background geocoding job
  pinGeocodeAbort.stop = true;
  pinGeocodeAbort = { stop:false };

  const list = (customers || []).slice();
  const markers = [];

  const toAddress = (c) => {
    // Build a stable address string for geoCache lookup
    const city = [c.postleitzahl, c.ort].filter(Boolean).join(' ').trim();
    return [c.adresse, city, c.land].filter(Boolean).join(', ').trim();
  };

  const missing = [];

  for (const c of list){
    const addr = toAddress(c);
    const key = norm(addr);
    const g = state.geoCache?.[key] || null;
    const lat = g?.lat;
    const lon = g?.lon;
    if (Number.isFinite(lat) && Number.isFinite(lon)){
      const name = c.firmenname || '(ohne Name)';
      const m = L.circleMarker([lat, lon], {
        radius: 7,
        weight: 2,
        fillOpacity: 0.85,
      }).addTo(markersLayer);
      m.bindTooltip(`${esc(name)}`, { permanent:false });
      markers.push(m);
    } else {
      markers.push(null);
      if (addr) missing.push({ c, key, addr });
    }
  }

  // Fit map to markers
  const latlngs = markers.filter(Boolean).map(m=>m.getLatLng());
  if (latlngs.length){
    const b = L.latLngBounds(latlngs);
    map.fitBounds(b.pad(0.2));
  }

  // Reuse list UI: show customers (no numbering)
  const stopsLike = list.map(c=>({
    label: c.firmenname || '(ohne Name)',
    address: toAddress(c),
  }));
  updateMapList(stopsLike, markers);

  // Background geocode missing pins (rate-limited)
  // This will slowly fill the map if you have many customers (e.g. 500+)
  if (missing.length){
    const pill = document.getElementById('mapStatusPill');
    const run = async () => {
      let done = 0;
      for (const m of missing){
        if (pinGeocodeAbort.stop) return;
        if (!m?.addr || !m?.key) continue;

        // skip if already cached by another run
        const g0 = state.geoCache?.[m.key];
        if (g0?.lat && g0?.lon){
          done++;
          continue;
        }

        if (pill) pill.textContent = `Geocoding ${done}/${missing.length}…`;

        try{
          const geo = await geocodeAddress(m.addr);
          if (geo?.lat && geo?.lon){
            state.geoCache = state.geoCache || {};
            state.geoCache[m.key] = { lat: Number(geo.lat), lon: Number(geo.lon) };
            saveGeoCache();

            // add marker live
            const name = m.c?.firmenname || '(ohne Name)';
            const cm = L.circleMarker([Number(geo.lat), Number(geo.lon)], {
              radius: 7,
              weight: 2,
              fillOpacity: 0.85,
            }).addTo(markersLayer);
            cm.bindTooltip(`${esc(name)}`, { permanent:false });
          }
        }catch{}

        done++;
        // be gentle to Nominatim: ~1 request / 900ms
        await new Promise(r=>setTimeout(r, 900));
      }
      if (pill) pill.textContent = 'Kunden angezeigt';
    };
    run();
  }
}

function updateMapList(stops, markersRef){
  const host = document.getElementById("mapList");
  if (!host) return;

  host.innerHTML = "";
  if (!stops.length){
    host.innerHTML = `<div class="tiny muted">Keine Stops. Wähle Kunden (Heute) → Zuweisen → Route erstellen.</div>`;
    return;
  }

  for (let i=0;i<stops.length;i++){
    const s = stops[i];
    const row = document.createElement("div");
    row.className = "maprow";
    row.innerHTML = `
      <div class="maprow-nr">${i+1}</div>
      <div class="maprow-txt">
        <div class="maprow-title">${esc(s.label || "")}</div>
        <div class="maprow-addr">${esc(s.address || "")}</div>
      </div>
    `;
    row.addEventListener("click", () => {
      const m = markersRef?.[i];
      if (m && typeof m.getLatLng === "function"){
        const ll = m.getLatLng();
        map.setView(ll, Math.max(map.getZoom(), 15), { animate:true });
        m.openTooltip?.();
      }
    });
    host.appendChild(row);
  }
}
