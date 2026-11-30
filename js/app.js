import * as db from './db.js';
import { ROUTINE_TYPES } from './routine-types.js';

// El módulo de IA (y el SDK) se carga recién cuando se usa, así la app abre aunque falle.
const loadAI = () => import('./ai.js').catch(() => { throw new Error('No se pudo cargar el módulo de IA. Revisá la conexión y recargá la app.'); });
import { $, esc, md, toast, loading, compressImage, blobURL, releaseURLs, download, fmtDate, pickFile } from './ui.js';

const view = $('#view');
const titleEl = $('#title');
const backBtn = $('#backBtn');
backBtn.onclick = () => history.back();

const CATEGORIES = [
  ['todos', 'Todos'], ['maquillaje', 'Maquillaje'], ['piel', 'Piel'], ['pelo', 'Pelo'],
  ['cuerpo', 'Cuerpo'], ['uñas', 'Uñas'], ['perfume', 'Perfume'], ['herramienta', 'Herramientas'], ['otro', 'Otros'],
];
const CAT_EMOJI = { maquillaje: '💄', piel: '🧴', pelo: '💇‍♀️', cuerpo: '🛁', 'uñas': '💅', perfume: '🌸', herramienta: '🖌️', otro: '✨' };
const STATUSES = ['nuevo', 'en uso', 'por terminarse', 'terminado'];

let ui = { category: 'todos', search: '' };
let pendingAnalysis = null; // { photo, result }

const ctx = async () => ({ profile: await db.getKV('profile'), products: (await db.all('products')).filter(p => p.status !== 'terminado') });

function setHeader(title, back = false) {
  titleEl.textContent = title;
  backBtn.hidden = !back;
  document.title = title === 'Pame Beauty' ? title : `${title} · Pame Beauty`;
}

function expiry(p) {
  const months = p.info?.vence_abierto_meses;
  if (!p.openedAt || !months) return null;
  const d = new Date(p.openedAt); d.setMonth(d.getMonth() + months);
  const days = Math.round((d - Date.now()) / 864e5);
  return { date: d, days };
}
function expiryBadge(p) {
  const e = expiry(p);
  if (!e) return '';
  if (e.days < 0) return '<span class="badge danger">Vencido</span>';
  if (e.days < 45) return '<span class="badge warn">Vence pronto</span>';
  return '';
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
  catch (e) { el.innerHTML = `<div class="banner">⚠️ ${esc(e.message)}</div>`; return null; }
}

// ================= INVENTARIO =================
async function viewInventory() {
  setHeader('Inventario');
  const products = await db.all('products');
  const lastBackup = await db.getKV('lastBackupAt');
  const needsBackup = products.length >= 3 && (!lastBackup || Date.now() - lastBackup > 30 * 864e5);
  const q = ui.search.toLowerCase();
  const list = products.filter(p =>
    (ui.category === 'todos' || p.category === ui.category) &&
    (!q || `${p.name} ${p.brand} ${p.subcategory}`.toLowerCase().includes(q)));
  const used = new Set(products.map(p => p.category));

  view.innerHTML = `
    ${needsBackup ? `<div class="banner">💾 Hace un tiempo que no hacés copia de seguridad. <a href="#/ajustes">Hacerla ahora</a></div>` : ''}
    <div class="row" style="margin-bottom:12px">
      <button class="btn" id="camBtn">📷 Sacar foto</button>
      <button class="btn secondary" id="galBtn">🖼️ Galería</button>
    </div>
    <input type="text" id="search" placeholder="Buscar producto o marca…" value="${esc(ui.search)}">
    <div class="chips" style="margin-top:10px">
      ${CATEGORIES.filter(([id]) => id === 'todos' || used.has(id)).map(([id, l]) =>
        `<button class="chip ${ui.category === id ? 'active' : ''}" data-cat="${id}">${l}</button>`).join('')}
    </div>
    ${products.length === 0 ? `
      <div class="empty"><div class="big">🧴</div><p>Todavía no hay productos.<br>Sacale una foto a uno (o a varios juntos) y la app los reconoce.</p></div>` :
      list.length === 0 ? '<p class="empty">No hay productos con ese filtro.</p>' : `
      <div class="grid">${list.map(p => `
        <a class="product" href="#/producto/${p.id}">
          ${p.photo ? `<img src="${blobURL(p.photo)}" alt="" loading="lazy">` : `<div class="noimg">${CAT_EMOJI[p.category] || '✨'}</div>`}
          <div class="info">
            <div class="name">${esc(p.name)}</div>
            <div class="brand">${esc(p.brand || '')}${p.shade ? ' · ' + esc(p.shade) : ''}</div>
            ${p.status === 'por terminarse' ? '<span class="badge warn">Por terminarse</span> ' : ''}
            ${p.status === 'terminado' ? '<span class="badge">Terminado</span> ' : ''}
            ${expiryBadge(p)}
          </div>
        </a>`).join('')}
      </div>`}
    ${products.length >= 2 ? `
      <div class="card" style="margin-top:16px">
        <h2>🔎 Diagnóstico del inventario</h2>
        <p class="muted">Qué tenés cubierto, qué sobra, qué falta y qué no combinar.</p>
        <div id="review">${(await db.getKV('review'))?.text ? md((await db.getKV('review')).text) : ''}</div>
        <button class="btn secondary block" id="reviewBtn">Analizar inventario</button>
      </div>` : ''}
  `;

  $('#camBtn').onclick = () => addFromPhoto('environment');
  $('#galBtn').onclick = () => addFromPhoto();
  const search = $('#search');
  search.oninput = () => { ui.search = search.value; viewInventory().then(() => { const s = $('#search'); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }); };
  view.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => { ui.category = b.dataset.cat; viewInventory(); });
  const reviewBtn = $('#reviewBtn');
  if (reviewBtn) reviewBtn.onclick = async () => {
    if (!await guardKey()) return;
    reviewBtn.disabled = true;
    const box = $('#review');
    const text = await runAI(box, 'Revisando tu inventario…', async () => (await loadAI()).inventoryReview(await ctx()));
    if (text) { await db.setKV('review', { text, at: Date.now() }); box.innerHTML = md(text); }
    reviewBtn.disabled = false;
  };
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
  setHeader('Nuevos productos', true);
  if (!pendingAnalysis) { location.hash = '#/inventario'; return; }
  const { photo } = pendingAnalysis;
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
      return `
      <div class="card candidate">
        <input type="checkbox" id="ok${i}" ${dup ? '' : 'checked'} aria-label="Guardar este producto">
        <div style="flex:1">
          <label for="n${i}">Producto</label><input type="text" id="n${i}" value="${esc(p.nombre)}">
          <label for="b${i}">Marca</label><input type="text" id="b${i}" value="${esc(p.marca)}">
          <label for="s${i}">Tono / variante</label><input type="text" id="s${i}" value="${esc(p.tono_o_variante)}">
          <p class="muted">${esc(p.subcategoria)} · ${esc(p.categoria)} · confianza ${esc(p.confianza)}</p>
          ${dup ? `<p class="badge warn">Parece que ya lo tenés: ${esc(dup.name)}</p>` : ''}
          <p>${esc(p.para_que_sirve)}</p>
        </div>
      </div>`;
    }).join('')}
    <div class="fab-row"><button class="btn" id="saveBtn">Guardar seleccionados</button></div>
  `;
  $('#saveBtn').onclick = async () => {
    let n = 0;
    for (const [i, p] of productos.entries()) {
      if (!$(`#ok${i}`).checked) continue;
      await db.put('products', {
        id: db.uid(), createdAt: Date.now() + i,
        name: $(`#n${i}`).value.trim() || p.nombre,
        brand: $(`#b${i}`).value.trim(),
        shade: $(`#s${i}`).value.trim(),
        category: p.categoria, subcategory: p.subcategoria,
        status: 'en uso', openedAt: null, notes: '',
        photo, info: p, combos: null,
      });
      n++;
    }
    pendingAnalysis = null;
    toast(n ? `Guardado${n > 1 ? 's' : ''} ${n} producto${n > 1 ? 's' : ''} ✨` : 'No se guardó nada');
    location.replace('#/inventario');
  };
}

async function viewProduct(id) {
  const p = await db.get('products', id);
  if (!p) { location.hash = '#/inventario'; return; }
  setHeader(p.name, true);
  const i = p.info || {};
  const e = expiry(p);
  view.innerHTML = `
    ${p.photo ? `<img class="hero-img" src="${blobURL(p.photo)}" alt="">` : ''}
    <div class="card" style="margin-top:12px">
      <h2>${esc(p.name)}</h2>
      <p class="muted">${esc(p.brand)}${p.shade ? ' · ' + esc(p.shade) : ''} · ${esc(p.subcategory || p.category)}</p>
      ${i.para_que_sirve ? `<h3>Para qué sirve</h3><p>${esc(i.para_que_sirve)}</p>` : ''}
      ${i.como_se_usa ? `<h3>Cómo se usa</h3>${md(i.como_se_usa)}` : ''}
      ${i.ideal_para ? `<h3>Ideal para</h3><p>${esc(i.ideal_para)}</p>` : ''}
      ${i.momento ? `<p><strong>Momento:</strong> ${esc(i.momento)}</p>` : ''}
      ${i.ingredientes_clave?.length ? `<p><strong>Ingredientes clave:</strong> ${i.ingredientes_clave.map(esc).join(', ')}</p>` : ''}
      ${i.precauciones ? `<p><strong>⚠️ Precauciones:</strong> ${esc(i.precauciones)}</p>` : ''}
    </div>

    <div class="card">
      <h2>🤝 Cómo se combina con lo que tenés</h2>
      <div id="combos">${p.combos ? md(p.combos.text) + `<p class="muted">Analizado el ${fmtDate(p.combos.at)}</p>` : ''}</div>
      <button class="btn secondary block" id="comboBtn">${p.combos ? 'Volver a analizar' : 'Analizar combinaciones'}</button>
    </div>

    <div class="card">
      <h2>Estado</h2>
      <label for="status">¿Cómo está?</label>
      <select id="status">${STATUSES.map(s => `<option ${p.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
      <label for="opened">Abierto el</label>
      <input type="date" id="opened" value="${p.openedAt ? new Date(p.openedAt).toISOString().slice(0, 10) : ''}">
      ${e ? `<p class="muted">Conviene usarlo hasta el ${fmtDate(e.date)} (${i.vence_abierto_meses} meses abierto). ${expiryBadge(p)}</p>` :
        i.vence_abierto_meses ? `<p class="muted">Dura ~${i.vence_abierto_meses} meses una vez abierto. Cargá la fecha para avisarte.</p>` : ''}
      <label for="notes">Notas</label>
      <textarea id="notes" placeholder="Ej: me queda bien con…, lo compré en…">${esc(p.notes)}</textarea>
      <div class="row" style="margin-top:12px">
        <button class="btn" id="saveP">Guardar</button>
        <button class="btn danger" id="delP">Eliminar</button>
      </div>
    </div>
  `;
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
  setHeader('Rutinas');
  const routines = await db.all('routines');
  const products = await db.all('products');
  view.innerHTML = `
    <div class="card">
      <h2>✨ Armar una rutina</h2>
      ${products.length === 0 ? '<p class="muted">Primero cargá productos en el inventario.</p>' : ''}
      <label for="rtype">Tipo</label>
      <select id="rtype">${ROUTINE_TYPES.map(t => `<option value="${t.id}">${t.label}</option>`).join('')}</select>
      <label for="rnote">Algo en particular (opcional)</label>
      <input type="text" id="rnote" placeholder="Ej: casamiento de día, piel con brotes, poco tiempo…">
      <div id="rstatus"></div>
      <button class="btn block" id="rgo" style="margin-top:12px" ${products.length ? '' : 'disabled'}>Armar rutina</button>
    </div>
    <h2>Mis rutinas</h2>
    ${routines.length ? routines.map(r => `
      <a class="card" href="#/rutina/${r.id}" style="display:block;text-decoration:none;color:inherit">
        <strong>${esc(r.title)}</strong>
        <div class="muted">${esc(r.typeLabel)} · ${r.minutes ? r.minutes + ' min · ' : ''}${r.steps.length} pasos · ${fmtDate(r.createdAt)}</div>
      </a>`).join('') : '<p class="muted">Todavía no armaste ninguna.</p>'}
  `;
  $('#rgo').onclick = async () => {
    if (!await guardKey()) return;
    const btn = $('#rgo'); btn.disabled = true;
    const type = $('#rtype').value, note = $('#rnote').value.trim();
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
  setHeader(r.title, true);
  const products = Object.fromEntries((await db.all('products')).map(p => [p.id, p]));
  view.innerHTML = `
    <div class="card">
      <h2>${esc(r.title)}</h2>
      <p class="muted">${esc(r.typeLabel)}${r.minutes ? ' · ~' + r.minutes + ' min' : ''}${r.note ? ' · ' + esc(r.note) : ''}</p>
      <ol class="steps">${r.steps.map(s => {
        const p = products[s.producto_id];
        return `<li>
          <strong>${p ? `<a href="#/producto/${p.id}" style="color:inherit">${esc(s.producto)}</a>` : esc(s.producto)}</strong>
          <div>${esc(s.instruccion)}</div>
          ${s.tip ? `<div class="muted">💡 ${esc(s.tip)}</div>` : ''}
        </li>`;
      }).join('')}</ol>
    </div>
    ${r.tips?.length ? `<div class="card"><h3>Consejos</h3><ul>${r.tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul></div>` : ''}
    ${r.missing?.length ? `<div class="card"><h3>Le sumaría</h3><ul>${r.missing.map(t => `<li>${esc(t)}</li>`).join('')}</ul></div>` : ''}
    <div class="row">
      <a class="btn" href="#/consultas?rutina=${r.id}">💬 Pedir feedback</a>
      <button class="btn danger" id="delR">Eliminar</button>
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
  setHeader('Consultas');
  const consults = await db.all('consults');
  const routines = await db.all('routines');
  const preRoutine = params.get('rutina') || '';
  let photo = null;
  view.innerHTML = `
    <div class="card">
      <h2>💬 Pedir consejo o feedback</h2>
      <p class="muted">Mandá una foto de cómo te quedó el make, tu piel o tu pelo, o preguntá lo que quieras.</p>
      <label for="ctext">Tu consulta</label>
      <textarea id="ctext" placeholder="Ej: ¿cómo me quedó el delineado? ¿Qué uso para el frizz?"></textarea>
      <label for="croutine">Sobre una rutina (opcional)</label>
      <select id="croutine"><option value="">Ninguna</option>${routines.map(r => `<option value="${r.id}" ${r.id === preRoutine ? 'selected' : ''}>${esc(r.title)}</option>`).join('')}</select>
      <div class="row" style="margin-top:10px">
        <button class="btn secondary" id="cphoto">📷 Agregar foto</button>
        <span id="cphotoPrev"></span>
      </div>
      <div id="cstatus"></div>
      <button class="btn block" id="cgo" style="margin-top:12px">Enviar</button>
    </div>
    <h2>Historial</h2>
    <div class="thread">${consults.length ? consults.map(c => `
      <div class="card">
        <div class="q"><strong>Vos:</strong> ${esc(c.text)}${c.photo ? `<img src="${blobURL(c.photo)}" alt="">` : ''}</div>
        ${md(c.answer)}
        <div class="row"><span class="muted">${fmtDate(c.createdAt)}</span><span class="spacer"></span>
          <button class="btn ghost" data-del="${c.id}" style="padding:4px 12px;font-size:.85rem">Borrar</button></div>
      </div>`).join('') : '<p class="muted">Sin consultas todavía.</p>'}
    </div>
  `;
  $('#cphoto').onclick = async () => {
    const f = await pickFile({});
    if (!f) return;
    photo = await compressImage(f);
    $('#cphotoPrev').innerHTML = `<img src="${blobURL(photo)}" alt="" style="height:44px;border-radius:8px">`;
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
  setHeader('Novedades');
  const news = await db.all('news');
  view.innerHTML = `
    <div class="card">
      <h2>🆕 Novedades de tus marcas</h2>
      <p class="muted">Busca en internet lanzamientos recientes de las marcas que usás y te explica cómo se usan y si encajan con lo tuyo.</p>
      <label for="nfocus">Foco (opcional)</label>
      <input type="text" id="nfocus" placeholder="Ej: protectores solares, rubores, tratamientos para rulos…">
      <div id="nstatus"></div>
      <button class="btn block" id="ngo" style="margin-top:12px">Buscar novedades</button>
    </div>
    ${news.map(n => `
      <div class="card">
        <div class="row"><strong>${n.focus ? esc(n.focus) : 'General'}</strong><span class="spacer"></span><span class="muted">${fmtDate(n.createdAt)}</span></div>
        ${md(n.text)}
        <button class="btn ghost" data-del="${n.id}" style="padding:4px 12px;font-size:.85rem">Borrar</button>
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

// ================= AJUSTES =================
async function viewSettings() {
  setHeader('Ajustes');
  const apiKey = await db.getKV('apiKey', '');
  const profile = await db.getKV('profile', {});
  const lastBackup = await db.getKV('lastBackupAt');
  const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : false;
  const est = navigator.storage?.estimate ? await navigator.storage.estimate() : null;
  const field = (id, label, ph) => `<label for="${id}">${label}</label><input type="text" id="${id}" value="${esc(profile[id] || '')}" placeholder="${ph}">`;
  view.innerHTML = `
    <div class="card">
      <h2>🔑 API de Claude</h2>
      <p class="muted">Se guarda solo en este celular. Usá una key dedicada con límite de gasto mensual.</p>
      <label for="key">API key</label>
      <input type="password" id="key" value="${esc(apiKey)}" placeholder="sk-ant-…" autocomplete="off">
      <div id="kstatus"></div>
      <div class="row" style="margin-top:10px">
        <button class="btn" id="saveKey">Guardar</button>
        <button class="btn secondary" id="testKey">Probar</button>
      </div>
    </div>

    <div class="card">
      <h2>👤 Mi perfil</h2>
      <p class="muted">Con esto las rutinas y consejos se adaptan a vos.</p>
      ${field('skinType', 'Tipo de piel', 'Ej: mixta, zona T grasa')}
      ${field('skinTone', 'Tono y subtono', 'Ej: clara, subtono cálido')}
      ${field('skinConcerns', 'Preocupaciones de piel', 'Ej: manchas, poros, sensibilidad')}
      ${field('hairType', 'Tipo de pelo', 'Ej: ondulado 2B, teñido, fino')}
      ${field('hairConcerns', 'Preocupaciones de pelo', 'Ej: frizz, puntas secas')}
      ${field('style', 'Estilo y preferencias', 'Ej: make natural de día, me gustan los labiales nude')}
      ${field('avoid', 'Alergias o cosas a evitar', 'Ej: perfume en la cara, retinol')}
      <button class="btn block" id="saveProfile" style="margin-top:12px">Guardar perfil</button>
    </div>

    <div class="card">
      <h2>💾 Copia de seguridad</h2>
      <p class="muted">Todo se guarda en este celular. Bajá una copia de vez en cuando (incluye fotos) y guardala en Drive o mandatela.</p>
      <p>Última copia: <strong>${lastBackup ? fmtDate(lastBackup) : 'nunca'}</strong></p>
      <label class="row" style="font-weight:400"><input type="checkbox" id="incKey"> Incluir la API key en la copia</label>
      <div class="row" style="margin-top:10px">
        <button class="btn" id="exportBtn">Descargar copia</button>
        <button class="btn secondary" id="importBtn">Restaurar copia</button>
      </div>
      <p class="muted" style="margin-top:10px">
        Almacenamiento protegido: ${persisted ? '✅ sí' : '⚠️ no (instalá la app en la pantalla de inicio)'}
        ${est ? ` · Usado: ${(est.usage / 1048576).toFixed(1)} MB` : ''}
      </p>
    </div>
    <p class="muted" style="text-align:center">Pame Beauty · v1</p>
  `;
  $('#saveKey').onclick = async () => { await db.setKV('apiKey', $('#key').value.trim()); toast('API key guardada'); };
  $('#testKey').onclick = async () => {
    await db.setKV('apiKey', $('#key').value.trim());
    const r = await runAI($('#kstatus'), 'Probando…', async () => (await loadAI()).testKey());
    if (r) $('#kstatus').innerHTML = '<p style="color:var(--ok)">✅ Funciona</p>';
  };
  $('#saveProfile').onclick = async () => {
    const p = {};
    for (const k of ['skinType', 'skinTone', 'skinConcerns', 'hairType', 'hairConcerns', 'style', 'avoid']) p[k] = $('#' + k).value.trim();
    await db.setKV('profile', p);
    toast('Perfil guardado');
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
  const tab = { producto: 'inventario', agregar: 'inventario', rutina: 'rutinas' }[parts[0]] || parts[0] || 'inventario';
  document.querySelectorAll('.tabbar a').forEach(a => a.classList.toggle('active', a.dataset.tab === tab));
  try {
    switch (parts[0]) {
      case 'agregar': return await viewAdd();
      case 'producto': return await viewProduct(parts[1]);
      case 'rutinas': return await viewRoutines();
      case 'rutina': return await viewRoutine(parts[1]);
      case 'consultas': return await viewConsults(params);
      case 'novedades': return await viewNews();
      case 'ajustes': return await viewSettings();
      default: return await viewInventory();
    }
  } catch (e) {
    console.error(e);
    view.innerHTML = `<div class="banner">Algo falló: ${esc(e.message)}</div>`;
  }
}

window.addEventListener('hashchange', route);
route();
db.persist();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(err => console.warn('SW', err));
}
