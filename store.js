/* SYNAPSE — local library in IndexedDB, mirrored in memory for instant reads. */
const Store = (() => {
  const DB = 'synapse', VER = 1, STORES = ['papers', 'notes', 'concepts', 'meta'];
  const mem = { papers: new Map(), notes: new Map(), concepts: new Map(), meta: new Map() };
  const listeners = new Set();
  let db = null, timer = null, ok = false;

  function open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open(DB, VER);
      r.onupgradeneeded = () => STORES.forEach((s) => { if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: 'id' }); });
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  function getAll(s) {
    if (!db) return Promise.resolve([]);
    return new Promise((res) => {
      const q = db.transaction(s).objectStore(s).getAll();
      q.onsuccess = () => res(q.result || []);
      q.onerror = () => res([]);
    });
  }
  async function init() {
    try { db = await open(); ok = true; } catch (e) { db = null; ok = false; }
    for (const s of STORES) (await getAll(s)).forEach((o) => mem[s].set(o.id, o));
    return ok;
  }
  function tx(s, fn) {
    if (!db) return;
    try { fn(db.transaction(s, 'readwrite').objectStore(s)); } catch (e) { console.warn('store', e); }
  }
  function emit(s) {
    if (s === 'meta') return;
    clearTimeout(timer);
    timer = setTimeout(() => listeners.forEach((f) => f(s)), 30);
  }
  function put(s, o) { mem[s].set(o.id, o); tx(s, (st) => st.put(o)); emit(s); return o; }
  function putMany(s, arr) { if (!arr.length) return; arr.forEach((o) => mem[s].set(o.id, o)); tx(s, (st) => arr.forEach((o) => st.put(o))); emit(s); }
  function del(s, id) { mem[s].delete(id); tx(s, (st) => st.delete(id)); emit(s); }
  function clear(s) { mem[s].clear(); tx(s, (st) => st.clear()); emit(s); }
  const get = (s, id) => mem[s].get(id);
  const all = (s) => [...mem[s].values()];
  function meta(k, v) {
    if (v === undefined) return mem.meta.get(k)?.v;
    put('meta', { id: k, v });
    return v;
  }
  function backup() {
    return { app: 'SYNAPSE', version: 1, exported: new Date().toISOString(), papers: all('papers'), notes: all('notes'), concepts: all('concepts') };
  }
  function restore(obj) {
    let n = 0;
    ['papers', 'notes', 'concepts'].forEach((s) => {
      const arr = Array.isArray(obj[s]) ? obj[s].filter((o) => o && o.id) : [];
      putMany(s, arr);
      n += arr.length;
    });
    return n;
  }
  return { init, put, putMany, del, clear, get, all, meta, backup, restore, on: (f) => listeners.add(f), get ok() { return ok; } };
})();
