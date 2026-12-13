const ABSENT = Symbol('absent');
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (value, key) => value && Object.hasOwn(value, key) ? value[key] : ABSENT;

export function equal(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((value, i) => equal(value, b[i]));
  }
  if (!isObject(a) || !isObject(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => equal(a[key], own(b, key)));
}

export function validData(value) {
  return isObject(value) && isObject(value.settings) && isObject(value.entries)
    && Object.values(value.entries).every(isObject)
    && (value.driving === undefined || isObject(value.driving))
    && (value.preferences === undefined || isObject(value.preferences));
}

// Each day, including its work sites and photos, is one unit of editing.
export function mergeData(base, local, remote, choices = {}) {
  const conflicts = [];
  function merge(before, here, there, path) {
    if (equal(here, there) || equal(there, before)) return here;
    if (equal(here, before)) return there;
    const branch = path.length === 0 || (path.length === 1
      && ['entries', 'settings', 'driving', 'preferences'].includes(path[0]));
    if (branch && isObject(here) && isObject(there)) {
      const oldest = isObject(before) ? before : {};
      const keys = new Set([...Object.keys(oldest), ...Object.keys(here), ...Object.keys(there)]);
      return Object.fromEntries([...keys].flatMap(key => {
        const value = merge(own(oldest, key), own(here, key), own(there, key), [...path, key]);
        return value === ABSENT ? [] : [[key, value]];
      }));
    }
    const key = JSON.stringify(path);
    if (choices[key] === 'remote') return there;
    if (choices[key] === 'local') return here;
    conflicts.push({ key, path });
    return here;
  }
  return { data: merge(base, local, remote, []), conflicts };
}

let database;
function openDatabase() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('heure-travaillee-comptes', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('work');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database;
}

export async function readCache(key) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction('work').objectStore('work').get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// The mutation and the legacy owner claim share one IndexedDB transaction.
export async function editCache(userId, edit) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('work', 'readwrite');
    const store = transaction.objectStore('work');
    const key = 'account:' + userId;
    const account = store.get(key);
    const claim = store.get('legacy-owner');
    let result, failure;
    claim.onsuccess = () => {
      try {
        result = edit(account.result, claim.result, {
          claim: () => store.put(userId, 'legacy-owner'),
          archive: (data, reason) => store.add({ data, reason, date: new Date().toISOString() },
            'archive:' + userId + ':' + crypto.randomUUID())
        });
        if (result !== undefined) store.put(result, key);
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    };
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(failure || transaction.error || Error('Stockage local indisponible'));
  });
}

export async function localArchives(userId) {
  const db = await openDatabase();
  const prefix = 'archive:' + userId + ':';
  return new Promise((resolve, reject) => {
    const request = db.transaction('work').objectStore('work')
      .getAll(IDBKeyRange.bound(prefix, prefix + '\uffff'));
    request.onsuccess = () => resolve(request.result.sort((a, b) => b.date.localeCompare(a.date)));
    request.onerror = () => reject(request.error);
  });
}
