// Adds the token images that are missing from public/app/assets/icons, and
// updates public/app/assets/game_icons.js accordingly.
//
// Usage, from the root of the repository:
//   git clone --depth 1 https://github.com/game-icons/icons.git <dir>
//   node scripts/update_game_icons.js <dir>
//
// This only ever adds. Maps refer to an image by the hash of its path, so an
// image that is moved, renamed or removed would disappear from existing maps.
// Images that were redrawn since are also left as they are, since otherwise
// existing maps would look different.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const ICONS_DIR = 'public/app/assets/icons';
const INDEX_FILE = path.join(ROOT, 'public/app/assets/game_icons.js');
const SITE = 'https://game-icons.net';
// These are backgrounds for other images, and have several colors.
const IGNORED_AUTHORS = ['badges'];

// Must never change, since the results are stored in maps.
function hashString(s) {
  // http://stackoverflow.com/a/15710692
  return s.split('').reduce((a, b) => {
    a = ((a << 5) - a) + b.charCodeAt(0);
    return a & a;
  }, 0);
}

function readIndex() {
  const source = fs.readFileSync(INDEX_FILE, 'utf8');
  return JSON.parse(
      source.slice(source.indexOf('['), source.lastIndexOf(']') + 1));
}

function writeIndex(icons) {
  icons.sort((icon1, icon2) => icon1.path < icon2.path ? -1 : 1);
  fs.writeFileSync(INDEX_FILE,
      `const gameIcons = ${JSON.stringify(icons, null, 2)}\n;`, 'utf8');
}

// Identifies an icon in the site and in its repository: "author/name".
function getKey(icon) {
  return `${icon.path.slice(ICONS_DIR.length + 1).split('/')[0]}/${icon.name}`;
}

// Identifies what an SVG looks like, regardless of its format and colors.
function getDrawing(svg) {
  return Array.from(svg.matchAll(/ d="([^"]+)"/g))
      .map(match => match[1].replace(/[\s,]+/g, ''))
      .filter(shape => shape != 'M00h512v512H0z')
      .join('|');
}

// Converts white on a black background to black on a transparent background.
function convertSvg(svg, key) {
  const result = svg.trim()
      .replace('<path d="M0 0h512v512H0z"/>', '')
      .replace(/fill="#fff"/g, 'fill="#000"');
  if (result.includes('M0 0h512v512H0z') || !result.includes('fill="#000"')) {
    throw new Error(`Unexpected format: ${key}`);
  }
  return result;
}

async function fetchPage(page) {
  const response = await fetch(`${SITE}/${page}`);
  if (!response.ok) throw new Error(`${page}: ${response.status}`);
  return response.text();
}

// Returns a map from the key of each icon to its tags. Tags are only available
// in the site, which has a page with all the icons of each tag.
async function fetchTags() {
  const tagsByKey = new Map();
  const tagLinks = (await fetchPage('tags.html')).matchAll(
      /href="\/tags\/([^"]+)\.html"/g);
  const tags = new Set(Array.from(tagLinks).map(match => match[1]));
  for (const tag of tags) {
    console.log(`Reading tag: ${tag}`);
    const iconLinks = (await fetchPage(`tags/${tag}.html`)).matchAll(
        /href="\/1x1\/([^"]+)\.html"/g);
    for (const key of new Set(Array.from(iconLinks).map(match => match[1]))) {
      tagsByKey.set(key, (tagsByKey.get(key) || []).concat(tag));
    }
    // Be nice to the site.
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  if (tagsByKey.size == 0) throw new Error('No tags, did the site change?');
  return tagsByKey;
}

// Returns the new icons in a clone of the repository of game-icons.net.
function findNewIcons(sourceDir, icons) {
  const keys = new Set(icons.map(getKey));
  const drawings = new Set(icons.map(
      icon => getDrawing(fs.readFileSync(path.join(ROOT, icon.path), 'utf8'))));
  const newIcons = [];
  const authors = fs.readdirSync(sourceDir, {withFileTypes: true})
      .filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
      .map(entry => entry.name)
      .filter(author => !IGNORED_AUTHORS.includes(author));
  for (const author of authors) {
    for (const file of fs.readdirSync(path.join(sourceDir, author))) {
      if (!file.endsWith('.svg')) continue;
      const name = file.replace('.svg', '');
      const key = `${author}/${name}`;
      if (keys.has(key)) continue;
      const svg = fs.readFileSync(path.join(sourceDir, author, file), 'utf8');
      if (drawings.has(getDrawing(svg))) {
        console.log(`Skipping, already exists with another name: ${key}`);
        continue;
      }
      const iconPath = `${ICONS_DIR}/${author}/originals/svg/000000/` +
          `transparent/${file}`;
      newIcons.push({
        svg: convertSvg(svg, key),
        icon: {path: iconPath, name, tags: [], hash: hashString(iconPath)},
      });
    }
  }
  return newIcons;
}

async function update(sourceDir) {
  const icons = readIndex();
  const newIcons = findNewIcons(sourceDir, icons);
  const allIcons = icons.concat(newIcons.map(({icon}) => icon));
  if (new Set(allIcons.map(icon => icon.hash)).size != allIcons.length) {
    throw new Error('Several icons have the same hash');
  }
  // Existing icons also get tags that were added since, as otherwise new tags
  // would only have the new icons.
  const tagsByKey = await fetchTags();
  allIcons.forEach(icon => {
    icon.tags = Array.from(
        new Set(icon.tags.concat(tagsByKey.get(getKey(icon)) || [])));
  });

  // Nothing is written until everything is known to be fine.
  newIcons.forEach(({icon, svg}) => {
    const file = path.join(ROOT, icon.path);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, svg, 'utf8');
  });
  writeIndex(allIcons);
  // Lists the authors, who must be credited.
  fs.copyFileSync(path.join(sourceDir, 'license.txt'),
      path.join(ROOT, ICONS_DIR, 'license.txt'));
  console.log(`Added ${newIcons.length} icons, now ${allIcons.length}. ` +
      'Without tags: ' + newIcons.filter(({icon}) => icon.tags.length == 0)
      .map(({icon}) => getKey(icon)).join(', '));
}

if (!process.argv[2]) {
  console.error('Usage: node scripts/update_game_icons.js <dir>');
  process.exit(1);
}
update(process.argv[2]).catch(error => {
  console.error(error);
  process.exit(1);
});
