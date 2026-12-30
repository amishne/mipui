// The cold storage system, see README.md for an overview.

const crypto = require('crypto');
const functions = require('firebase-functions/v1');
const admin = require('firebase-admin');
const {ServerValue} = require('firebase-admin/database');
const {getFunctions} = require('firebase-admin/functions');
const {pk} = require('./content');
const {
  getAllMapKeys,
  getLastModified,
  isValidMid,
  readMaps,
  removeMapIfUnchanged,
  writeMapIfMissing,
} = require('./utils');

if (!admin.apps.length) {
  admin.initializeApp();
}

// Exported to allow tests to override it.
// Batches are tiny so that every run is short, light on memory and far from
// timing out. Going over all the maps for the first time takes weeks, which is
// fine.
exports.config = {
  BATCH_SIZE: 10,
  SCHEDULE_DELAY: 60, // 1 minute.
  CUTOFF_DAYS: 90,
  MAX_RETRIES: 3,
  // Going over all the maps means downloading them, so don't do it constantly.
  DAYS_BETWEEN_LOOPS: 7,
  RESTORE_BATCH_SIZE: 10,
};
const DAY = 24 * 60 * 60 * 1000;

// The values of bookkeeping/mode. This is the switch that controls the entire
// system. Anything else (including nothing at all) means "off", so deploying
// these functions does nothing until someone turns them on.
const MODES = {
  // Goes over all the maps once and reports what would have been offloaded.
  dryRun: 'dryRun',
  // Continuously offloads old maps.
  on: 'on',
  // Moves everything in cold storage back to the database, then turns off.
  restoreAll: 'restoreAll',
  off: 'off',
};

// Failed runs are retried automatically. There need to be more attempts than
// MAX_RETRIES for the poison pill handling to be reached.
const LOOP_OPTIONS = {
  retryConfig: {maxAttempts: 6, minBackoffSeconds: 30},
  rateLimits: {maxConcurrentDispatches: 1},
};

function bookkeeping(path) {
  return admin.database().ref(path ? `bookkeeping/${path}` : 'bookkeeping');
}

async function readBookkeeping(path) {
  return (await bookkeeping(path).once('value')).val();
}

function coldFile(mid) {
  return admin.storage().bucket().file(`maps/${mid}.mipui`);
}

function enqueue(functionName, loopId, scheduleDelaySeconds = 0) {
  return getFunctions().taskQueue(functionName)
      .enqueue({loopId}, {scheduleDelaySeconds});
}

// Starts (or resumes) the loop that fits the mode.
// Every loop gets a unique ID, and invocations with any other ID do nothing, so
// that there's never more than one loop running.
async function startLoop(mode) {
  const loopId = crypto.randomUUID();
  await bookkeeping().update({loopId, retryCount: 0});
  await enqueue(
      mode == MODES.restoreAll ? 'restoreAllMaps' : 'offloadOldMaps', loopId);
}

function isWriteTooBig(error) {
  return !!(error && (error.code == 'WRITE_TOO_BIG' ||
      /WRITE_TOO_BIG/i.test(error.message || '')));
}

// Moves a single map to cold storage. Returns whether it was moved.
async function offloadMap(mid, map) {
  // The upload is checksummed, and throws unless it was entirely successful.
  await coldFile(mid).save(JSON.stringify(map), {
    contentType: 'application/json',
    resumable: false,
    validation: 'crc32c',
  });
  let removed;
  try {
    removed = await removeMapIfUnchanged(mid, map);
  } catch (error) {
    // Only delete the uploaded copy if we know the map is still in the
    // database; on uncertainty, keep it to avoid losing data.
    const stillInDb = isWriteTooBig(error) ||
        await admin.database().ref(`maps/${mid}/secret`).once('value')
            .then(snap => snap.exists())
            .catch(() => false);
    if (stillInDb) {
      await coldFile(mid).delete({ignoreNotFound: true}).catch(deleteError => {
        console.error(
            `Failed to delete orphaned file for ${mid}:`, deleteError);
      });
    }
    throw error;
  }
  if (removed) return true;
  // Someone modified the map just now, so it's not old anymore.
  await coldFile(mid).delete({ignoreNotFound: true});
  return false;
}

// 1. Offloading function: moves a batch of old maps to cold storage, then
// schedules itself to handle the next batch.
//
// Usually batches are read using the SDK. But reading a huge map might exceed
// the available memory, which would block the loop forever. So if a run keeps
// failing it's first retried with a single map, and if that doesn't help the map
// is skipped by reading only the map keys, which is only possible with the REST
// API. Skipped maps just remain in the database.
exports.offloadOldMaps = functions.runWith({
  memory: '1GB',
  timeoutSeconds: 120,
}).tasks.taskQueue(LOOP_OPTIONS).onDispatch(async data => {
  const {BATCH_SIZE, SCHEDULE_DELAY, CUTOFF_DAYS, MAX_RETRIES} = exports.config;
  const {mode, loopId, lastProcessedMid = null, retryCount = 0, offloadLimit} =
      (await readBookkeeping()) || {};
  if (mode != MODES.on && mode != MODES.dryRun) return;
  if (!data || data.loopId != loopId) return;
  if (mode == MODES.on && typeof offloadLimit == 'number' &&
      offloadLimit <= 0) {
    console.log('Reached the offload limit, turning off.');
    await turnOffUnlessChanged(mode);
    return;
  }

  if (retryCount >= MAX_RETRIES) {
    const nextMid = (await getAllMapKeys())
        .find(mid => !lastProcessedMid || mid > lastProcessedMid);
    if (!nextMid) {
      console.log('No more maps after poison-pill scan. Loop complete.');
      await bookkeeping().update({
        'lastProcessedMid': null,
        'retryCount': 0,
        'stats/completedAt': ServerValue.TIMESTAMP,
      });
      if (mode == MODES.dryRun) await turnOffUnlessChanged(mode);
      return;
    }
    console.error(`Skipping map ${nextMid} after ${retryCount} failures.`);
    await bookkeeping().update({
      'lastProcessedMid': nextMid,
      'retryCount': 0,
      'stats/skipped': ServerValue.increment(1),
      'stats/lastSkippedMid': nextMid,
    });
    await enqueue('offloadOldMaps', loopId, SCHEDULE_DELAY);
    return;
  }

  // Only reset if this run is successful.
  await bookkeeping().update({retryCount: retryCount + 1});

  const batchSize = retryCount > 0 ? 1 : BATCH_SIZE;
  const cutoffTime = Date.now() - CUTOFF_DAYS * DAY;
  const isOld = map => getLastModified(map) < cutoffTime;
  const {maps, release} = await readMaps({
    after: lastProcessedMid,
    limit: batchSize,
    keepLocally: map => mode == MODES.on && isOld(map),
  });
  const mids = Object.keys(maps).sort();

  let scanned = 0;
  let lastScannedMid = null;
  let oldMaps = 0;
  let oldBytes = 0;
  let offloaded = 0;
  let stoppedForLimit = false;
  try {
    for (const mid of mids) {
      const map = maps[mid];
      if (!isOld(map)) {
        scanned++;
        lastScannedMid = mid;
        continue;
      }
      if (mode == MODES.on) {
        // Check the switch before every single map, so that it's immediate.
        const {mode: currentMode, offloadLimit: currentLimit} =
            (await readBookkeeping()) || {};
        if (currentMode != MODES.on) return;
        if (typeof currentLimit == 'number' && currentLimit <= 0) {
          console.log('Reached the offload limit, turning off.');
          await turnOffUnlessChanged(MODES.on);
          stoppedForLimit = true;
          break;
        }
        let moved;
        try {
          moved = await offloadMap(mid, map);
        } catch (error) {
          if (isWriteTooBig(error)) {
            console.error(
                `Skipping map ${mid}: too big to delete from RTDB.`);
            await bookkeeping().update({
              'lastProcessedMid': mid,
              'stats/skipped': ServerValue.increment(1),
              'stats/lastSkippedMid': mid,
            });
            scanned++;
            lastScannedMid = mid;
            continue;
          }
          throw error;
        }
        scanned++;
        lastScannedMid = mid;
        if (!moved) continue;
        offloaded++;
        oldMaps++;
        oldBytes += JSON.stringify(map).length;
        const update = {'stats/offloaded': ServerValue.increment(1)};
        if (typeof currentLimit == 'number' && currentLimit > 0) {
          update.offloadLimit = ServerValue.increment(-1);
        }
        await bookkeeping().update(update);
        if (currentLimit === 1) {
          console.log('Reached the offload limit, turning off.');
          await turnOffUnlessChanged(MODES.on);
          stoppedForLimit = true;
          break;
        }
        continue;
      }
      scanned++;
      lastScannedMid = mid;
      oldMaps++;
      oldBytes += JSON.stringify(map).length;
    }
  } finally {
    release();
  }
  console.log(`Scanned ${scanned}, old ${oldMaps}, offloaded ${offloaded}.`);

  if (stoppedForLimit) {
    const update = {
      'retryCount': 0,
      'stats/scanned': ServerValue.increment(scanned),
      'stats/old': ServerValue.increment(oldMaps),
      'stats/oldBytes': ServerValue.increment(oldBytes),
    };
    if (lastScannedMid) update.lastProcessedMid = lastScannedMid;
    await bookkeeping().update(update);
    return;
  }

  const isLastBatch = mids.length < batchSize;
  await bookkeeping().update({
    'lastProcessedMid': isLastBatch ? null : mids[mids.length - 1],
    'retryCount': 0,
    'stats/scanned': ServerValue.increment(scanned),
    'stats/old': ServerValue.increment(oldMaps),
    'stats/oldBytes': ServerValue.increment(oldBytes),
  });
  if (!isLastBatch) {
    await enqueue('offloadOldMaps', loopId, SCHEDULE_DELAY);
    return;
  }
  console.log('Went over all the maps.');
  await bookkeeping('stats/completedAt').set(ServerValue.TIMESTAMP);
  // When on, the janitor will start the next loop.
  if (mode == MODES.dryRun) await turnOffUnlessChanged(mode);
});

// Turns off the system, unless the switch was just used.
function turnOffUnlessChanged(mode) {
  return bookkeeping('mode').transaction(currentMode =>
    currentMode == null || currentMode == mode ? MODES.off : undefined);
}

// 2. Janitor function: starts a new loop a week after the previous one is done,
// or if the one in progress is stuck. It never handles maps by itself.
exports.janitor =
    functions.pubsub.schedule('every 24 hours').onRun(async context => {
      const {mode, lastProcessedMid, restorePageToken, janitorLastSeen, stats} =
          (await readBookkeeping()) || {};
      if (!MODES[mode] || mode == MODES.off) return null;

      const progress =
          (mode == MODES.restoreAll ? restorePageToken : lastProcessedMid) ||
          null;
      if (progress && progress != janitorLastSeen) {
        await bookkeeping('janitorLastSeen').set(progress);
        return null;
      }
      const completedAt = stats && stats.completedAt;
      if (!progress && completedAt &&
          Date.now() - completedAt < exports.config.DAYS_BETWEEN_LOOPS * DAY) {
        return null;
      }
      if (progress) console.error(`Loop is stuck at ${progress}, restarting.`);
      await startLoop(mode);
      return null;
    });

// 3. Restoring function: called by the web app when a map isn't in the database.
// This works regardless of the mode, since maps that are already in cold storage
// must always be accessible.
exports.restoreMap = functions.runWith({
  memory: '1GB',
  timeoutSeconds: 120,
}).https.onCall(async data => {
  const mid = data && data.mid;
  if (!isValidMid(mid)) return {success: false, error: 'Invalid mid'};

  let content = null;
  try {
    [content] = await coldFile(mid).download();
  } catch (error) {
    if (error.code != 404) throw error;
    // It's either nonexistent, or someone else has just restored it.
    const secret =
        await admin.database().ref(`maps/${mid}/secret`).once('value');
    return secret.exists() ?
      {success: true} : {success: false, error: 'Map not found'};
  }

  const map = JSON.parse(content.toString());
  const fullMap = map.payload && map.payload.fullMap;
  if (fullMap) {
    fullMap.ver = '2.0';
    if (!fullMap.props) fullMap.props = {};
    fullMap.props[pk.lastModified] = ServerValue.TIMESTAMP;
  } else if (map.payload && map.payload.latestOperation) {
    // New maps have no full map until they have enough operations.
    const operation = map.payload.latestOperation;
    if (!operation.p) operation.p = {};
    operation.p[pk.lastModified] = {o: 0, n: ServerValue.TIMESTAMP};
  }
  // If the map is already in the database then that's the newer one. In that
  // case also leave the file alone, since it might be in the middle of being
  // offloaded.
  if (await writeMapIfMissing(mid, map)) {
    await coldFile(mid).delete({ignoreNotFound: true});
    console.log(`Restored map ${mid}.`);
  }
  return {success: true};
});

// 4. Emergency function: moves everything in cold storage back to the database,
// batch by batch. Unlike restoreMap, maps are restored exactly as they were.
exports.restoreAllMaps = functions.runWith({
  memory: '1GB',
  timeoutSeconds: 120,
}).tasks.taskQueue(LOOP_OPTIONS).onDispatch(async data => {
  const {RESTORE_BATCH_SIZE, MAX_RETRIES} = exports.config;
  const {mode, loopId, restorePageToken, retryCount = 0} =
      (await readBookkeeping()) || {};
  if (mode != MODES.restoreAll || !data || data.loopId != loopId) return;
  // Only reset if this run is successful.
  await bookkeeping().update({retryCount: retryCount + 1});

  // Like when offloading, isolate a map that makes the entire run fail (such as
  // by exceeding the memory), and then skip it.
  const [files, nextQuery] = await admin.storage().bucket().getFiles({
    prefix: 'maps/',
    maxResults: retryCount > 0 ? 1 : RESTORE_BATCH_SIZE,
    pageToken: restorePageToken,
    autoPaginate: false,
  });
  const skip = retryCount >= MAX_RETRIES;

  const failedMids = [];
  let restored = 0;
  // One at a time, so that there's only ever a single map in memory.
  for (const file of files) {
    const mid = file.name.slice('maps/'.length, -'.mipui'.length);
    if (skip) {
      console.error(`Skipping map ${mid} after ${retryCount} failures.`);
      failedMids.push(mid);
      continue;
    }
    try {
      const [content] = await file.download();
      if (await writeMapIfMissing(mid, JSON.parse(content.toString()))) {
        restored++;
        await file.delete({ignoreNotFound: true});
      }
    } catch (error) {
      // Someone might have opened this map just now, which also restores it.
      if (error.code == 404) continue;
      console.error(`Failed to restore map ${mid}:`, error);
      failedMids.push(mid);
    }
  }

  const pageToken = (nextQuery && nextQuery.pageToken) || null;
  const update = {
    'restorePageToken': pageToken,
    'retryCount': 0,
    'stats/restored': ServerValue.increment(restored),
    'stats/failedToRestore': ServerValue.increment(failedMids.length),
  };
  for (const mid of failedMids) update[`failedToRestore/${mid}`] = true;
  await bookkeeping().update(update);
  if (pageToken) {
    await enqueue('restoreAllMaps', loopId);
    return;
  }
  console.log('Restored everything.');
  await bookkeeping('stats/completedAt').set(ServerValue.TIMESTAMP);
  await turnOffUnlessChanged(mode);
});

// 5. The switch: reacts to changes of bookkeeping/mode, so that they take effect
// immediately rather than when the janitor happens to run.
exports.coldStorageSwitch = functions.database.ref('bookkeeping/mode')
    .onWrite(async change => {
      const mode = change.after.val();
      console.log(`Cold storage mode is now ${mode}.`);
      if (!MODES[mode] || mode == MODES.off) return null;
      await bookkeeping().update({
        lastProcessedMid: null,
        restorePageToken: null,
        janitorLastSeen: null,
        failedToRestore: null,
        stats: {mode, startedAt: ServerValue.TIMESTAMP},
      });
      await startLoop(mode);
      return null;
    });
