// edits survive a reload: one IndexedDB record per seed.
// stored as { key: [Uint16Array of block indices, Uint8Array of block ids] } per chunk.

const open = () => new Promise((res, rej) => {
  const req = indexedDB.open('tessel', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('worlds');
  req.onsuccess = () => res(req.result);
  req.onerror = () => rej(req.error);
});

export async function loadEdits(seed) {
  try {
    const db = await open();
    const rec = await new Promise((res, rej) => {
      const r = db.transaction('worlds').objectStore('worlds').get(seed);
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    const edits = new Map();
    for (const [key, [idx, ids]] of Object.entries(rec || {})) edits.set(key, new Map(Array.from(idx, (i, k) => [i, ids[k]])));
    return edits;
  } catch { return new Map(); } // private browsing etc. just means nothing persists
}

let timer = 0;
export function saveEditsSoon(seed, edits) {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    const rec = {};
    for (const [key, m] of edits) rec[key] = [Uint16Array.from(m.keys()), Uint8Array.from(m.values())];
    try {
      const db = await open();
      db.transaction('worlds', 'readwrite').objectStore('worlds').put(rec, seed);
    } catch { /* see above */ }
  }, 800);
}

export async function forget(seed) {
  try { const db = await open(); db.transaction('worlds', 'readwrite').objectStore('worlds').delete(seed); } catch { /* nothing to forget */ }
}
