const DB_NAME = 'scrobbleviz';
const DB_VERSION = 1;
const STORE_NAME = 'tracks';
const META_STORE = 'metadata';

let db = null;

const openDB = () => {
  if (db) return Promise.resolve(db);

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      db = request.result;
      resolve(db);
    };

    request.onupgradeneeded = (event) => {
      const database = event.target.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        const store = database.createObjectStore(STORE_NAME, { keyPath: 'key' });
        store.createIndex('username', 'username', { unique: false });
        store.createIndex('date', 'date', { unique: false });
      }
      if (!database.objectStoreNames.contains(META_STORE)) {
        database.createObjectStore(META_STORE, { keyPath: 'username' });
      }
    };
  });
};

const compoundKey = (username, date) => `${username}:${date}`;

const set = async (username, tracks) => {
  const database = await openDB();

  return new Promise((resolve, reject) => {
    const tx = database.transaction([STORE_NAME, META_STORE], 'readwrite');
    const trackStore = tx.objectStore(STORE_NAME);
    const metaStore = tx.objectStore(META_STORE);

    const existingMeta = metaStore.get(username);
    existingMeta.onsuccess = () => {
      const meta = existingMeta.result || { username, tracks: 0, oldestDate: null, newestDate: null };
      meta.tracks = (meta.tracks || 0) + tracks.length;
      if (tracks.length > 0) {
        const dates = tracks.map(t => t.date);
        meta.newestDate = Math.max(...dates);
        meta.oldestDate = Math.min(...dates);
      }
      meta.lastFetchDate = Date.now();
      metaStore.put(meta);
    };

    tracks.forEach((track) => {
      trackStore.put({ ...track, key: compoundKey(username, track.date), username });
    });

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
};

const getAll = async (username) => {
  const database = await openDB();

  return new Promise((resolve, reject) => {
    const tx = database.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const index = store.index('username');
    const request = index.getAll(IDBKeyRange.only(username));

    request.onsuccess = () => {
      const tracks = request.result.sort((a, b) => b.date - a.date);
      resolve(tracks);
    };
    request.onerror = () => reject(request.error);
  });
};

const getMeta = async (username) => {
  const database = await openDB();

  return new Promise((resolve, reject) => {
    const tx = database.transaction(META_STORE, 'readonly');
    const store = tx.objectStore(META_STORE);
    const request = store.get(username);

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
};

const clearUser = async (username) => {
  const database = await openDB();

  return new Promise((resolve, reject) => {
    const tx = database.transaction([STORE_NAME, META_STORE], 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const metaStore = tx.objectStore(META_STORE);
    const index = store.index('username');
    const request = index.openCursor(IDBKeyRange.only(username));

    request.onsuccess = (event) => {
      const cursor = event.target.result;
      if (cursor) {
        cursor.delete();
        cursor.continue();
      }
    };

    tx.oncomplete = () => {
      metaStore.delete(username);
      resolve();
    };
    tx.onerror = () => reject(tx.error);
  });
};

const migrateFromLocalStorage = async (username, localTracks) => {
  if (localTracks.length === 0) return;

  const existing = await getAll(username);
  if (existing.length > 0) return;

  const database = await openDB();

  return new Promise((resolve, reject) => {
    const tx = database.transaction([STORE_NAME, META_STORE], 'readwrite');
    const trackStore = tx.objectStore(STORE_NAME);
    const metaStore = tx.objectStore(META_STORE);

    localTracks.forEach((track) => {
      trackStore.put({ ...track, key: compoundKey(username, track.date), username });
    });

    const dates = localTracks.map(t => t.date);
    metaStore.put({
      username,
      tracks: localTracks.length,
      oldestDate: Math.min(...dates),
      newestDate: Math.max(...dates),
      lastFetchDate: Date.now(),
      migrated: true
    });

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
};

const deleteByUsername = async (username, filterFn) => {
  const database = await openDB();
  const allTracks = await getAll(username);
  const toDelete = allTracks.filter(filterFn);

  if (toDelete.length === 0) return 0;

  return new Promise((resolve, reject) => {
    const tx = database.transaction([STORE_NAME, META_STORE], 'readwrite');
    const trackStore = tx.objectStore(STORE_NAME);
    let deleted = 0;

    toDelete.forEach((track) => {
      const req = trackStore.delete(track.key);
      req.onsuccess = () => deleted++;
    });

    tx.oncomplete = async () => {
      const metaStore = tx.objectStore(META_STORE);
      const meta = await new Promise((res) => {
        const r = metaStore.get(username);
        r.onsuccess = () => res(r.result);
      });
      if (meta) {
        meta.tracks = (meta.tracks || 0) - deleted;
        metaStore.put(meta);
      }
      resolve(deleted);
    };
    tx.onerror = () => reject(tx.error);
  });
};

const getCount = async (username) => {
  const database = await openDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(STORE_NAME, 'readonly');
    const index = tx.objectStore(STORE_NAME).index('username');
    const req = index.count(IDBKeyRange.only(username));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
};

const compactByInterval = async (username, interval) => {
  const allTracks = await getAll(username);
  if (allTracks.length <= interval) return 0;

  const toDelete = allTracks.filter((_, i) => i % interval !== 0);
  if (toDelete.length === 0) return 0;

  const database = await openDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction([STORE_NAME, META_STORE], 'readwrite');
    const trackStore = tx.objectStore(STORE_NAME);
    let deleted = 0;

    toDelete.forEach((track) => {
      const req = trackStore.delete(track.key);
      req.onsuccess = () => deleted++;
    });

    tx.oncomplete = async () => {
      const metaStore = tx.objectStore(META_STORE);
      const meta = await new Promise((res) => {
        const r = metaStore.get(username);
        r.onsuccess = () => res(r.result);
      });
      if (meta) {
        meta.tracks = (meta.tracks || 0) - deleted;
        metaStore.put(meta);
      }
      resolve(deleted);
    };
    tx.onerror = () => reject(tx.error);
  });
};

export { openDB, set, getAll, getMeta, clearUser, migrateFromLocalStorage, deleteByUsername, getCount, compactByInterval };
