const {isDeepStrictEqual} = require('util');
const admin = require('firebase-admin');
const {pk} = require('./content');

// Map IDs become part of database and storage paths, so they can't contain
// anything that has a special meaning there.
function isValidMid(mid) {
  return typeof mid == 'string' && /^[^.#$[\]/\x00-\x1f\x7f]{1,200}$/.test(mid);
}

// Returns when a map was last written to, or 0 if that's unknown (which is the
// case for maps that were only ever modified before Mipui 2.0).
function getLastModified(map) {
  const {fullMap, latestOperation} = map.payload || {};
  const stamps = [
    // Set whenever the full map is written.
    fullMap && fullMap.props && fullMap.props[pk.lastModified],
    // Set by operations that aren't yet part of the full map.
    latestOperation && latestOperation.p &&
        latestOperation.p[pk.lastModified] &&
        latestOperation.p[pk.lastModified].n,
    // Creating a map also counts, otherwise it could be offloaded before its
    // first operation arrives.
    map.metadata && map.metadata.created,
  ];
  return Math.max(0, ...stamps.filter(stamp => typeof stamp == 'number'));
}

// Reads the next batch of maps, in the order of their IDs.
// The functions below only download a map again if it's not known locally, and
// downloads are what the database charges for. So the maps for which keepLocally
// returns true are kept up to date locally until release is called.
async function readMaps({after, limit, keepLocally}) {
  let query = admin.database().ref('maps').orderByKey();
  if (after) query = query.startAfter(after);
  query = query.limitToFirst(limit);
  const listen = ref => new Promise((resolve, reject) => {
    ref.on('value', resolve, reject);
  });
  const keptRefs = [];
  const release = () => keptRefs.forEach(ref => ref.off());
  try {
    const maps = (await listen(query)).val() || {};
    for (const mid of Object.keys(maps).filter(mid => keepLocally(maps[mid]))) {
      const ref = admin.database().ref(`maps/${mid}`);
      keptRefs.push(ref);
      await listen(ref);
    }
    return {maps, release};
  } catch (error) {
    release();
    throw error;
  } finally {
    // This must stop before anything is removed, otherwise the maps that follow
    // this batch would be downloaded to take the place of the removed ones.
    query.off();
  }
}

// Removes a map from the database, but only if it's still the same as the given
// one. Returns whether the map is gone.
async function removeMapIfUnchanged(mid, map) {
  // If the map isn't known locally, the transaction is first attempted with null.
  // Returning null then makes it try again with the actual value.
  const {committed} = await admin.database().ref(`maps/${mid}`).transaction(
      currentMap => currentMap == null || isDeepStrictEqual(currentMap, map) ?
        null : undefined,
      undefined, false);
  return committed;
}

// Writes a map to the database, but never overrides an existing one. Returns
// whether it was written.
// This uses the REST API since it's cheaper: the database responds with the map,
// but with the SDK it does so twice.
async function writeMapIfMissing(mid, map) {
  const response = await fetchFromDatabase(
      `maps/${encodeURIComponent(mid)}`, {}, {
        method: 'PUT',
        // This is how the API denotes that there must be no existing value.
        headers: {'if-match': 'null_etag'},
        body: JSON.stringify(map),
      });
  // The response isn't needed, so don't keep it in memory.
  if (response.body) await response.body.cancel();
  if (response.status == 412) return false;
  if (!response.ok) {
    throw new Error(`Failed to write map ${mid}: ${response.status}`);
  }
  return true;
}

// Accesses the database using the REST API, with admin permissions.
async function fetchFromDatabase(path, params, options = {}) {
  const url = new URL(admin.app().options.databaseURL);
  url.pathname = `/${path}.json`;
  for (const name of Object.keys(params)) {
    url.searchParams.set(name, params[name]);
  }

  let token = 'owner';
  const emulatorHost = process.env.FIREBASE_DATABASE_EMULATOR_HOST;
  if (emulatorHost) {
    // The SDK switches to the emulator by itself, but here it must be explicit
    // to avoid accessing the real database.
    if (!url.searchParams.has('ns')) {
      url.searchParams.set('ns', url.hostname.split('.')[0]);
    }
    url.protocol = 'http:';
    url.host = emulatorHost;
  } else {
    const {credential} = admin.app().options;
    token = (await credential.getAccessToken()).access_token;
  }
  const headers =
      Object.assign({Authorization: `Bearer ${token}`}, options.headers);
  return fetch(url, Object.assign({}, options, {headers}));
}

/**
 * Fetches all map keys using the Firebase REST API with shallow=true.
 * 
 * WHY THIS IS NEEDED:
 * 1. "Monster Map" Problem: Reading a large map (e.g. 500MB) via the Admin SDK causes OOM (Out of Memory),
 *    even with 'GB' memory allocation, because the SDK loads the entire node into memory.
 * 2. Solution: The REST API supports `shallow=true`, which returns keys without their values.
 *    This data is lightweight (~20MB for 600k maps) and prevents OOM.
 * 3. Usage: This function is strictly used in the "Poison Pill" scenario (Retries >= 3)
 *    to identify the next key to skip to, unblocking the queue.
 */
async function getAllMapKeys() {
  const response = await fetchFromDatabase('maps', {shallow: true});
  if (!response.ok) {
    throw new Error(`Failed to fetch map keys: ${response.status}`);
  }

  const data = await response.json();
  if (!data) return [];
  
  return Object.keys(data).sort();
}

module.exports = {
  getAllMapKeys,
  getLastModified,
  isValidMid,
  readMaps,
  removeMapIfUnchanged,
  writeMapIfMissing,
};
