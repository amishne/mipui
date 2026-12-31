// Serves the web app and connects it to the Firebase emulators.

const {execSync} = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const {chromium} = require('playwright');

const ROOT = path.resolve(__dirname, '../..');
// The last commit of Mipui 1.0, to test moving from and back to it.
const OLD_COMMIT = '3a0704b';
const DATABASE = `http://${process.env.FIREBASE_DATABASE_EMULATOR_HOST}`;
const STORAGE = `http://${process.env.FIREBASE_STORAGE_EMULATOR_HOST}`;
const AUTH = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`;
const NAMESPACE = 'demo-mipui';
const CONTENT_TYPES = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
};
if ([DATABASE, STORAGE, AUTH].some(url => url.endsWith('undefined'))) {
  throw new Error('Must run with emulators, use: npm test');
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(description, callback, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const result = await callback();
    if (result) return result;
    await wait(100);
  }
  throw new Error(`Timed out waiting until ${description}`);
}

// Direct access to the database, bypassing the rules unless asked not to.
async function database(method, dbPath, value, asAdmin = true) {
  const response = await fetch(`${DATABASE}/${dbPath}.json?ns=${NAMESPACE}`, {
    method,
    headers: asAdmin ? {Authorization: 'Bearer owner'} : {},
    body: value === undefined ? undefined : JSON.stringify(value),
  });
  if (asAdmin && !response.ok) throw new Error(await response.text());
  return asAdmin ? response.json() : response.status;
}
const read = dbPath => database('GET', dbPath);
const write = (dbPath, value) => database('PUT', dbPath, value);

function coldFileUrl(mid) {
  const file = encodeURIComponent(`maps/${mid}.mipui`);
  return `${STORAGE}/v0/b/demo-mipui.appspot.com/o/${file}`;
}
async function isCold(mid) {
  const response = await fetch(
      coldFileUrl(mid), {headers: {Authorization: 'Bearer owner'}});
  return response.ok;
}

async function deleteColdFiles() {
  const bucket = `${STORAGE}/v0/b/demo-mipui.appspot.com/o`;
  const headers = {Authorization: 'Bearer owner'};
  const {items = []} = await (await fetch(bucket, {headers})).json();
  for (const {name} of items) {
    await fetch(`${bucket}/${encodeURIComponent(name)}`,
        {method: 'DELETE', headers});
  }
}

// Firebase returns objects with small numeric keys as arrays, for example {1: x}
// is returned as [null, x]. Mipui treats both the same.
function normalize(value) {
  if (!value || typeof value != 'object') return value;
  const result = {};
  for (const key of Object.keys(value)) {
    if (value[key] != null) result[key] = normalize(value[key]);
  }
  return result;
}

// Replaces text in a source file, making sure that the text is still there.
function replace(source, from, to) {
  if (!source.includes(from)) throw new Error(`Can't find in source: ${from}`);
  return source.replace(from, to);
}

function serve(publicDir, isOld) {
  const server = http.createServer((request, response) => {
    const file = path.join(publicDir, request.url.split('?')[0]);
    if (!file.startsWith(publicDir) || !fs.existsSync(file) ||
        fs.statSync(file).isDirectory()) {
      response.writeHead(404);
      response.end();
      return;
    }
    let content = fs.readFileSync(file);
    // Where the app connects to Firebase.
    if (file.endsWith(path.join('app', isOld ? 'init.js' : 'user.js'))) {
      content = replace(content.toString(), 'firebase.initializeApp(config);', `
        firebase.initializeApp({
          apiKey: 'x',
          projectId: 'demo-mipui',
          databaseURL: '${DATABASE}?ns=${NAMESPACE}',
        });
        firebase.auth().useEmulator('${AUTH}');
        if (firebase.functions) {
          firebase.functions().useEmulator('127.0.0.1', 5001);
        }`);
    }
    if (isOld && file.endsWith(path.join('app', 'user.js'))) {
      // Version 1.0 used an older SDK, which can't connect to the emulators.
      content = replace(content.toString(),
          '.then(user => { userChanged(user);',
          '.then(({user}) => { userChanged(user);');
    }
    response.writeHead(200, {
      'Content-Type':
          CONTENT_TYPES[path.extname(file)] || 'application/octet-stream',
    });
    response.end(content);
  });
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      resolve({server, url: `http://127.0.0.1:${server.address().port}`});
    });
  });
}

class Mipui {
  async start() {
    this.oldDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mipui-old-'));
    const archive = path.join(this.oldDir, 'old.tar');
    execSync(`git archive -o "${archive}" ${OLD_COMMIT} public/app`,
        {cwd: ROOT});
    execSync('tar -xf old.tar', {cwd: this.oldDir});
    this.current = await serve(path.join(ROOT, 'public'), false);
    this.old = await serve(path.join(this.oldDir, 'public'), true);
    this.browser = await chromium.launch();
    // The emulator doesn't apply the rules to this namespace by itself.
    const response =
        await fetch(`${DATABASE}/.settings/rules.json?ns=${NAMESPACE}`, {
          method: 'PUT',
          headers: {Authorization: 'Bearer owner'},
          body: fs.readFileSync(
              path.join(ROOT, 'firebase/database.rules.json'), 'utf8'),
        });
    if (!response.ok) throw new Error(await response.text());
  }

  async stop() {
    if (this.browser) await this.browser.close();
    for (const site of [this.current, this.old]) {
      if (site) site.server.close();
    }
    fs.rmSync(this.oldDir, {recursive: true, force: true});
  }

  // Opens the app as a new user.
  async open({mid, secret, old = false, waitUntilLoaded = true} = {}) {
    const context = await this.browser.newContext();
    // Applies to all the tabs.
    await context.route(url => url.hostname != '127.0.0.1', route => {
      const url = route.request().url();
      const sdk = url.match(/firebasejs\/[\d.]+\/(firebase-\w+\.js)$/);
      if (sdk) {
        return route.fulfill(
            {path: path.join(__dirname, 'node_modules/firebase', sdk[1])});
      }
      // Only used by version 1.0.
      if (url.endsWith('firebaseui.js')) {
        return route.fulfill({
          contentType: 'text/javascript',
          body: `firebaseui = {auth: {
            AuthUI: function() {}, AnonymousAuthProvider: {PROVIDER_ID: 'x'},
          }};`,
        });
      }
      return route.abort();
    });
    const page = await context.newPage();
    let query = '';
    if (mid) query += `?mid=${mid}`;
    if (secret) query += `&secret=${secret}`;
    const {url} = old ? this.old : this.current;
    await page.goto(`${url}/app/index.html${query}`);
    const client = new Client(page);
    await waitFor('signed in', () => page.evaluate(() => !!state.user));
    if (mid && waitUntilLoaded) {
      await waitFor('map is loaded', async () =>
        (await client.lastOpNum()) > 0);
    }
    return client;
  }

  // Opens the app in another tab of an existing user.
  async openTab(client, path = 'app/index.html') {
    const page = await client.page.context().newPage();
    await page.goto(`${this.current.url}/${path}`);
    await waitFor('signed in', () => page.evaluate(() => !!state.user));
    return new Client(page);
  }
}

// A person using the app.
class Client {
  constructor(page) { this.page = page; }

  close() { return this.page.context().close(); }
  uid() { return this.page.evaluate(() => state.user && state.user.uid); }
  isLoggedIn() { return this.page.evaluate(() => isLoggedIn()); }

  async reload() {
    await this.page.reload();
    await waitFor('signed in', () => this.uid());
  }

  // Logs in using the actual dialog. Doesn't wait for it to succeed.
  async submitLogIn(email, password, isNewAccount = false) {
    await this.page.evaluate(() => new UserDialog().show());
    if (isNewAccount) await this.page.click('text="Create an account"');
    await this.page.fill('.modal-dialog input[type=email]', email);
    await this.page.fill('.modal-dialog input[type=password]', password);
    await this.page.click('.modal-dialog-accept-button');
  }

  async logIn(email, password, isNewAccount = false) {
    await this.submitLogIn(email, password, isNewAccount);
    await waitFor('logged in', () => this.page.evaluate(
        () => isLoggedIn() && !state.dialog));
  }

  mid() { return this.page.evaluate(() => state.getMid()); }
  secret() { return this.page.evaluate(() => state.getSecret()); }
  lastOpNum() { return this.page.evaluate(() => state.getLastOpNum() || 0); }
  status() {
    return this.page.evaluate(() => (state.opCenter.status_ || {}).text);
  }

  // Everything in the map, other than bookkeeping.
  async content() {
    const {props = {}, content = {}} = await this.page.evaluate(
        () => JSON.parse(JSON.stringify(state.pstate_)));
    delete props.m;
    return normalize({props, content});
  }

  addWall(row, column) {
    return this.page.evaluate(key => {
      state.theMap.cells.get(key).setLayerContent(ct.walls, {
        [ck.kind]: ct.walls.smooth.id,
        [ck.variation]: ct.walls.smooth.square.id,
      }, true);
      state.opCenter.recordOperationComplete();
    }, `${row},${column}`);
  }

  setTitle(title) {
    return this.page.evaluate(title => {
      state.setProperty(pk.title, title, true);
      state.opCenter.recordOperationComplete();
    }, title);
  }

  undo() { return this.page.evaluate(() => state.opCenter.undo()); }
  redo() { return this.page.evaluate(() => state.opCenter.redo()); }

  hasWalls(...keys) {
    return this.page.evaluate(keys => keys.every(key =>
      state.theMap.cells.get(key).hasLayerContent(ct.walls)), keys);
  }

  waitForWalls(...keys) {
    return waitFor(`there are walls in ${keys.join(' ')}`,
        () => this.hasWalls(...keys));
  }

  waitUntilSaved() {
    return waitFor('everything is saved', () => this.page.evaluate(() =>
      state.opCenter.pendingLocalOperations_.length == 0 &&
      state.opCenter.currentOperation_.length == 0 && !!state.getMid()));
  }
}

module.exports = {
  Mipui, ROOT, coldFileUrl, database, deleteColdFiles, isCold, read, wait,
  waitFor, write,
};
