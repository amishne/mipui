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

    it('user data is inaccessible to others', async () => {
      const {uid} = await createAccount();
      assert.equal(await database('GET', `users/${uid}`, undefined, false), 401);
    });
  });
});
