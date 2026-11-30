// Utilidades de interfaz.
export const $ = (sel, root = document) => root.querySelector(sel);

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Markdown mínimo y seguro (escapa todo antes de formatear).
export function md(text) {
  const inline = s => esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*(?!\s)(.+?)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
  const out = [];
  let list = null;
  let items = [];
  const flush = () => {
    if (list) { out.push(`<${list}>` + items.map(i => `<li>${i}</li>`).join('') + `</${list}>`); list = null; items = []; }
  };
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trimEnd();
    let m;
    if ((m = line.match(/^\s*[-*•]\s+(.*)/))) { if (list !== 'ul') { flush(); list = 'ul'; } items.push(inline(m[1])); continue; }
    if ((m = line.match(/^\s*\d+[.)]\s+(.*)/))) { if (list !== 'ol') { flush(); list = 'ol'; } items.push(inline(m[1])); continue; }
    flush();
    if (!line.trim()) continue;
    if ((m = line.match(/^#{1,3}\s+(.*)/))) { out.push(`<h3>${inline(m[1])}</h3>`); continue; }
    if ((m = line.match(/^#{4,6}\s+(.*)/))) { out.push(`<h4>${inline(m[1])}</h4>`); continue; }
    out.push(`<p>${inline(line)}</p>`);
  }
  flush();
  return `<div class="md">${out.join('')}</div>`;
}

let toastTimer;
export function toast(msg, ms = 2600) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

export const loading = msg => `<div class="loading"><div class="spinner"></div><span>${esc(msg)}</span></div>`;

// Reduce la foto a ~1280px en JPEG: menos peso para guardar y para enviar.
export async function compressImage(file, maxSide = 1280, quality = 0.82) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
  const src = bmp || await new Promise((res, rej) => {
    const img = new Image(); img.onload = () => res(img); img.onerror = rej; img.src = URL.createObjectURL(file);
  });
  const w = src.width, h = src.height;
  const scale = Math.min(1, maxSide / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
  canvas.getContext('2d').drawImage(src, 0, 0, canvas.width, canvas.height);
  return new Promise(res => canvas.toBlob(res, 'image/jpeg', quality));
}

// URLs de objeto para blobs, liberadas al cambiar de vista.
let urls = [];
export function blobURL(blob) {
  if (!blob) return '';
  const u = URL.createObjectURL(blob);
  urls.push(u);
  return u;
}
export function releaseURLs() { urls.forEach(u => URL.revokeObjectURL(u)); urls = []; }

export function download(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

export const fmtDate = ts => new Date(ts).toLocaleDateString('es-AR', { day: 'numeric', month: 'short', year: 'numeric' });

export function pickFile({ accept = 'image/*', capture } = {}) {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = accept; input.className = 'hidden-input';
    if (capture) input.capture = capture;
    input.onchange = () => { resolve(input.files[0] || null); input.remove(); };
    document.body.appendChild(input);
    input.click();
  });
}
