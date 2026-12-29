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

// Removes a map from the database, but only if it's still the same as the given
// one. Returns whether the map is gone.
async function removeMapIfUnchanged(mid, map) {
  // The transaction is first attempted locally without knowing the actual
  // value, and in that case returning null makes it try again with that value.
  const {committed} = await admin.database().ref(`maps/${mid}`).transaction(
      currentMap => currentMap == null || isDeepStrictEqual(currentMap, map) ?
        null : undefined,
      undefined, false);
  return committed;
}

// Writes a map to the database, but never overrides an existing one. Returns
// whether it was written.
async function writeMapIfMissing(mid, map) {
  const {committed} = await admin.database().ref(`maps/${mid}`).transaction(
      currentMap => currentMap == null ? map : undefined, undefined, false);
  return committed;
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
  const url = new URL(admin.app().options.databaseURL);
  url.pathname = '/maps.json';
  url.searchParams.set('shallow', 'true');

  let token = null;
  const emulatorHost = process.env.FIREBASE_DATABASE_EMULATOR_HOST;
  if (emulatorHost) {
    // The SDK switches to the emulator by itself, but here it must be explicit
    // to avoid reading from the real database.
    url.searchParams.set('ns', url.hostname.split('.')[0]);
    url.protocol = 'http:';
    url.host = emulatorHost;
    token = 'owner';
  } else {
    token = (await admin.app().options.credential.getAccessToken()).access_token;
  }
  const headers = {Authorization: `Bearer ${token}`};

  const response = await fetch(url, {headers});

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
  removeMapIfUnchanged,
  writeMapIfMissing,
};
