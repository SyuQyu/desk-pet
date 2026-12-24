/**
 * Reading a Mixamo file and fitting it to the character takes most of the loading time, and gives the same result
 * every time. The result is kept in this app's own storage, under what it was made from: the file's contents and the
 * character's build. A changed file or another character is simply worked out again.
 */
const VERSION = 1; // raise it when mixamo-vrm.js makes clips differently
const KEEP = 160;
let db = null;
const wait = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
function open() {
  return db ||= new Promise((res, rej) => {
    const r = indexedDB.open('clips', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('clips');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
const store = async (mode) => (await open()).transaction('clips', mode).objectStore('clips');

/** What `make()` gives for these bytes and this build ({ duration, tracks }), from storage when it is there. */
export async function cached(bytes, build, make) {
  let key = null;
  try {
    const sum = new Uint8Array(await crypto.subtle.digest('SHA-1', bytes));
    key = `${VERSION}|${build}|${Array.from(sum, (b) => b.toString(16).padStart(2, '0')).join('')}`;
    const hit = await wait((await store('readonly')).get(key));
    if (hit) return hit;
  } catch (e) { console.warn('[clips] no storage:', e?.message || e); }
  const made = await make();
  if (key) {
    try {
      const s = await store('readwrite');
      if (await wait(s.count()) >= KEEP) s.clear(); // left over from other models and files
      s.put(made, key);
    } catch (e) { console.warn('[clips] not kept:', e?.message || e); }
  }
  return made;
}
