// Tests of the collection of token images. Maps refer to an image by the hash
// of its path, so existing images must forever stay where they are.

const assert = require('assert');
const {execSync} = require('child_process');
const fs = require('fs');
const path = require('path');

const {addAppTest, addToolTest, emptyWalls, setUp} = require('./helpers');

const ROOT = path.resolve(__dirname, '../../..');
const INDEX_FILE = 'public/app/assets/game_icons.js';
const ICONS_DIR = 'public/app/assets/icons';
// The last commit of Mipui 1.0, which already had 3456 images.
const OLD_COMMIT = '3a0704b';

function parseIndex(source) {
  return new Function(`${source}; return gameIcons;`)();
}

function hashString(s) {
  return s.split('').reduce((a, b) => {
    a = ((a << 5) - a) + b.charCodeAt(0);
    return a & a;
  }, 0);
}

function listFiles(dir) {
  return fs.readdirSync(path.join(ROOT, dir), {withFileTypes: true})
      .flatMap(entry => (entry.isDirectory() ?
        listFiles(`${dir}/${entry.name}`) : [`${dir}/${entry.name}`]));
}

describe('game icons', () => {
  setUp();

  const icons =
      parseIndex(fs.readFileSync(path.join(ROOT, INDEX_FILE), 'utf8'));

  it('still has everything that Mipui 1.0 had', () => {
    const oldIcons = parseIndex(execSync(
        `git show ${OLD_COMMIT}:${INDEX_FILE}`,
        {cwd: ROOT, encoding: 'utf8', maxBuffer: 1e8}));
    assert.equal(oldIcons.length, 3456);
    const iconsByHash = new Map(icons.map(icon => [icon.hash, icon]));
    for (const {hash, path: iconPath, name, tags} of oldIcons) {
      const icon = iconsByHash.get(hash);
      assert(icon, `${iconPath} is missing`);
      assert.equal(icon.path, iconPath);
      assert.equal(icon.name, name);
      assert(tags.every(tag => icon.tags.includes(tag)), iconPath);
    }
    // The drawings themselves must remain the same as well.
    assert.equal(execSync(
        `git diff --name-status --diff-filter=a ${OLD_COMMIT} -- ` +
        `"${ICONS_DIR}/*.svg"`, {cwd: ROOT, encoding: 'utf8'}), '');
  });

  it('has a unique and correct hash for each image', () => {
    assert.equal(new Set(icons.map(icon => icon.hash)).size, icons.length);
    for (const icon of icons) assert.equal(icon.hash, hashString(icon.path));
  });

  it('lists exactly the images that exist', () => {
    assert.deepStrictEqual(
        icons.map(icon => icon.path).sort(),
        listFiles(ICONS_DIR).filter(file => file.endsWith('.svg')).sort());
  });

  it('only has images with a transparent background', () => {
    for (const icon of icons) {
      const svg = fs.readFileSync(path.join(ROOT, icon.path), 'utf8');
      assert(svg.startsWith('<svg '), icon.path);
      assert(!/M0 0h512v512H0z|fill="#fff"/.test(svg), icon.path);
    }
  });

  addToolTest('new images can be found and placed', {
    tool: ['Tokens', 'Black'],
    map: {walls: emptyWalls(4, 5)},
  }, async app => {
    for (const [name, ...cells] of [
      ['tavern-sign', '0,0', '1,1'],
      // From an artist that had no images before.
      ['elven-castle', '0,3', '1,4'],
      ['bunk-beds', '2,1', '3,2'],
    ]) {
      await app.page.fill('#tokenSelector input', name);
      await app.settle();
      await app.page.click(`#token_${name}`);
      await app.drag(...cells);
    }
    await app.leave();
    await app.capture();
  });

  addAppTest('categories have both existing and new images', {}, async app => {
    const names = await app.page.evaluate(() => {
      state.menu.tokenSelectedCategory_ = 'tower';
      state.menu.updateTokenSelectorSubmenu_();
      return state.menu.groups_.imageIconTools.items.map(
          item => item.gameIcon.name);
    });
    assert(names.includes('control-tower'));
    assert(names.includes('white-tower'));
  });
});
