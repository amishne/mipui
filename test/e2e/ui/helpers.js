// Runs the web app without Firebase, controls it using actual mouse, keyboard
// and touch events, and compares how the map looks to stored screenshots.
//
// Tests describe cells as 'row,column'. The dividers between cells are at the
// halves: '2,3.5' is between columns 3 and 4, and '2.5,3.5' is a corner.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const {chromium} = require('playwright');
const {ct, ck, pk} = require('../../../public/app/content.js');

const ROOT = path.resolve(__dirname, '../../..');
const SCREENSHOTS = path.join(__dirname, 'screenshots');
const shouldUpdateScreenshots = () => !!process.env.UPDATE_SCREENSHOTS;
// Whether to test the app when it renders to a canvas, which is the default,
// rather than to DOM elements. The screenshots are the same, since users
// shouldn't notice any difference.
const shouldUseCanvas = () => !process.env.WITHOUT_CANVAS;
// Where to find what went wrong when screenshots differ.
const OUTPUT =
    path.join(__dirname, 'output', shouldUseCanvas() ? 'canvas' : 'dom');

// How different screenshots are allowed to be. The same browser always creates
// the exact same images, so this is only for other browsers and platforms.
const TOLERANCE = {
  // The difference between colors that is ignored, out of 255.
  color: 8,
  // The part of the pixels that may have a larger difference than that.
  pixels: 0.0005,
};
// The same for comparing a canvas to DOM elements, which is also what happens
// when testing without a canvas, since it's used for the screenshots. Browsers smooth edges and
// shrink pictures a bit differently in each of them, which is only visible when
// magnified, or when zoomed out so far that there aren't many details left.
const CANVAS_TOLERANCE = {color: 24, pixels: 0.001};
const ZOOMED_OUT_CANVAS_TOLERANCE = {color: 48, pixels: 0.015};

function getCanvasTolerance(zoom) {
  return zoom < 1 ? ZOOMED_OUT_CANVAS_TOLERANCE : CANVAS_TOLERANCE;
}

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
};

// Replaces Firebase. The user is signed in, but the server never responds to
// anything, so everything the app does remains in the page.
function createFakeFirebase() {
  const silent = new Proxy(function() {}, {
    get: () => silent,
    apply: () => silent,
  });
  window.firebase = {
    initializeApp: () => {},
    auth: () => ({
      currentUser: null,
      onIdTokenChanged: callback => setTimeout(() => callback(
          {uid: 'test', isAnonymous: true, providerData: []}), 0),
    }),
    database: () => silent,
    functions: () => silent,
  };
  window.firebase.database.enableLogging = () => {};
  window.firebase.database.ServerValue = {TIMESTAMP: 0};
}

// The same font everywhere, since otherwise text would look different in each
// operating system.
const FONT_FACE = `@font-face {
  font-family: "test font";
  src: url("data:font/woff2;base64,${fs.readFileSync(path.join(ROOT,
      'public/app/assets/fonts/ibm_plex_sans_condensed_600.woff2'), 'base64')}");
}`;

function serveApp() {
  const publicDir = path.join(ROOT, 'public');
  const server = http.createServer((request, response) => {
    const file = path.join(
        publicDir, decodeURIComponent(request.url.split('?')[0]));
    if (!file.startsWith(publicDir) || !fs.existsSync(file) ||
        fs.statSync(file).isDirectory()) {
      response.writeHead(404);
      response.end();
      return;
    }
    let content = fs.readFileSync(file);
    if (file.endsWith(path.join('app', 'grid.css'))) {
      content = content.toString();
      assert(content.includes('font-family: sans-serif'));
      content = content.replace(
          /font-family: sans-serif/g, 'font-family: "test font"');
    }
    response.writeHead(200, {
      'Content-Type':
          CONTENT_TYPES[path.extname(file)] || 'application/octet-stream',
    });
    response.end(content);
  });
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

// It isn't a module, and only exists in the app as a global.
const themes = new Function(`
  ${fs.readFileSync(path.join(ROOT, 'public/app/themes.js'), 'utf8')}
  return themes;
`)();

// The app has a separate mode for phones.
const PHONE = {
  viewport: {width: 400, height: 800}, isMobile: true, hasTouch: true,
};

// Has a touch screen, but isn't in the mode for phones.
const TOUCH_LAPTOP = {viewport: {width: 1000, height: 800}, hasTouch: true};

let server = null;
let browser = null;
// Compares screenshots.
let comparisonPage = null;

// Each file with tests should call this once, inside its top "describe".
function setUp() {
  before(async () => {
    server = await serveApp();
    browser = await chromium.launch();
    comparisonPage = await browser.newPage();
  });
  after(async () => {
    if (browser) await browser.close();
    if (server) server.close();
  });
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// ---------------------------------------------------------------------------
// Describing maps
// ---------------------------------------------------------------------------

// '2,3.5' -> '2,3:2,4', which is how the app names cells.
function toKey(cell) {
  const [row, column] = cell.split(',').map(Number);
  if (Number.isInteger(row) && Number.isInteger(column)) return cell;
  return `${Math.floor(row)},${Math.floor(column)}:` +
      `${Math.ceil(row)},${Math.ceil(column)}`;
}

// '2,3:2,4' -> '2,3.5'.
function fromKey(key) {
  const parts = key.split(':').map(part => part.split(',').map(Number));
  const last = parts[parts.length - 1];
  return `${(parts[0][0] + last[0]) / 2},${(parts[0][1] + last[1]) / 2}`;
}

const CELL_FIELDS = ['startCell', 'endCell'];

// {[ck.kind]: 0, [ck.variation]: 1, [ck.endCell]: '1,2'} ->
// 'door.double endCell=1,2'.
function describeContent(layer, content) {
  const kind = layer.children[content[ck.kind]];
  const variation = kind.children[content[ck.variation]];
  let result = `${kind.name}.${variation.name}`;
  for (const field of Object.keys(ck).slice(2)) {
    const value = content[ck[field]];
    if (value == null) continue;
    result +=
        ` ${field}=${CELL_FIELDS.includes(field) ? fromKey(value) : value}`;
  }
  return result;
}

// The opposite of describeContent. Values can't include spaces.
function parseContent(layer, description) {
  const [type, ...fields] = description.split(' ');
  const [kindName, variationName] = type.split('.');
  const kind = layer[kindName];
  const content = {
    [ck.kind]: kind.id,
    [ck.variation]: kind[variationName].id,
  };
  for (const field of fields) {
    const [name, value] = field.split('=');
    assert(ck[name], `Unknown field: ${name}`);
    content[ck[name]] = CELL_FIELDS.includes(name) ? toKey(value) :
      (name == 'connections' ? Number(value) : value);
  }
  return content;
}

// Walls are described by a drawing, with one character for each cell and
// divider.
const WALLS = {'#': 'square', '/': 'angled', 'o': 'oval', '.': null};

const parseWalls = walls =>
  walls.trim().split('\n').map(line => line.trim().split(''));

const positionToCell = (row, column) => `${row / 2 - 0.5},${column / 2 - 0.5}`;

// Creates the state of a map:
//   walls: a drawing, as described above. Also determines the map's size.
//   contents: everything else, for example
//       {'1,2': {text: 'text.standard text=Hi'}}.
//   props: for example {theme: 1}.
//   base: an existing state to use instead of the drawing and the contents.
function createState({walls, contents = {}, props = {}, base}) {
  const pstate = base ? JSON.parse(JSON.stringify(base)) :
    createStateFromDrawing(walls, contents);
  for (const name of Object.keys(props)) pstate.props[pk[name]] = props[name];
  return pstate;
}

function createStateFromDrawing(walls, contents) {
  const content = {};
  const set = (cell, layerName, description) => {
    const key = toKey(cell);
    if (!content[key]) content[key] = {};
    content[key][ct[layerName].id] = parseContent(ct[layerName], description);
  };
  const drawing = parseWalls(walls);
  drawing.forEach((line, row) => {
    assert.equal(line.length, drawing[0].length, 'Uneven lines in the drawing');
    line.forEach((character, column) => {
      assert(character in WALLS, `Unknown wall: ${character}`);
      if (WALLS[character]) {
        set(positionToCell(row, column), 'walls', `smooth.${WALLS[character]}`);
      }
    });
  });
  for (const cell of Object.keys(contents)) {
    for (const layerName of Object.keys(contents[cell])) {
      set(cell, layerName, contents[cell][layerName]);
    }
  }
  return {
    ver: '2.0',
    props: {
      [pk.lastRow]: (drawing.length - 1) / 2,
      [pk.lastColumn]: (drawing[0].length - 1) / 2,
    },
    content,
    lastOpNum: 0,
  };
}

// Creates a drawing without walls.
function emptyWalls(rows, columns) {
  return Array(2 * rows + 1).fill('.'.repeat(2 * columns + 1)).join('\n');
}

// Splits the state of a map to the drawing of its walls and everything else.
function describeState(pstate) {
  const get = (property, defaultValue) =>
    pstate.props[pk[property]] || defaultValue;
  const [firstRow, firstColumn] = [get('firstRow', 0), get('firstColumn', 0)];
  const [lastRow, lastColumn] = [get('lastRow', 20), get('lastColumn', 20)];
  const walls = [];
  for (let row = firstRow - 0.5; row < lastRow; row += 0.5) {
    let line = '';
    for (let column = firstColumn - 0.5; column < lastColumn; column += 0.5) {
      const cell = pstate.content[toKey(`${row},${column}`)];
      const wall = cell && cell[ct.walls.id];
      const type =
          wall ? ct.walls.smooth.children[wall[ck.variation]].name : null;
      line += Object.keys(WALLS).find(key => WALLS[key] == type);
    }
    walls.push(line);
  }
  const contents = {};
  for (const key of Object.keys(pstate.content)) {
    for (const layer of ct.children) {
      const content = pstate.content[key][layer.id];
      if (!content || layer == ct.walls) continue;
      const cell = fromKey(key);
      if (!contents[cell]) contents[cell] = {};
      contents[cell][layer.name] = describeContent(layer, content);
    }
  }
  return {walls: '\n' + walls.join('\n') + '\n', contents};
}

// Removes what isn't really part of the map, to compare states.
function normalize(pstate) {
  const props = Object.assign({}, pstate.props);
  delete props[pk.lastModified];
  const content = {};
  for (const key of Object.keys(pstate.content)) {
    if (Object.keys(pstate.content[key]).length > 0) {
      content[key] = pstate.content[key];
    }
  }
  return {props, content};
}

// ---------------------------------------------------------------------------
// Screenshots
// ---------------------------------------------------------------------------

// Runs in the page before anything else. This is the only place that knows how
// the app positions the map.
function createMapViewInPage() {
  window.mapView = {
    // Where the map is in the page, and how many pixels of the page are in each
    // of its own pixels.
    getMap() {
      const map = document.getElementById('theMap');
      const {left, top, right, bottom, width} = map.getBoundingClientRect();
      return {left, top, right, bottom, scale: width / map.offsetWidth};
    },
    // Moves the map, in pixels of the page. Positive is as if scrolling right
    // and down.
    scrollBy(x, y) {
      const scale =
          mapContainer.getBoundingClientRect().width / mapContainer.offsetWidth;
      if (state.mapViewport) {
        state.mapViewport.moveBy(x / scale, y / scale);
        return;
      }
      mapContainer.scrollLeft += x / scale;
      mapContainer.scrollTop += y / scale;
    },
    zoomAndCenter(zoom) {
      state.navigation.scale = zoom;
      updateMapTransform(true);
      const {mapWidth, mapHeight} = state.theMap;
      setMapCenter(mapWidth * zoom / 2, mapHeight * zoom / 2);
    },
  };
}

// Runs in the page. Creates a picture of the map using the app's own code for
// exporting images, and for drawing to the canvas when there is one.
async function takeScreenshotInPage({scale, fontFace}) {
  const imager = state.tileGridImager.clone({
    scale,
    margins: 0,
    disableSmoothing: false,
    // Removes the position and the zoom of the map.
    xmlPreProcessor: xml => xml.replace(/transform: (translate|scale)\([^"]*/, ''),
  });
  // The app never exports highlights and widgets, but here they are important.
  if (!window.interactionStyles) {
    const sheet = Array.from(document.styleSheets).find(
        sheet => (sheet.href || '').endsWith('grid_interactions.css'));
    const interactionImager = new GridImager({});
    await interactionImager.addCssStyleSheet(0, sheet);
    interactionImager.recalculateStyleString();
    window.interactionStyles =
        interactionImager.styleString_ + `<style>${fontFace}</style>`;
  }
  imager.styleString_ += window.interactionStyles;
  const map = document.getElementById('theMap');
  // What's typed isn't part of the element otherwise.
  map.querySelectorAll('textarea').forEach(textarea => {
    textarea.textContent = textarea.value;
  });
  const {clientWidth, clientHeight} = map;
  const mapCanvas = await imager.node2canvas(map, clientWidth, clientHeight);
  // Some themes are partially transparent.
  const canvas = document.createElement('canvas');
  canvas.width = mapCanvas.width;
  canvas.height = mapCanvas.height;
  const context = canvas.getContext('2d');
  context.fillStyle =
      getComputedStyle(document.getElementById('app')).backgroundColor;
  context.fillRect(0, 0, canvas.width, canvas.height);
  if (state.canvasRenderer) {
    context.drawImage(await state.canvasRenderer.renderPicture(
        {scale, hasSelection: true}), 0, 0);
  }
  context.drawImage(mapCanvas, 0, 0);
  return canvas.toDataURL();
}

// Runs in the page. Joins several images to a single one, from left to right.
async function joinImagesInPage(urls) {
  const images = await Promise.all(urls.map(async url => {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  }));
  const gap = 8;
  const canvas = document.createElement('canvas');
  canvas.width = images.reduce((sum, {width}) => sum + width + gap, -gap);
  canvas.height = Math.max(...images.map(({height}) => height));
  const context = canvas.getContext('2d');
  let left = 0;
  images.forEach(image => {
    context.drawImage(image, left, 0);
    left += image.width + gap;
  });
  return canvas.toDataURL();
}

// Runs in the page. Returns how many pixels are different, and an image where
// they are red.
async function compareImagesInPage({urls, colorTolerance}) {
  const [data1, data2] = await Promise.all(urls.map(async url => {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, image.width, image.height);
  }));
  const {width, height} = data1;
  if (width != data2.width || height != data2.height) {
    return {
      message: `the size was ${width}x${height} and is now ` +
          `${data2.width}x${data2.height}`,
    };
  }
  let count = 0;
  const difference = new ImageData(width, height);
  for (let i = 0; i < data1.data.length; i += 4) {
    let isDifferent = false;
    for (let j = i; j < i + 4; j++) {
      if (Math.abs(data1.data[j] - data2.data[j]) > colorTolerance) {
        isDifferent = true;
      }
    }
    if (isDifferent) count++;
    difference.data.set(isDifferent ? [255, 0, 0, 255] :
      [...data1.data.slice(i, i + 3), 60], i);
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').putImageData(difference, 0, 0);
  return {count, total: width * height, difference: canvas.toDataURL()};
}

// Runs in the page. Finds the small area with the most pixels that are
// different, and returns how many there are and where it is. A pixel only counts
// if its color isn't between the colors around the same pixel of the other
// image. That ignores how edges are smoothed, and anything that moved by less
// than a pixel, but not larger movements.
async function findLargestDifferenceInPage({
  urls, colorTolerance, areaSize, maxCount,
}) {
  const [data1, data2] = await Promise.all(urls.map(async url => {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, image.width, image.height);
  }));
  const {width, height} = data1;
  if (width != data2.width || height != data2.height) {
    throw new Error(`The sizes are different: ${width}x${height} and ` +
        `${data2.width}x${data2.height}`);
  }
  const isOutOfRange = (from, to, x, y) => {
    const i = (y * width + x) * 4;
    for (let channel = i; channel < i + 4; channel++) {
      const value = from[channel];
      if (Math.abs(value - to[channel]) <= colorTolerance) continue;
      let min = 255;
      let max = 0;
      for (let nearY = Math.max(0, y - 1);
        nearY <= Math.min(height - 1, y + 1); nearY++) {
        for (let nearX = Math.max(0, x - 1);
          nearX <= Math.min(width - 1, x + 1); nearX++) {
          const near = to[channel + ((nearY - y) * width + nearX - x) * 4];
          min = Math.min(min, near);
          max = Math.max(max, near);
        }
      }
      if (value < min - colorTolerance || value > max + colorTolerance) {
        return true;
      }
    }
    return false;
  };
  const isDifferent = new Uint8Array(width * height);
  // How many there are above and to the left of each pixel.
  const sums = new Uint32Array((width + 1) * (height + 1));
  const sumAt = (x, y) => sums[y * (width + 1) + x];
  const result = {count: 0, x: 0, y: 0};
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (isOutOfRange(data1.data, data2.data, x, y) ||
          isOutOfRange(data2.data, data1.data, x, y)) {
        isDifferent[i] = 1;
      }
      sums[(y + 1) * (width + 1) + x + 1] = isDifferent[i] +
          sumAt(x, y + 1) + sumAt(x + 1, y) - sumAt(x, y);
      const left = Math.max(0, x + 1 - areaSize);
      const top = Math.max(0, y + 1 - areaSize);
      const count = sumAt(x + 1, y + 1) - sumAt(left, y + 1) -
          sumAt(x + 1, top) + sumAt(left, top);
      if (count > result.count) Object.assign(result, {count, x: left, y: top});
    }
  }
  if (result.count <= maxCount) return result;
  // The first image, with what's different in red.
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  for (let i = 0; i < isDifferent.length; i++) {
    data1.data.set(isDifferent[i] ? [255, 0, 0, 255] : [60], i * 4 +
        (isDifferent[i] ? 0 : 3));
  }
  canvas.getContext('2d').putImageData(data1, 0, 0);
  return Object.assign(result, {difference: canvas.toDataURL()});
}

// How different a small area of a canvas may be from the same elements. Unlike
// the other tolerances, this doesn't depend on the size of the image, so small
// things can't be missed.
const AREA_TOLERANCE = {
  // The difference between colors that is ignored, out of 255.
  colorTolerance: 24,
  // The width and the height of each area, in pixels.
  areaSize: 12,
  // How many of its pixels may have a larger difference than that. There are
  // never more than two when everything is right.
  maxCount: 4,
};

// Fails if there's any small area that's different. The name is of the files
// that are created in that case.
async function assertSimilarEverywhere(name, expected, actual) {
  if (expected == actual) return;
  const {count, x, y, difference} = await comparisonPage.evaluate(
      findLargestDifferenceInPage,
      Object.assign({urls: [expected, actual]}, AREA_TOLERANCE));
  if (!difference) return;
  const output = path.join(OUTPUT, name);
  fs.mkdirSync(path.dirname(output), {recursive: true});
  fs.writeFileSync(`${output}.expected.png`, toBuffer(expected));
  fs.writeFileSync(`${output}.actual.png`, toBuffer(actual));
  fs.writeFileSync(`${output}.difference.png`, toBuffer(difference));
  assert.fail(`${count} pixels are different around ${x},${y}. ` +
      `See ${output}.*.png`);
}

const toBuffer = url => Buffer.from(url.split(',')[1], 'base64');

// Returns null if the images are similar enough, or otherwise what's different.
async function compareImages(expected, actual, tolerance = TOLERANCE) {
  if (expected == actual) return null;
  const {message, count, total, difference} = await comparisonPage.evaluate(
      compareImagesInPage,
      {urls: [expected, actual], colorTolerance: tolerance.color});
  if (message) return {message};
  if (count <= total * tolerance.pixels) return null;
  return {message: `${count} of ${total} pixels are different`, difference};
}

// Fails if the image is different from the stored one with that name.
async function assertScreenshot(name, url, zoom = 1) {
  const tolerance = shouldUseCanvas() ? TOLERANCE : getCanvasTolerance(zoom);
  const file = path.join(SCREENSHOTS, `${name}.png`);
  if (shouldUpdateScreenshots()) {
    assert(shouldUseCanvas(), 'Screenshots are of the canvas');
    if (fs.existsSync(file)) {
      const existing =
          `data:image/png;base64,${fs.readFileSync(file, 'base64')}`;
      if (!await compareImages(existing, url, tolerance)) return;
    }
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, toBuffer(url));
    return;
  }
  const output = path.join(OUTPUT, name);
  fs.mkdirSync(path.dirname(output), {recursive: true});
  if (!fs.existsSync(file)) {
    fs.writeFileSync(`${output}.actual.png`, toBuffer(url));
    assert.fail(`There is no screenshot named ${name}. If ` +
        `${output}.actual.png looks right, run: npm run update-screenshots`);
  }
  const expected = `data:image/png;base64,${fs.readFileSync(file, 'base64')}`;
  const result = await compareImages(expected, url, tolerance);
  if (!result) {
    // Small things can have less pixels than that.
    if (!shouldUseCanvas() && zoom >= 1) {
      await assertSimilarEverywhere(name, expected, url);
    }
    return;
  }
  fs.writeFileSync(`${output}.expected.png`, toBuffer(expected));
  fs.writeFileSync(`${output}.actual.png`, toBuffer(url));
  if (result.difference) {
    fs.writeFileSync(`${output}.difference.png`, toBuffer(result.difference));
  }
  assert.fail(`Screenshot ${name} is different: ${result.message}. ` +
      `See ${output}.*.png`);
}

// ---------------------------------------------------------------------------
// The app
// ---------------------------------------------------------------------------

// A page with the app, showing a single map.
class App {
  constructor(page) {
    this.page = page;
    this.errors = [];
    this.frames = [];
    page.on('pageerror', error => this.errors.push(error.message));
    page.on('dialog', dialog => {
      this.errors.push(`Unexpected dialog: ${dialog.message()}`);
      dialog.dismiss();
    });
  }

  // Options:
  //   map: see createState. By default it's 4x5 cells without any walls.
  //   isReadOnly: whether to show it as it appears to users who can't edit it.
  //   context: options for Playwright, for example to have a touch screen.
  //   useCanvas: whether to render to a canvas, instead of the default.
  static async open({map = {}, isReadOnly = false, context = {},
    useCanvas = shouldUseCanvas()} = {}) {
    const browserContext = await browser.newContext(
        Object.assign({viewport: {width: 1000, height: 800}}, context));
    await browserContext.route(url => url.hostname != '127.0.0.1', route =>
      (route.request().url().endsWith('firebase-app.js') ?
        route.fulfill({
          contentType: 'text/javascript',
          body: `(${createFakeFirebase})()`,
        }) : route.abort()));
    const app = new App(await browserContext.newPage());
    await app.page.addInitScript(createMapViewInPage);
    // Without a canvas, disables tiling.
    await app.page.goto(
        `http://127.0.0.1:${server.address().port}/app/index.html?` +
        (useCanvas ? 'canvas=yes' : 'canvas=no&tc=no'));
    await app.page.addStyleTag({content: FONT_FACE});
    await app.page.waitForFunction(
        () => state.user && state.gesture &&
            state.tileGridImager.styleString_ && document.fonts.ready);
    assert(!await app.page.evaluate(() => state.tilingEnabled));
    assert.equal(
        await app.page.evaluate(() => !!state.canvasRenderer), useCanvas);
    app.initialState =
        createState(Object.assign({walls: emptyWalls(4, 5)}, map));
    await app.page.evaluate(async ({pstate, isReadOnly}) => {
      await document.fonts.load('10px "test font"');
      if (isReadOnly) {
        document.getElementById('theMap').classList.remove('editor-view');
        state.mid_ = 'test';
      }
      state.load(pstate);
      // Loading doesn't wait for the theme.
      await state.reloadTheme();
      resetView();
    }, {pstate: app.initialState, isReadOnly});
    await app.settle();
    return app;
  }

  close() { return this.page.context().close(); }

  // Waits until the page has reacted to everything that happened so far.
  async settle() {
    await this.page.evaluate(async () => {
      for (let i = 0; i < 3; i++) {
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
    });
    // Icons are images until their SVG is loaded and replaces them.
    await this.page.waitForFunction(
        () => !document.querySelector('#theMap img.image[src$=".svg"]'));
    await this.page.evaluate(async () => {
      if (!state.canvasRenderer) return;
      await state.canvasRenderer.whenReady();
    });
  }

  zoom() { return this.page.evaluate(() => state.navigation.scale); }

  // Which point of the map is shown at a point in the page, in the coordinates
  // of the map itself. For example, the map's top-left corner is always {0, 0}.
  mapPointAt({x, y}) {
    return this.page.evaluate(({x, y}) => {
      const {left, top, scale} = mapView.getMap();
      return {x: (x - left) / scale, y: (y - top) / scale};
    }, {x, y});
  }

  // Where the map is in the page.
  mapRect() {
    return this.page.evaluate(() => {
      const {left, top, right, bottom} = mapView.getMap();
      return {left, top, right, bottom};
    });
  }

  // Changes which points of the screen are being touched. Type is touchStart,
  // touchMove or touchEnd, and the points are of the fingers that remain. Time
  // is in seconds, and is what the page is told; by default it's the actual one.
  async sendTouch(type, points, time = undefined) {
    if (!this.cdp) {
      this.cdp = await this.page.context().newCDPSession(this.page);
    }
    await this.cdp.send('Input.dispatchTouchEvent', {
      type, touchPoints: points.map(({x, y}, id) => ({x, y, id})),
      timestamp: time,
    });
  }

  // Moves fingers on the screen. Each finger is a list of the points it goes
  // through, and all should have the same number of points. Calls onMove with
  // the index of each of the points after the fingers reach it.
  async touch(fingers, onMove = () => {}) {
    for (let i = 0; i < fingers[0].length; i++) {
      await this.sendTouch(i == 0 ? 'touchStart' : 'touchMove',
          fingers.map(points => points[i]));
      await this.settle();
      await onMove(i);
    }
    await this.sendTouch('touchEnd', []);
    await this.settle();
  }

  // Imitates Chrome on Android: while the browser is scrolling by itself, the
  // page is only told about movements once every 200ms. Desktop browsers and
  // emulated phones always tell it immediately.
  async delayTouchMoves() {
    await this.page.evaluate(() => {
      let lastTime = 0;
      let pending = null;
      const passed = new WeakSet();
      const pass = event => {
        pending = null;
        lastTime = performance.now();
        const {touches, targetTouches, changedTouches} = event;
        const copy = new TouchEvent('touchmove', {
          bubbles: true, touches: Array.from(touches),
          targetTouches: Array.from(targetTouches),
          changedTouches: Array.from(changedTouches),
        });
        passed.add(copy);
        touches[0].target.dispatchEvent(copy);
      };
      window.addEventListener('touchmove', event => {
        // Browsers don't scroll as long as movements can be cancelled.
        if (event.cancelable || passed.has(event)) return;
        event.stopImmediatePropagation();
        if (!pending) {
          setTimeout(() => { if (pending) pass(pending); },
              Math.max(0, lastTime + 200 - performance.now()));
        }
        pending = event;
      }, {capture: true});
      window.addEventListener('touchend', () => {
        if (pending) pass(pending);
      }, {capture: true});
    });
  }

  // Prevents the page from reacting to what happens during the callback until
  // it ends, as if it all happened between two frames.
  async withinOneFrame(callback) {
    await this.page.evaluate(() => {
      const original = window.requestAnimationFrame;
      const callbacks = [];
      window.requestAnimationFrame = callback => callbacks.push(callback);
      window.releaseFrame = () => {
        window.requestAnimationFrame = original;
        callbacks.forEach(callback => original.call(window, callback));
      };
    });
    await callback();
    await this.page.evaluate(() => window.releaseFrame());
    await this.settle();
  }

  // Sets the zoom level, and shows the center of the map.
  async setZoom(zoom) {
    await this.page.evaluate(zoom => mapView.zoomAndCenter(zoom), zoom);
    await this.settle();
  }

  // Chooses a tool or presses a button. Accepts the names of the menu and then
  // of the items to click in it.
  async choose(menuName, ...itemNames) {
    await this.page.evaluate(({menuName, itemNames}) => {
      const find = (items, name) => {
        const item = items.find(
            item => item.name &&
                (item.name == name || item.name.replace('&', '') == name));
        if (!item) throw new Error(`Not found in menu: ${name}`);
        return item;
      };
      const menuItem = find(state.menu.menuItems_, menuName);
      if (!menuItem.isSelected) menuItem.element.parentElement.click();
      itemNames.forEach(name => {
        find(menuItem.submenu.allItems || menuItem.submenu.items, name)
            .element.parentElement.click();
      });
    }, {menuName, itemNames});
    await this.settle();
  }

  // Where the center of a cell is in the page. Calculated from the geometry of
  // the map, to not depend on what cells are made of.
  position(cell) {
    return this.page.evaluate(key => {
      const cell = state.theMap.cells.get(key);
      if (!cell) throw new Error(`No such cell: ${key}`);
      const {left, top, scale} = mapView.getMap();
      return {
        x: left + (cell.offsetLeft + cell.width / 2) * scale,
        y: top + (cell.offsetTop + cell.height / 2) * scale,
      };
    }, toKey(cell));
  }

  // Where a corner of a cell is in the page. Used for the handles that appear
  // when hovering over larger objects.
  async cornerPosition(cell, corner) {
    const {x, y} = await this.position(cell);
    const {width, height} = await this.page.evaluate(key => {
      const {width, height} = state.theMap.cells.get(key);
      const scale = state.navigation.scale;
      return {width: width * scale, height: height * scale};
    }, toKey(cell));
    return {
      x: x + (corner.includes('right') ? 1 : -1) * width / 2,
      y: y + (corner.includes('bottom') ? 1 : -1) * height / 2,
    };
  }

  // Moves the mouse to a corner of a cell, through the cell itself.
  async hoverCorner(cell, corner) {
    await this.hover(cell);
    const {x, y} = await this.cornerPosition(cell, corner);
    await this.page.mouse.move(x, y, {steps: 5});
    await this.settle();
  }

  async hover(cell) {
    const {x, y} = await this.position(cell);
    await this.page.mouse.move(x, y);
    await this.settle();
  }

  // For phones, where what's in the middle of the screen is what's hovered.
  // Scrolls the map until it's the given cell.
  async moveToCenter(cell) {
    const {x, y} = await this.position(cell);
    await this.page.evaluate(({x, y}) => {
      const rect = mapContainer.getBoundingClientRect();
      mapView.scrollBy(
          x - rect.left - rect.width / 2, y - rect.top - rect.height / 2);
    }, {x, y});
    await this.settle();
  }

  // For phones. Holds the button that applies the tool, while moving the map
  // through all of the given cells.
  async holdApply(...cells) {
    const {x, y, width, height} =
        await this.page.locator('.action-pane').boundingBox();
    const point = {x: x + width / 2, y: y + height / 2};
    await this.moveToCenter(cells[0]);
    await this.touch([cells.map(() => point)], async i => {
      if (i > 0) await this.moveToCenter(cells[i]);
    });
  }

  // Moves the mouse out of the map.
  async leave() {
    await this.page.mouse.move(3, 797);
    await this.settle();
  }

  async press(cell) {
    await this.hover(cell);
    await this.page.mouse.down();
    await this.settle();
  }

  async release() {
    await this.page.mouse.up();
    await this.settle();
  }

  async click(cell) {
    await this.press(cell);
    await this.release();
  }

  // Presses the first cell, moves through the others, and releases.
  async drag(...cells) {
    await this.press(cells[0]);
    for (const cell of cells.slice(1)) await this.hover(cell);
    await this.release();
  }

  async type(text) {
    await this.page.keyboard.type(text);
    await this.settle();
  }

  async pressKey(key) {
    await this.page.keyboard.press(key);
    await this.settle();
  }

  // Everything that would be saved.
  state() {
    return this.page.evaluate(
        () => JSON.parse(JSON.stringify(state.pstate_)));
  }

  // Asserts the content of the entire map. If there's no drawing of the walls
  // then they should have not changed.
  async assertMap({walls, contents = {}}) {
    const actual = describeState(await this.state());
    const expectedWalls = walls ?
      `\n${parseWalls(walls).map(line => line.join('')).join('\n')}\n` :
      describeState(this.initialState).walls;
    assert.equal(actual.walls, expectedWalls);
    assert.deepStrictEqual(actual.contents, contents);
  }

  // Asserts that nothing has changed.
  assertUnchanged() {
    return this.assertMap(describeState(this.initialState));
  }

  takeScreenshot(scale = 1) {
    return this.page.evaluate(
        takeScreenshotInPage, {scale, fontFace: FONT_FACE});
  }

  // Adds the current appearance of the map to the screenshot of this test.
  async capture() {
    await this.settle();
    this.frames.push(await this.takeScreenshot());
  }

  // Asserts that everything done so far can be undone and redone, and that the
  // map appears the same as it would to someone who opens it now.
  async assertConsistent({canRedo = true} = {}) {
    await this.leave();
    await this.page.evaluate(() => {
      // There's nowhere to leave to in phones.
      if (isTouchDevice && state.gesture) state.gesture.stopHover();
      state.gesture = null;
    });
    await this.settle();
    const [finalState, finalImage] =
        [normalize(await this.state()), await this.takeScreenshot()];
    const assertImage = async message => {
      await this.settle();
      const difference =
          await compareImages(finalImage, await this.takeScreenshot());
      if (!difference) return;
      this.frames.push(finalImage, await this.takeScreenshot());
      assert.fail(`${message}: ${difference.message}`);
    };
    const count = await this.page.evaluate(
        () => state.opCenter.latestAppliedOperationIndex_ + 1);
    for (let i = 0; i < count; i++) await this.pressKey('Control+z');
    assert.deepStrictEqual(normalize(await this.state()),
        normalize(this.initialState), 'Undoing did not restore the map');
    if (!canRedo) return;
    for (let i = 0; i < count; i++) await this.pressKey('Control+y');
    assert.deepStrictEqual(normalize(await this.state()), finalState,
        'Redoing did not restore the changes');
    await assertImage('The map looks different after undoing and redoing');
    await this.page.evaluate(
        () => state.load(JSON.parse(JSON.stringify(state.pstate_))));
    await assertImage('The map looks different after opening it again');
  }

  joinFrames() {
    assert(this.frames.length > 0, 'Nothing was captured');
    return comparisonPage.evaluate(joinImagesInPage, this.frames);
  }
}

// ---------------------------------------------------------------------------
// Defining tests
// ---------------------------------------------------------------------------

// Opens the app, and closes it even when the test fails. If there's a bug then
// it's expected to fail, and is reported as pending.
async function runAppTest(context, options, callback, bug) {
  const app = await App.open(options);
  let error = null;
  try {
    await callback(app);
    assert.deepStrictEqual(app.errors, [], 'There were errors in the page');
  } catch (e) {
    error = e;
  } finally {
    await app.close();
  }
  if (bug) {
    if (!error) assert.fail('This is fixed! It is no longer a known bug.');
    // For finding out whether it fails for the right reason.
    if (process.env.SHOW_KNOWN_BUGS) console.log(error.message);
    context.skip();
  }
  if (error) throw error;
}

// Adds a test for something that's different in the canvas on purpose, or that
// isn't worth the effort. It's reported as pending, unless that changes.
function addKnownDifference(name, difference, callback) {
  it(`${name} [known difference: ${difference}]`, async function() {
    let isSame = true;
    try {
      await callback();
    } catch (error) {
      if (!error.message.includes('pixels are different')) throw error;
      isSame = false;
    }
    if (!isSame) this.skip();
    assert.fail('This is no longer a known difference.');
  });
}

// Defines a test that opens the app.
function addAppTest(name, options, callback, bug) {
  it(bug ? `${name} [known bug: ${bug}]` : name, async function() {
    await runAppTest(this, options, callback, bug);
  });
}

// Defines a test of a tool. Whatever is captured during the test is compared to
// a stored screenshot, as a single image. Also checks that what was done can be
// undone. Options are the same as when opening the app, and also:
//   tool: the names of the menu and the items to choose, if any.
//   canRedo: false if redoing should not be checked.
function addToolTest(name, options, callback, bug) {
  it(bug ? `${name} [known bug: ${bug}]` : name, async function() {
    const titles = this.test.titlePath().slice(0, -1).concat(name);
    const fileName = titles.map(title => title.toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ').trim().replace(/ /g, '_')).join('/');
    await runAppTest(this, options, async app => {
      if (options.tool) await app.choose(...options.tool);
      await callback(app);
      await app.assertConsistent(options);
      await assertScreenshot(fileName, await app.joinFrames());
    }, bug);
  });
}

module.exports = {
  App, FONT_FACE, PHONE, TOUCH_LAPTOP, addAppTest, addKnownDifference,
  addToolTest, assertScreenshot, assertSimilarEverywhere, compareImages, createState, describeState,
  emptyWalls, getCanvasTolerance, runAppTest, setUp, shouldUpdateScreenshots, shouldUseCanvas, themes, wait,
};
