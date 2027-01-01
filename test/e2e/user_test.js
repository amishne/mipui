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

  // Opens a map using its read-only URL, in another tab of the same user.
  async function openForViewing(client, mid) {
    const viewer = await mipui.openTab(client, `app/index.html?mid=${mid}`);
    await waitFor('loaded', () => viewer.lastOpNum());
    return viewer;
  }

  describe('the same map open for editing and for viewing', () => {
    // Whether the map can be edited, both according to the state and according
    // to what's shown.
    const canEdit = client => client.page.evaluate(() => {
      const isEditor =
          document.getElementById('theMap').classList.contains('editor-view');
      if (isEditor == !!state.isReadOnly()) throw new Error('Inconsistent');
      return isEditor;
    });

    it('only depends on the URL, even though the user knows the secret',
        async () => {
          const {client, uid} = await createAccount();
          const {mid, secret} = await createMap(client);
          const viewer = await openForViewing(client, mid);
          const check = async key => {
            assert(await canEdit(client));
            assert(!(await canEdit(viewer)));
            await client.addWall(...key.split(','));
            await client.waitUntilSaved();
            await viewer.waitForWalls(key);
          };
          await check('2,2');
          await viewer.reload();
          await waitFor('loaded', () => viewer.lastOpNum());
          await check('3,3');
          await client.reload();
          await waitFor('loaded', () => client.lastOpNum());
          await check('4,4');
          assert.equal(await read(`users/${uid}/secrets/${mid}`), secret);

          // Logging out applies to both.
          await viewer.page.evaluate(() => logOut());
          await waitFor('same anonymous user', async () => {
            const uids = [await client.uid(), await viewer.uid()];
            return uids[0] != uid && uids[0] == uids[1];
          });
          await check('5,5');
        });

    it('nothing in the menus changes the map when viewing', async () => {
      const {client} = await createAccount();
      const {mid} = await createMap(client);
      const viewer = await openForViewing(client, mid);
      const inputs =
          ['#mapTitle input', '#mapLongDesc textarea', '#mapTheme select'];
      const isDisabled = ({page}, selector) =>
        page.$eval(selector, element => element.disabled);
      for (const selector of inputs) {
        assert(await isDisabled(viewer, selector), selector);
        assert(!(await isDisabled(client, selector)), selector);
      }

      // Forking creates a map that can be edited.
      await viewer.page.evaluate(
          () => new Promise(resolve => state.opCenter.fork(resolve)));
      assert.notEqual(await viewer.mid(), mid);
      assert(await canEdit(viewer));
      for (const selector of inputs) {
        assert(!(await isDisabled(viewer, selector)), selector);
      }
    });
  });

  describe('accounts', () => {
    it('stay logged in when the page is reloaded', async () => {
      const {client, uid, email} = await createAccount();
      await client.reload();
      assert(await client.isLoggedIn());
      assert.equal(await client.uid(), uid);
      assert.equal(
          await client.page.textContent('#userStatus'), 'Logged in');
      assert.equal(
          await client.page.evaluate(() => getUserEmail()), email);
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
      assert.equal(
          await client.page.textContent('#userStatus'), 'Logged in');
      assert.equal(
          await client.page.evaluate(() => getUserEmail()), email);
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

    it('tabs with the same map do not override each other', async () => {
      const {client, uid} = await createAccount();
      const {mid, secret} = await createMap(client);
      await waitForStar(uid, mid, star => star.lastModified && star.created);
      const other = await mipui.openTab(
          client, `app/index.html?mid=${mid}&secret=${secret}`);
      await waitFor('loaded', () => other.lastOpNum());
      await other.page.evaluate(() => {
        window.stars = [];
        getStarredRef(state.getMid()).on('value', data => {
          window.stars.push(data.val().lastModified || null);
        });
      });
      await wait(7000);
      const stars = await other.page.evaluate(() => window.stars);
      // At most a single update after loading, and never without a date.
      assert(stars.length <= 2, JSON.stringify(stars));
      assert(stars.every(lastModified => lastModified));
    });

    for (const [test, params] of [
      [' in a canvas', '&canvas=yes'], [' without a canvas', '&canvas=no'],
    ]) {
      it(`minimaps show the map as it appears to the user${test}`, async () => {
        const cover = (client, key) => client.page.evaluate(key => {
          state.theMap.cells.get(key).setLayerContent(ct.mask, {
            [ck.kind]: ct.mask.hidden.id,
            [ck.variation]: ct.mask.hidden.black.id,
          }, true);
          state.opCenter.recordOperationComplete();
        }, key);
        // The color of a cell in the minimap, as [red, green, blue].
        const getColor = async (client, key) => {
          const uid = await client.uid();
          const mid = await client.mid();
          // Don't wait for it to happen by itself.
          await waitFor('minimap', async () => {
            await client.page.evaluate(
                () => state.currentMapStar.updateMinimap_());
            return read(`users/${uid}/minimaps/${mid}`);
          });
          assert((await readStar(uid, mid)).minimapAt);
          return client.page.evaluate(async key => {
            const image = new Image();
            image.src = await readMinimap(state.getMid());
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = image.width;
            canvas.height = image.height;
            const context = canvas.getContext('2d');
            context.drawImage(image, 0, 0);
            const cell = state.theMap.cells.get(key);
            const scale = image.width / state.theMap.mapWidth;
            return Array.from(context.getImageData(
                (cell.offsetLeft + cell.width / 2) * scale,
                (cell.offsetTop + cell.height / 2) * scale, 1, 1).data)
                .slice(0, 3);
          }, key);
        };
        // What cells that are hidden from the user look like.
        const isHidden = color =>
          color.every(value => Math.abs(value - 50) < 10);

        const {client: author} = await createAccount();
        const {mid} = await createMap(author);
        await author.addWall(2, 2);
        await author.addWall(6, 6);
        await cover(author, '6,6');
        await author.waitUntilSaved();
        const {client: viewer, uid} = await createAccount();
        await viewer.page.goto(
            `${viewer.page.url().split('?')[0]}?mid=${mid}${params}`);
        await waitFor('loaded', () => viewer.lastOpNum());
        await waitFor('logged in', () => viewer.isLoggedIn());
        await clickMenu(viewer, 'starButton');
        await waitForStar(uid, mid, star => star.starredAt);

        assert(!isHidden(await getColor(author, '2,2')));
        assert(!isHidden(await getColor(author, '6,6')));
        assert(!isHidden(await getColor(viewer, '2,2')));
        assert(isHidden(await getColor(viewer, '6,6')));
        assert.notDeepEqual(
            await getColor(author, '2,2'), await getColor(author, '9,9'));

        // Unstarring also removes it.
        await viewer.page.evaluate(() => unstarMap(state.getMid()));
        await waitFor('no minimap',
            async () => !(await read(`users/${uid}/minimaps/${mid}`)));
      });
    }

    it('minimaps show what is hidden if the map is also open for viewing',
        async () => {
          const {client, uid} = await createAccount();
          const {mid} = await createMap(client);
          await waitForStar(uid, mid, star => star.minimapAt);
          const viewer = await openForViewing(client, mid);
          const counts = [];
          for (const {page} of [client, viewer]) {
            await page.evaluate(() => {
              window.minimapCount = 0;
              const original = saveMinimap;
              saveMinimap = (...args) => {
                window.minimapCount++;
                return original(...args);
              };
            });
          }
          await client.addWall(3, 3);
          await viewer.waitForWalls('3,3');
          await wait(5000);
          for (const {page} of [client, viewer]) {
            counts.push(await page.evaluate(() => window.minimapCount));
          }
          assert.deepEqual(counts, [1, 0]);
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

    it('keeps title and description on maps without a fullMap', async () => {
      const {client, uid} = await createAccount();
      // Op 1: title. Op 2: description. Op 3: wall (no fullMap rewrite yet).
      const {mid, secret} = await createMap(client, 'Keep Title');
      await client.page.evaluate(() => {
        state.setProperty(pk.longDescription, 'Keep Desc', true);
        state.opCenter.recordOperationComplete();
      });
      await client.waitUntilSaved();
      await client.addWall(4, 4);
      await client.waitUntilSaved();
      assert.equal(await read(`maps/${mid}/payload/fullMap`), null);
      // Wait for handleOperationSendSuccess_ to finish writing operations/2.
      await waitFor('operations written', () =>
        read(`maps/${mid}/payload/operations/2/p`));

      const details = await client.page.evaluate(
          mid => readMapDetails(mid), mid);
      assert.equal(details.title, 'Keep Title');
      assert.equal(details.description, 'Keep Desc');
      assert(details.created);
      assert(details.lastModified);

      const {page} = await mipui.openTab(client, 'app/user.html');
      const waitForRow = condition => waitFor('row matches', async () => {
        const text = await page.textContent('#mapList tbody tr');
        return text && condition(text);
      });
      await waitForRow(t =>
        t.includes('Keep Title') && t.includes('Keep Desc'));

      // Remote edits on a <12-op map update lastModified and the star entry.
      const other = await open({mid, secret});
      await other.setTitle('Remote Title');
      await other.addWall(5, 5);
      await other.waitUntilSaved();
      const remoteTime =
          await read(`maps/${mid}/payload/latestOperation/p/m/n`);
      await waitFor('client gets remote lastModified', async () =>
        (await client.page.evaluate(
            () => state.getProperty(pk.lastModified))) >= remoteTime);
      await waitForStar(uid, mid, star => star.title == 'Remote Title' &&
          star.description == 'Keep Desc' && star.lastModified >= remoteTime);
      await page.reload();
      await waitForRow(
          t => t.includes('Remote Title') && t.includes('Keep Desc'));
    });

    it('updates minimap 3s after edits stop', async () => {
      const {client, uid} = await createAccount();
      const {mid} = await createMap(client, 'Debounce');
      await waitForStar(uid, mid, star => star.minimapAt);
      const firstMinimapAt = (await readStar(uid, mid)).minimapAt;

      await client.addWall(2, 2);
      await client.waitUntilSaved();
      await wait(1500);
      assert.equal((await readStar(uid, mid)).minimapAt, firstMinimapAt);

      await client.addWall(3, 3);
      await client.waitUntilSaved();
      await wait(1500);
      // Should still be waiting because the 3s timer reset on the second edit.
      assert.equal((await readStar(uid, mid)).minimapAt, firstMinimapAt);

      await waitForStar(uid, mid, star => star.minimapAt > firstMinimapAt);
    });
  });

  describe('user page', () => {
    const rows = page => page.$$eval('#mapList tbody tr', rows =>
      rows.map(row => ({
        name: row.querySelector('.map-name').textContent,
        url: row.querySelector('.map-name').href,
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
