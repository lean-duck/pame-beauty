// Almacenamiento local en IndexedDB. Todo vive en el celular.
const DB_NAME = 'pame-beauty';
const DB_VERSION = 2;
// usage: registro de consumo de la API · checks: análisis de "¿Me lo compro?"
export const STORES = ['products', 'routines', 'consults', 'news', 'usage', 'checks', 'kv'];

let dbPromise;
function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const s of STORES) {
          if (!db.objectStoreNames.contains(s)) {
            db.createObjectStore(s, s === 'kv' ? undefined : { keyPath: 'id' });
          }
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    Promise.resolve(fn(s)).then(r => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

const wrap = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export async function all(store) {
  const items = await tx(store, 'readonly', s => wrap(s.getAll()));
  return items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}
export const get = (store, id) => tx(store, 'readonly', s => wrap(s.get(id)));
export const put = (store, item) => tx(store, 'readwrite', s => wrap(s.put(item)));
export const del = (store, id) => tx(store, 'readwrite', s => wrap(s.delete(id)));

export const getKV = (key, fallback = null) =>
  tx('kv', 'readonly', s => wrap(s.get(key))).then(v => (v === undefined ? fallback : v));
export const setKV = (key, value) => tx('kv', 'readwrite', s => wrap(s.put(value, key)));

// Pide al navegador que no borre los datos si falta espacio.
export async function persist() {
  if (navigator.storage?.persist) {
    try { return await navigator.storage.persist(); } catch { return false; }
  }
  return false;
}

// ---------- Copia de seguridad ----------
const blobToDataURL = blob => new Promise((res, rej) => {
  const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob);
});
const dataURLToBlob = async url => (await fetch(url)).blob();

async function encode(value) {
  if (value instanceof Blob) return { __blob: await blobToDataURL(value) };
  if (Array.isArray(value)) return Promise.all(value.map(encode));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = await encode(v);
    return out;
  }
  return value;
}
async function decode(value) {
  if (value && typeof value === 'object' && '__blob' in value) return dataURLToBlob(value.__blob);
  if (Array.isArray(value)) return Promise.all(value.map(decode));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = await decode(v);
    return out;
  }
  return value;
}

export async function exportBackup({ includeApiKey = false } = {}) {
  const data = { app: 'pame-beauty', version: 1, exportedAt: new Date().toISOString(), stores: {} };
  for (const s of STORES.filter(s => s !== 'kv')) data.stores[s] = await encode(await all(s));
  const kv = {};
  for (const key of ['profile', 'lastBackupAt', 'adventCal', 'adventCals', 'review', 'autoPhotos', 'budgetUSD']) kv[key] = await getKV(key);
  if (includeApiKey) kv.apiKey = await getKV('apiKey');
  data.stores.kv = kv;
  return new Blob([JSON.stringify(data)], { type: 'application/json' });
}

export async function importBackup(file, { replace = true } = {}) {
  const data = JSON.parse(await file.text());
  if (data.app !== 'pame-beauty') throw new Error('El archivo no es una copia de Pame Beauty.');
  const db = await open();
  for (const s of STORES.filter(s => s !== 'kv')) {
    const items = await decode(data.stores[s] || []);
    await new Promise((resolve, reject) => {
      const t = db.transaction(s, 'readwrite');
      const store = t.objectStore(s);
      if (replace) store.clear();
      for (const it of items) store.put(it);
      t.oncomplete = resolve; t.onerror = () => reject(t.error);
    });
  }
  for (const [k, v] of Object.entries(data.stores.kv || {})) {
    if (v !== null && v !== undefined) await setKV(k, v);
  }
  return data.exportedAt;
}
