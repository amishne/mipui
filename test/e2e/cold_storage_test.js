const assert = require('assert');
const {
  Mipui, coldFileUrl, database, deleteColdFiles, isCold, read, wait, waitFor,
  write,
} = require('./helpers');

const DAY = 24 * 60 * 60 * 1000;

describe('Mipui 2.0', () => {
  const mipui = new Mipui();
  const clients = [];
  const open = async options => {
    const client = await mipui.open(options);
    clients.push(client);
    return client;
  };
  before(() => mipui.start());
  after(() => mipui.stop());
  afterEach(async () => {
    await setMode('off');
    await Promise.all(clients.splice(0).map(client => client.close()));
  });

  const setMode = mode => write('bookkeeping/mode', mode);

  async function createMap({walls = 14, old = false} = {}) {
    const author = await open({old});
    await author.setTitle('My map');
    // The new map is created on the server by the first operation.
    await author.waitUntilSaved();
    for (let i = 0; i < walls; i++) {
      await author.addWall(i % 8, Math.floor(i / 8) * 2);
      await author.waitUntilSaved();
    }
    // Operations are written right after they are accepted.
    await wait(300);
    return {
      mid: await author.mid(),
      secret: await author.secret(),
      content: await author.content(),
      author,
    };
  }

  // Makes it seem like a map was last modified a long time ago.
  async function age(mid, days = 100) {
    const map = await read(`maps/${mid}`);
    const time = Date.now() - days * DAY;
    map.metadata.created = time;
    const {fullMap, latestOperation} = map.payload;
    if (fullMap && fullMap.props && fullMap.props.m) fullMap.props.m = time;
    if (latestOperation && latestOperation.p && latestOperation.p.m) {
      latestOperation.p.m.n = time;
    }
    await write(`maps/${mid}`, map);
  }

  // Maps from other tests would otherwise also be offloaded and restored.
  beforeEach(async () => {
    await write('maps', null);
    await deleteColdFiles();
  });

  async function offload(mid) {
    await setMode('on');
    await waitFor('the map is offloaded',
        async () => !(await read(`maps/${mid}/secret`)));
    assert(await isCold(mid));
    await setMode('off');
  }

  describe('editing', () => {
    it('saves new maps, and keeps lastModified updated', async () => {
      const {mid, secret, content} = await createMap({walls: 3});
      const operation = await read(`maps/${mid}/payload/latestOperation`);
      assert(Date.now() - operation.p.m.n < 20000);
      const viewer = await open({mid, secret});
      await viewer.waitForWalls('0,0', '1,0', '2,0');
      assert.deepStrictEqual(await viewer.content(), content);
    });

    it('updates lastModified when the full map is rewritten', async () => {
      const {mid} = await createMap();
      const fullMap = await waitFor('the full map is written',
          () => read(`maps/${mid}/payload/fullMap`));
      assert(fullMap.lastOpNum > 10);
      assert(Date.now() - fullMap.props.m < 20000);
    });

    it('loads and saves maps that were created by Mipui 1.0', async () => {
      const {mid, secret, content} = await createMap({old: true});
      const editor = await open({mid, secret});
      await editor.waitForWalls('5,2');
      assert.deepStrictEqual(await editor.content(), content);
      await editor.addWall(7, 7);
      await editor.waitUntilSaved();
      const viewer = await open({mid});
      await viewer.waitForWalls('5,2', '7,7');
    });

    it('keeps the edits of people editing at the same time', async () => {
      const {mid, secret, author} = await createMap({walls: 1});
      const other = await open({mid, secret});
      const keys = [];
      for (let i = 0; i < 6; i++) {
        await Promise.all([author.addWall(i, 4), other.addWall(i, 6)]);
        keys.push(`${i},4`, `${i},6`);
        await wait(200);
      }
      await Promise.all([author, other].map(c => c.waitForWalls(...keys)));
      const viewer = await open({mid});
      await viewer.waitForWalls(...keys);
    });

    it('undoes and redoes, including edits by other people', async () => {
      const {mid, secret, author} = await createMap({walls: 1});
      const other = await open({mid, secret});
      await other.addWall(5, 5);
      await author.waitForWalls('5,5');
      for (const isWall of [false, true]) {
        await (isWall ? author.redo() : author.undo());
        await author.waitUntilSaved();
        await waitFor('the other person sees it',
            async () => (await other.hasWalls('5,5')) == isWall);
        const operation = await read(`maps/${mid}/payload/latestOperation`);
        assert(Date.now() - operation.p.m.n < 20000);
      }
    });

    it('forks maps', async () => {
      const {mid, content} = await createMap();
      const viewer = await open({mid});
      await viewer.waitForWalls('5,2');
      await viewer.page.evaluate(
          () => new Promise(resolve => state.opCenter.fork(resolve)));
      const forkedMid = await viewer.mid();
      assert.notStrictEqual(forkedMid, mid);
      const {props} = await read(`maps/${forkedMid}/payload/fullMap`);
      assert(Date.now() - props.m < 20000);
      await viewer.addWall(7, 7);
      await viewer.waitUntilSaved();
      const forkViewer = await open({mid: forkedMid});
      await forkViewer.waitForWalls('5,2', '7,7');
      const originalViewer = await open({mid});
      await originalViewer.waitForWalls('5,2');
      assert.deepStrictEqual(await originalViewer.content(), content);
    });

    it('works together with pages still running Mipui 1.0', async () => {
      const {mid, secret, author} = await createMap({walls: 1});
      const old = await open({mid, secret, old: true});
      await author.addWall(5, 5);
      await old.waitForWalls('5,5');
      await old.undo();
      await old.waitUntilSaved();
      await waitFor('undo by the old page is seen',
          async () => !(await author.hasWalls('5,5')));
      await old.addWall(6, 6);
      await author.waitForWalls('6,6');
      await author.addWall(7, 7);
      await old.waitForWalls('7,7');
    });
  });

  describe('cold storage', () => {
    it('does nothing unless turned on', async () => {
      const {mid} = await createMap({walls: 1});
      await age(mid);
      await setMode(null);
      await wait(1500);
      assert(await read(`maps/${mid}/secret`));
    });

    it('offloads an old map and restores it when opened', async () => {
      const {mid, secret, content, author} = await createMap();
      await author.close();
      clients.length = 0;
      const recent = await createMap({walls: 1});
      await age(mid);
      await offload(mid);
      assert(await read(`maps/${recent.mid}/secret`), 'recent map is kept');

      // Anyone can open it, even without being able to edit.
      const viewer = await open({mid});
      await viewer.waitForWalls('5,2');
      assert.deepStrictEqual(await viewer.content(), content);
      await waitFor('it is ready',
          async () => (await viewer.status()) == 'Ready');
      assert(!(await isCold(mid)));
      const editor = await open({mid, secret});
      await editor.addWall(7, 7);
      await viewer.waitForWalls('7,7');
    });

    it('restores maps that were created by Mipui 1.0', async () => {
      const {mid, content} = await createMap({old: true});
      await age(mid);
      await offload(mid);
      const viewer = await open({mid});
      await viewer.waitForWalls('5,2');
      assert.deepStrictEqual(await viewer.content(), content);
    });

    it('restores a map once for several people', async () => {
      const {mid, content} = await createMap();
      await age(mid);
      await offload(mid);
      const viewers = await Promise.all([1, 2, 3].map(_ => open({mid})));
      for (const viewer of viewers) {
        await viewer.waitForWalls('5,2');
        assert.deepStrictEqual(await viewer.content(), content);
      }
    });

    it('saves edits to a map offloaded while it is open', async () => {
      const {mid, author} = await createMap();
      const viewer = await open({mid});
      await age(mid);
      await offload(mid);
      await author.addWall(6, 6);
      await author.addWall(7, 7);
      await author.waitUntilSaved();
      await viewer.waitForWalls('5,2', '6,6', '7,7');
      const newViewer = await open({mid});
      await newViewer.waitForWalls('5,2', '6,6', '7,7');
    });

    it('reports maps that do not exist', async () => {
      const viewer = await open({mid: 'nonexistent', waitUntilLoaded: false});
      await waitFor('loading fails',
          async () => (await viewer.status()) == 'Loading failed');
    });

    it('is not accessible by users', async () => {
      const {mid} = await createMap({walls: 1});
      await age(mid);
      await offload(mid);
      const response = await fetch(`${coldFileUrl(mid)}?alt=media`);
      assert.strictEqual(response.status, 403);
      for (const path of ['bookkeeping', 'bookkeeping/mode']) {
        assert.strictEqual(await database('GET', path, undefined, false), 401);
        assert.strictEqual(await database('PUT', path, 'on', false), 401);
      }
    });
  });

  describe('emergency', () => {
    it('brings everything back, and then Mipui 1.0 works', async () => {
      const maps = [
        await createMap(),
        await createMap({walls: 2}),
        await createMap({old: true}),
      ];
      for (const {mid} of maps) await age(mid);
      const before = await read('maps');
      await setMode('on');
      await waitFor('all maps are offloaded', async () => !(await read('maps')));

      await setMode('restoreAll');
      await waitFor('all maps are restored',
          async () => (await read('bookkeeping/mode')) == 'off');
      assert.deepStrictEqual(await read('maps'), before);

      for (const {mid, secret, content} of maps) {
        const editor = await open({mid, secret, old: true});
        await editor.waitForWalls(...Object.keys(content.content));
        assert.deepStrictEqual(await editor.content(), content);
        await editor.addWall(7, 7);
        await editor.waitUntilSaved();
        const viewer = await open({mid, old: true});
        await viewer.waitForWalls('7,7');
      }
    });

    it('loading and editing work when functions are down', async () => {
      const {mid, secret} = await createMap({walls: 1});
      const editor = await open({mid, secret});
      await editor.page.route('**/us-central1/**', route => route.abort());
      await editor.addWall(7, 7);
      const viewer = await open({mid});
      await viewer.waitForWalls('0,0', '7,7');
    });
  });
});
