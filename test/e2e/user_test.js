const assert = require('assert');
const {Mipui, database, read, wait, waitFor, write} = require('./helpers');

const PASSWORD = 'password1';

describe('users', () => {
  const mipui = new Mipui();
  const clients = [];
  const open = async options => {
    const client = await mipui.open(options);
    clients.push(client);
    return client;
  };
  let emailCount = 0;
  const newEmail = () => `user${Date.now()}${emailCount++}@example.com`;

  before(() => mipui.start());
  after(() => mipui.stop());
  afterEach(() => Promise.all(clients.splice(0).map(client => client.close())));

  async function createMap(client, title = 'My map') {
    await client.setTitle(title);
    await client.waitUntilSaved();
    await wait(300);
    return {mid: await client.mid(), secret: await client.secret()};
  }

  // Creates an account in a browser of its own.
  async function createAccount() {
    const email = newEmail();
    const client = await open();
    await client.logIn(email, PASSWORD, true);
    return {email, client, uid: await client.uid()};
  }

  describe('accounts', () => {
    it('stay logged in when the page is reloaded', async () => {
      const {client, uid, email} = await createAccount();
      await client.reload();
      assert(await client.isLoggedIn());
      assert.equal(await client.uid(), uid);
      assert.equal(await client.page.textContent('#userStatus'), email);
    });

    it('new accounts keep the ID and the maps of the user', async () => {
      const client = await open();
      const uid = await client.uid();
      const {mid, secret} = await createMap(client);
      await client.logIn(newEmail(), PASSWORD, true);
      assert.equal(await client.uid(), uid);
      assert.equal(await read(`users/${uid}/secrets/${mid}`), secret);
    });

    it('logging in while editing a map keeps it editable', async () => {
      const {email, uid} = await createAccount();
      const client = await open();
      const first = await createMap(client);
      await client.page.goto(client.page.url().split('?')[0]);
      await waitFor('signed in', () => client.uid());
      const {mid, secret} = await createMap(client);
      await client.logIn(email, PASSWORD);
      assert.equal(await client.uid(), uid);
      await client.addWall(4, 4);
      await client.waitUntilSaved();
      const secrets = await read(`users/${uid}/secrets`);
      assert.equal(secrets[mid], secret);
      assert.equal(secrets[first.mid], first.secret);
      const viewer = await open({mid});
      await viewer.waitForWalls('4,4');
    });

    it('logging in never overrides what the account knows', async () => {
      const {email, uid} = await createAccount();
      const client = await open();
      await write(`users/${uid}/secrets/m1`, 'right');
      await write(`users/${await client.uid()}/secrets/m1`, 'wrong');
      await client.logIn(email, PASSWORD);
      assert.equal(await read(`users/${uid}/secrets/m1`), 'right');
    });

    it('logging out keeps the open map editable', async () => {
      const {client, uid} = await createAccount();
      const {mid} = await createMap(client);
      await client.page.evaluate(() => logOut());
      await waitFor('anonymous', async () =>
        !(await client.isLoggedIn()) && (await client.uid()) != uid);
      await client.addWall(4, 4);
      await client.waitUntilSaved();
      await (await open({mid})).waitForWalls('4,4');
    });

    it('other tabs notice logging in and out', async () => {
      const client = await open();
      const other = await mipui.openTab(client);
      await client.logIn(newEmail(), PASSWORD, true);
      await waitFor('other tab is logged in', () => other.isLoggedIn());
      await client.page.evaluate(() => logOut());
      await waitFor('other tab is logged out',
          async () => !(await other.isLoggedIn()));
      const uids = async () => [await client.uid(), await other.uid()];
      await waitFor('same user', async () => {
        const [uid, otherUid] = await uids();
        return uid == otherUid;
      });
    });

    it('a wrong password shows a message and can be retried', async () => {
      const {email, uid} = await createAccount();
      const client = await open();
      await client.submitLogIn(email, 'wrong password');
      await waitFor('message', async () => /Wrong email or password/.test(
          await client.page.textContent('.modal-dialog-message')));
      assert(!(await client.isLoggedIn()));
      await client.page.fill('.modal-dialog input[type=password]', PASSWORD);
      await client.page.press('.modal-dialog input[type=password]', 'Enter');
      await waitFor('logged in', () => client.isLoggedIn());
      assert.equal(await client.uid(), uid);
    });

    it('passwords can be changed', async () => {
      const {email, client} = await createAccount();
      await assert.rejects(client.page.evaluate(
          () => changePassword('wrong password', 'password2')));
      await client.page.evaluate(
          password => changePassword(password, 'password2'), PASSWORD);
      const other = await open();
      await other.logIn(email, 'password2');
    });

    it('deleting an account only leaves its maps', async () => {
      const {email, client, uid} = await createAccount();
      const {mid} = await createMap(client);
      await assert.rejects(
          client.page.evaluate(() => deleteAccount('wrong password')));
      assert(await read(`users/${uid}`));
      await client.page.evaluate(
          password => deleteAccount(password), PASSWORD);
      await waitFor('user data is deleted',
          async () => (await read(`users/${uid}`)) == null);
      assert(await read(`maps/${mid}/secret`));
      const other = await open();
      await other.submitLogIn(email, PASSWORD);
      await waitFor('message', async () => /Wrong email or password/.test(
          await other.page.textContent('.modal-dialog-message')));
    });

    it('logs in with Google, also when the account already exists', async () => {
      const email = newEmail();
      const logIn = async client => {
        // Everything is real other than the popup itself.
        await client.page.evaluate(email => {
          const user = firebase.auth().currentUser;
          user.linkWithPopup = () => user.linkWithCredential(
              firebase.auth.GoogleAuthProvider.credential(JSON.stringify(
                  {sub: email, email, email_verified: true})));
          new UserDialog().show();
        }, email);
        await client.page.click('.google-button');
        await waitFor('logged in', () => client.page.evaluate(
            () => isLoggedIn() && !state.dialog));
      };
      const client = await open();
      const uid = await client.uid();
      await logIn(client);
      assert.equal(await client.uid(), uid);
      assert.equal(await client.page.textContent('#userStatus'), email);
      assert(!(await client.page.evaluate(() => hasPassword())));

      const other = await open();
      const {mid, secret} = await createMap(other);
      await logIn(other);
      assert.equal(await other.uid(), uid);
      assert.equal(await read(`users/${uid}/secrets/${mid}`), secret);
    });

    it('user data is inaccessible to others', async () => {
      const {uid} = await createAccount();
      assert.equal(await database('GET', `users/${uid}`, undefined, false), 401);
    });
  });

  describe('stars', () => {
    const readStar = (uid, mid) => read(`users/${uid}/starred/${mid}`);
    const waitForStar = (uid, mid, condition) =>
      waitFor('star is up to date', async () => {
        const star = await readStar(uid, mid);
        return star && condition(star);
      });
    const clickMenu = (client, id) =>
      client.page.evaluate(id => document.getElementById(id).click(), id);

    it('maps created while logged in are starred', async () => {
      const {client, uid} = await createAccount();
      const {mid} = await createMap(client, 'First');
      await waitForStar(uid, mid, star => star.title == 'First' &&
          star.created && star.lastModified && star.starredAt);
      // Later changes are also reflected.
      await client.setTitle('Renamed');
      await waitForStar(uid, mid, star => star.title == 'Renamed');
      // So are forks.
      await client.page.evaluate(
          () => new Promise(resolve => state.opCenter.fork(resolve)));
      const forkMid = await client.mid();
      assert.notEqual(forkMid, mid);
      await waitForStar(uid, forkMid,
          star => star.title == 'Renamed' && star.created);
    });

    it('nothing is starred while logged out', async () => {
      const client = await open();
      await createMap(client);
      await wait(3500);
      assert.equal(await read(`users/${await client.uid()}/starred`), null);
    });

    it('being starred is not stored in the map', async () => {
      const {mid} = await createMap(await open());
      const {client, uid} = await createAccount();
      const before = await read(`maps/${mid}`);
      await client.page.goto(`${client.page.url().split('?')[0]}?mid=${mid}`);
      await waitFor('loaded', () => client.lastOpNum());
      await waitFor('logged in', () => client.isLoggedIn());
      await clickMenu(client, 'starButton');
      await waitForStar(uid, mid, star => star.title == 'My map');
      assert.deepEqual(await read(`maps/${mid}`), before);
    });

    it('unstarring requires confirmation and shows the URL', async () => {
      const {client, uid} = await createAccount();
      const {mid, secret} = await createMap(client);
      await waitForStar(uid, mid, star => star.created);
      await waitFor('menu is updated', () => client.page.evaluate(
          () => state.currentMapStar.isStarred()));
      await clickMenu(client, 'starButton');
      const url = await client.page.inputValue('.modal-dialog input');
      assert(url.endsWith(`/app/index.html?mid=${mid}&secret=${secret}`), url);
      await client.page.click('.modal-dialog-cancel-button');
      assert(await readStar(uid, mid));
      await clickMenu(client, 'starButton');
      await client.page.click('.modal-dialog-accept-button');
      await waitFor('unstarred', async () => !(await readStar(uid, mid)));
      // Further changes don't star it again.
      await client.addWall(4, 4);
      await client.waitUntilSaved();
      await wait(3500);
      assert.equal(await readStar(uid, mid), null);
      assert(await read(`maps/${mid}/secret`));
    });
  });

  describe('user page', () => {
    const rows = page => page.$$eval('#mapList tbody tr', rows =>
      rows.map(row => ({
        name: row.querySelector('a').textContent,
        url: row.querySelector('a').href,
        text: row.textContent,
      })));
    const waitForRows = (page, condition) =>
      waitFor('the list is right', async () => condition(await rows(page)));

    it('requires logging in', async () => {
      const client = await open();
      const {email, client: owner} = await createAccount();
      await createMap(owner, 'Mine');
      const {page} = await mipui.openTab(client, 'app/user.html');
      await page.waitForSelector('#loggedOut:not([hidden])');
      assert(await page.isHidden('#maps'));
      assert(await page.isHidden('#account'));
      await page.click('#logInButton');
      await page.fill('input[type=email]', email);
      await page.fill('input[type=password]', PASSWORD);
      await page.press('input[type=password]', 'Enter');
      await waitForRows(page, rows => rows.length == 1);
      assert.equal(await page.textContent('#email'), email);
      await page.click('#logOutButton');
      await page.waitForSelector('#loggedOut:not([hidden])');
      assert.equal((await rows(page)).length, 0);
    });

    it('lists maps with their details, even in cold storage', async () => {
      const {client, uid} = await createAccount();
      const {mid, secret} = await createMap(client, '<b>Dungeon</b>');
      await write(`users/${uid}/starred/mCold`, {
        title: 'Cold map', description: 'Deep down', created: 1e12,
        lastModified: 1.1e12, starredAt: 1.1e12,
      });
      const {page} = await mipui.openTab(client, 'app/user.html');
      await waitForRows(page, rows => rows.length == 2 &&
          rows[0].name == '<b>Dungeon</b>');
      const [first, second] = await rows(page);
      assert(first.url.endsWith(`?mid=${mid}&secret=${secret}`), first.url);
      assert.equal(second.name, 'Cold map');
      assert(second.url.endsWith('?mid=mCold'));
      assert(/read-only.*Deep down.*2001.*2004/.test(second.text), second.text);
      // The list notices changes made by others.
      const other = await open({mid, secret});
      await other.setTitle('Changed');
      await other.waitUntilSaved();
      await page.reload();
      await waitForRows(page, rows => rows.length == 2 &&
          rows[0].name == 'Changed');
      // Unstar.
      await page.click('[aria-label="Unstar Cold map"]');
      await page.click('.modal-dialog-accept-button');
      await waitForRows(page, rows => rows.length == 1);
      assert.equal(await read(`users/${uid}/starred/mCold`), null);
    });

    it('can star the maps opened before logging in', async () => {
      const {email} = await createAccount();
      const client = await open();
      await createMap(client, 'Before');
      await client.logIn(email, PASSWORD);
      const {page} = await mipui.openTab(client, 'app/user.html');
      await page.waitForSelector('#noMaps:not([hidden])');
      await page.click('#starAllButton');
      assert(/^1 map will/.test(await page.textContent('.modal-dialog-text')));
      await page.click('.modal-dialog-accept-button');
      await waitForRows(page, rows => rows.length == 1 &&
          rows[0].name == 'Before');
      assert(await page.isDisabled('#starAllButton'));
    });

    it('changes the password and deletes the account', async () => {
      const {client, uid} = await createAccount();
      await createMap(client);
      const {page} = await mipui.openTab(client, 'app/user.html');
      await page.click('#changePasswordButton');
      const inputs = await page.$$('.modal-dialog input');
      await inputs[0].fill(PASSWORD);
      await inputs[1].fill('123');
      await page.click('.modal-dialog-accept-button');
      await waitFor('message', async () => /at least 6/.test(
          await page.textContent('.modal-dialog-message')));
      await inputs[1].fill('password2');
      await page.click('.modal-dialog-accept-button');
      await page.waitForSelector('.modal-dialog', {state: 'detached'});
      await page.click('#deleteAccountButton');
      await page.fill('.modal-dialog input', 'password2');
      await page.click('.modal-dialog-accept-button');
      await page.waitForSelector('#loggedOut:not([hidden])');
      assert.equal(await read(`users/${uid}`), null);
    });
  });
});
