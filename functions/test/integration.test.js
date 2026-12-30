// Tests of the functions against the database and storage emulators.
// The functions run in this process and the task queue is replaced with an
// array, so that each step of the loops can be examined. The entire system
// (including the real queue and the web app) is tested in test/e2e.

const {assert} = require('chai');
const sinon = require('sinon');

if (!process.env.FIREBASE_DATABASE_EMULATOR_HOST ||
    !process.env.FIREBASE_STORAGE_EMULATOR_HOST) {
  throw new Error('Must run with emulators, use: npm run test:integration');
}

const config = {
  projectId: 'demo-mipui',
  databaseURL: 'https://demo-mipui.firebaseio.com',
  storageBucket: 'demo-mipui.appspot.com',
};
const test = require('firebase-functions-test')(config);
const admin = require('firebase-admin');
const adminFunctions = require('firebase-admin/functions');
const {File} = require('@google-cloud/storage');
const utils = require('../utils');

const DAY = 24 * 60 * 60 * 1000;

describe('Cold storage functions', function() {
  this.timeout(20000);

  let fns;
  let originalConfig;
  let queue;
  const db = path => admin.database().ref(path);
  const read = async path => (await db(path).once('value')).val();
  const file = mid => admin.storage().bucket().file(`maps/${mid}.mipui`);
  const isCold = async mid => (await file(mid).exists())[0];
  const restore = data => test.wrap(fns.restoreMap)(data);

  // Creates a map the way that Mipui stores it.
  function createMap({fullMapStamp, operationStamp, created = 0, ver = '2.0'}) {
    const map = {
      secret: 'secret',
      metadata: {created: created || Date.now() - 1000 * DAY},
      payload: {
        fullMap: {
          ver,
          lastOpNum: 12,
          props: {n: 'A "title" with \u05d0 \ud83d\ude00', r: 40},
          content: {
            '0,0': {1: {k: 1, v: 2}},
            '0,1:0,2': {0: {k: 3, v: 0}, 1: {k: 3, v: 1}, 4: {c: '0,1'}},
          },
        },
      },
    };
    if (fullMapStamp) map.payload.fullMap.props.m = fullMapStamp;
    if (operationStamp) {
      const operation = {
        i: {n: 13, f: 5},
        p: {m: {o: 0, n: operationStamp}, n: {o: 'x', n: 'y'}},
      };
      map.payload.latestOperation = operation;
      map.payload.operations = {13: operation};
    }
    return map;
  }
  const oldMap = () => createMap({fullMapStamp: Date.now() - 91 * DAY});

  // Uses the switch, like changing the value in the Firebase console would.
  async function setMode(mode) {
    const before = await db('bookkeeping/mode').once('value');
    await db('bookkeeping/mode').set(mode);
    const after = await db('bookkeeping/mode').once('value');
    await test.wrap(fns.coldStorageSwitch)({before, after});
  }

  async function runNextTask() {
    const {name, data} = queue.shift();
    await test.wrap(fns[name])(data);
  }

  async function runAllTasks(max = 50) {
    for (let i = 0; queue.length > 0; i++) {
      assert.isBelow(i, max, 'The loop does not end');
      await runNextTask();
    }
  }

  before(() => {
    sinon.stub(adminFunctions, 'getFunctions').returns({
      taskQueue: name => ({
        enqueue: async (data, options) => { queue.push({name, data, options}); },
      }),
    });
    if (!admin.apps.length) admin.initializeApp(config);
    fns = require('../index');
    originalConfig = Object.assign({}, fns.config);
    sinon.stub(console, 'log');
    sinon.stub(console, 'error');
  });

  beforeEach(async () => {
    queue = [];
    Object.assign(fns.config, originalConfig);
    await db('/').set(null);
    await admin.storage().bucket().deleteFiles({prefix: 'maps/'});
  });

  after(async () => {
    sinon.restore();
    test.cleanup();
    await Promise.all(admin.apps.map(app => app.delete()));
  });

  describe('switch', () => {
    it('is off unless explicitly turned on', async () => {
      await db('maps/old').set(oldMap());
      await test.wrap(fns.janitor)({});
      assert.isEmpty(queue);
      await test.wrap(fns.offloadOldMaps)({});
      for (const mode of ['off', 'typo', null]) {
        await setMode(mode);
        assert.isEmpty(queue);
      }
      assert.exists(await read('maps/old'));
    });

    it('dry run reports without changing anything', async () => {
      await db('maps').set({
        a: oldMap(), b: oldMap(), c: createMap({fullMapStamp: Date.now()}),
      });
      const before = await read('maps');
      await setMode('dryRun');
      await runAllTasks();
      assert.deepEqual(await read('maps'), before);
      assert.isFalse(await isCold('a'));
      const stats = await read('bookkeeping/stats');
      assert.equal(stats.scanned, 3);
      assert.equal(stats.old, 2);
      assert.isAbove(stats.oldBytes, 100);
      assert.isNumber(stats.completedAt);
      assert.equal(await read('bookkeeping/mode'), 'off');
    });

    it('turning off takes effect in the middle of a batch', async () => {
      await db('maps').set({a: oldMap(), b: oldMap(), c: oldMap()});
      await setMode('on');
      const save = sinon.stub(File.prototype, 'save')
          .callsFake(async function(...args) {
            await db('bookkeeping/mode').set('off');
            return save.wrappedMethod.apply(this, args);
          });
      try {
        await runNextTask();
      } finally {
        save.restore();
      }
      assert.isEmpty(queue);
      assert.deepEqual(Object.keys(await read('maps')), ['b', 'c']);
    });

    it('stops at the offload limit', async () => {
      await db('maps').set({a: oldMap(), b: oldMap(), c: oldMap()});
      await db('bookkeeping/offloadLimit').set(2);
      await setMode('on');
      await runAllTasks();
      assert.deepEqual(Object.keys(await read('maps')), ['c']);
      assert.equal(await read('bookkeeping/mode'), 'off');
      assert.equal(await read('bookkeeping/offloadLimit'), 0);
      assert.equal(await read('bookkeeping/stats/offloaded'), 2);
      assert.isEmpty(queue);
    });

    it('turns off immediately when offloadLimit hits 0 on the last old map',
        async () => {
          await db('maps').set({
            a: oldMap(),
            b: createMap({fullMapStamp: Date.now()}),
          });
          await db('bookkeeping/offloadLimit').set(1);
          await setMode('on');
          await runNextTask();
          assert.deepEqual(Object.keys(await read('maps')), ['b']);
          assert.isTrue(await isCold('a'));
          assert.equal(await read('bookkeeping/mode'), 'off');
          assert.equal(await read('bookkeeping/offloadLimit'), 0);
          assert.equal(await read('bookkeeping/lastProcessedMid'), 'a');
          assert.equal(await read('bookkeeping/stats/scanned'), 1);
          assert.equal(await read('bookkeeping/stats/offloaded'), 1);
          assert.isEmpty(queue);
        });

    it('turns off immediately when started with offloadLimit 0', async () => {
      await db('maps').set({a: oldMap()});
      await db('bookkeeping/offloadLimit').set(0);
      await setMode('on');
      await runNextTask();
      assert.exists(await read('maps/a'));
      assert.isFalse(await isCold('a'));
      assert.equal(await read('bookkeeping/mode'), 'off');
      assert.isEmpty(queue);
    });

    it('replaces the loop that is already running', async () => {
      await db('maps/old').set(oldMap());
      await setMode('dryRun');
      await setMode('on');
      const [oldLoop, newLoop] = queue;
      queue = [oldLoop];
      await runAllTasks();
      assert.exists(await read('maps/old'));
      queue = [newLoop];
      await runAllTasks();
      assert.notExists(await read('maps/old'));
    });
  });

  describe('offloading', () => {
    it('only offloads maps not modified in 90 days', async () => {
      const old = Date.now() - 91 * DAY;
      const recent = Date.now() - 89 * DAY;
      await db('maps').set({
        coldFullMap: createMap({fullMapStamp: old}),
        coldOperation: createMap({fullMapStamp: old, operationStamp: old}),
        coldNoStamp: createMap({ver: '1.0'}),
        warmFullMap: createMap({fullMapStamp: recent}),
        warmOperation: createMap({fullMapStamp: old, operationStamp: recent}),
        warmJustCreated: {secret: 's', metadata: {created: Date.now()}},
      });
      await setMode('on');
      await runAllTasks();
      const mids = Object.keys(await read('maps'));
      assert.sameMembers(
          mids, ['warmFullMap', 'warmOperation', 'warmJustCreated']);
      for (const mid of ['coldFullMap', 'coldOperation', 'coldNoStamp']) {
        assert.isTrue(await isCold(mid), mid);
      }
      for (const mid of mids) assert.isFalse(await isCold(mid), mid);
    });

    it('goes over all the maps in batches', async () => {
      fns.config.BATCH_SIZE = 5;
      const maps = {};
      for (let i = 0; i < 15; i++) maps[`m${i}`] = oldMap();
      maps.m7 = createMap({fullMapStamp: Date.now()});
      await db('maps').set(maps);
      await setMode('on');
      await runNextTask();
      assert.lengthOf(Object.keys(await read('maps')), 10);
      assert.equal(queue[0].options.scheduleDelaySeconds, 60);
      await runAllTasks();
      assert.deepEqual(Object.keys(await read('maps')), ['m7']);
      const {stats, lastProcessedMid, mode} = await read('bookkeeping');
      assert.equal(stats.scanned, 15);
      assert.equal(stats.offloaded, 14);
      assert.notExists(lastProcessedMid);
      assert.equal(mode, 'on');
    });

    it('keeps maps that are modified while being offloaded', async () => {
      await db('maps/a').set(oldMap());
      await setMode('on');
      const save = sinon.stub(File.prototype, 'save')
          .callsFake(async function(...args) {
            await save.wrappedMethod.apply(this, args);
            await db('maps/a/payload/latestOperation').set({i: {n: 13}});
          });
      try {
        await runAllTasks();
      } finally {
        save.restore();
      }
      assert.equal(await read('maps/a/payload/latestOperation/i/n'), 13);
      assert.isFalse(await isCold('a'));
    });

    it('never removes a map that failed to upload, and skips it', async () => {
      await db('maps').set({a: oldMap(), b: oldMap(), c: oldMap()});
      await setMode('on');
      const save = sinon.stub(File.prototype, 'save')
          .callsFake(async function(...args) {
            if (this.name == 'maps/b.mipui') throw new Error('Upload failed');
            return save.wrappedMethod.apply(this, args);
          });
      try {
        // Failed tasks are retried by the queue.
        for (let failures = 0; queue.length > 0;) {
          assert.isBelow(failures, 5);
          const task = queue[0];
          await runNextTask().catch(() => {
            failures++;
            queue.unshift(task);
          });
        }
      } finally {
        save.restore();
      }
      assert.deepEqual(Object.keys(await read('maps')), ['b']);
      assert.equal(await read('bookkeeping/stats/lastSkippedMid'), 'b');
    });

    it('cleans up storage and skips map on WRITE_TOO_BIG', async () => {
      await db('maps').set({a: oldMap(), b: oldMap(), c: oldMap()});
      await setMode('on');
      const removeStub = sinon.stub(utils, 'removeMapIfUnchanged')
          .callsFake(async (mid, map) => {
            if (mid == 'b') {
              const err = new Error('WRITE_TOO_BIG: too large');
              err.code = 'WRITE_TOO_BIG';
              throw err;
            }
            return removeStub.wrappedMethod(mid, map);
          });
      try {
        delete require.cache[require.resolve('../index')];
        fns = require('../index');
        await runAllTasks();
      } finally {
        removeStub.restore();
        delete require.cache[require.resolve('../index')];
        fns = require('../index');
      }
      assert.deepEqual(Object.keys(await read('maps')), ['b']);
      assert.isTrue(await isCold('a'));
      assert.isFalse(await isCold('b'));
      assert.isTrue(await isCold('c'));
      assert.equal(await read('bookkeeping/stats/skipped'), 1);
      assert.equal(await read('bookkeeping/stats/lastSkippedMid'), 'b');
      assert.equal(await read('bookkeeping/stats/offloaded'), 2);
      assert.equal(await read('bookkeeping/stats/scanned'), 3);
    });

    it('cleans up storage on generic removal error when map is still in DB',
        async () => {
          await db('maps').set({a: oldMap()});
          await setMode('on');
          const removeStub = sinon.stub(utils, 'removeMapIfUnchanged')
              .rejects(new Error('Transient RTDB error'));
          let threw = false;
          try {
            delete require.cache[require.resolve('../index')];
            fns = require('../index');
            await runNextTask();
          } catch (error) {
            threw = true;
            assert.match(error.message, /Transient RTDB error/);
          } finally {
            removeStub.restore();
            delete require.cache[require.resolve('../index')];
            fns = require('../index');
          }
          assert.isTrue(threw);
          assert.exists(await read('maps/a'));
          assert.isFalse(await isCold('a'));
        });

    it('keeps storage copy on ambiguous error if map is already gone from DB',
        async () => {
          await db('maps').set({a: oldMap()});
          await setMode('on');
          const removeStub = sinon.stub(utils, 'removeMapIfUnchanged')
              .callsFake(async mid => {
                await db(`maps/${mid}`).remove();
                throw new Error('Connection lost after commit');
              });
          let threw = false;
          try {
            delete require.cache[require.resolve('../index')];
            fns = require('../index');
            await runNextTask();
          } catch (error) {
            threw = true;
            assert.match(error.message, /Connection lost/);
          } finally {
            removeStub.restore();
            delete require.cache[require.resolve('../index')];
            fns = require('../index');
          }
          assert.isTrue(threw);
          assert.notExists(await read('maps/a'));
          assert.isTrue(await isCold('a'));
        });

    it('ends loop on poison-pill skip at end of database', async () => {
      for (const [mode, expectedMode] of [['dryRun', 'off'], ['on', 'on']]) {
        await db('maps').set({a: oldMap()});
        await setMode(mode);
        await db('bookkeeping').update({
          lastProcessedMid: 'a',
          retryCount: 3,
        });
        await runNextTask();
        const bookkeeping = await read('bookkeeping');
        assert.notExists(bookkeeping.lastProcessedMid);
        assert.equal(bookkeeping.retryCount, 0);
        assert.isNumber(bookkeeping.stats.completedAt);
        assert.notExists(bookkeeping.stats.skipped);
        assert.equal(bookkeeping.mode, expectedMode);
        assert.isEmpty(queue);
      }
    });
  });

  describe('restoreMap', () => {
    async function makeCold(maps) {
      await db('maps').set(maps);
      const stored = await read('maps');
      await setMode('on');
      await runAllTasks();
      assert.notExists(await read('maps'));
      return stored;
    }

    it('restores everything but the version and the stamp', async () => {
      const {a: expected} = await makeCold({a: createMap({ver: '1.0'})});
      assert.deepEqual(await restore({mid: 'a'}), {success: true});
      const actual = await read('maps/a');
      const {fullMap} = actual.payload;
      assert.equal(fullMap.ver, '2.0');
      assert.closeTo(fullMap.props.m, Date.now(), 10000);
      fullMap.ver = '1.0';
      delete fullMap.props.m;
      assert.deepEqual(actual, expected);
      assert.isFalse(await isCold('a'));

      // It's now a recently modified map, so it shouldn't be offloaded again.
      await db('bookkeeping').set(null);
      await setMode('on');
      await runAllTasks();
      assert.exists(await read('maps/a'));
    });

    it('restores maps that only have operations', async () => {
      const map = createMap({operationStamp: 5});
      delete map.payload.fullMap;
      await makeCold({a: map});
      await restore({mid: 'a'});
      assert.closeTo(await read('maps/a/payload/latestOperation/p/m/n'),
          Date.now(), 10000);
    });

    it('restores a large map', async () => {
      const map = oldMap();
      for (let i = 0; i < 60000; i++) {
        map.payload.fullMap.content[`${i},0`] = {1: {k: 1, v: 2, c: 'text'}};
      }
      const {a: expected} = await makeCold({a: map});
      await restore({mid: 'a'});
      assert.deepEqual((await read('maps/a')).payload.fullMap.content,
          expected.payload.fullMap.content);
    });

    it('works when several people open the map together', async () => {
      await makeCold({a: oldMap()});
      const results =
          await Promise.all([1, 2, 3, 4].map(_ => restore({mid: 'a'})));
      results.forEach(result => assert.deepEqual(result, {success: true}));
      assert.exists(await read('maps/a/payload/fullMap/content'));
    });

    it('works when the switch is off', async () => {
      await makeCold({a: oldMap()});
      await setMode('off');
      assert.isTrue((await restore({mid: 'a'})).success);
    });

    it('never overrides a map in the database', async () => {
      await file('a').save(JSON.stringify(oldMap()));
      await db('maps/a').set({secret: 'newer'});
      assert.isTrue((await restore({mid: 'a'})).success);
      assert.deepEqual(await read('maps/a'), {secret: 'newer'});
    });

    it('fails for nonexistent maps and invalid IDs', async () => {
      assert.isFalse((await restore({mid: 'nonexistent'})).success);
      for (const data of [null, {}, {mid: 'a/b'}, {mid: {}}]) {
        assert.isFalse((await restore(data)).success);
      }
    });
  });

  describe('restoring all maps', () => {
    it('brings back every map exactly as it was', async () => {
      fns.config.RESTORE_BATCH_SIZE = 3;
      const maps = {};
      for (let i = 0; i < 8; i++) maps[`m${i}`] = oldMap();
      maps.v1 = createMap({ver: '1.0'});
      await db('maps').set(maps);
      const expected = await read('maps');
      await setMode('on');
      await runAllTasks();
      assert.notExists(await read('maps'));

      await setMode('restoreAll');
      await runAllTasks();
      assert.deepEqual(await read('maps'), expected);
      const [files] =
          await admin.storage().bucket().getFiles({prefix: 'maps/'});
      assert.isEmpty(files);
      assert.equal(await read('bookkeeping/stats/restored'), 9);
      // It must not start offloading again by itself.
      assert.equal(await read('bookkeeping/mode'), 'off');
    });

    it('reports maps that failed and restores the rest', async () => {
      await file('bad').save('not json');
      await file('good').save(JSON.stringify(oldMap()));
      await setMode('restoreAll');
      await runAllTasks();
      assert.exists(await read('maps/good'));
      assert.isTrue(await isCold('bad'));
      assert.deepEqual(
          await read('bookkeeping/failedToRestore'), {bad: true});
    });
  });

  describe('footprint', () => {
    it('handles at most 10 maps in each run', async () => {
      const maps = {};
      for (let i = 0; i < 25; i++) maps[`m${i}`] = oldMap();
      await db('maps').set(maps);
      const count = async () => Object.keys((await read('maps')) || {}).length;
      const counts = [];
      await setMode('on');
      while (queue.length > 0) {
        await runNextTask();
        counts.push(await count());
      }
      assert.deepEqual(counts, [15, 5, 0]);
      counts.length = 0;
      await setMode('restoreAll');
      while (queue.length > 0) {
        await runNextTask();
        counts.push(await count());
      }
      assert.deepEqual(counts, [10, 20, 25]);
    });

    it('skips a map that keeps failing the entire run', async () => {
      await file('bad').save(JSON.stringify(oldMap()));
      await file('good').save(JSON.stringify(oldMap()));
      await setMode('restoreAll');
      // As if the process died in each of the previous attempts.
      await db('bookkeeping/retryCount').set(3);
      await runAllTasks();
      assert.deepEqual(Object.keys(await read('maps')), ['good']);
      assert.isTrue(await isCold('bad'));
      assert.deepEqual(await read('bookkeeping/failedToRestore'), {bad: true});
    });
  });

  describe('janitor', () => {
    it('starts a loop only when there is none in progress', async () => {
      await db('bookkeeping').set({mode: 'on'});
      await test.wrap(fns.janitor)({});
      assert.lengthOf(queue, 1);
      queue = [];
      await db('bookkeeping/lastProcessedMid').set('m1');
      await test.wrap(fns.janitor)({});
      assert.isEmpty(queue);
      await db('bookkeeping/lastProcessedMid').set('m2');
      await test.wrap(fns.janitor)({});
      assert.isEmpty(queue);
      // No progress since the last time, so it's stuck.
      await test.wrap(fns.janitor)({});
      assert.lengthOf(queue, 1);
      assert.equal(await read('bookkeeping/lastProcessedMid'), 'm2');
    });

    it('waits a week between loops', async () => {
      for (const [days, expectedTasks] of [[6, 0], [8, 1]]) {
        await db('bookkeeping').set({
          mode: 'on', stats: {completedAt: Date.now() - days * DAY},
        });
        await test.wrap(fns.janitor)({});
        assert.lengthOf(queue, expectedTasks);
      }
    });

    it('resumes restoring all maps if stuck', async () => {
      await db('bookkeeping').set({
        mode: 'restoreAll', restorePageToken: 'x', janitorLastSeen: 'x',
      });
      await test.wrap(fns.janitor)({});
      assert.equal(queue[0].name, 'restoreAllMaps');
    });
  });
});
