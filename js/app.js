import * as db from './db.js';
import { ROUTINE_TYPES } from './routine-types.js';
import { TAXONOMY, CATEGORY_ORDER, typeOf, typeInfo, categoryOf } from './taxonomy.js';
import { PROFILE_SECTIONS, normalizeProfile, profileCompletion } from './profile.js';
import { icon } from './icons.js';
import { REACTIONS, reactionInfo, verdict, analyzeReactions, suspectsIn, reactionsText } from './reactions.js';
import { $, esc, md, toast, loading, compressImage, blobURL, releaseURLs, download, fmtDate, pickFile } from './ui.js';

// El módulo de IA (y el SDK) se carga recién cuando se usa, así la app abre aunque falle.
const loadAI = () => import('./ai.js').catch(() => { throw new Error('No se pudo cargar el módulo de IA. Revisá la conexión y recargá la app.'); });

const view = $('#view');
const titleEl = $('#title');
const subtitleEl = $('#subtitle');
const backBtn = $('#backBtn');
backBtn.innerHTML = icon('back');
backBtn.onclick = () => (history.length > 1 ? history.back() : (location.hash = '#/inventario'));
document.querySelectorAll('.tabbar a').forEach(a => { a.querySelector('.ti').innerHTML = icon(a.dataset.icon, 22); });

const STATUSES = ['nuevo', 'en uso', 'por terminarse', 'terminado'];
const MOMENT_LABEL = { 'mañana': '☀️ Mañana', noche: '🌙 Noche', ambos: '☀️🌙 Mañana y noche', ocasional: '✨ Ocasional' };

let ui = { category: 'todos', search: '', brand: '', type: '', state: '' };
let pendingAnalysis = null; // { photo, result }

// Contexto para la IA: perfil, lo que tiene en uso y las reacciones (de todos, también los terminados).
async function ctx() {
  const all = await db.all('products');
  return { profile: await db.getKV('profile'), products: all.filter(p => p.status !== 'terminado'), reactions: reactionsText(all) };
}
let currentSuspects = [];
function loadReactionContext(all) {
  const a = analyzeReactions(all);
  currentSuspects = a.suspects;
  return a;
}

function setHeader(title, { back = false, subtitle = '' } = {}) {
  titleEl.textContent = title;
  subtitleEl.textContent = subtitle;
  subtitleEl.hidden = !subtitle;
  backBtn.hidden = !back;
  document.body.classList.toggle('is-detail', back);
  document.title = `${title} · Pame Beauty`;
}

function expiry(p) {
  const months = p.info?.vence_abierto_meses;
  if (!p.openedAt || !months) return null;
  const d = new Date(p.openedAt); d.setMonth(d.getMonth() + months);
  return { date: d, days: Math.round((d - Date.now()) / 864e5) };
}
const isExpiring = p => { const e = expiry(p); return e && e.days < 45; };
function expiryBadge(p) {
  const e = expiry(p);
  if (!e) return '';
  if (e.days < 0) return '<span class="badge danger">Vencido</span>';
  if (e.days < 45) return '<span class="badge warn">Vence pronto</span>';
  return '';
}
function statusBadge(p) {
  const gift = p.advent ? `<span class="badge gift">${icon('gift', 12)} Día ${p.advent.day}</span>` : '';
  return gift + statusOnly(p);
}
function statusOnly(p) {
  if (p.status === 'por terminarse') return '<span class="badge warn">Por terminarse</span>';
  if (p.status === 'terminado') return '<span class="badge muted-badge">Terminado</span>';
  if (p.status === 'nuevo') return '<span class="badge ok">Nuevo</span>';
  return '';
}
// ---------- Ingredientes ----------
let currentProfile = {};
const isPregnancyStage = prof => prof?.pregnancy && prof.pregnancy !== 'No';
const RATING = {
  estrella: ['★', 'r-star', 'Estrella'], bueno: ['●', 'r-good', 'Bueno'], neutro: ['●', 'r-neutral', 'Neutro'],
  'precaución': ['●', 'r-warn', 'Precaución'], evitar: ['●', 'r-bad', 'Evitar'],
};
const SCORE_CLASS = { 'muy bueno': 'ok', bueno: 'ok', regular: 'warn', 'con reparos': 'danger' };
const PREG_CLASS = { apto: 'ok', 'precaución': 'warn', evitar: 'danger', 'sin datos': 'muted-badge' };

// Producto con algo para revisar según el perfil.
function ingredientWarning(p, prof = currentProfile) {
  const g = p.ingredients;
  if (!g?.encontrado) return null;
  if (isPregnancyStage(prof) && g.embarazo === 'evitar') return `Evitar: ${prof.pregnancy.toLowerCase()}`;
  if (isPregnancyStage(prof) && g.embarazo === 'precaución') return `Precaución: ${prof.pregnancy.toLowerCase()}`;
  const sus = verdict(p) === 'bad' ? [] : suspectsIn(g.inci, currentSuspects);
  if (sus.length) return `Tiene ${sus[0].name} (te cayó mal)`;
  if (g.puntaje === 'con reparos' || g.destacados?.some(d => d.valoracion === 'evitar')) return 'Ingredientes con reparos';
  return null;
}
function reactionBadge(p) {
  const v = verdict(p);
  if (v === 'bad') return `<span class="badge danger">${icon('alert', 12)} Te cayó mal</span>`;
  if ((p.reactions || []).some(r => r.kind === 'encanto')) return '<span class="badge ok">😍 Favorito</span>';
  return '';
}
function ingredientBadge(p) {
  const w = ingredientWarning(p);
  return w ? `<span class="badge danger">${icon('alert', 12)} ${esc(w)}</span>` : '';
}

function ingredientsHTML(p, prof) {
  const g = p.ingredients;
  if (!g) return '<p class="muted">Busca la lista INCI del producto y analiza cada componente: para qué sirve, si conviene en embarazo, si irrita o tapa poros, y qué tener en cuenta según tu perfil.</p>';
  if (!g.encontrado) return `<p class="muted">No encontré la lista de ingredientes de este producto.${g.resumen ? ' ' + esc(g.resumen) : ''}</p>`;
  const pregStrong = isPregnancyStage(prof) && g.embarazo !== 'apto';
  return `
    <div class="tags">
      <span class="badge ${SCORE_CLASS[g.puntaje] || ''}">Fórmula: ${esc(g.puntaje)}</span>
      <span class="badge ${PREG_CLASS[g.embarazo] || ''}">Embarazo: ${esc(g.embarazo)}</span>
      ${g.coincidencia === 'similar' ? '<span class="badge warn">Lista de un producto similar</span>' : ''}
    </div>
    <p>${esc(g.resumen)}</p>
    ${pregStrong || g.embarazo === 'evitar' ? `<div class="note ${g.embarazo === 'evitar' ? 'danger' : 'warn'}">${icon('alert', 18)}<span><strong>Embarazo y lactancia:</strong> ${esc(g.embarazo_motivo)}</span></div>` : ''}
    ${g.alertas?.length ? `<h3>Para tener en cuenta</h3><div class="tags">${g.alertas.map(a => `<span class="tag">${esc(a)}</span>`).join('')}</div>` : ''}
    ${g.para_vos ? `<h3>Para vos</h3><p>${esc(g.para_vos)}</p>` : ''}
    ${g.destacados?.length ? `<h3>Ingredientes clave</h3>
      <ul class="ing-list">${g.destacados.map(d => {
        const [sym, cls, label] = RATING[d.valoracion] || RATING.neutro;
        return `<li><span class="rdot ${cls}" title="${label}">${sym}</span><div><strong>${esc(d.nombre)}</strong> <span class="muted small">${esc(d.funcion)}</span><div class="small">${esc(d.comentario)}</div></div></li>`;
      }).join('')}</ul>` : ''}
    ${g.consejos?.length ? `<h3>Consejos</h3><ul>${g.consejos.map(c => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}
    ${g.inci?.length ? `<details class="inci"><summary>Lista completa (${g.inci.length} ingredientes)</summary><p class="small">${g.inci.map(esc).join(', ')}</p></details>` : ''}
    <p class="muted small">${g.url ? `Fuente: <a href="${esc(g.url)}" target="_blank" rel="noopener">${esc(g.fuente || 'ver')}</a> · ` : ''}Analizado el ${fmtDate(g.at)}. Es orientativo: no reemplaza la consulta con un profesional.</p>`;
}

async function analyzeIngredients(p) {
  const res = await (await loadAI()).ingredientAnalysis(p, { profile: currentProfile, reactions: (await ctx()).reactions });
  p.ingredients = { ...res, at: Date.now() };
  await db.put('products', p);
  return p;
}

const catColor = c => TAXONOMY[c]?.color || 'slate';
// Foto a mostrar: la oficial de la web (si la hay y se eligió) o la que sacó Pame.
const usesWeb = p => !!p.webImage && p.photoPref !== 'own';
function photoImg(p, cls = '', extra = '') {
  const own = p.photo ? blobURL(p.photo) : '';
  if (usesWeb(p)) {
    const w = p.webImage;
    const src = w.blob ? blobURL(w.blob) : w.url;
    const fb = own ? `this.onerror=null;this.src='${own}'` : `this.onerror=null;this.style.visibility='hidden'`;
    return `<img class="${cls} webimg" src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="${fb}" ${extra}>`;
  }
  return own ? `<img class="${cls}" src="${own}" alt="" loading="lazy" ${extra}>` : '';
}
const hasPhoto = p => !!(p.photo || usesWeb(p));
const thumb = (p, cls = 'thumb') => hasPhoto(p)
  ? photoImg(p, cls)
  : `<div class="${cls} noimg c-${catColor(categoryOf(p))}">${icon('bottle', 22)}</div>`;

// Busca la foto oficial y se queda con la primera URL que realmente carga.
const loadsAsImage = url => new Promise(res => {
  const im = new Image(); im.referrerPolicy = 'no-referrer';
  const t = setTimeout(() => res(false), 12000);
  im.onload = () => { clearTimeout(t); res(im.naturalWidth > 80); };
  im.onerror = () => { clearTimeout(t); res(false); };
  im.src = url;
});
async function findWebImage(p) {
  const r = await (await loadAI()).productImage(p);
  for (const url of (r.imagenes || []).filter(u => /^https:\/\//.test(u))) {
    if (!await loadsAsImage(url)) continue;
    let blob = null; // si la tienda lo permite (CORS), se guarda una copia para usar sin conexión y en la copia de seguridad
    try { const res = await fetch(url, { mode: 'cors', referrerPolicy: 'no-referrer' }); if (res.ok) { const b = await res.blob(); if (b.type.startsWith('image/')) blob = b; } } catch { /* queda solo la URL */ }
    p.webImage = { url, blob, page: r.pagina, source: r.fuente, match: r.coincidencia, at: Date.now() };
    p.photoPref = 'web';
    const fresh = (await db.get('products', p.id)) || p; // no pisar cambios hechos mientras se buscaba
    await db.put('products', { ...fresh, webImage: p.webImage, photoPref: 'web', webImageMissing: false });
    return true;
  }
  return false;
}

async function guardKey() {
  if (await db.getKV('apiKey')) return true;
  toast('Primero cargá la API key en Ajustes.');
  location.hash = '#/ajustes';
  return false;
}

async function runAI(el, msg, fn) {
  el.innerHTML = loading(msg);
  try { return await fn(); }
  catch (e) { el.innerHTML = `<div class="banner">${icon('alert', 18)}<span>${esc(e.message)}</span></div>`; return null; }
}

const typeSelect = (id, current, cat) => `
  <select id="${id}">
    ${CATEGORY_ORDER.map(c => `<optgroup label="${esc(TAXONOMY[c].label)}">${TAXONOMY[c].types.map(([tid, label]) =>
      `<option value="${tid}" data-cat="${c}" ${tid === current ? 'selected' : ''}>${esc(label)}</option>`).join('')}</optgroup>`).join('')}
  </select>`;

// ================= INVENTARIO =================
function filterProducts(products) {
  const q = ui.search.trim().toLowerCase();
  return products.filter(p => {
    if (ui.category !== 'todos' && categoryOf(p) !== ui.category) return false;
    if (ui.brand && (p.brand || 'Sin marca') !== ui.brand) return false;
    if (ui.type && typeOf(p) !== ui.type) return false;
    if (ui.state === 'terminado') { if (p.status !== 'terminado') return false; }
    else if (p.status === 'terminado') return false;
    if (ui.state === 'por terminarse' && p.status !== 'por terminarse') return false;
    if (ui.state === 'vence' && !isExpiring(p)) return false;
    if (ui.state === 'alertas' && !ingredientWarning(p)) return false;
    if (q && !`${p.name} ${p.brand} ${p.subcategory} ${p.shade}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

function groupedHTML(list) {
  const byCat = {};
  for (const p of list) {
    const c = categoryOf(p), t = typeOf(p);
    ((byCat[c] ||= {})[t] ||= []).push(p);
  }
  return CATEGORY_ORDER.filter(c => byCat[c]).map(c => {
    const types = TAXONOMY[c].types.filter(([t]) => byCat[c][t]);
    const count = types.reduce((n, [t]) => n + byCat[c][t].length, 0);
    const numbered = TAXONOMY[c].types.length > 2;
    return `
      <section class="cat-section">
        <h2 class="cat-title"><span class="dot c-${catColor(c)}"></span>${esc(TAXONOMY[c].label)}<span class="count">${count}</span></h2>
        ${types.map(([t, label]) => `
          <div class="type-group">
            <h3 class="type-title">${numbered ? `<span class="step c-${catColor(c)}">${typeInfo(t).order + 1}</span>` : ''}${esc(label)}</h3>
            <div class="list">
              ${byCat[c][t].sort((a, b) => a.name.localeCompare(b.name)).map(p => `
                <a class="item" href="#/producto/${p.id}">
                  ${thumb(p)}
                  <div class="item-body">
                    <div class="item-name">${esc(p.name)}</div>
                    <div class="item-sub">${esc(p.brand || 'Sin marca')}${p.shade ? ' · ' + esc(p.shade) : ''}</div>
                    <div class="badges">${statusBadge(p)}${expiryBadge(p)}${reactionBadge(p)}${ingredientBadge(p)}</div>
                  </div>
                  <span class="chev">${icon('chevron', 18)}</span>
                </a>`).join('')}
            </div>
          </div>`).join('')}
      </section>`;
  }).join('');
}

async function viewInventory() {
  setHeader('Mi neceser', { subtitle: 'Inventario ordenado por tipo y paso de aplicación' });
  currentProfile = normalizeProfile(await db.getKV('profile', {}));
  const products = await db.all('products');
  const active = products.filter(p => p.status !== 'terminado');
  const rx = loadReactionContext(products);
  const budget = await db.getKV('budgetUSD');
  const monthCost = budget ? (await usageSummary()).month.cost : 0;
  const lastBackup = await db.getKV('lastBackupAt');
  const needsBackup = products.length >= 3 && (!lastBackup || Date.now() - lastBackup > 30 * 864e5);
  const review = await db.getKV('review');
  const ending = active.filter(p => p.status === 'por terminarse').length;
  const expiring = active.filter(isExpiring).length;

  view.innerHTML = `
    ${budget && monthCost >= budget * 0.8 ? `<div class="banner">${icon('alert', 18)}<span>Este mes llevás <strong>${usd(monthCost)}</strong> de API de un presupuesto de ${usd(budget)}. <a href="#/ajustes">Ver consumo</a></span></div>` : ''}
    ${needsBackup ? `<div class="banner">${icon('save', 18)}<span>Hace un tiempo que no hacés copia de seguridad. <a href="#/ajustes">Hacerla ahora</a></span></div>` : ''}
    <div class="hero">
      <div class="hero-stats">
        <div><strong>${active.length}</strong><span>productos</span></div>
        <div><strong>${ending}</strong><span>por terminarse</span></div>
        <div><strong>${expiring}</strong><span>vencen pronto</span></div>
      </div>
      <div class="hero-actions">
        <button class="btn light" id="camBtn">${icon('camera', 20)} Sacar foto</button>
        <button class="btn glass" id="galBtn">${icon('image', 20)} Galería</button>
      </div>
      <a class="btn glass block buy-btn" href="#/comprar">${icon('tag', 20)} ¿Me lo compro?</a>
    </div>

    ${products.length ? `
    <div class="searchbar">${icon('search', 18)}<input type="search" id="search" placeholder="Buscar producto, marca o tono…" value="${esc(ui.search)}" aria-label="Buscar"></div>
    <div class="chips" id="catChips"></div>
    <div class="filters" id="filters"></div>
    <div id="invList"></div>` : `
    <div class="empty">
      <div class="empty-ico">${icon('bottle', 40)}</div>
      <h3>Tu neceser está vacío</h3>
      <p>Sacale una foto a un producto (o a varios juntos, con las etiquetas a la vista) y la app los reconoce y les arma la ficha.</p>
    </div>`}

    ${active.length ? (() => {
      const done = active.filter(p => p.ingredients).length;
      const warn = active.filter(p => ingredientWarning(p)).length;
      return `
      <div class="card">
        <div class="card-head">${icon('search', 20)}<h2>Ingredientes</h2></div>
        <p class="muted">Analizados: <strong>${done} de ${active.length}</strong>${warn ? ` · <a href="#" id="seeAlerts">${warn} con alertas</a>` : ''}</p>
        ${isPregnancyStage(currentProfile) ? `<p class="small">Marcaste <strong>${esc(currentProfile.pregnancy.toLowerCase())}</strong>: los productos que conviene pausar se marcan en rojo.</p>` : ''}
        <div id="bulkStatus"></div>
        ${done < active.length ? `<button class="btn secondary block" id="bulkIng">Analizar los que faltan (${active.length - done})</button>` : ''}
      </div>
      ${(() => { const noImg = active.filter(p => !p.webImage && !p.webImageMissing).length; return noImg ? `
      <div class="card">
        <div class="card-head">${icon('image', 20)}<h2>Fotos oficiales</h2></div>
        <p class="muted">${noImg} producto${noImg > 1 ? 's' : ''} con tu foto nada más. La app puede buscar la foto oficial de la web (tu foto queda guardada y podés volver a ella).</p>
        <div id="imgStatus"></div>
        <button class="btn secondary block" id="bulkImg">Traer fotos oficiales (${noImg})</button>
      </div>` : ''; })()}`;
    })() : ''}

    ${reactionsCardHTML(rx, products)}

    ${active.length >= 2 ? `
      <div class="card accent-card">
        <div class="card-head">${icon('wand', 20)}<h2>Diagnóstico del neceser</h2></div>
        <p class="muted">Qué tenés cubierto, qué sobra, qué falta y qué no conviene combinar.</p>
        <div id="review">${review?.text ? md(review.text) + `<p class="muted small">Analizado el ${fmtDate(review.at)}</p>` : ''}</div>
        <button class="btn secondary block" id="reviewBtn">${review ? 'Volver a analizar' : 'Analizar mi neceser'}</button>
      </div>` : ''}
  `;

  $('#camBtn').onclick = () => addFromPhoto('environment');
  $('#galBtn').onclick = () => addFromPhoto();
  if (products.length) {
    const search = $('#search');
    search.oninput = () => { ui.search = search.value; renderInventory(products); };
    renderInventory(products);
  }
  const seeAlerts = $('#seeAlerts');
  if (seeAlerts) seeAlerts.onclick = e => {
    e.preventDefault();
    ui = { ...ui, category: 'todos', brand: '', type: '', state: 'alertas', search: '' };
    $('#search').value = '';
    renderInventory(products);
    $('#catChips').scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const bulk = $('#bulkIng');
  if (bulk) bulk.onclick = async () => {
    if (!await guardKey()) return;
    const todo = active.filter(p => !p.ingredients);
    if (!confirm(`Se van a analizar ${todo.length} productos, uno por uno (cada uno hace una búsqueda web). Puede tardar varios minutos. ¿Seguir?`)) return;
    bulk.disabled = true;
    const status = $('#bulkStatus');
    let ok = 0, fail = 0;
    for (const [n, p] of todo.entries()) {
      if (!location.hash.startsWith('#/inventario') && location.hash !== '') break;
      status.innerHTML = loading(`Analizando ${n + 1} de ${todo.length}: ${p.name}…`);
      try { await analyzeIngredients(p); ok++; } catch (e) { fail++; console.warn(p.name, e); }
    }
    toast(`Listo: ${ok} analizados${fail ? `, ${fail} con error` : ''}`);
    if (location.hash.startsWith('#/inventario') || location.hash === '') viewInventory();
  };
  const bulkImg = $('#bulkImg');
  if (bulkImg) bulkImg.onclick = async () => {
    if (!await guardKey()) return;
    const todo = active.filter(p => !p.webImage && !p.webImageMissing);
    if (!confirm(`Se van a buscar las fotos de ${todo.length} productos, uno por uno. Puede tardar unos minutos. ¿Seguir?`)) return;
    bulkImg.disabled = true;
    const status = $('#imgStatus');
    let ok = 0;
    for (const [n, p] of todo.entries()) {
      if (!location.hash.startsWith('#/inventario') && location.hash !== '') break;
      status.innerHTML = loading(`Buscando ${n + 1} de ${todo.length}: ${p.name}…`);
      try { if (await findWebImage(p)) ok++; else { p.webImageMissing = true; await db.put('products', p); } } catch (e) { console.warn(p.name, e); }
    }
    toast(`Listo: ${ok} foto${ok === 1 ? '' : 's'} encontrada${ok === 1 ? '' : 's'}`);
    if (location.hash.startsWith('#/inventario') || location.hash === '') viewInventory();
  };
  const rxIng = $('#rxIng');
  if (rxIng) rxIng.onclick = async () => {
    if (!await guardKey()) return;
    const todo = rx.missingInci;
    if (!confirm(`Se van a analizar los ingredientes de ${todo.length} producto${todo.length > 1 ? 's' : ''} (cada uno hace una búsqueda web). ¿Seguir?`)) return;
    rxIng.disabled = true;
    const status = $('#rxStatus');
    for (const [n, p] of todo.entries()) {
      if (!location.hash.startsWith('#/inventario') && location.hash !== '') break;
      status.innerHTML = loading(`Analizando ${n + 1} de ${todo.length}: ${p.name}…`);
      try { await analyzeIngredients(p); } catch (e) { console.warn(p.name, e); }
    }
    if (location.hash.startsWith('#/inventario') || location.hash === '') viewInventory();
  };
  const reviewBtn = $('#reviewBtn');
  if (reviewBtn) reviewBtn.onclick = async () => {
    if (!await guardKey()) return;
    reviewBtn.disabled = true;
    const box = $('#review');
    const text = await runAI(box, 'Revisando tu neceser…', async () => (await loadAI()).inventoryReview(await ctx()));
    if (text) { await db.setKV('review', { text, at: Date.now() }); box.innerHTML = md(text); }
    reviewBtn.disabled = false;
  };
}

function renderInventory(products) {
  // Chips de categoría con cantidades
  const visible = products.filter(p => p.status !== 'terminado' || ui.state === 'terminado');
  const counts = {};
  visible.forEach(p => { const c = categoryOf(p); counts[c] = (counts[c] || 0) + 1; });
  $('#catChips').innerHTML = [['todos', 'Todo', visible.length], ...CATEGORY_ORDER.filter(c => counts[c]).map(c => [c, TAXONOMY[c].label.replace('Cuidado de la ', '').replace('Cuidado del ', ''), counts[c]])]
    .map(([id, l, n]) => `<button class="chip ${ui.category === id ? 'active' : ''}" data-cat="${id}">${esc(l[0].toUpperCase() + l.slice(1))}<span>${n}</span></button>`).join('');
  $('#catChips').querySelectorAll('[data-cat]').forEach(b => b.onclick = () => {
    ui.category = b.dataset.cat;
    if (ui.type && ui.category !== 'todos' && typeInfo(ui.type)?.category !== ui.category) ui.type = '';
    renderInventory(products);
  });

  // Filtros de marca, tipo y estado (las opciones dependen de la categoría elegida)
  const inCat = products.filter(p => ui.category === 'todos' || categoryOf(p) === ui.category);
  // Filtros cruzados: las marcas disponibles dependen del tipo elegido y viceversa.
  const brands = [...new Set(inCat.filter(p => !ui.type || typeOf(p) === ui.type).map(p => p.brand || 'Sin marca'))]
    .sort((a, b) => a.localeCompare(b));
  if (ui.brand && !brands.includes(ui.brand)) brands.unshift(ui.brand);
  const typeIds = new Set(inCat.filter(p => !ui.brand || (p.brand || 'Sin marca') === ui.brand).map(typeOf));
  if (ui.type) typeIds.add(ui.type);
  const typeOpts = CATEGORY_ORDER.filter(c => ui.category === 'todos' || c === ui.category).map(c => {
    const opts = TAXONOMY[c].types.filter(([t]) => typeIds.has(t));
    if (!opts.length) return '';
    return `<optgroup label="${esc(TAXONOMY[c].label)}">${opts.map(([t, l]) => `<option value="${t}" ${ui.type === t ? 'selected' : ''}>${esc(l)}</option>`).join('')}</optgroup>`;
  }).join('');
  const anyFilter = ui.brand || ui.type || ui.state || ui.search;
  $('#filters').innerHTML = `
    <label class="pill-select ${ui.brand ? 'on' : ''}"><span>Marca</span>
      <select id="fBrand"><option value="">Todas</option>${brands.map(b => `<option ${ui.brand === b ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select></label>
    <label class="pill-select ${ui.type ? 'on' : ''}"><span>Tipo</span>
      <select id="fType"><option value="">Todos</option>${typeOpts}</select></label>
    <label class="pill-select ${ui.state ? 'on' : ''}"><span>Estado</span>
      <select id="fState">
        <option value="">En uso</option>
        <option value="por terminarse" ${ui.state === 'por terminarse' ? 'selected' : ''}>Por terminarse</option>
        <option value="vence" ${ui.state === 'vence' ? 'selected' : ''}>Vencen pronto</option>
        <option value="alertas" ${ui.state === 'alertas' ? 'selected' : ''}>Alertas de ingredientes</option>
        <option value="terminado" ${ui.state === 'terminado' ? 'selected' : ''}>Terminados</option>
      </select></label>
    ${anyFilter ? `<button class="link-btn" id="fClear">${icon('close', 16)} Limpiar</button>` : ''}
  `;
  $('#fBrand').onchange = e => { ui.brand = e.target.value; renderInventory(products); };
  $('#fType').onchange = e => { ui.type = e.target.value; renderInventory(products); };
  $('#fState').onchange = e => { ui.state = e.target.value; renderInventory(products); };
  const clear = $('#fClear');
  if (clear) clear.onclick = () => { ui = { ...ui, brand: '', type: '', state: '', search: '' }; $('#search').value = ''; renderInventory(products); };

  const list = filterProducts(products);
  $('#invList').innerHTML = list.length
    ? `<p class="result-count">${list.length} producto${list.length > 1 ? 's' : ''}</p>${groupedHTML(list)}`
    : '<div class="empty small"><p>No hay productos con esos filtros.</p></div>';
}

async function addFromPhoto(capture) {
  if (!await guardKey()) return;
  const file = await pickFile({ capture });
  if (!file) return;
  const photo = await compressImage(file);
  pendingAnalysis = { photo, result: null };
  location.hash = '#/agregar';
}

async function viewAdd() {
  if (!pendingAnalysis) { location.hash = '#/inventario'; return; }
  const { photo, advent } = pendingAnalysis;
  setHeader(advent ? `Día ${advent.day} del calendario` : 'Nuevos productos', { back: true });
  view.innerHTML = `<img class="hero-img" src="${blobURL(photo)}" alt="Foto"><div id="res"></div>`;
  const res = $('#res');
  if (!pendingAnalysis.result) {
    const r = await runAI(res, 'Reconociendo productos… (puede tardar unos segundos)', async () => (await loadAI()).analyzePhoto(photo, await ctx()));
    if (!r) { res.insertAdjacentHTML('beforeend', '<button class="btn block" onclick="history.back()">Volver</button>'); return; }
    pendingAnalysis.result = r;
  }
  const { productos, comentario } = pendingAnalysis.result;
  if (!productos.length) {
    res.innerHTML = `<div class="card"><p>No encontré productos de belleza en la foto.</p><p class="muted">${esc(comentario)}</p></div>`;
    return;
  }
  const existing = await db.all('products');
  res.innerHTML = `
    ${comentario ? `<p class="muted">${esc(comentario)}</p>` : ''}
    <p>Encontré <strong>${productos.length}</strong> producto${productos.length > 1 ? 's' : ''}. Revisá y corregí antes de guardar:</p>
    ${productos.map((p, i) => {
      const dup = existing.find(e => e.id === p.posible_duplicado_id);
      const t = typeOf({ category: p.categoria, type: p.tipo, subcategory: p.subcategoria, name: p.nombre });
      return `
      <div class="card candidate">
        <label class="check"><input type="checkbox" id="ok${i}" ${dup ? '' : 'checked'}> Guardar</label>
        <label for="n${i}">Producto</label><input type="text" id="n${i}" value="${esc(p.nombre)}">
        <div class="two">
          <div><label for="b${i}">Marca</label><input type="text" id="b${i}" value="${esc(p.marca)}"></div>
          <div><label for="s${i}">Tono / variante</label><input type="text" id="s${i}" value="${esc(p.tono_o_variante)}"></div>
        </div>
        <label for="t${i}">Tipo</label>${typeSelect('t' + i, t)}
        <p class="muted small">Confianza ${esc(p.confianza)}</p>
        ${dup ? `<p class="badge warn">Parece que ya lo tenés: ${esc(dup.name)}</p>` : ''}
        <p>${esc(p.para_que_sirve)}</p>
      </div>`;
    }).join('')}
    <div class="sticky-actions"><button class="btn block" id="saveBtn">Guardar seleccionados</button></div>
  `;
  $('#saveBtn').onclick = async () => {
    let n = 0;
    const saved = [];
    for (const [i, p] of productos.entries()) {
      if (!$(`#ok${i}`).checked) continue;
      const sel = $(`#t${i}`);
      const id = db.uid();
      await db.put('products', {
        id, createdAt: Date.now() + i,
        name: $(`#n${i}`).value.trim() || p.nombre,
        brand: $(`#b${i}`).value.trim(),
        shade: $(`#s${i}`).value.trim(),
        category: sel.selectedOptions[0].dataset.cat, type: sel.value, subcategory: p.subcategoria,
        status: 'nuevo', openedAt: null, notes: '',
        photo, info: p, combos: null,
        ...(advent ? { advent: { cal: advent.cal, day: advent.day, price: null, manual: null } } : {}),
      });
      saved.push(id);
      n++;
    }
    pendingAnalysis = null;
    toast(n ? `Guardado${n > 1 ? 's' : ''} ${n} producto${n > 1 ? 's' : ''} ✨` : 'No se guardó nada');
    location.replace(advent ? `#/adviento/${advent.cal}/dia/${advent.day}` : '#/inventario');
    backgroundImages(saved);
  };
}

// Después de guardar, busca la foto oficial de lo nuevo en segundo plano (si hay API key).
async function backgroundImages(ids) {
  if (!ids.length || !await db.getKV('autoPhotos') || !await db.getKV('apiKey')) return;
  for (const id of ids) {
    const p = await db.get('products', id);
    if (!p || p.webImage) continue;
    try { if (!await findWebImage(p)) { p.webImageMissing = true; await db.put('products', p); } } catch (e) { console.warn('foto', e); continue; }
    const h = location.hash;
    if (h === '' || h.startsWith('#/inventario') || h === `#/producto/${id}`) route();
  }
}

async function viewProduct(id) {
  const p = await db.get('products', id);
  if (!p) { location.hash = '#/inventario'; return; }
  const cat = categoryOf(p), t = typeOf(p);
  currentProfile = normalizeProfile(await db.getKV('profile', {}));
  loadReactionContext(await db.all('products'));
  const calName = p.advent ? (await getCal(p.advent.cal))?.name : '';
  setHeader(p.name, { back: true, subtitle: p.brand || '' });
  const i = p.info || {};
  const e = expiry(p);
  view.innerHTML = `
    <div class="product-hero">
      ${hasPhoto(p) ? photoImg(p) : `<div class="noimg big c-${catColor(cat)}">${icon('bottle', 48)}</div>`}
    </div>
    <div class="photo-bar">
      ${p.webImage && p.photo ? `<div class="seg" role="group" aria-label="Foto a mostrar">
        <button class="${usesWeb(p) ? 'on' : ''}" data-pref="web">Foto oficial</button>
        <button class="${usesWeb(p) ? '' : 'on'}" data-pref="own">Mi foto</button></div>` : ''}
      <span class="spacer"></span>
      <button class="link-btn" id="webImgBtn">${icon('image', 16)} ${p.webImage ? 'Buscar otra' : 'Traer foto oficial'}</button>
      <button class="link-btn" id="retakeBtn">${icon('camera', 16)} ${p.photo ? 'Cambiar mi foto' : 'Sacar foto'}</button>
    </div>
    ${p.webImage && usesWeb(p) ? `<p class="muted small photo-src">Foto de ${esc(p.webImage.source || 'la web')}${p.webImage.match === 'similar' ? ' (producto parecido)' : ''}${p.webImage.page ? ` · <a href="${esc(p.webImage.page)}" target="_blank" rel="noopener">ver página</a>` : ''}</p>` : ''}
    <div class="product-head">
      <h2>${esc(p.name)}</h2>
      <p class="muted">${esc(p.brand || 'Sin marca')}${p.shade ? ' · ' + esc(p.shade) : ''}</p>
      <div class="tags">
        <span class="tag c-${catColor(cat)}">${esc(TAXONOMY[cat].label)}</span>
        <span class="tag">${esc(typeInfo(t)?.label || '')}</span>
        ${i.momento ? `<span class="tag">${MOMENT_LABEL[i.momento] || esc(i.momento)}</span>` : ''}
        ${statusBadge(p)}${expiryBadge(p)}
      </div>
    </div>

    ${p.advent ? (() => {
      const v = adventValue(p);
      return `<a class="card gift-card" href="#/adviento/${p.advent.cal}/dia/${p.advent.day}">
        <div class="card-head">${icon('gift', 20)}<h2>${esc(calName || 'Calendario de adviento')} · día ${p.advent.day}</h2></div>
        <p>${v ? `Valor estimado: <strong>${ars(v.value)}</strong> <span class="muted small">(${METHOD_LABEL[v.method]})</span>` : 'Todavía sin precio. Tocá para buscarlo.'}</p>
      </a>`;
    })() : ''}

    ${i.para_que_sirve || i.como_se_usa ? `
    <div class="card">
      ${i.para_que_sirve ? `<h3>Para qué sirve</h3><p>${esc(i.para_que_sirve)}</p>` : ''}
      ${i.como_se_usa ? `<h3>Cómo se usa</h3>${md(i.como_se_usa)}` : ''}
      ${i.ideal_para ? `<h3>Ideal para</h3><p>${esc(i.ideal_para)}</p>` : ''}
      ${i.ingredientes_clave?.length ? `<h3>Ingredientes clave</h3><div class="tags">${i.ingredientes_clave.map(x => `<span class="tag">${esc(x)}</span>`).join('')}</div>` : ''}
      ${i.precauciones ? `<div class="note warn">${icon('alert', 18)}<span>${esc(i.precauciones)}</span></div>` : ''}
    </div>` : ''}

    <div class="card">
      <div class="card-head">${icon('search', 20)}<h2>Ingredientes</h2></div>
      <div id="ing">${ingredientsHTML(p, currentProfile)}</div>
      <button class="btn secondary block" id="ingBtn">${p.ingredients ? 'Volver a analizar' : 'Buscar y analizar ingredientes'}</button>
    </div>

    ${productReactionsHTML(p)}

    <div class="card accent-card">
      <div class="card-head">${icon('heart', 20)}<h2>Cómo se combina con lo que tenés</h2></div>
      <div id="combos">${p.combos ? md(p.combos.text) + `<p class="muted small">Analizado el ${fmtDate(p.combos.at)}</p>` : '<p class="muted">Con qué combina, con qué no y en qué orden aplicarlo.</p>'}</div>
      <button class="btn secondary block" id="comboBtn">${p.combos ? 'Volver a analizar' : 'Analizar combinaciones'}</button>
    </div>

    <div class="card">
      <div class="card-head">${icon('clock', 20)}<h2>Estado y datos</h2></div>
      <div class="two">
        <div><label for="status">Estado</label>
          <select id="status">${STATUSES.map(s => `<option ${p.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
        <div><label for="opened">Abierto el</label>
          <input type="date" id="opened" value="${p.openedAt ? new Date(p.openedAt).toISOString().slice(0, 10) : ''}"></div>
      </div>
      ${e ? `<p class="muted small">Conviene usarlo hasta el ${fmtDate(e.date)} (${i.vence_abierto_meses} meses abierto).</p>` :
        i.vence_abierto_meses ? `<p class="muted small">Dura ~${i.vence_abierto_meses} meses una vez abierto. Cargá la fecha y te aviso cuando esté por vencer.</p>` : ''}
      <label for="pname">Nombre</label><input type="text" id="pname" value="${esc(p.name)}">
      <div class="two">
        <div><label for="pbrand">Marca</label><input type="text" id="pbrand" value="${esc(p.brand)}"></div>
        <div><label for="pshade">Tono / variante</label><input type="text" id="pshade" value="${esc(p.shade)}"></div>
      </div>
      <label for="ptype">Tipo</label>${typeSelect('ptype', t)}
      <label for="notes">Notas</label>
      <textarea id="notes" placeholder="Ej: me queda bien con…, lo compré en…">${esc(p.notes)}</textarea>
      <div class="row" style="margin-top:14px">
        <button class="btn" id="saveP">Guardar cambios</button>
        <span class="spacer"></span>
        <button class="btn danger icon-only" id="delP" aria-label="Eliminar producto">${icon('trash', 20)}</button>
      </div>
    </div>
  `;
  view.querySelectorAll('[data-rx]').forEach(b => b.onclick = async () => {
    const fresh = await db.get('products', id);
    const kind = b.dataset.rx;
    fresh.reactions = [...(fresh.reactions || []), { at: Date.now(), kind, note: $('#rxNote').value.trim() }];
    await db.put('products', fresh);
    const bad = reactionInfo(kind).tone === 'bad';
    toast(bad && !fresh.ingredients ? 'Anotado. Analizá sus ingredientes para buscar el culpable.' : 'Anotado');
    viewProduct(id);
  });
  view.querySelectorAll('[data-rxdel]').forEach(b => b.onclick = async () => {
    const fresh = await db.get('products', id);
    fresh.reactions = (fresh.reactions || []).filter(r => String(r.at) !== b.dataset.rxdel);
    await db.put('products', fresh);
    viewProduct(id);
  });
  view.querySelectorAll('[data-pref]').forEach(b => b.onclick = async () => {
    p.photoPref = b.dataset.pref; await db.put('products', p); viewProduct(id);
  });
  $('#webImgBtn').onclick = async () => {
    if (!await guardKey()) return;
    const btn = $('#webImgBtn'); btn.disabled = true; btn.textContent = 'Buscando foto…';
    try {
      toast(await findWebImage(p) ? 'Foto oficial encontrada' : 'No encontré una foto que cargue bien');
    } catch (e) { toast(e.message); }
    viewProduct(id);
  };
  $('#retakeBtn').onclick = async () => {
    const f = await pickFile();
    if (!f) return;
    p.photo = await compressImage(f); p.photoPref = 'own';
    await db.put('products', p); toast('Foto actualizada'); viewProduct(id);
  };
  $('#ingBtn').onclick = async () => {
    if (!await guardKey()) return;
    const btn = $('#ingBtn'); btn.disabled = true;
    const box = $('#ing');
    const done = await runAI(box, 'Buscando la lista de ingredientes y analizándola… (puede tardar hasta un minuto)', () => analyzeIngredients(p));
    if (done) { box.innerHTML = ingredientsHTML(p, currentProfile); btn.textContent = 'Volver a analizar'; }
    btn.disabled = false;
  };
  $('#comboBtn').onclick = async () => {
    if (!await guardKey()) return;
    const btn = $('#comboBtn'); btn.disabled = true;
    const box = $('#combos');
    const text = await runAI(box, 'Analizando combinaciones…', async () => (await loadAI()).combinations(p, await ctx()));
    if (text) { p.combos = { text, at: Date.now() }; await db.put('products', p); box.innerHTML = md(text); }
    btn.disabled = false;
  };
  $('#saveP').onclick = async () => {
    p.status = $('#status').value;
    const o = $('#opened').value;
    p.openedAt = o ? new Date(o + 'T12:00:00').getTime() : null;
    p.name = $('#pname').value.trim() || p.name;
    p.brand = $('#pbrand').value.trim();
    p.shade = $('#pshade').value.trim();
    const sel = $('#ptype');
    p.type = sel.value; p.category = sel.selectedOptions[0].dataset.cat;
    p.notes = $('#notes').value;
    await db.put('products', p);
    toast('Guardado');
    viewProduct(id);
  };
  $('#delP').onclick = async () => {
    if (!confirm(`¿Eliminar "${p.name}" del inventario?`)) return;
    await db.del('products', id);
    toast('Eliminado');
    location.replace('#/inventario');
  };
}

// ================= RUTINAS =================
async function viewRoutines() {
  setHeader('Rutinas', { subtitle: 'Paso a paso, con lo que ya tenés' });
  const routines = await db.all('routines');
  const products = await db.all('products');
  view.innerHTML = `
    <div class="card accent-card">
      <div class="card-head">${icon('sparkle', 20)}<h2>Armar una rutina</h2></div>
      ${products.length === 0 ? '<p class="muted">Primero cargá productos en el inventario.</p>' : ''}
      <label>Tipo</label>
      <div class="chips wrap" id="rtypes">${ROUTINE_TYPES.map((t, i) => `<button class="chip ${i === 0 ? 'active' : ''}" data-rt="${t.id}">${esc(t.label)}</button>`).join('')}</div>
      <label for="rnote">Algo en particular (opcional)</label>
      <input type="text" id="rnote" placeholder="Ej: casamiento de día, piel con brotes, poco tiempo…">
      <div id="rstatus"></div>
      <button class="btn block" id="rgo" style="margin-top:14px" ${products.length ? '' : 'disabled'}>Armar rutina</button>
    </div>
    <h2 class="section-title">Mis rutinas</h2>
    ${routines.length ? `<div class="list">${routines.map(r => `
      <a class="item" href="#/rutina/${r.id}">
        <div class="thumb noimg c-rose">${icon('sparkle', 22)}</div>
        <div class="item-body">
          <div class="item-name">${esc(r.title)}</div>
          <div class="item-sub">${esc(r.typeLabel)} · ${r.minutes ? r.minutes + ' min · ' : ''}${r.steps.length} pasos</div>
        </div>
        <span class="chev">${icon('chevron', 18)}</span>
      </a>`).join('')}</div>` : '<div class="empty small"><p>Todavía no armaste ninguna.</p></div>'}
  `;
  let type = ROUTINE_TYPES[0].id;
  view.querySelectorAll('[data-rt]').forEach(b => b.onclick = () => {
    type = b.dataset.rt;
    view.querySelectorAll('[data-rt]').forEach(x => x.classList.toggle('active', x === b));
  });
  $('#rgo').onclick = async () => {
    if (!await guardKey()) return;
    const btn = $('#rgo'); btn.disabled = true;
    const note = $('#rnote').value.trim();
    const r = await runAI($('#rstatus'), 'Armando tu rutina…', async () => (await loadAI()).routine(type, note, await ctx()));
    btn.disabled = false;
    if (!r) return;
    const id = db.uid();
    await db.put('routines', {
      id, createdAt: Date.now(), type, note,
      typeLabel: ROUTINE_TYPES.find(t => t.id === type).label,
      title: r.titulo, minutes: r.duracion_minutos, steps: r.pasos, tips: r.consejos, missing: r.faltantes,
    });
    location.hash = `#/rutina/${id}`;
  };
}

function routineAsText(r) {
  return `${r.title} (${r.typeLabel})\n` + r.steps.map((s, i) => `${i + 1}. ${s.producto}: ${s.instruccion}`).join('\n');
}

async function viewRoutine(id) {
  const r = await db.get('routines', id);
  if (!r) { location.hash = '#/rutinas'; return; }
  setHeader(r.title, { back: true, subtitle: r.typeLabel });
  const products = Object.fromEntries((await db.all('products')).map(p => [p.id, p]));
  view.innerHTML = `
    <div class="card">
      <div class="tags" style="margin-bottom:12px">
        <span class="tag c-rose">${esc(r.typeLabel)}</span>
        ${r.minutes ? `<span class="tag">${icon('clock', 14)} ~${r.minutes} min</span>` : ''}
        ${r.note ? `<span class="tag">${esc(r.note)}</span>` : ''}
      </div>
      <ol class="steps">${r.steps.map(s => {
        const p = products[s.producto_id];
        return `<li>
          <div class="step-row">
            ${p ? thumb(p, 'mini') : ''}
            <strong>${p ? `<a href="#/producto/${p.id}">${esc(s.producto)}</a>` : esc(s.producto)}</strong>
          </div>
          <div>${esc(s.instruccion)}</div>
          ${s.tip ? `<div class="tip">💡 ${esc(s.tip)}</div>` : ''}
        </li>`;
      }).join('')}</ol>
    </div>
    ${r.tips?.length ? `<div class="card"><h3>Consejos</h3><ul>${r.tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul></div>` : ''}
    ${r.missing?.length ? `<div class="card"><h3>Le sumaría</h3><ul>${r.missing.map(t => `<li>${esc(t)}</li>`).join('')}</ul></div>` : ''}
    <div class="row">
      <a class="btn" href="#/consultas?rutina=${r.id}">${icon('chat', 18)} Pedir feedback</a>
      <span class="spacer"></span>
      <button class="btn danger icon-only" id="delR" aria-label="Eliminar rutina">${icon('trash', 20)}</button>
    </div>
  `;
  $('#delR').onclick = async () => {
    if (!confirm('¿Eliminar esta rutina?')) return;
    await db.del('routines', id);
    location.replace('#/rutinas');
  };
}

// ================= CONSULTAS / FEEDBACK =================
async function viewConsults(params) {
  setHeader('Consultas', { subtitle: 'Feedback y consejos personalizados' });
  const consults = await db.all('consults');
  const routines = await db.all('routines');
  const preRoutine = params.get('rutina') || '';
  let photo = null;
  view.innerHTML = `
    <div class="card accent-card">
      <div class="card-head">${icon('chat', 20)}<h2>Pedir consejo o feedback</h2></div>
      <p class="muted">Mandá una foto de cómo te quedó el make, tu piel o tu pelo, o preguntá lo que quieras.</p>
      <label for="ctext">Tu consulta</label>
      <textarea id="ctext" placeholder="Ej: ¿cómo me quedó el delineado? ¿Qué uso para el frizz?"></textarea>
      <label for="croutine">Sobre una rutina (opcional)</label>
      <select id="croutine"><option value="">Ninguna</option>${routines.map(r => `<option value="${r.id}" ${r.id === preRoutine ? 'selected' : ''}>${esc(r.title)}</option>`).join('')}</select>
      <div class="row" style="margin-top:12px">
        <button class="btn secondary" id="cphoto">${icon('camera', 18)} Agregar foto</button>
        <span id="cphotoPrev"></span>
      </div>
      <div id="cstatus"></div>
      <button class="btn block" id="cgo" style="margin-top:14px">Enviar</button>
    </div>
    <h2 class="section-title">Historial</h2>
    <div class="thread">${consults.length ? consults.map(c => `
      <div class="card">
        <div class="q">${c.photo ? `<img src="${blobURL(c.photo)}" alt="">` : ''}<div>${esc(c.text)}</div></div>
        ${md(c.answer)}
        <div class="row"><span class="muted small">${fmtDate(c.createdAt)}</span><span class="spacer"></span>
          <button class="link-btn" data-del="${c.id}">${icon('trash', 16)} Borrar</button></div>
      </div>`).join('') : '<div class="empty small"><p>Sin consultas todavía.</p></div>'}
    </div>
  `;
  $('#cphoto').onclick = async () => {
    const f = await pickFile({});
    if (!f) return;
    photo = await compressImage(f);
    $('#cphotoPrev').innerHTML = `<img src="${blobURL(photo)}" alt="" class="mini">`;
  };
  view.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    if (!confirm('¿Borrar esta consulta?')) return;
    await db.del('consults', b.dataset.del); viewConsults(params);
  });
  $('#cgo').onclick = async () => {
    const text = $('#ctext').value.trim();
    if (!text && !photo) { toast('Escribí una consulta o agregá una foto'); return; }
    if (!await guardKey()) return;
    const btn = $('#cgo'); btn.disabled = true;
    const r = routines.find(x => x.id === $('#croutine').value);
    const history = consults.slice(0, 3).map(c => `- P: ${c.text}\n  R: ${c.answer.slice(0, 400)}`).join('\n');
    const answer = await runAI($('#cstatus'), 'Pensando…', async () =>
      (await loadAI()).consult({ text: text || 'Dame feedback sobre la foto.', photo, routineText: r && routineAsText(r), history }, await ctx()));
    btn.disabled = false;
    if (!answer) return;
    await db.put('consults', { id: db.uid(), createdAt: Date.now(), text: text || '(foto)', photo, routineId: r?.id || null, answer });
    if (location.hash !== '#/consultas') location.replace('#/consultas');
    else viewConsults(new URLSearchParams());
  };
}

// ================= NOVEDADES =================
async function viewNews() {
  setHeader('Novedades', { subtitle: 'Lanzamientos de tus marcas' });
  const news = await db.all('news');
  view.innerHTML = `
    <div class="card accent-card">
      <div class="card-head">${icon('news', 20)}<h2>Novedades de tus marcas</h2></div>
      <p class="muted">Busca en internet lanzamientos recientes de las marcas que usás y te explica cómo se usan y si encajan con lo tuyo.</p>
      <label for="nfocus">Foco (opcional)</label>
      <input type="text" id="nfocus" placeholder="Ej: protectores solares, rubores, rulos…">
      <div id="nstatus"></div>
      <button class="btn block" id="ngo" style="margin-top:14px">Buscar novedades</button>
    </div>
    ${news.map(n => `
      <div class="card">
        <div class="row"><span class="tag c-rose">${n.focus ? esc(n.focus) : 'General'}</span><span class="spacer"></span><span class="muted small">${fmtDate(n.createdAt)}</span></div>
        ${md(n.text)}
        <button class="link-btn" data-del="${n.id}">${icon('trash', 16)} Borrar</button>
      </div>`).join('')}
  `;
  view.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => { await db.del('news', b.dataset.del); viewNews(); });
  $('#ngo').onclick = async () => {
    if (!await guardKey()) return;
    const btn = $('#ngo'); btn.disabled = true;
    const focus = $('#nfocus').value.trim();
    const text = await runAI($('#nstatus'), 'Buscando en la web… (puede tardar hasta un minuto)', async () => (await loadAI()).news({ ...(await ctx()), focus }));
    btn.disabled = false;
    if (!text) return;
    await db.put('news', { id: db.uid(), createdAt: Date.now(), focus, text });
    viewNews();
  };
}

// ================= CALENDARIO DE ADVIENTO =================
// Regla de sorpresa: la app nunca busca qué trae el calendario; solo analiza y valúa lo que ya se abrió.
const ars = n => new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(Math.round(n || 0));
const parseARS = s => Number(String(s ?? '').replace(/[^\d,]/g, '').replace(',', '.')) || 0;
const METHOD_LABEL = {
  exacto: 'precio del mismo tamaño',
  proporcional: 'proporcional al tamaño',
  estimado: 'precio de referencia',
  manual: 'cargado a mano',
};

// Valor del producto: manual > mismo tamaño > proporción por contenido > precio de referencia.
function adventValue(p) {
  const a = p.advent;
  if (!a) return null;
  if (a.manual) return { value: a.manual, method: 'manual' };
  const pr = a.price;
  if (!pr || !pr.encontrado || !(pr.precio_referencia_ars > 0)) return null;
  const sameUnit = pr.unidad_producto === pr.unidad_referencia && pr.unidad_producto !== 'otro';
  if (pr.metodo !== 'mismo_tamaño' && sameUnit && pr.cantidad_producto > 0 && pr.cantidad_referencia > 0) {
    return {
      value: pr.precio_referencia_ars * pr.cantidad_producto / pr.cantidad_referencia,
      method: 'proporcional',
      detail: `${ars(pr.precio_referencia_ars)} × ${pr.cantidad_producto} ${pr.unidad_producto} ÷ ${pr.cantidad_referencia} ${pr.unidad_referencia}`,
    };
  }
  return { value: pr.precio_referencia_ars, method: pr.metodo === 'mismo_tamaño' ? 'exacto' : 'estimado' };
}

// Varios calendarios a la vez: se guardan en la lista 'adventCals'.
async function getCals() {
  let cals = await db.getKV('adventCals');
  if (!cals) { // migrar el formato viejo (un solo calendario)
    const old = await db.getKV('adventCal');
    cals = old ? [old] : [];
    if (old) { await db.setKV('adventCals', cals); await db.setKV('adventCal', null); }
  }
  return cals;
}
const saveCals = cals => db.setKV('adventCals', cals);
async function getCal(id) { return (await getCals()).find(c => c.id === id); }
const calLink = (cal, day) => `#/adviento/${cal.id}${day ? `/dia/${day}` : ''}`;
const todayInDecember = () => { const n = new Date(); return n.getMonth() === 11 ? n.getDate() : 0; };

async function adventProducts(cal) {
  return (await db.all('products')).filter(p => p.advent?.cal === cal.id);
}

function calStats(cal, products) {
  const byDay = {};
  products.forEach(p => (byDay[p.advent.day] ||= []).push(p));
  const valued = products.map(adventValue).filter(Boolean);
  const total = valued.reduce((s, v) => s + v.value, 0);
  const daysWithValue = new Set(products.filter(adventValue).map(p => p.advent.day)).size;
  const avg = daysWithValue ? total / daysWithValue : 0;
  return {
    byDay, valued, total, avg,
    openedDays: Object.keys(byDay).length,
    projected: avg * cal.days,
    pending: products.length - valued.length,
    diff: total - cal.price,
    pct: cal.price ? Math.min(100, Math.round(total / cal.price * 100)) : 0,
  };
}

async function viewAdventHub() {
  setHeader('Adviento', { subtitle: 'Lo que vas abriendo y cuánto vale' });
  const cals = await getCals();
  if (!cals.length) return adventSetup();
  const all = await db.all('products');
  const today = todayInDecember();
  const rows = cals.map(cal => ({ cal, st: calStats(cal, all.filter(p => p.advent?.cal === cal.id)) }));
  const paid = rows.reduce((s, r) => s + (r.cal.price || 0), 0);
  const value = rows.reduce((s, r) => s + r.st.total, 0);
  const pct = paid ? Math.min(100, Math.round(value / paid * 100)) : 0;

  view.innerHTML = `
    <div class="hero gift-hero">
      <p class="hero-kicker">${icon('gift', 16)} ${cals.length} calendario${cals.length > 1 ? 's' : ''}</p>
      <div class="hero-stats">
        <div><strong>${ars(paid)}</strong><span>pagaste</span></div>
        <div><strong>${ars(value)}</strong><span>valor descubierto</span></div>
        <div><strong>${pct}%</strong><span>recuperado</span></div>
      </div>
      <div class="hero-bar"><div style="width:${pct}%"></div></div>
    </div>
    ${rows.map(({ cal, st }) => {
      const inRange = today && today <= cal.days;
      const opened = inRange && st.byDay[today];
      return `
      <div class="card cal-card">
        <a class="item flat" href="${calLink(cal)}">
          <div class="thumb noimg c-rose">${icon('gift', 22)}</div>
          <div class="item-body">
            <div class="item-name">${esc(cal.name)}</div>
            <div class="item-sub">${st.openedDays}/${cal.days} días · ${ars(st.total)} de ${ars(cal.price)}</div>
            <div class="mini-bar"><div style="width:${st.pct}%"></div></div>
          </div>
          <span class="chev">${icon('chevron', 18)}</span>
        </a>
        ${inRange ? `<a class="btn ${opened ? 'ghost' : 'secondary'} block" href="${calLink(cal, today)}">${icon(opened ? 'gift' : 'camera', 18)} ${opened ? `Ver el día ${today}` : `Abrir el día ${today}`}</a>` : ''}
      </div>`;
    }).join('')}
    <a class="btn ghost block" href="#/adviento/nuevo">${icon('gift', 18)} Agregar otro calendario</a>
    <div class="secret">🤫 La app no busca ni muestra qué traen los calendarios: solo analiza lo que ya abriste.</div>`;
}

async function viewAdvent(calId) {
  const cal = await getCal(calId);
  if (!cal) { location.replace('#/adviento'); return; }
  setHeader(cal.name, { back: true, subtitle: 'Calendario de adviento' });
  const products = await adventProducts(cal);
  const { byDay, valued, total, avg, openedDays, projected, pending, diff, pct } = calStats(cal, products);
  const today = todayInDecember();

  view.innerHTML = `
    <div class="hero gift-hero">
      <p class="hero-kicker">${icon('gift', 16)} ${esc(cal.name)}</p>
      <div class="hero-stats">
        <div><strong>${ars(cal.price)}</strong><span>pagaste</span></div>
        <div><strong>${ars(total)}</strong><span>valor descubierto</span></div>
        <div><strong>${openedDays}/${cal.days}</strong><span>días abiertos</span></div>
      </div>
      <div class="hero-bar"><div style="width:${pct}%"></div></div>
      <p class="hero-foot">${cal.price ? (diff >= 0
        ? `¡Ya recuperaste lo que pagaste y te sobran <strong>${ars(diff)}</strong>!`
        : `Llevás el <strong>${pct}%</strong> de lo que pagaste · faltan ${ars(-diff)}`) : 'Cargá cuánto pagaste para calcular el costo.'}</p>
    </div>

    ${valued.length ? `
    <div class="card">
      <div class="card-head">${icon('tag', 20)}<h2>Las cuentas</h2></div>
      <div class="kv"><span>Costo por día (lo que pagaste ÷ ${cal.days})</span><strong>${ars(cal.price / cal.days)}</strong></div>
      <div class="kv"><span>Valor promedio por día abierto</span><strong>${ars(avg)}</strong></div>
      <div class="kv"><span>Proyección al día ${cal.days} si sigue así</span><strong>${ars(projected)}</strong></div>
      <div class="kv total"><span>${projected >= cal.price ? 'Ganancia estimada' : 'Diferencia estimada'}</span>
        <strong class="${projected >= cal.price ? 'ok-text' : 'warn-text'}">${projected >= cal.price ? '+' : '−'}${ars(Math.abs(projected - cal.price))}</strong></div>
      ${pending ? `<p class="muted small">${pending} producto${pending > 1 ? 's' : ''} todavía sin precio: no entra${pending > 1 ? 'n' : ''} en la cuenta.</p>` : ''}
    </div>` : ''}

    <div class="secret">🤫 La app no busca ni muestra qué trae el calendario: solo analiza lo que ya abriste.</div>

    <div class="days">
      ${Array.from({ length: cal.days }, (_, k) => k + 1).map(d => {
        const ps = byDay[d];
        if (ps) {
          const v = ps.map(adventValue).filter(Boolean).reduce((s, x) => s + x.value, 0);
          const ph = ps.find(hasPhoto);
          return `<a class="day open" href="${calLink(cal, d)}">
            ${ph ? photoImg(ph) : ''}
            <span class="dn">${d}</span>
            <span class="dv">${v ? ars(v) : '…'}</span>
          </a>`;
        }
        return `<a class="day ${d === today ? 'today' : ''}" href="${calLink(cal, d)}"><span class="dn">${d}</span>${d === today ? '<span class="dt">hoy</span>' : ''}</a>`;
      }).join('')}
    </div>

    <details class="card settings-det">
      <summary>${icon('gear', 18)} Datos del calendario</summary>
      <label for="calName">Nombre</label><input type="text" id="calName" value="${esc(cal.name)}">
      <div class="two">
        <div><label for="calPrice">Precio pagado ($)</label><input type="text" inputmode="numeric" id="calPrice" value="${cal.price || ''}"></div>
        <div><label for="calDays">Días</label><select id="calDays">${[12, 24, 25].map(n => `<option ${cal.days === n ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      </div>
      <div class="row" style="margin-top:12px">
        <button class="btn" id="calSave">Guardar</button>
        <span class="spacer"></span>
        <button class="link-btn danger-text" id="calDel">Quitar calendario</button>
      </div>
    </details>
  `;
  $('#calSave').onclick = async () => {
    const cals = await getCals();
    const c = cals.find(x => x.id === cal.id);
    c.name = $('#calName').value.trim() || c.name;
    c.price = parseARS($('#calPrice').value);
    c.days = Number($('#calDays').value);
    await saveCals(cals);
    toast('Guardado');
    viewAdvent(cal.id);
  };
  $('#calDel').onclick = async () => {
    if (!confirm(`¿Quitar "${cal.name}"? Los productos quedan en el neceser, pero se pierden los precios y las cuentas de este calendario.`)) return;
    await saveCals((await getCals()).filter(x => x.id !== cal.id));
    for (const p of products) { delete p.advent; await db.put('products', p); }
    toast('Calendario quitado');
    location.replace('#/adviento');
  };
}

async function adventSetup() {
  const cals = await getCals();
  if (cals.length) setHeader('Nuevo calendario', { back: true });
  view.innerHTML = `
    ${cals.length ? '' : `
    <div class="empty">
      <div class="empty-ico">${icon('gift', 40)}</div>
      <h3>Calendario de adviento</h3>
      <p>Cada día que abras una ventanita, sacale una foto: la app reconoce el producto, lo suma a tu neceser y busca cuánto sale en Argentina para calcular si el calendario valió la pena.</p>
      <p class="small">Podés llevar varios calendarios a la vez, cada uno con sus cuentas.</p>
      <p class="small">🤫 Nunca busca qué trae el calendario: la sorpresa queda intacta.</p>
    </div>`}
    <div class="card">
      <label for="calName">Nombre</label>
      <input type="text" id="calName" placeholder="Ej: Calendario de mi marca favorita" value="${cals.length ? '' : `Calendario ${new Date().getFullYear()}`}">
      <div class="two">
        <div><label for="calPrice">Precio pagado ($)</label><input type="text" inputmode="numeric" id="calPrice" placeholder="Ej: 85000"></div>
        <div><label for="calDays">Días</label><select id="calDays"><option>12</option><option selected>24</option><option>25</option></select></div>
      </div>
      <button class="btn block" id="calCreate" style="margin-top:14px">Empezar</button>
    </div>`;
  $('#calCreate').onclick = async () => {
    const list = await getCals();
    const cal = {
      id: db.uid(), createdAt: Date.now(),
      name: $('#calName').value.trim() || `Calendario ${list.length + 1}`,
      price: parseARS($('#calPrice').value),
      days: Number($('#calDays').value),
    };
    await saveCals([...list, cal]);
    location.replace('#/adviento');
  };
}

function adventItemHTML(p) {
  const v = adventValue(p);
  const pr = p.advent.price;
  const busy = p.advent.searching;
  return `
    <div class="card adv-item" data-pid="${p.id}">
      <a class="item flat" href="#/producto/${p.id}">
        ${thumb(p)}
        <div class="item-body">
          <div class="item-name">${esc(p.name)}</div>
          <div class="item-sub">${esc(p.brand || 'Sin marca')}${p.info?.contenido_neto ? ' · ' + esc(p.info.contenido_neto) : ''}</div>
        </div>
        <span class="chev">${icon('chevron', 18)}</span>
      </a>
      <div class="price-box" id="pb-${p.id}">
        ${busy ? loading('Buscando el precio en Argentina…') : v ? `
          <div class="price-main"><strong>${ars(v.value)}</strong><span class="tag">${METHOD_LABEL[v.method]}</span></div>
          ${v.detail ? `<p class="muted small">${esc(v.detail)}</p>` : ''}
          ${pr?.nota && v.method !== 'manual' ? `<p class="muted small">${esc(pr.nota)}</p>` : ''}
          ${pr?.url && v.method !== 'manual' ? `<a class="small src" href="${esc(pr.url)}" target="_blank" rel="noopener">${icon('link', 14)} ${esc(pr.tienda || 'Ver fuente')}</a>` : ''}
        ` : p.advent.priceError ? `<div class="banner">${icon('alert', 18)}<span>${esc(p.advent.priceError)}</span></div>`
          : pr && !pr.encontrado ? `<p class="muted">No encontré un precio confiable. Cargalo a mano si lo sabés.</p>` : ''}
      </div>
      <div class="price-edit">
        <input type="text" inputmode="numeric" placeholder="Precio a mano ($)" value="${p.advent.manual || ''}" data-manual="${p.id}" aria-label="Precio a mano">
        <button class="btn secondary" data-savemanual="${p.id}">Usar</button>
        <button class="btn ghost icon-only" data-research="${p.id}" aria-label="Buscar precio de nuevo" ${busy ? 'disabled' : ''}>${icon('refresh', 18)}</button>
      </div>
    </div>`;
}

async function viewAdventDay(calId, day) {
  const cal = await getCal(calId);
  if (!cal) { location.replace('#/adviento'); return; }
  setHeader(`Día ${day}`, { back: true, subtitle: cal.name });
  const here = calLink(cal, day);
  const products = (await adventProducts(cal)).filter(p => p.advent.day === day);

  const render = () => {
    if (location.hash !== here) return; // se fue a otra pantalla mientras buscaba
    const total = products.map(adventValue).filter(Boolean).reduce((s, v) => s + v.value, 0);
    view.innerHTML = `
      ${products.length ? `
        <div class="day-total"><span>Valor del día</span><strong>${ars(total)}</strong></div>
        ${products.map(adventItemHTML).join('')}
        <p class="muted small" style="text-align:center">¿Venía algo más en esta ventanita?</p>` : `
        <div class="empty">
          <div class="empty-ico">${icon('gift', 40)}</div>
          <h3>Ventanita ${day}</h3>
          <p>Cuando la abras, sacale una foto a lo que vino (con la etiqueta a la vista).</p>
        </div>`}
      <div class="row center">
        <button class="btn" id="dCam">${icon('camera', 20)} Sacar foto</button>
        <button class="btn secondary" id="dGal">${icon('image', 20)} Galería</button>
      </div>`;
    $('#dCam').onclick = () => addAdventPhoto(cal, day, 'environment');
    $('#dGal').onclick = () => addAdventPhoto(cal, day);
    view.querySelectorAll('[data-savemanual]').forEach(b => b.onclick = async () => {
      const p = products.find(x => x.id === b.dataset.savemanual);
      p.advent.manual = parseARS(view.querySelector(`[data-manual="${p.id}"]`).value) || null;
      await saveAdventData(p);
      toast(p.advent.manual ? 'Precio guardado' : 'Se usa el precio buscado');
      render();
    });
    view.querySelectorAll('[data-research]').forEach(b => b.onclick = () => lookup(products.find(x => x.id === b.dataset.research)));
  };

  const lookup = async p => {
    if (!await guardKey()) return;
    p.advent.searching = true; p.advent.priceError = null;
    render();
    try {
      const res = await (await loadAI()).priceLookup(p);
      p.advent.price = { ...res, at: Date.now() };
    } catch (e) {
      p.advent.priceError = e.message;
    }
    delete p.advent.searching;
    await saveAdventData(p);
    render();
  };

  render();
  // Buscar automáticamente el precio de lo recién cargado (uno por vez).
  for (const p of products.filter(x => !x.advent.price && !x.advent.priceError && !x.advent.manual)) {
    if (location.hash !== here) break;
    await lookup(p);
  }
}

// Guarda solo los datos del calendario sobre la versión más nueva del producto
// (así no pisa una foto oficial o un análisis guardado mientras tanto).
async function saveAdventData(p) {
  const fresh = await db.get('products', p.id);
  if (!fresh) return;
  const { searching, ...advent } = p.advent;
  await db.put('products', { ...fresh, advent });
}

async function addAdventPhoto(cal, day, capture) {
  if (!await guardKey()) return;
  const file = await pickFile({ capture });
  if (!file) return;
  pendingAnalysis = { photo: await compressImage(file), result: null, advent: { cal: cal.id, day } };
  location.hash = '#/agregar';
}

// ================= REACCIONES =================
function productReactionsHTML(p) {
  const sus = verdict(p) === 'bad' ? [] : suspectsIn(p.ingredients?.inci, currentSuspects);
  const list = [...(p.reactions || [])].reverse();
  return `
    <div class="card">
      <div class="card-head">${icon('face', 20)}<h2>¿Cómo te cayó?</h2></div>
      ${sus.length ? `<div class="note warn">${icon('alert', 18)}<span>Tiene <strong>${sus.map(x => esc(x.name)).join(', ')}</strong>, que ${sus.length > 1 ? 'están' : 'está'} en productos que te cayeron mal. Probalo primero en una zona chica.</span></div>` : ''}
      <input type="text" id="rxNote" placeholder="Nota opcional (ej. me ardió en los párpados)" aria-label="Nota">
      <div class="rx-grid">${REACTIONS.map(r => `<button class="rx-btn t-${r.tone}" data-rx="${r.id}"><span>${r.emoji}</span>${esc(r.label)}</button>`).join('')}</div>
      ${list.length ? `<ul class="rx-list">${list.map(r => {
        const info = reactionInfo(r.kind) || { emoji: '•', label: r.kind };
        return `<li><span class="rx-e">${info.emoji}</span><div><strong>${esc(info.label)}</strong> <span class="muted small">${fmtDate(r.at)}</span>${r.note ? `<div class="small">${esc(r.note)}</div>` : ''}</div><button class="link-btn" data-rxdel="${r.at}" aria-label="Borrar">${icon('close', 14)}</button></li>`;
      }).join('')}</ul>` : '<p class="muted small">Anotá cómo te fue. Si algo te irrita o te brota, la app cruza los ingredientes para encontrar qué se repite.</p>'}
    </div>`;
}

function reactionsCardHTML(rx, products) {
  const any = products.some(p => p.reactions?.length);
  if (!any) return '';
  const link = p => `<a href="#/producto/${p.id}">${esc(p.name)}</a>`;
  if (!rx.bad.length) {
    return `<div class="card"><div class="card-head">${icon('face', 20)}<h2>Tu piel y los ingredientes</h2></div>
      <p class="muted">Ninguna reacción mala registrada 🙌. Si algo te cae mal, anotalo en su ficha y la app busca qué ingrediente se repite.</p></div>`;
  }
  const active = products.filter(p => p.status !== 'terminado' && verdict(p) !== 'bad');
  const risky = rx.suspects.length ? active.filter(p => suspectsIn(p.ingredients?.inci, rx.suspects).length) : [];
  return `
    <div class="card">
      <div class="card-head">${icon('face', 20)}<h2>Tu piel y los ingredientes</h2></div>
      <p><strong>Te cayeron mal:</strong> ${rx.bad.map(link).join(', ')}</p>
      ${rx.suspects.length ? `
        <h3>Ingredientes sospechosos</h3>
        <ul class="sus-list">${rx.suspects.map(x => `<li><strong>${esc(x.name)}</strong> <span class="muted small">en ${x.count} de ${x.of} productos que te cayeron mal, y en ninguno que te cayó bien</span></li>`).join('')}</ul>
        ${risky.length ? `<div class="note warn">${icon('alert', 18)}<span>Los tenés en: ${risky.map(link).join(', ')}</span></div>` : ''}`
      : `<p class="muted small">${rx.badWithInci.length < 2
        ? 'Para encontrar un ingrediente que se repita hacen falta al menos 2 productos que te hayan caído mal con los ingredientes analizados.'
        : 'Por ahora no hay un ingrediente que se repita en lo que te cayó mal y no esté en lo que te cae bien.'}</p>`}
      ${rx.sharedAlerts.length ? `<p class="small">Según el análisis, lo que te cayó mal tiene: ${rx.sharedAlerts.map(a => `<span class="tag">${esc(a.alert)}${a.count > 1 ? ` ×${a.count}` : ''}</span>`).join(' ')}</p>` : ''}
      <div id="rxStatus"></div>
      ${rx.missingInci.length ? `<button class="btn secondary block" id="rxIng">Analizar ingredientes de ${rx.missingInci.length} producto${rx.missingInci.length > 1 ? 's' : ''} con reacción</button>` : ''}
      <p class="muted small">Es una pista para charlar con tu dermatóloga, no un diagnóstico.</p>
    </div>`;
}

// ================= ¿ME LO COMPRO? =================
let buyDraft = { photos: [], price: '', note: '' };
const VERDICT = {
  'te conviene': ['ok', '👍', 'Te conviene'],
  pensalo: ['warn', '🤔', 'Pensalo'],
  'ya tenés algo así': ['warn', '🔁', 'Ya tenés algo así'],
  'mejor no': ['danger', '✋', 'Mejor no'],
};

async function viewBuy() {
  setHeader('¿Me lo compro?', { back: true, subtitle: 'Antes de comprar, fijate si te conviene' });
  const checks = await db.all('checks');
  const { photos } = buyDraft;
  view.innerHTML = `
    <div class="card">
      <p>Sacale una foto al producto en la tienda. <strong>Si podés, sumá otra de la lista de ingredientes</strong> (atrás del envase): así te digo si tiene algo que te cayó mal o que no conviene.</p>
      ${photos.length ? `<div class="buy-photos">${photos.map((ph, i) => `<div class="bp"><img src="${blobURL(ph)}" alt=""><button data-rm="${i}" aria-label="Quitar foto">${icon('close', 14)}</button></div>`).join('')}</div>` : ''}
      ${photos.length < 3 ? `<div class="row">
        <button class="btn ${photos.length ? 'secondary' : ''}" id="bCam">${icon('camera', 18)} ${photos.length ? 'Otra foto' : 'Sacar foto'}</button>
        <button class="btn ghost" id="bGal">${icon('image', 18)} Galería</button></div>` : ''}
      <label for="bPrice">Precio que ves ($, opcional)</label>
      <input type="text" inputmode="numeric" id="bPrice" value="${esc(buyDraft.price)}" placeholder="Ej: 32000">
      <label for="bNote">¿Algo más? (opcional)</label>
      <textarea id="bNote" placeholder="Ej: lo quiero para las ojeras">${esc(buyDraft.note)}</textarea>
      <div id="bRes"></div>
      <button class="btn block" id="bGo" ${photos.length ? '' : 'disabled'} style="margin-top:12px">${icon('wand', 18)} Analizar</button>
      <p class="muted small">Es una consulta a la IA, sin búsqueda web. La lista completa de ingredientes se puede buscar después si hace falta.</p>
    </div>
    ${checks.length ? `<h2 class="section-title">Lo que miraste antes</h2>
    <div class="list">${checks.map(c => {
      const [cls, emo, label] = VERDICT[c.result?.veredicto] || ['', '•', ''];
      return `<a class="item" href="#/comprar/${c.id}">
        ${c.photos?.[0] ? `<img class="thumb" src="${blobURL(c.photos[0])}" alt="" loading="lazy">` : `<div class="thumb noimg c-rose">${icon('tag', 22)}</div>`}
        <div class="item-body"><div class="item-name">${esc(c.result?.producto?.nombre || 'Producto')}</div>
          <div class="item-sub">${esc(c.result?.producto?.marca || '')} · ${fmtDate(c.createdAt)}</div>
          <div class="badges"><span class="badge ${cls}">${emo} ${label}</span>${c.productId ? '<span class="badge ok">Lo compraste</span>' : ''}</div></div>
        <span class="chev">${icon('chevron', 18)}</span></a>`;
    }).join('')}</div>` : ''}`;

  const keep = () => { buyDraft.price = $('#bPrice').value; buyDraft.note = $('#bNote').value; };
  const add = async capture => {
    keep();
    const f = await pickFile({ capture });
    if (!f) return;
    buyDraft.photos.push(await compressImage(f));
    viewBuy();
  };
  if ($('#bCam')) $('#bCam').onclick = () => add('environment');
  if ($('#bGal')) $('#bGal').onclick = () => add();
  view.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { keep(); buyDraft.photos.splice(Number(b.dataset.rm), 1); viewBuy(); });
  $('#bGo').onclick = async () => {
    keep();
    if (!await guardKey()) return;
    const btn = $('#bGo'); btn.disabled = true;
    const price = String(buyDraft.price).replace(/[^\d]/g, '');
    const r = await runAI($('#bRes'), 'Mirando el producto y comparando con tu neceser…', async () =>
      (await loadAI()).buyCheck(buyDraft.photos, { price, note: buyDraft.note.trim() }, await ctx()));
    if (!r) { btn.disabled = false; return; }
    const id = db.uid();
    await db.put('checks', { id, createdAt: Date.now(), photos: buyDraft.photos, price, note: buyDraft.note.trim(), result: r, ingredients: null, productId: null });
    // Se guardan los últimos 20.
    for (const old of (await db.all('checks')).slice(20)) await db.del('checks', old.id);
    buyDraft = { photos: [], price: '', note: '' };
    location.hash = `#/comprar/${id}`;
  };
}

async function viewBuyResult(id) {
  const c = await db.get('checks', id);
  if (!c) { location.replace('#/comprar'); return; }
  currentProfile = normalizeProfile(await db.getKV('profile', {}));
  const all = await db.all('products');
  const rx = loadReactionContext(all);
  const r = c.result, pr = r.producto || {};
  setHeader(pr.nombre || '¿Me lo compro?', { back: true, subtitle: pr.marca || '' });
  const [cls, emo, label] = VERDICT[r.veredicto] || ['', '•', r.veredicto];
  const inci = c.ingredients?.inci?.length ? c.ingredients.inci : r.inci_visible;
  const sus = suspectsIn(inci, rx.suspects);
  const byId = Object.fromEntries(all.map(p => [p.id, p]));
  const similar = (r.parecidos || []).filter(x => byId[x.id]);
  const preg = isPregnancyStage(currentProfile) && r.embarazo !== 'apto';
  const pseudo = { ingredients: c.ingredients };
  const list = (title, items) => items?.length ? `<h3>${title}</h3><ul>${items.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '';

  view.innerHTML = `
    ${c.photos?.length ? `<div class="product-hero"><img src="${blobURL(c.photos[0])}" alt=""></div>` : ''}
    <div class="verdict v-${cls}">
      <span class="v-emoji">${emo}</span>
      <div><strong>${esc(label)}</strong><p>${esc(r.resumen)}</p></div>
    </div>
    ${sus.length ? `<div class="note danger">${icon('alert', 18)}<span>Tiene <strong>${sus.map(x => esc(x.name)).join(', ')}</strong>, que ${sus.length > 1 ? 'están' : 'está'} en productos que te cayeron mal.</span></div>` : ''}
    ${preg ? `<div class="note ${r.embarazo === 'evitar' ? 'danger' : 'warn'}">${icon('alert', 18)}<span><strong>Embarazo y lactancia: ${esc(r.embarazo)}.</strong> ${esc(r.embarazo_motivo)}</span></div>` : ''}

    ${r.identificado ? `
    <div class="card">
      <div class="tags">
        ${pr.tipo ? `<span class="tag">${esc(typeInfo(pr.tipo)?.label || pr.subcategoria || '')}</span>` : ''}
        ${!preg ? `<span class="badge ${PREG_CLASS[r.embarazo] || ''}">Embarazo: ${esc(r.embarazo)}</span>` : ''}
        ${(r.alertas || []).map(a => `<span class="tag">${esc(a)}</span>`).join('')}
      </div>
      ${pr.para_que_sirve ? `<h3>Para qué sirve</h3><p>${esc(pr.para_que_sirve)}</p>` : ''}
      ${similar.length ? `<h3>Lo que ya tenés parecido</h3><ul>${similar.map(x => `<li><a href="#/producto/${x.id}">${esc(byId[x.id].name)}</a> <span class="muted small">${esc(x.motivo)}</span></li>`).join('')}</ul>` : ''}
      ${list('Combina con', r.combina_con)}
      ${list('Cuidado con', r.cuidado_con)}
      ${r.precio_comentario ? `<h3>Precio${c.price ? ` ($${Number(c.price).toLocaleString('es-AR')})` : ''}</h3><p>${esc(r.precio_comentario)}</p>` : ''}
      ${list('Consejos', r.consejos)}
    </div>

    <div class="card">
      <div class="card-head">${icon('search', 20)}<h2>Ingredientes</h2></div>
      <div id="bIngBox">${c.ingredients ? ingredientsHTML(pseudo, currentProfile)
        : r.inci_visible?.length ? `<details class="inci"><summary>Leí ${r.inci_visible.length} ingredientes de la etiqueta</summary><p class="small">${r.inci_visible.map(esc).join(', ')}</p></details>`
        : '<p class="muted">No se ve la lista de ingredientes en las fotos.</p>'}</div>
      ${c.ingredients ? '' : '<button class="btn secondary block" id="bIng">Buscar y analizar ingredientes (búsqueda web)</button>'}
    </div>` : ''}

    <div class="row center" style="margin-top:8px">
      ${c.productId && byId[c.productId] ? `<a class="btn secondary" href="#/producto/${c.productId}">Ver en tu neceser</a>`
        : r.identificado ? `<button class="btn" id="bBought">${icon('bottle', 18)} Lo compré: sumarlo al neceser</button>` : ''}
      <button class="link-btn danger-text" id="bDel">${icon('trash', 16)} Borrar</button>
    </div>
    <p class="muted small" style="text-align:center">Analizado el ${fmtDate(c.createdAt)}. Es orientativo.</p>`;

  const bIng = $('#bIng');
  if (bIng) bIng.onclick = async () => {
    if (!await guardKey()) return;
    bIng.disabled = true;
    const res = await runAI($('#bIngBox'), 'Buscando la lista de ingredientes y analizándola…', async () =>
      (await loadAI()).ingredientAnalysis({ name: pr.nombre, brand: pr.marca, shade: pr.tono_o_variante, subcategory: pr.subcategoria, category: pr.categoria },
        { profile: currentProfile, reactions: (await ctx()).reactions }));
    if (!res) { bIng.disabled = false; return; }
    c.ingredients = { ...res, at: Date.now() };
    await db.put('checks', c);
    viewBuyResult(id);
  };
  const bBought = $('#bBought');
  if (bBought) bBought.onclick = async () => {
    const pid = db.uid();
    const t = typeInfo(pr.tipo) ? pr.tipo : typeOf({ category: pr.categoria, subcategory: pr.subcategoria, name: pr.nombre });
    await db.put('products', {
      id: pid, createdAt: Date.now(),
      name: pr.nombre || 'Producto', brand: pr.marca || '', shade: pr.tono_o_variante || '',
      category: typeInfo(t)?.category || pr.categoria, type: t, subcategory: pr.subcategoria,
      status: 'nuevo', openedAt: null, notes: c.price ? `Comprado a $${Number(c.price).toLocaleString('es-AR')}` : '',
      photo: c.photos?.[0] || null, info: pr, combos: null,
      ...(c.ingredients ? { ingredients: c.ingredients } : {}),
    });
    c.productId = pid;
    await db.put('checks', c);
    toast('Sumado al neceser ✨');
    location.hash = `#/producto/${pid}`;
    backgroundImages([pid]);
  };
  $('#bDel').onclick = async () => {
    if (!confirm('¿Borrar este análisis?')) return;
    await db.del('checks', id);
    location.replace('#/comprar');
  };
}

// ================= CONSUMO DE LA API =================
const usd = n => `US$ ${n > 0 && n < 0.01 ? n.toFixed(4) : n.toFixed(2)}`;
const tokens = n => {
  const f = x => x.toLocaleString('es-AR', { maximumFractionDigits: 1 });
  return n >= 1e6 ? `${f(n / 1e6)} M` : n >= 1e3 ? `${f(n / 1e3)} k` : String(n);
};
const modelName = id => {
  const m = String(id || '').replace(/^claude-/, '').match(/^([a-z]+)-(\d+)(?:-(\d+))?/);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] && m[3].length < 3 ? '.' + m[3] : ''}` : (id || 'Otro');
};

async function usageSummary() {
  const all = await db.all('usage');
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime();
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const sum = list => list.reduce((a, u) => ({
    cost: a.cost + (u.cost || 0), calls: a.calls + 1, searches: a.searches + (u.searches || 0),
    input: a.input + (u.input || 0) + (u.cacheRead || 0) + (u.cacheWrite || 0), output: a.output + (u.output || 0),
  }), { cost: 0, calls: 0, searches: 0, input: 0, output: 0 });
  const group = (list, keyFn) => {
    const m = new Map();
    list.forEach(u => { const k = keyFn(u); m.set(k, [...(m.get(k) || []), u]); });
    return [...m.entries()].map(([name, l]) => ({ name, ...sum(l) })).sort((a, b) => b.cost - a.cost);
  };
  const month = all.filter(u => u.createdAt >= monthStart);
  return {
    month: sum(month),
    prev: sum(all.filter(u => u.createdAt >= prevStart && u.createdAt < monthStart)),
    today: sum(all.filter(u => u.createdAt >= dayStart)),
    total: sum(all),
    since: all.length ? all[all.length - 1].createdAt : null,
    byFeature: group(month, u => u.feature || 'Otros'),
    byModel: group(month, u => modelName(u.model)),
  };
}

function usageCardHTML(s, budget) {
  const pct = budget ? Math.min(100, Math.round(s.month.cost / budget * 100)) : 0;
  const max = Math.max(...s.byFeature.map(f => f.cost), 0.000001);
  const monthName = new Date().toLocaleDateString('es-AR', { month: 'long' });
  return `
    <div class="card">
      <div class="card-head">${icon('tag', 20)}<h2>Consumo de la API</h2></div>
      <div class="usage-big"><strong>${usd(s.month.cost)}</strong><span>en ${monthName} · ${s.month.calls} consulta${s.month.calls === 1 ? '' : 's'}</span></div>
      ${budget ? `<div class="progress ${pct >= 100 ? 'over' : pct >= 80 ? 'near' : ''}"><div style="width:${pct}%"></div></div>
        <p class="muted small">${pct}% del presupuesto de ${usd(budget)} por mes</p>` : ''}
      <div class="kv"><span>Hoy</span><strong>${usd(s.today.cost)}</strong></div>
      <div class="kv"><span>Mes anterior</span><strong>${usd(s.prev.cost)}</strong></div>
      <div class="kv"><span>Tokens del mes</span><strong>${tokens(s.month.input)} entrada · ${tokens(s.month.output)} salida</strong></div>
      <div class="kv"><span>Búsquedas web del mes</span><strong>${s.month.searches} (${usd(s.month.searches * 0.01)})</strong></div>
      ${s.byFeature.length ? `
        <h3>En qué se gastó este mes</h3>
        <ul class="usage-list">${s.byFeature.map(f => `<li>
          <div class="ul-top"><span>${esc(f.name)} <span class="muted small">×${f.calls}</span></span><strong>${usd(f.cost)}</strong></div>
          <div class="ul-bar"><div style="width:${Math.max(2, f.cost / max * 100)}%"></div></div></li>`).join('')}</ul>
        <h3>Por modelo</h3>
        <ul class="usage-list">${s.byModel.map(m => `<li><div class="ul-top"><span>${esc(m.name)} <span class="muted small">×${m.calls} · ${tokens(m.input + m.output)} tokens</span></span><strong>${usd(m.cost)}</strong></div></li>`).join('')}</ul>`
        : '<p class="muted small">Todavía no hay consumo registrado este mes.</p>'}
      <label for="budget">Presupuesto mensual (US$, opcional)</label>
      <div class="price-edit">
        <input type="text" inputmode="decimal" id="budget" value="${budget || ''}" placeholder="Ej: 5">
        <button class="btn secondary" id="saveBudget">Guardar</button>
      </div>
      <p class="muted small">Si se pasa del 80%, te aviso en el neceser. Es un estimado con los precios públicos de cada modelo y cuenta solo lo usado desde este celular${s.since ? ` desde el ${fmtDate(s.since)}` : ''}. El gasto exacto y el límite real están en console.anthropic.com (Usage y Limits).</p>
      ${s.total.calls ? '<button class="link-btn" id="clearUsage">Borrar el registro</button>' : '<span id="clearUsage" hidden></span>'}
    </div>`;
}

// ================= AJUSTES =================
function profileFieldHTML(f, profile) {
  const val = profile[f.id];
  const help = `<details class="help"><summary>${icon('help', 16)} ¿Cómo saberlo?</summary><div class="help-body">${f.help}</div></details>`;
  if (f.type === 'text') {
    return `<div class="pfield"><div class="pfield-head"><label for="pf-${f.id}">${esc(f.label)}</label></div>
      <input type="text" id="pf-${f.id}" data-text="${f.id}" value="${esc(val || '')}" placeholder="${esc(f.placeholder || '')}">${help}</div>`;
  }
  const selected = f.type === 'multi' ? (val || []) : (val ? [val] : []);
  const options = [...f.options, ...selected.filter(v => !f.options.includes(v))];
  return `<div class="pfield"><div class="pfield-head"><span class="label">${esc(f.label)}</span>${f.type === 'multi' ? '<span class="hint">podés elegir varias</span>' : ''}</div>
    <div class="chips wrap" data-field="${f.id}" data-kind="${f.type}">
      ${options.map(o => `<button type="button" class="chip ${selected.includes(o) ? 'active' : ''}" data-value="${esc(o)}">${esc(o)}</button>`).join('')}
    </div>
    ${f.type === 'multi' ? `<input type="text" class="extra" data-text="${f.id}Extra" value="${esc(profile[f.id + 'Extra'] || '')}" placeholder="Otra cosa (opcional)">` : ''}
    ${help}</div>`;
}

async function viewSettings() {
  setHeader('Ajustes', { subtitle: 'Perfil, API y copia de seguridad' });
  const apiKey = await db.getKV('apiKey', '');
  const profile = normalizeProfile(await db.getKV('profile', {}));
  const lastBackup = await db.getKV('lastBackupAt');
  const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : false;
  const est = navigator.storage?.estimate ? await navigator.storage.estimate() : null;
  const { filled, total } = profileCompletion(profile);

  view.innerHTML = `
    <div class="card">
      <div class="card-head">${icon('face', 20)}<h2>Mi perfil</h2></div>
      <p class="muted">Con esto las rutinas, combinaciones y consejos se adaptan a vos. Tocá <strong>¿Cómo saberlo?</strong> si tenés dudas.</p>
      <div class="progress"><div style="width:${Math.round(filled / total * 100)}%"></div></div>
      <p class="muted small">${filled} de ${total} completos</p>
    </div>
    ${PROFILE_SECTIONS.map(s => `
      <div class="card">
        <div class="card-head">${icon(s.icon, 20)}<h2>${esc(s.title)}</h2></div>
        ${s.fields.map(f => profileFieldHTML(f, profile)).join('')}
      </div>`).join('')}
    <div class="sticky-actions"><button class="btn block" id="saveProfile">Guardar perfil</button></div>

    <div class="card">
      <div class="card-head">${icon('key', 20)}<h2>API de Claude</h2></div>
      <p class="muted">Se guarda solo en este celular. Usá una key dedicada con límite de gasto mensual.</p>
      <label for="key">API key</label>
      <input type="password" id="key" value="${esc(apiKey)}" placeholder="sk-ant-…" autocomplete="off">
      <div id="kstatus"></div>
      <div class="row" style="margin-top:12px">
        <button class="btn" id="saveKey">Guardar</button>
        <button class="btn secondary" id="testKey">Probar</button>
      </div>
      <h3 style="margin-top:18px">Ahorro</h3>
      <label class="check"><input type="checkbox" id="autoPhotos" ${await db.getKV('autoPhotos') ? 'checked' : ''}> Buscar la foto oficial sola al guardar un producto</label>
      <p class="muted small">Apagado gasta menos: la foto oficial se busca solo cuando tocás "Traer foto oficial" en la ficha o en el neceser. Las búsquedas web usan un modelo más económico que los consejos.</p>
    </div>

    ${usageCardHTML(await usageSummary(), await db.getKV('budgetUSD'))}

    <div class="card">
      <div class="card-head">${icon('save', 20)}<h2>Copia de seguridad</h2></div>
      <p class="muted">Todo se guarda en este celular. Bajá una copia de vez en cuando (incluye fotos) y guardala en Drive.</p>
      <p>Última copia: <strong>${lastBackup ? fmtDate(lastBackup) : 'nunca'}</strong></p>
      <label class="check"><input type="checkbox" id="incKey"> Incluir la API key en la copia</label>
      <div class="row" style="margin-top:12px">
        <button class="btn" id="exportBtn">${icon('save', 18)} Descargar</button>
        <button class="btn secondary" id="importBtn">${icon('upload', 18)} Restaurar</button>
      </div>
      <p class="muted small" style="margin-top:12px">
        Almacenamiento protegido: ${persisted ? 'sí ✅' : 'no ⚠️ (instalá la app en la pantalla de inicio)'}
        ${est ? ` · Usado: ${(est.usage / 1048576).toFixed(1)} MB` : ''}
      </p>
    </div>
    <p class="muted small" style="text-align:center">Pame Beauty · v2</p>
  `;

  view.querySelectorAll('[data-field]').forEach(group => {
    group.querySelectorAll('.chip').forEach(chip => chip.onclick = () => {
      if (group.dataset.kind === 'single') {
        const was = chip.classList.contains('active');
        group.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
        if (!was) chip.classList.add('active');
      } else chip.classList.toggle('active');
    });
  });
  $('#saveProfile').onclick = async () => {
    const p = {};
    view.querySelectorAll('[data-field]').forEach(group => {
      const vals = [...group.querySelectorAll('.chip.active')].map(c => c.dataset.value);
      p[group.dataset.field] = group.dataset.kind === 'single' ? (vals[0] || '') : vals;
    });
    view.querySelectorAll('[data-text]').forEach(inp => { p[inp.dataset.text] = inp.value.trim(); });
    await db.setKV('profile', p);
    toast('Perfil guardado ✨');
    const { filled: f2, total: t2 } = profileCompletion(p);
    view.querySelector('.progress div').style.width = Math.round(f2 / t2 * 100) + '%';
    view.querySelector('.progress + p').textContent = `${f2} de ${t2} completos`;
  };
  $('#saveBudget').onclick = async () => {
    const v = Number(String($('#budget').value).replace(',', '.')) || null;
    await db.setKV('budgetUSD', v);
    toast(v ? `Presupuesto: ${usd(v)} por mes` : 'Sin presupuesto');
    viewSettings();
  };
  $('#clearUsage').onclick = async () => {
    if (!confirm('¿Borrar el registro de consumo de este celular? No cambia nada en tu cuenta de la API.')) return;
    for (const u of await db.all('usage')) await db.del('usage', u.id);
    toast('Registro borrado');
    viewSettings();
  };
  $('#autoPhotos').onchange = async e => {
    await db.setKV('autoPhotos', e.target.checked);
    toast(e.target.checked ? 'Se va a buscar la foto oficial al guardar' : 'La foto oficial se busca solo cuando la pidas');
  };
  $('#saveKey').onclick = async () => { await db.setKV('apiKey', $('#key').value.trim()); toast('API key guardada'); };
  $('#testKey').onclick = async () => {
    await db.setKV('apiKey', $('#key').value.trim());
    const r = await runAI($('#kstatus'), 'Probando…', async () => (await loadAI()).testKey());
    if (r) $('#kstatus').innerHTML = '<p class="ok-text">✅ Funciona</p>';
  };
  $('#exportBtn').onclick = async () => {
    const btn = $('#exportBtn'); btn.disabled = true;
    try {
      const blob = await db.exportBackup({ includeApiKey: $('#incKey').checked });
      download(blob, `pame-beauty-${new Date().toISOString().slice(0, 10)}.json`);
      await db.setKV('lastBackupAt', Date.now());
      toast('Copia descargada');
      setTimeout(viewSettings, 800);
    } catch (e) { toast('Error: ' + e.message); }
    btn.disabled = false;
  };
  $('#importBtn').onclick = async () => {
    const f = await pickFile({ accept: 'application/json,.json' });
    if (!f) return;
    if (!confirm('Esto reemplaza los datos actuales por los de la copia. ¿Seguir?')) return;
    try {
      const at = await db.importBackup(f);
      toast('Copia restaurada (' + fmtDate(at) + ')');
      viewSettings();
    } catch (e) { toast('No se pudo restaurar: ' + e.message, 4000); }
  };
}

// ================= ROUTER =================
async function route() {
  releaseURLs();
  window.scrollTo(0, 0);
  const [path, query = ''] = location.hash.slice(1).split('?');
  const parts = path.split('/').filter(Boolean);
  const params = new URLSearchParams(query);
  const tab = { producto: 'inventario', comprar: 'inventario', agregar: pendingAnalysis?.advent ? 'adviento' : 'inventario', rutina: 'rutinas' }[parts[0]] || parts[0] || 'inventario';
  document.querySelectorAll('.tabbar a').forEach(a => a.classList.toggle('active', a.dataset.tab === tab));
  try {
    switch (parts[0]) {
      case 'agregar': return await viewAdd();
      case 'producto': return await viewProduct(parts[1]);
      case 'rutinas': return await viewRoutines();
      case 'rutina': return await viewRoutine(parts[1]);
      case 'consultas': return await viewConsults(params);
      case 'novedades': return await viewNews();
      case 'adviento': {
        if (!parts[1]) return await viewAdventHub();
        if (parts[1] === 'nuevo') return await adventSetup();
        if (parts[1] === 'dia') { // enlaces viejos, de cuando había un solo calendario
          const first = (await getCals())[0];
          return location.replace(first ? calLink(first, Number(parts[2])) : '#/adviento');
        }
        return parts[2] === 'dia' ? await viewAdventDay(parts[1], Number(parts[3])) : await viewAdvent(parts[1]);
      }
      case 'comprar': return parts[1] ? await viewBuyResult(parts[1]) : await viewBuy();
      case 'ajustes': return await viewSettings();
      default: return await viewInventory();
    }
  } catch (e) {
    console.error(e);
    view.innerHTML = `<div class="banner">${icon('alert', 18)}<span>Algo falló: ${esc(e.message)}</span></div>`;
  }
}

window.addEventListener('hashchange', route);
route();
db.persist();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(err => console.warn('SW', err));
}
