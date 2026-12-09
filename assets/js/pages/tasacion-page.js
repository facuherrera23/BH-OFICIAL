const SUPABASE_URL = window.BH_CONFIG?.SUPABASE_URL || '';
const SUPABASE_ANON_KEY = window.BH_CONFIG?.SUPABASE_ANON_KEY || '';
const _supabase = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);


let _authToken = null;
/* Estado de sesión reactivo: se confirma por el postMessage del admin (iframe) o por
   la sesión real que este cliente hereda de localStorage (mismo origen; aplica igual
   al iframe y a la pestaña suelta del PDF). Si la confirmación llega tarde, el banner
   de "Sin sesión" se limpia solo; si no hay sesión en ningún lado, se muestra. */
let _sessionOk = false;
// Security: validate event.origin for postMessage
const ALLOWED_ORIGINS = [
  window.location.origin,
  'https://rnldqiwwzhjnurkguihu.supabase.co',
  'https://bienenhaus.com.ar',
  'https://www.bienenhaus.com.ar',
  'https://facuherrera23.github.io',
  'http://localhost:3000',
  'http://localhost:8788',
  'http://127.0.0.1:8788',
  'http://127.0.0.1:3000'
];

/* Limpia el aviso de "Sin sesión" (aunque ya se haya mostrado) y normaliza la barra. */
function _setSessionOk(){
  _sessionOk = true;
  const statusBar = document.getElementById('statusBar');
  const statusText = document.getElementById('statusText');
  if (statusBar) {
    statusBar.style.background = '';
    statusBar.style.display = '';
  }
  /* Solo repara el texto si estaba en el aviso de sin-sesión; no pisa el estado
     "Documento finalizado (solo lectura)" que setea setLocked(). */
  if (statusText && statusText.textContent.indexOf('Sin sesión') !== -1) {
    statusText.textContent = finalized ? 'Documento finalizado (solo lectura)' : 'Documento en edición';
  }
}

/* (bloque del banner de sin-sesión eliminado 2026-11-02 — decisión del dueño:
   el público no hace tasaciones, las pide. Sin sesión la página muestra el
   formulario de solicitud; el wizard no se renderiza y no hay banner.) */

window.addEventListener('message', (e) => {
  // Validate origin
  if (!ALLOWED_ORIGINS.includes(e.origin)) {
    console.warn('postMessage rejected: unauthorized origin', e.origin);
    return;
  }
  if (e.data?.type === 'auth-session' && e.data?.token) {
    _authToken = e.data.token;
    _setSessionOk();
  }
});


const urlParams = new URLSearchParams(window.location.search);

let TASACION_ID = urlParams.get('id');
const _isPrintMode = urlParams.get('print') === '1';
/* Prefill desde lead (2026-11-02): el botón "Iniciar tasación" del CRM abre
   tasacion.html?lead=<uuid> en una tab. Solo aplica en modo agente (pasó el
   gate de sesión) y sin ?id= — editar una tasación existente manda. */
const LEAD_ID = urlParams.get('lead');

  /* Último valor final calculado por recalcAll(). La moneda depende de f_destino:
     Alquiler → $ (ARS mensual, persiste en valuation_ars), Venta → U$S (valuation_usd). */
  let _lastValorFinal = null;

  function currencySymbol(){
    return document.getElementById('f_destino')?.value === 'Alquiler' ? '$' : 'U$S';
  }

/* Constantes del ACM centralizadas en assets/js/tasacion-calc.js (fuente única). */
const { PESOS, SLOT_ORDER, NIVELES, NIVELES_LIST, RUBROS, RUBRO_NIVELES, SERVICIOS_MAP } = window.BH_TasacionCalc;

let comparableCount = 0;
let finalized = false;
let _saving = false;

function renderServicios(){
  const grid = document.getElementById('serviciosGrid');
  grid.innerHTML = '';
  SERVICIOS_MAP.forEach(s=>{
    const div = document.createElement('div');
    div.className='field';
    div.innerHTML = '<label>'+s.label+'</label>'+
      '<select id="serv_'+s.key+'" class="serv-select">'+
        '<option value="">— Seleccionar —</option>'+
        RUBRO_NIVELES.map(n=>'<option value="'+n+'">'+n+'</option>').join('')+
      '</select>';
    grid.appendChild(div);
  });
  grid.querySelectorAll('.serv-select').forEach(sel=>sel.addEventListener('change', recalcAll));
}

function addComparable(prefill){
  comparableCount++;
  const id = comparableCount;
  const wrap = document.createElement('div');
  wrap.className = 'comp-block';
  wrap.dataset.id = id;
  wrap.dataset.included = 'true';
  wrap.innerHTML = `
    <button type="button" class="remove" data-remove-id="${id}">Quitar</button>
    <h3>Comparable N° <span class="comp-index">${id}</span></h3>
    <div class="grid cols-3">
      <div class="field"><label>Dirección</label><input type="text" class="c_direccion"></div>
      <div class="field"><label>Barrio</label><input type="text" class="c_barrio"></div>
      <div class="field"><label>Precio ($ o U$S según destino)</label><input type="number" class="c_precio"></div>
      <div class="field"><label>Superficie Terreno (m²)</label><input type="number" class="c_supTerreno"></div>
      <div class="field"><label>Superficie Cubierta (m²)</label><input type="number" class="c_supCubierta"></div>
      <div class="field"><label>Días en Mercado</label><input type="number" class="c_dias"></div>
      <div class="field"><label>Tipo de Construcción</label>
        <select class="c_tipoConstruccion"><option value=""></option><option>Ladrillo</option><option>Metálica</option><option>Madera</option><option>Bloques de hormigón</option><option>N/A</option></select>
      </div>
      <div class="field"><label>Antigüedad (años)</label><input type="number" class="c_antiguedad"></div>
      <div class="field"><label>Precio por m² (calculado)</label><input type="text" class="c_precioM2" readonly style="background:#1c1c1c; color:var(--ink); font-weight:700;"></div>
    </div>
    <div class="field" style="margin:14px 0;">
      <label>Página web de origen (aviso / publicación)</label>
      <div style="display:flex; gap:8px;">
        <input type="url" class="c_url" placeholder="https://..." style="flex:1;">
        <button type="button" class="add-btn c_extract" style="width:auto; white-space:nowrap; padding:9px 16px;">⇩ Extraer datos</button>
      </div>
      <div class="c_extract_status" style="font-size:11.5px; color:var(--muted); margin-top:6px; font-family:'Poppins',sans-serif;"></div>
    </div>
    <p style="font-size:11px; text-transform:uppercase; letter-spacing:.5px; color:var(--muted); margin:14px 0 8px; font-family:'Poppins',sans-serif;">Foto del comparable</p>
    <div class="photo-box c_photo_box">
      <input type="file" class="c_foto_input" accept="image/*" style="display:none;">
      <img class="c_foto_preview" style="display:none;">
      <div class="photo-placeholder c_foto_placeholder">
        <span>📷 Click para subir foto</span>
      </div>
      <button type="button" class="remove c_foto_remove" style="display:none;">Quitar foto</button>
    </div>
    <p style="font-size:11px; text-transform:uppercase; letter-spacing:.5px; color:var(--muted); margin:16px 0 8px; font-family:'Poppins',sans-serif;">Comparación de características</p>
    <div class="char-body"></div>
    <div class="coef-box">
      <span>Coeficiente de Condiciones</span>
      <span class="num c_coef">1.000</span>
    </div>
  `;
  document.getElementById('comparablesContainer').appendChild(wrap);
  renderCharacteristics(wrap);
  wrap.querySelectorAll('input,select').forEach(el=>el.addEventListener('input', recalcAll));
  wrap.querySelectorAll('input,select').forEach(el=>el.addEventListener('change', recalcAll));
  wrap.querySelector('.c_extract').addEventListener('click', ()=>extractFromUrl(wrap));
  setupComparablePhoto(wrap);
  recalcAll();
}

async function extractFromUrl(wrap){
  const urlInput = wrap.querySelector('.c_url');
  const status = wrap.querySelector('.c_extract_status');
  const url = urlInput.value.trim();
  if(!url){ status.textContent = 'Pegá primero el link del aviso.'; return; }
  status.textContent = 'Buscando datos en la página\u2026';

  const proxy = 'https://api.allorigins.win/raw?url=' + encodeURIComponent(url);

  try{
    const res = await fetch(proxy);
    if(!res.ok) throw new Error('HTTP '+res.status);
    const html = await res.text();

    const ogTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
    const titleTag = html.match(/<title>([^<]+)<\/title>/i);
    const titleText = (ogTitle && ogTitle[1]) || (titleTag && titleTag[1]) || '';

    const priceMatch = html.match(/(?:U\$S|USD|US\$)\s?([\d.,]{4,12})/i);
    const surfaceMatches = [...html.matchAll(/([\d.,]{2,6})\s?m[²2]/gi)].map(m=>m[1]);

    let found = [];

    if(titleText){
      wrap.querySelector('.c_direccion').value = wrap.querySelector('.c_direccion').value || titleText.trim().slice(0,120);
      found.push('título/dirección');
    }
    if(priceMatch){
      const num = parseFloat(priceMatch[1].replace(/\./g,'').replace(',','.'));
      if(!isNaN(num)){ wrap.querySelector('.c_precio').value = num; found.push('precio'); }
    }
    if(surfaceMatches.length){
      const num = parseFloat(surfaceMatches[0].replace(/\./g,'').replace(',','.'));
      if(!isNaN(num)){ wrap.querySelector('.c_supCubierta').value = num; found.push('superficie'); }
    }

    if(found.length){
      status.textContent = '✓ Se completaron automáticamente: ' + found.join(', ') + '. Revisá y corregí si hace falta.';
    } else {
      status.textContent = 'No se pudieron identificar datos automáticamente en esta página. Cargalos a mano.';
    }
    recalcAll();
  }catch(e){
    status.textContent = 'No se pudo leer esta página automáticamente (bloqueo del sitio o conexión). Cargá los datos a mano.';
  }
}

function removeComparable(id){
  const el = document.querySelector('.comp-block[data-id="'+id+'"]');
  if(el) el.remove();
  renumberComparables();
  recalcAll();
}
function renumberComparables(){
  document.querySelectorAll('.comp-block').forEach((el,i)=>{
    el.querySelector('.comp-index').textContent = i+1;
  });
}

function renderCharacteristics(wrap){
  const tipo = document.getElementById('f_tipo').value;
  const vars = PESOS[tipo].vars;
  const body = wrap.querySelector('.char-body');
  body.innerHTML = '<div class="char-grid"></div>';
  const grid = body.querySelector('.char-grid');
  SLOT_ORDER.forEach(idx=>{
    const [name] = vars[idx];
    const cell = document.createElement('div');
    cell.className = 'char-cell';
    cell.innerHTML =
      '<span class="label">'+name+'</span>'+
      '<select class="c_char" data-varindex="'+idx+'">'+
        '<option value="">\u2014</option>'+
        NIVELES_LIST.map(n=>'<option value="'+n+'" '+(n==='Igual'?'selected':'')+'>'+n+'</option>').join('')+
      '</select>';
    grid.appendChild(cell);
  });
  body.querySelectorAll('select').forEach(el=>{el.addEventListener('change', recalcAll);});
}

function refreshAllCharacteristics(){
  document.querySelectorAll('.comp-block').forEach(wrap=>renderCharacteristics(wrap));
  recalcAll();
}

function coefCondicionesFor(wrap){
  const tipo = document.getElementById('f_tipo').value;
  const vars = PESOS[tipo].vars;
  let product = 1;
  wrap.querySelectorAll('.c_char').forEach(sel=>{
    const idx = parseInt(sel.dataset.varindex,10);
    const peso = vars[idx][1];
    const nivel = sel.value;
    const ajuste = NIVELES[nivel] || 0;
    product *= (1 + peso*ajuste);
  });
  return product;
}

function coefDepreciacionPropia(){
  let sum=0, n=0;
  SERVICIOS_MAP.forEach(s=>{
    const sel = document.getElementById('serv_'+s.key);
    const val = sel ? sel.value : '';
    const pct = (val && RUBROS[s.rubro][val]!==undefined) ? RUBROS[s.rubro][val] : 0;
    sum += pct; n++;
  });
  return 1 - (sum/n);
}

const AMBIENTE_IDS = ['f_ambCocina','f_ambComedor','f_ambCocinaComedor','f_ambLiving','f_ambLivingComedor','f_ambEscritorio',
  'f_ambDormitorios','f_ambSuite','f_ambSuiteVestidor','f_ambDormitVestidor','f_ambBanoServicio','f_ambBano',
  'f_ambTerraza','f_ambPatio','f_ambBalcon','f_ambLavadero','f_ambCuartoGuardado','f_ambGarage'];
function recalcAmbientes(){
  let total = 0;
  AMBIENTE_IDS.forEach(id=>{
    const el = document.getElementById(id);
    total += parseFloat(el && el.value) || 0;
  });
  document.getElementById('f_ambTotalCuartos').value = total;
}

function recalcUsoTerreno(){
  const r = parseFloat(document.getElementById('f_usoResidencial').value)||0;
  const c = parseFloat(document.getElementById('f_usoComercial').value)||0;
  const i = parseFloat(document.getElementById('f_usoIndustrial').value)||0;
  const otro = Math.max(0, 100 - r - c - i);
  document.getElementById('f_usoOtro').value = otro.toFixed(1) + '%';
}

function recalcAll(){
  recalcUsoTerreno();
  recalcAmbientes();
  let precios = [];
  let coefs = [];
  document.querySelectorAll('.comp-block').forEach(wrap=>{
    const coef = coefCondicionesFor(wrap);
    wrap.querySelector('.c_coef').textContent = coef.toFixed(3);
    const precio = parseFloat(wrap.querySelector('.c_precio').value)||0;
    const supCub = parseFloat(wrap.querySelector('.c_supCubierta').value)||0;
    const supTer = parseFloat(wrap.querySelector('.c_supTerreno').value)||0;
    const base = supCub>0? supCub : supTer;
    const precioM2Field = wrap.querySelector('.c_precioM2');
    if(precioM2Field) precioM2Field.value = (precio>0 && base>0) ? currencySymbol() + ' ' + (precio/base).toFixed(2) : '';
    const included = wrap.dataset.included !== 'false';
    if(precio>0 && base>0 && included){
      precios.push(precio/base);
      coefs.push(coef);
    }
  });

  const precioPromedio = precios.length ? precios.reduce((a,b)=>a+b,0)/precios.length : 0;
  const coefPromedio = coefs.length ? coefs.reduce((a,b)=>a+b,0)/coefs.length : 1;

  document.getElementById('v_precioPromedio').textContent = currencySymbol() + ' ' + precioPromedio.toFixed(2);
  document.getElementById('v_coefPromedio').textContent = coefPromedio.toFixed(3);

  const precioAjustado = precioPromedio * coefPromedio;

  const terrM2 = parseFloat(document.getElementById('f_supTerreno').value)||0;
  const terrPrecio = parseFloat(document.getElementById('v_terrenoPrecio').value)||0;
  const terrTotal = terrM2*terrPrecio;
  document.getElementById('v_terrenoM2').textContent = terrM2? terrM2.toLocaleString('es-AR') : '—';
  document.getElementById('v_terrenoTotal').textContent = terrTotal? currencySymbol() + ' ' + terrTotal.toLocaleString('es-AR',{maximumFractionDigits:0}) : '—';

  const depreciacion = coefDepreciacionPropia();
  document.getElementById('v_depreciacionServicios').textContent = depreciacion.toFixed(3);
  const cubM2 = parseFloat(document.getElementById('f_supConstruida').value)||0;
  const precioCubiertaM2 = precioAjustado * depreciacion;
  const cubTotal = cubM2 * precioCubiertaM2;
  document.getElementById('v_cubiertaM2').textContent = cubM2? cubM2.toLocaleString('es-AR') : '—';
  document.getElementById('v_cubiertaPrecio').textContent = precioCubiertaM2? currencySymbol() + ' ' + precioCubiertaM2.toFixed(2) : '—';
  document.getElementById('v_cubiertaTotal').textContent = cubTotal? currencySymbol() + ' ' + cubTotal.toLocaleString('es-AR',{maximumFractionDigits:0}) : '—';

  const valorFinal = terrTotal + cubTotal;
  _lastValorFinal = valorFinal > 0 ? Math.round(valorFinal) : null;
  document.getElementById('v_valorFinal').textContent = currencySymbol() + ' ' + valorFinal.toLocaleString('es-AR',{maximumFractionDigits:0});

  renderAnalisisComparativo();
}

function collectFormData(){
  const data = {tipo: document.getElementById('f_tipo').value, fields:{}, servicios:{}, comparables:[], valuacion:{}, photo: photoDataUrl};
  document.querySelectorAll('main [id^="f_"]:not(#f_fotoFachada)').forEach(el=>{ data.fields[el.id] = el.value; });
  SERVICIOS_MAP.forEach(s=>{ data.servicios[s.key] = document.getElementById('serv_'+s.key).value; });
  document.querySelectorAll('.comp-block').forEach(wrap=>{
    const comp = {
      url: wrap.querySelector('.c_url').value,
      direccion: wrap.querySelector('.c_direccion').value,
      barrio: wrap.querySelector('.c_barrio').value,
      precio: wrap.querySelector('.c_precio').value,
      supTerreno: wrap.querySelector('.c_supTerreno').value,
      supCubierta: wrap.querySelector('.c_supCubierta').value,
      dias: wrap.querySelector('.c_dias').value,
      tipoConstruccion: wrap.querySelector('.c_tipoConstruccion').value,
      antiguedad: wrap.querySelector('.c_antiguedad').value,
      photo: wrap.dataset.photo || null,
      chars: Array.from(wrap.querySelectorAll('.c_char')).map(s=>s.value)
    };
    data.comparables.push(comp);
  });
  ['v_terrenoPrecio'].forEach(id=>{ data.valuacion[id] = document.getElementById(id).value; });
  return data;
}

function applyFormData(data){
  if(!data) return;
  if(data.fields){
    Object.keys(data.fields).forEach(id=>{
      if(id === 'f_fotoFachada') return;
      const el = document.getElementById(id);
      if(el) el.value = data.fields[id];
    });
  }
  if(data.photo){ setPhoto(data.photo); }
  renderServicios();
  _updateHeroAddr();
  if(data.servicios){
    Object.keys(data.servicios).forEach(k=>{
      const el = document.getElementById('serv_'+k);
      if(el) el.value = data.servicios[k];
    });
  }
  document.getElementById('comparablesContainer').innerHTML='';
  comparableCount = 0;
  if(data.comparables && data.comparables.length){
    data.comparables.forEach(c=>{
      addComparable();
      const wrap = document.querySelector('.comp-block:last-child');
      wrap.querySelector('.c_url').value = c.url||'';
      wrap.querySelector('.c_direccion').value = c.direccion||'';
      wrap.querySelector('.c_barrio').value = c.barrio||'';
      wrap.querySelector('.c_precio').value = c.precio||'';
      wrap.querySelector('.c_supTerreno').value = c.supTerreno||'';
      wrap.querySelector('.c_supCubierta').value = c.supCubierta||'';
      wrap.querySelector('.c_dias').value = c.dias||'';
      wrap.querySelector('.c_tipoConstruccion').value = c.tipoConstruccion||'';
      wrap.querySelector('.c_antiguedad').value = c.antiguedad||'';
      if(c.photo) setComparablePhotoFromData(wrap, c.photo);
      const chars = wrap.querySelectorAll('.c_char');
      (c.chars||[]).forEach((v,i)=>{ if(chars[i]) chars[i].value = v; });
    });
  } else {
    addComparable();
  }
  if(data.valuacion){
    Object.keys(data.valuacion).forEach(id=>{
      const el = document.getElementById(id);
      if(el) el.value = data.valuacion[id];
    });
  }
  recalcAll();
}

function showToast(msg){
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(()=>t.classList.remove('show'), 2600);
}

function setLocked(locked){
  finalized = locked;
  document.getElementById('formFieldset').disabled = locked;
  document.getElementById('btnFinish').disabled = locked;
  document.getElementById('btnEdit').disabled = !locked;
  document.getElementById('addComparable').style.display = locked? 'none':'block';
  const bar = document.getElementById('statusBar');
  const txt = document.getElementById('statusText');
  if(locked){
    bar.classList.add('locked');
    txt.textContent = 'Documento finalizado (solo lectura)';
  } else {
    bar.classList.remove('locked');
    txt.textContent = 'Documento en edición';
  }
}

/* ===== MODO PÚBLICO — SOLICITUD DE TASACIÓN (2026-11-02, decisión del dueño) =====
   El tasacionero es herramienta interna de los agentes: el visitante público NO
   hace la tasación — pide que un agente la realice. Sin sesión se muestra el
   formulario de solicitud (marcado en tasacion.html) y el wizard NI se
   renderiza. El submit crea un lead en el CRM (source='tasacion') vía
   tasacion-submit; cero filas en 'tasaciones' (la tasación la crea el agente
   desde el lead, con este mismo wizard). */
let _publicStartTracked = false;

function trackTasacionStart(){
  if (_publicStartTracked) return;
  _publicStartTracked = true;
  if (typeof window.bhTrack === 'function') window.bhTrack('tasacion_start', { modo: 'solicitud_publica' });
}

function _mergeTasacionUtm(){
  const storedUtm = typeof window.bhGetUtm === 'function' ? window.bhGetUtm() : null;
  const utm = new URLSearchParams(location.search);
  return {
    utm_source: utm.get('utm_source') || (storedUtm ? storedUtm.utm_source : '') || undefined,
    utm_campaign: utm.get('utm_campaign') || (storedUtm ? storedUtm.utm_campaign : '') || undefined,
  };
}

/* Muestra el formulario de solicitud y oculta el tasacionero completo. Se llama
   desde init() cuando el boot NO encuentra sesión (y no es modo print). */
function enterPublicRequestMode(){
  document.body.classList.add('public-request-mode');
  ['statusBar', 'formFieldset', 'toast'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });
  document.querySelectorAll('main section.card').forEach((sec) => {
    if (sec.id !== 'publicRequestCard') sec.style.display = 'none';
  });
  const ab = document.querySelector('.action-bar');
  if (ab) ab.style.display = 'none';
  const card = document.getElementById('publicRequestCard');
  if (!card) return;
  card.hidden = false;
  card.querySelectorAll('input, select').forEach((el) => {
    if (el.type !== 'checkbox') {
      el.addEventListener('focus', trackTasacionStart);
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter') submitTasacionRequest(); });
    }
  });
  const submitBtn = card.querySelector('#pr_submit');
  if (submitBtn) submitBtn.addEventListener('click', submitTasacionRequest);
}

async function submitTasacionRequest(){
  const card = document.getElementById('publicRequestCard');
  const btn = card ? card.querySelector('#pr_submit') : null;
  const errBox = card ? card.querySelector('#pr_error') : null;
  const showError = (msg) => {
    if (errBox) { errBox.textContent = msg; errBox.style.display = 'block'; }
  };
  const resetBtn = () => { if (btn) { btn.disabled = false; btn.innerHTML = 'Pedir mi tasación gratis'; } };
  const val = (id) => { const el = card ? card.querySelector('#' + id) : null; return el ? String(el.value || '').trim() : ''; };

  const name = val('pr_nombre');
  const phone = val('pr_telefono');
  const email = val('pr_email');
  const direccion = val('pr_direccion');
  const tipo = val('pr_tipo');
  const operacion = val('pr_operacion');
  const superficie = val('pr_superficie');
  const mensaje = val('pr_mensaje');
  const consentEl = card ? card.querySelector('#pr_consent') : null;
  const consent = !!(consentEl && consentEl.checked);
  const webEl = card ? card.querySelector('#pr_website') : null;
  const website = webEl ? webEl.value : '';

  if (!name) { showError('Ingresá tu nombre'); return false; }
  if (phone.replace(/\D/g, '').length < 8) { showError('Ingresá un WhatsApp válido (al menos 8 dígitos)'); return false; }
  if (!direccion) { showError('Ingresá la dirección de la propiedad'); return false; }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { showError('El email no parece válido'); return false; }
  if (!consent) { showError('Falta aceptar la política de privacidad'); return false; }

  trackTasacionStart();
  if (btn) { btn.disabled = true; btn.innerHTML = 'Enviando...'; }
  if (errBox) errBox.style.display = 'none';
  try {
    const utm = _mergeTasacionUtm();
    const res = await fetch(SUPABASE_URL + '/functions/v1/tasacion-submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: name,
        phone: phone,
        email: email || undefined,
        consent: true,
        website: website,
        utm_source: utm.utm_source,
        utm_campaign: utm.utm_campaign,
        solicitud: {
          direccion: direccion,
          tipo: tipo,
          operacion: operacion,
          superficie: superficie,
          mensaje: mensaje,
        },
      }),
    });
    /* Status check ANTES de parsear (react-doctor): el cuerpo de error se lee
       solo en el branch de fallo; el de éxito, recién después. */
    if (!res.ok) {
      const errOut = await res.json().catch(() => ({}));
      throw new Error(errOut.error || ('HTTP ' + res.status));
    }
    const out = await res.json().catch(() => ({}));
    if (typeof window.bhTrack === 'function') window.bhTrack('tasacion_request_submit', { tipo: tipo || null, operacion: operacion || null });
    const escName = (window.BHUtils && typeof window.BHUtils.esc === 'function') ? window.BHUtils.esc(name) : '';
    if (card) {
      card.innerHTML =
        '<div style="text-align:center;padding:26px 8px;">' +
        '<div style="font-size:44px;margin-bottom:10px;">✅</div>' +
        '<h3 style="margin:0 0 12px;font-family:Poppins,sans-serif;font-size:20px;color:var(--ink,#f5f5f4);">¡Solicitud enviada!</h3>' +
        '<p style="margin:0 auto;max-width:440px;font-size:14.5px;line-height:1.6;color:var(--muted,#b8b3aa);">' +
        'Gracias, <b style="color:var(--ink,#f5f5f4);">' + escName + '</b>. ' +
        'Un tasador de Bienenhaus te va a contactar por WhatsApp para coordinar la visita ' +
        'y realizar el análisis comparativo de mercado de tu propiedad.' +
        '</p>' +
        '</div>';
    }
    return true;
  } catch (e) {
    /* BLINDALE DE CAPTACIÓN (09/12/2026): el propietario pidió la tasación y
       NO se pudo registrar. Sin este evento, un formulario roto se ve como
       "nadie pidió tasaciones" (entró tasacion_start pero nunca llegó la
       solicitud). La causa concreta la deja el ledger server-side. */
    if (typeof window.bhTrack === 'function') {
      window.bhTrack('form_submit_error', { form: 'tasacion_request' });
    }
    showError('No pudimos enviar tu solicitud: ' + (e.message || e));
    resetBtn();
    return false;
  }
}


/* ===== PREFILL DESDE LEAD (2026-11-02) =====
   Precarga solicitante/teléfono del lead y la dirección del template fijo que
   escribe tasacion-submit ("Solicitud de tasación web — <dirección> (...").
   El `(...` puede traer tipo/operación/superficie: se parsea solo el destino
   (Alquilar → f_destino). NO pisa campos ya completados. */
function prefillTasacionFromLead(lead){
  const notes = String(lead.notes || '');
  const m = notes.match(/Solicitud de tasación web — ([^\n]+)/);
  const dir = m ? m[1].replace(/\s*\([^)]*\)\s*$/, '').trim() : '';
  const sol = document.getElementById('f_solicitante');
  const tel = document.getElementById('f_telefono');
  const dirEl = document.getElementById('f_direccion');
  if (sol && !sol.value && lead.full_name) sol.value = lead.full_name;
  if (tel && !tel.value && (lead.whatsapp || lead.phone)) tel.value = lead.whatsapp || lead.phone;
  if (dirEl && !dirEl.value && dir) dirEl.value = dir;
  if (/\bAlquilar\b/i.test(notes)) {
    const d = document.getElementById('f_destino');
    if (d) d.value = 'Alquiler';
  }
  _updateHeroAddr();
  showToast('Datos del lead precargados — completá el análisis comparativo');
}

async function saveToSupabase(finalize){
  if(_saving) return false;
  /* CONVERSIÓN 2026-10-26: medir uso del tasacionero (intención de guardar).
     Nota estructural: el guardado público está bloqueado por diseño (RLS
     solo authenticated) — el visitante anónimo llega hasta acá y recibe
     'Sesión no válida'. Este evento deja visible cuánta gente lo intenta. */
  if (typeof window.bhTrack === 'function') {
    window.bhTrack('tasacion_save_attempt', { finalize: !!finalize });
  }
  /* _sessionOk = sesión real del propio cliente (localStorage mismo-origen), cubre
     también la pestaña suelta del PDF; _authToken = confirmación del admin vía iframe. */
  if(!_authToken && !_sessionOk){
    /* 2026-11-02: el wizard solo opera con sesión. El visitante público ve el
       formulario de solicitud y NUNCA llega acá. Defensa: si la sesión muere
       al vuelo, no se guarda nada — jamás por un endpoint público. */
    showToast('Sesión no válida — abrí el tasacionero desde el panel');
    return false;
  }
  _saving = true;
  const btn = document.getElementById('btnSave');
  btn.disabled = true;
  btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Guardando...';

  try{
    recalcAll();
    const formData = collectFormData();
    /* Vínculo lead→tasación: `tasaciones` NO tiene columna lead_id (verificado
       contra information_schema 2026-11-02) — la referencia vive en el JSONB
       `data.lead_id`, solo cuando el wizard abrió con ?lead= sin ?id=. */
    if (LEAD_ID && !TASACION_ID) formData.lead_id = LEAD_ID;
    const title = formData.fields.f_direccion || formData.fields.f_barrio || 'Sin título';
    const status = finalize ? 'finalized' : 'draft';
    const isAlquiler = formData.fields.f_destino === 'Alquiler';
    const persist = {
      title, data: formData, status,
      type: isAlquiler ? 'alquiler' : 'venta',
      valuation_usd: isAlquiler ? null : _lastValorFinal,
      valuation_ars: isAlquiler ? _lastValorFinal : null,
      updated_at: new Date().toISOString()
    };

    if(TASACION_ID){
      const { error } = await _supabase.from('tasaciones').update(persist).eq('id', TASACION_ID);
      if(error) throw error;
    } else {
      delete persist.updated_at;
      const { data, error } = await _supabase.from('tasaciones').insert(persist).select('id').single();
      if(error) throw error;
      if(data && data.id){
        TASACION_ID = data.id;
        const url = new URL(window.location);
        url.searchParams.set('id', data.id);
        window.history.replaceState({}, '', url);
        /* Trazas desde lead (2026-11-02): la tasación recién creada queda en
           el historial del lead. Best-effort — el guardado no se bloquea. */
        if (LEAD_ID) {
          try {
            await _supabase.from('lead_activities').insert([{
              lead_id: LEAD_ID,
              activity_type: 'note',
              title: 'Tasación creada: ' + (title || 'sin título'),
              description: 'Creada desde el panel con los datos precargados del lead (borrador hasta Finalizar).'
            }]);
          } catch (_) { /* traza best-effort */ }
        }
      }
    }
    document.getElementById('lastSaved').textContent = 'Guardado ' + new Date().toLocaleTimeString('es-AR');
    showToast(finalize ? 'Tasación finalizada y guardada' : 'Guardado correctamente');
    if (finalize) {
      window.parent?.postMessage({ type: 'tasaciones-finalized', id: TASACION_ID }, window.location.origin);
    }
    return true;
  }catch(e){
    showToast('Error al guardar: ' + (e.message || e));
    return false;
  }finally{
    _saving = false;
    btn.disabled = false;
    btn.innerHTML = '💾 Guardar';
  }
}

document.getElementById('btnSave').addEventListener('click', ()=> saveToSupabase(false));

document.getElementById('btnFinish').addEventListener('click', async ()=>{
  if (await saveToSupabase(true)) setLocked(true);
});

document.getElementById('btnEdit').addEventListener('click', ()=>{
  setLocked(false);
  showToast('Documento habilitado para edición');
});

document.getElementById('btnPdf').addEventListener('click', async (e)=>{
  const btn = e.currentTarget;
  btn.disabled = true;
  try{
    if(!leafletMapInstance && buildPropiedadQuery()){
      showToast('Ubicando direcciones para el mapa del PDF...');
      await updateMainMap();
      await new Promise(r=>setTimeout(r, 400));
    }
  }finally{
    btn.disabled = false;
    window.print();
  }
});

  document.getElementById('addComparable').addEventListener('click', ()=>addComparable());
  document.getElementById('f_destino').addEventListener('change', recalcAll);

/* --- Security hardening: sin handlers inline (CSP-safe), postMessage con targetOrigin explicito --- */
const _bhEsc = (s) => (window.BHUtils && typeof window.BHUtils.esc === 'function') ? window.BHUtils.esc(s) : '';
document.getElementById('btnBack').addEventListener('click', () => {
  try {
    window.parent?.postMessage({ type: 'tasaciones-back' }, window.location.origin);
  } catch (err) {
    console.error('[TAS] btnBack postMessage failed:', err);
  }
});
document.getElementById('comparablesContainer').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-remove-id]');
  if (!btn) return;
  const rid = parseInt(btn.dataset.removeId, 10);
  if (!Number.isNaN(rid)) removeComparable(rid);
});
const brandLogoEl = document.getElementById('brandLogo');
if (brandLogoEl) brandLogoEl.addEventListener('error', () => {
  brandLogoEl.src = "data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%2248%22 height=%2248%22><rect fill=%22%2314b8a6%22 width=%2248%22 height=%2248%22 rx=%228%22/><text x=%2224%22 y=%2232%22 text-anchor=%22middle%22 fill=%22white%22 font-size=%2220%22 font-weight=%22bold%22>BH</text></svg>";
});
const footerLogoEl = document.querySelector('footer img');
if (footerLogoEl) footerLogoEl.addEventListener('error', () => { footerLogoEl.style.display = 'none'; });

let acChartInstance = null;
let _acForPrint = false;
function renderAnalisisComparativo(forPrint){
  _acForPrint = forPrint === true;
  const tbody = document.getElementById('ac_tbody');
  if(!tbody) return;
  const dispersion = parseFloat(document.getElementById('ac_dispersion').value) || 0;
  tbody.innerHTML = '';

  const rows = [];
  const cur = currencySymbol();
  document.querySelectorAll('.comp-block').forEach((wrap,i)=>{
    const precio = parseFloat(wrap.querySelector('.c_precio').value)||0;
    const supCub = parseFloat(wrap.querySelector('.c_supCubierta').value)||0;
    const supTer = parseFloat(wrap.querySelector('.c_supTerreno').value)||0;
    const base = supCub>0? supCub : supTer;
    const precioM2 = (precio>0 && base>0) ? precio/base : 0;
    const included = wrap.dataset.included !== 'false';
    rows.push({wrap, label:'Comparable '+(i+1), precioM2, included});
  });

  rows.forEach(r=>{
    const low = r.precioM2 * (1 - dispersion/100);
    const high = r.precioM2 * (1 + dispersion/100);
    const tr = document.createElement('tr');
    if(!r.included) tr.classList.add('ac-excluded');
    tr.innerHTML =
      '<td><input type="checkbox" class="ac_check" '+(r.included?'checked':'')+'></td>'+
      '<td>'+r.label+'</td>'+
      '<td>'+(r.precioM2? cur + ' ' + r.precioM2.toFixed(2) : '—')+'</td>'+
      '<td>'+(r.precioM2? cur + ' ' + low.toFixed(2) : '—')+'</td>'+
      '<td>'+(r.precioM2? cur + ' ' + high.toFixed(2) : '—')+'</td>';
    tr.querySelector('.ac_check').addEventListener('change', (e)=>{
      r.wrap.dataset.included = e.target.checked ? 'true' : 'false';
      recalcAll();
    });
    tbody.appendChild(tr);
  });

  const included = rows.filter(r=>r.included && r.precioM2>0);
  let valMin=0, valProm=0, valMax=0;
  if(included.length){
    const vals = included.map(r=>r.precioM2);
    valProm = vals.reduce((a,b)=>a+b,0)/vals.length;
    valMin = Math.min(...vals) * (1 - dispersion/100);
    valMax = Math.max(...vals) * (1 + dispersion/100);
  }
  document.getElementById('ac_valMin').textContent = valMin? cur + ' ' + valMin.toFixed(2) : '—';
  document.getElementById('ac_valProm').textContent = valProm? cur + ' ' + valProm.toFixed(2) : '—';
  document.getElementById('ac_valMax').textContent = valMax? cur + ' ' + valMax.toFixed(2) : '—';

  const canvas = document.getElementById('ac_chart');
  if(!canvas || typeof Chart === 'undefined') return;
  const labels = rows.map(r=>r.label).concat(included.length ? ['Promedio'] : []);
  const dataRanges = rows.map(r=> r.precioM2 ? [r.precioM2*(1-dispersion/100), r.precioM2*(1+dispersion/100)] : [0,0]);
  if(included.length) dataRanges.push([valMin, valMax]);
  const colors = rows.map(r=> r.included ? '#14b8a6' : '#555').concat(included.length ? ['#f59e0b'] : []);

  if(acChartInstance) acChartInstance.destroy();
  acChartInstance = new Chart(canvas, {
    type: 'bar',
    data: {
      labels: labels,
      datasets: [{
        label: 'Rango ' + cur + '/m² (± '+dispersion+'%)',
        data: dataRanges,
        backgroundColor: colors,
        borderRadius: 4,
        barPercentage: 0.6
      }]
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      /* En impresión el canvas se captura al instante: con la animación por
         defecto Chrome fotografiaba el chart a mitad de animación y el PDF
         salía con el cuadro VACÍO. En print, sin animación = entra lleno. */
      animation: _acForPrint ? false : undefined,
      plugins: {
        legend: { display:false },
        tooltip: {
          callbacks:{
            label: (ctx)=> cur + ' ' + ctx.raw[0].toFixed(2) + ' \u2014 ' + cur + ' ' + ctx.raw[1].toFixed(2) + ' /m²'
          }
        }
      },
      scales: {
        x: { ticks:{color: _acForPrint ? '#444' : '#b8b3aa'}, grid:{color: _acForPrint ? '#ddd' : '#2a2a2a'}, title:{display:true, text: cur + ' / m²', color: _acForPrint ? '#444' : '#b8b3aa'} },
        y: { ticks:{color: _acForPrint ? '#222' : '#f5f5f4', font:{family:'Poppins'}}, grid:{color: _acForPrint ? '#ddd' : '#2a2a2a'} }
      }
    }
  });
}
let _printTitlePrev = null;
window.addEventListener('beforeprint', ()=>{
  /* Las leyendas de encabezado de Chrome muestran document.title ("Tasación
     Grátuita…"): en impresión se cambia a uno limpio y se restaura al salir.
     El <title> estático queda intacto para SEO (solo cambia en runtime). */
  _printTitlePrev = document.title;
  document.title = 'Bienenhaus Propiedades — Análisis Comparativo de Mercado';
  renderAnalisisComparativo(true);
  /* Comparables: 3 por página (formato del estudio). El salto cae antes
     del 4º, 7º, ... comparable VISIBLE (los excluidos no ocupan lugar). */
  const visibles = Array.from(document.querySelectorAll('.comp-block')).filter(b => b.dataset.included !== 'false');
  visibles.forEach((b, i) => b.classList.toggle('print-page-break', i > 0 && i % 3 === 0));
  _markEmptyFields();
});
window.addEventListener('afterprint', ()=>{
  if (_printTitlePrev !== null) document.title = _printTitlePrev;
  _printTitlePrev = null;
  renderAnalisisComparativo(false);
  document.querySelectorAll('.comp-block.print-page-break').forEach(b => b.classList.remove('print-page-break'));
  document.querySelectorAll('.print-empty').forEach(el => el.classList.remove('print-empty'));
});

/* Marca campos vacíos para que el CSS de print los oculte.
   CSS :has(input[value=""]) no funciona — el atributo HTML no refleja el value property de JS. */
function _markEmptyFields(){
  document.querySelectorAll('.field input, .field select, .field textarea, .amb-field input').forEach(el => {
    const wrapper = el.closest('.field') || el.closest('.amb-field');
    if (!wrapper) return;
    if (el.tagName === 'SELECT' && !el.value) { wrapper.classList.add('print-empty'); return; }
    if (el.tagName === 'TEXTAREA' && !el.value.trim()) { wrapper.classList.add('print-empty'); return; }
    if (el.tagName === 'INPUT' && !el.value.toString().trim()) { wrapper.classList.add('print-empty'); return; }
    wrapper.classList.remove('print-empty');
  });

  /* Oculta grids que quedaron completamente vacías */
  document.querySelectorAll('.grid').forEach(grid => {
    const fields = grid.querySelectorAll(':scope > .field');
    if (fields.length > 0 && Array.from(fields).every(f => f.classList.contains('print-empty'))) {
      grid.classList.add('print-empty');
    } else {
      grid.classList.remove('print-empty');
    }
  });

  /* Oculta secciones enteras sin contenido visible:
     evita páginas con solo un título huérfano al final del PDF */
  document.querySelectorAll('section.card').forEach(sec => {
    const isComparable = sec.id === 'sectionComparables';
    if (isComparable) return; /* comparables se ocultan por :has(.comp-block) en CSS */
    const hasVisibleField = Array.from(sec.querySelectorAll('.field, .amb-field')).some(f => !f.classList.contains('print-empty'));
    const hasFixedContent = sec.querySelectorAll('.marketing-text, table, canvas, .valuation-summary, .ac-chart-wrap, .map-frame, img[src]:not([style*="display:none"]), .comp-block').length > 0;
    const hasPhoto = !!sec.querySelector('.photo-box img[src]') && sec.querySelector('.photo-box img[src]').offsetParent !== null;
    if (!hasVisibleField && !hasFixedContent && !hasPhoto) {
      sec.classList.add('print-empty');
    } else {
      sec.classList.remove('print-empty');
    }
  });

  /* El footer del logo se oculta si queda solo en una página casi vacía */
  const allSections = document.querySelectorAll('section.card:not(.print-empty)');
  if (allSections.length === 0) {
    document.querySelector('.brand-footer')?.classList.add('print-empty');
  }
}
document.getElementById('ac_dispersion').addEventListener('input', ()=>renderAnalisisComparativo());

let photoDataUrl = null;

/* Comprime y redimensiona la foto antes de persistirla en tasaciones.data: una foto
   de celular pesa 3-8 MB en base64; en JPEG a max 1600px queda en ~150-400 KB, sin
   diferencia visual en pantalla ni en el PDF. Las tasaciones viejas no se tocan. */
function resizeImageToDataUrl(file, maxDim, quality){
  return new Promise((resolve, reject)=>{
    const reader = new FileReader();
    reader.onload = ()=>{
      const img = new Image();
      img.onload = ()=>{
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        canvasResize(img, scale, quality, resolve);
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
  function canvasResize(img, scale, q, done){
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    done(canvas.toDataURL('image/jpeg', q));
  }
}
function setPhoto(dataUrl){
  photoDataUrl = dataUrl;
  const img = document.getElementById('photoPreview');
  img.src = dataUrl;
  img.style.display = 'block';
  document.getElementById('photoPlaceholder').style.display = 'none';
  document.getElementById('photoRemove').style.display = 'block';
}
function clearPhoto(){
  photoDataUrl = null;
  const img = document.getElementById('photoPreview');
  img.style.display = 'none';
  img.src = '';
  document.getElementById('photoPlaceholder').style.display = 'flex';
  document.getElementById('photoRemove').style.display = 'none';
  document.getElementById('f_fotoFachada').value = '';
}
document.getElementById('photoBox').addEventListener('click', (e)=>{
  if(e.target.id === 'photoRemove') return;
  document.getElementById('f_fotoFachada').click();
});
document.getElementById('f_fotoFachada').addEventListener('change', async (e)=>{
  const file = e.target.files[0];
  if(!file) return;
  setPhoto(await resizeImageToDataUrl(file, 1600, 0.82));
});
document.getElementById('photoRemove').addEventListener('click', (e)=>{
  e.stopPropagation();
  clearPhoto();
});
document.getElementById('f_tipo').addEventListener('change', refreshAllCharacteristics);

let leafletMapInstance = null;
const MARKER_COLOR_PROPIEDAD = '#2563eb';
const MARKER_COLOR_COMPARABLE = '#dc2626';

function buildPropiedadQuery(){
  const parts = [
    document.getElementById('f_direccion').value,
    document.getElementById('f_barrio').value,
    document.getElementById('f_localidad').value,
    document.getElementById('f_provincia').value
  ].filter(Boolean);
  return parts.join(', ');
}

const _geocodeCache = new Map(); // query normalizada -> {lat, lon} | null

async function geocode(query){
  const key = query.trim().toLowerCase();
  if(_geocodeCache.has(key)) return _geocodeCache.get(key);

  const url = 'https://nominatim.openstreetmap.org/search?format=json&limit=1&q=' + encodeURIComponent(query);
  const res = await fetch(url, {headers:{'Accept':'application/json'}});
  if(!res.ok) throw new Error('geocode failed');
  const data = await res.json();
  const result = data.length ? {lat: parseFloat(data[0].lat), lon: parseFloat(data[0].lon)} : null;
  _geocodeCache.set(key, result);
  return result;
}

async function updateMainMap(){
  const statusEl = document.getElementById('mapStatus');
  const legendEl = document.getElementById('mapLegend');
  const container = document.getElementById('leafletMap');
  const placeholder = document.getElementById('mainMapPlaceholder');
  const phParent = placeholder.parentElement; /* L.map() vacia el contenedor; sin esta referencia el placeholder queda desconectado del DOM y no puede re-mostrarse */

  const propQuery = buildPropiedadQuery();
  const localidad = document.getElementById('f_localidad').value;
  const provincia = document.getElementById('f_provincia').value;
  const context = [localidad, provincia].filter(Boolean).join(', ');

  const points = [];
  if(propQuery) points.push({label:'Propiedad', query: propQuery, color: MARKER_COLOR_PROPIEDAD, fallback: [document.getElementById('f_barrio').value, context].filter(Boolean).join(', ')});

  document.querySelectorAll('.comp-block').forEach((wrap,i)=>{
    const dir = wrap.querySelector('.c_direccion').value;
    const barrio = wrap.querySelector('.c_barrio').value;
    let q = [dir, barrio].filter(Boolean).join(', ');
    /* Sin localidad explicita, el comparable se asume de la misma zona que la propiedad */
    if(q && context && !q.toLowerCase().includes(localidad.toLowerCase())) q += ', ' + context;
    if(q) points.push({label:'Comparable '+(i+1), query:q, color: MARKER_COLOR_COMPARABLE, fallback: context});
  });

  if(!points.length){
    statusEl.textContent = 'Cargá al menos una dirección (propiedad o comparable).';
    return;
  }

  statusEl.textContent = 'Ubicando ' + points.length + ' dirección(es)...';
  placeholder.style.display = 'none';

  if(!leafletMapInstance){
    container.innerHTML = '';
    leafletMapInstance = L.map(container).setView([-31.4201,-64.1888], 12);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(leafletMapInstance);
  } else {
    leafletMapInstance.eachLayer(layer=>{ if(layer instanceof L.Marker) leafletMapInstance.removeLayer(layer); });
  }

  const bounds = [];
  legendEl.innerHTML = '';
  let okCount = 0;
  let failQueries = [];

  for(const p of points){
    const wasCached = _geocodeCache.has(p.query.trim().toLowerCase());
    try{
      /* Si la direccion completa no resuelve, se prueba con "barrio, localidad" */
      let geo = await geocode(p.query);
      if(!geo && p.fallback){
        if(!wasCached) await new Promise(r=>setTimeout(r, 1100));
        geo = await geocode(p.fallback);
      }
      if(!geo){ failQueries.push(p.label); continue; }
      const icon = L.divIcon({
        className:'', html:'<div style="width:16px;height:16px;border-radius:50%;background:'+p.color+';border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.2)"></div>',
        iconSize:[16,16], iconAnchor:[8,8]
      });
      L.marker([geo.lat, geo.lon], {icon}).addTo(leafletMapInstance).bindPopup('<b>'+_bhEsc(p.label)+'</b><br>'+_bhEsc(p.query));
      bounds.push([geo.lat, geo.lon]);
      okCount++;
      const chip = document.createElement('div');
      chip.className = 'chip';
      chip.innerHTML = '<span class="swatch" style="background:'+p.color+'"></span>'+_bhEsc(p.label);
      legendEl.appendChild(chip);
    }catch(e){ failQueries.push(p.label); }
    /* Solo esperamos si hubo un request real a Nominatim (respeta su limite de 1 req/seg) */
    if(!wasCached) await new Promise(r=>setTimeout(r, 1100));
  }

  if(bounds.length){
    leafletMapInstance.fitBounds(bounds, {padding:[30,30]});
    statusEl.textContent = okCount+' de '+points.length+' ubicación(es) encontradas.'
      + (failQueries.length ? ' No se ubicó: '+failQueries.join(', ')+'.' : '');
  } else {
    statusEl.textContent = 'No se pudo ubicar ninguna dirección. Revisá que estén completas (calle, barrio, ciudad).';
    if(!placeholder.isConnected) phParent.appendChild(placeholder);
    placeholder.style.display = 'flex';
    if(leafletMapInstance){ leafletMapInstance.remove(); leafletMapInstance = null; }
  }
  setTimeout(()=>{ if(leafletMapInstance) leafletMapInstance.invalidateSize(); }, 200);
}
document.getElementById('btnUpdateMap').addEventListener('click', updateMainMap);

function setupComparablePhoto(wrap){
  const box = wrap.querySelector('.c_photo_box');
  const input = wrap.querySelector('.c_foto_input');
  const img = wrap.querySelector('.c_foto_preview');
  const placeholder = wrap.querySelector('.c_foto_placeholder');
  const removeBtn = wrap.querySelector('.c_foto_remove');

  box.addEventListener('click', (e)=>{ if(e.target !== removeBtn) input.click(); });
  input.addEventListener('change', async (e)=>{
    const file = e.target.files[0];
    if(!file) return;
    const dataUrl = await resizeImageToDataUrl(file, 1400, 0.82);
    wrap.dataset.photo = dataUrl;
    img.src = dataUrl;
    img.style.display = 'block';
    placeholder.style.display = 'none';
    removeBtn.style.display = 'block';
  });
  removeBtn.addEventListener('click', (e)=>{
    e.stopPropagation();
    delete wrap.dataset.photo;
    img.style.display = 'none'; img.src = '';
    placeholder.style.display = 'flex';
    removeBtn.style.display = 'none';
    input.value = '';
  });
}
function setComparablePhotoFromData(wrap, dataUrl){
  if(!dataUrl) return;
  wrap.dataset.photo = dataUrl;
  const img = wrap.querySelector('.c_foto_preview');
  img.src = dataUrl; img.style.display = 'block';
  wrap.querySelector('.c_foto_placeholder').style.display = 'none';
  wrap.querySelector('.c_foto_remove').style.display = 'block';
}
document.querySelectorAll('main input, main select, main textarea').forEach(el=>{
  el.addEventListener('input', recalcAll);
});

function makeAccordions(){
  document.querySelectorAll('section.card').forEach(section=>{
    const h2 = section.querySelector('h2');
    if(!h2 || h2.querySelector('.accordion-arrow')) return;
    const body = document.createElement('div');
    body.className = 'accordion-body';
    let sibling = h2.nextSibling;
    while(sibling){
      const next = sibling.nextSibling;
      body.appendChild(sibling);
      sibling = next;
    }
    section.appendChild(body);
    const arrow = document.createElement('span');
    arrow.className = 'accordion-arrow';
    arrow.textContent = '\u25BE';
    h2.appendChild(arrow);
    h2.addEventListener('click', ()=>{
      section.classList.toggle('collapsed');
    });
  });
}

function _updateHeroAddr(){
  const el = document.getElementById('printHeroAddr');
  if (!el) return;
  const dir = document.getElementById('f_direccion')?.value || '';
  const barrio = document.getElementById('f_barrio')?.value || '';
  const parts = [dir, barrio].filter(Boolean).join(' · ');
  el.textContent = parts;
}

async function init(){
  document.getElementById('dateStamp').textContent = new Date().toLocaleDateString('es-AR', {year:'numeric',month:'long',day:'numeric'});
  const _phDate = document.getElementById('printHeroDate');
  if (_phDate) _phDate.textContent = new Date().toLocaleDateString('es-AR', {year:'numeric',month:'long',day:'numeric'});
  const _phAddr = document.getElementById('printHeroAddr');
  if (_phAddr) {
    const dir = document.getElementById('f_direccion');
    const barrio = document.getElementById('f_barrio');
    if (dir) dir.addEventListener('input', () => _updateHeroAddr());
    if (barrio) barrio.addEventListener('input', () => _updateHeroAddr());
  }
  document.querySelectorAll('.field label').forEach(l=>{ l.title = l.textContent; });
  renderServicios();

  /* Decisión de modo al boot (2026-11-02): SIN sesión el visitante público ve
     SOLO el formulario de solicitud — el wizard no se renderiza y no se cargan
     datos. La sesión real se lee del propio cliente (localStorage mismo origen:
     cubre el iframe del panel y la pestaña suelta del PDF); el postMessage
     'auth-session' del admin sigue activo como señal complementaria. */
  let _bootSession = null;
  try {
    const boot = await _supabase.auth.getSession();
    _bootSession = boot?.data?.session ?? null;
  } catch {
    _bootSession = null;
  }
  if (_bootSession) {
    _setSessionOk();
  } else if (!_isPrintMode) {
    /* público: PIDE la tasación, no la hace */
    enterPublicRequestMode();
    return;
  }
  /* En modo print sin sesión se continúa (la barra ya va oculta en el papel). */

  if(TASACION_ID){
    try{
      const { data, error } = await _supabase.from('tasaciones').select('data, status').eq('id', TASACION_ID).single();
      if(error) throw error;
      if(data && data.data){
        applyFormData(data.data);
        if(data.status === 'finalized') setLocked(true);
        showToast('Tasación cargada correctamente');
        updateMainMap().catch(()=>{});
      } else {
        addComparable();
      }
    }catch(e){
      console.error('Error loading tasacion:', e);
      addComparable();
    }
  } else {
    addComparable();
  }

  /* Prefill desde lead (2026-11-02): botón "Iniciar tasación" del CRM.
     Solo modo agente (pasó el gate de sesión) y sin ?id=. Falla suave:
     sin acceso al lead (RLS/eliminado), el wizard arranca vacío. */
  if (LEAD_ID && !TASACION_ID) {
    try {
      const { data: lrow, error: lerr } = await _supabase
        .from('leads')
        .select('full_name, phone, whatsapp, notes, source')
        .eq('id', LEAD_ID)
        .maybeSingle();
      if (lerr) throw lerr;
      if (lrow && lrow.source === 'tasacion') {
        prefillTasacionFromLead(lrow);
      } else {
        showToast('El lead no está disponible — cargá los datos a mano');
      }
    } catch (e) {
      console.warn('Prefill desde lead falló:', e);
    }
  }

  recalcAll();
  makeAccordions();
}

init();

/* Auto-print when opened with ?print=1 (PDF export from admin) */
if (_isPrintMode) {
  const _imgsReady = () => Array.from(document.images).every(im => im.complete);
  const _autoPrintCheck = setInterval(() => {
    const hasData = document.getElementById('comparablesContainer')?.children?.length > 0
      || document.getElementById('f_direccion')?.value;
    if (hasData && _imgsReady()) {
      clearInterval(_autoPrintCheck);
      (async () => {
        try{
          if(buildPropiedadQuery()) await updateMainMap();
          /* los tiles de Leaflet tardan en llegar tras fitBounds: se espera antes de imprimir */
          await new Promise(r=>setTimeout(r, 1500));
        }catch(_){ }
        window.print();
      })();
    }
  }, 500);
  setTimeout(() => { clearInterval(_autoPrintCheck); window.print(); }, 15000);
}

/* CONVERSIÓN 2026-10-26: primer foco en cualquier campo del tasacionero =
   inicio del funnel de tasación (página pública indexable desde hoy). */
(function () {
  var fired = false;
  var onStart = function () {
    if (fired) return;
    fired = true;
    if (typeof window.bhTrack === 'function') window.bhTrack('tasacion_start');
    document.removeEventListener('focusin', onStart, true);
  };
  document.addEventListener('focusin', onStart, true);
})();
