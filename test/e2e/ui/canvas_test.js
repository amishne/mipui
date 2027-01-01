// Compares what's actually on the screen when rendering to a canvas to how it
// looks without one. Other tests only check pictures of the entire map.

const assert = require('assert');
const {
  App, FONT_FACE, PHONE, TOUCH_LAPTOP, addAppTest, addKnownDifference,
  compareImages, emptyWalls, getCanvasTolerance, setUp, themes, wait,
} = require('./helpers');

const FEATURE_MAP = require('./feature_map.json');

// Also has some that aren't round, which are common when pinching.
const ZOOM_LEVELS = [0.2, 0.73, 1, 1.37, 2, 6];
const HIGH_DPI = {viewport: {width: 1000, height: 800}, deviceScaleFactor: 2};
// Its size isn't a whole number of pixels, like in many phones.
const HIGH_DPI_PHONE = Object.assign({}, PHONE, {
  viewport: {width: 411, height: 731}, deviceScaleFactor: 2.625,
});

// A picture of the screen, without what disappears by itself. Headless browsers
// don't show their own scrollbars, so there's nothing to compare ours to.
async function takeScreenScreenshot(app) {
  await app.page.addStyleTag({content: `
    .map-resize-button, .status-bar, .map-scrollbar {
      visibility: hidden !important;
    }`});
  await app.settle();
  const image = await app.page.screenshot();
  return `data:image/png;base64,${image.toString('base64')}`;
}

// Does the same with and without a canvas, and compares after each step.
async function assertLooksTheSame(options, ...steps) {
  const apps = [];
  try {
    for (const useCanvas of [false, true]) {
      apps.push(await App.open(Object.assign({}, options, {useCanvas})));
    }
    for (let i = 0; i < steps.length; i++) {
      const images = [];
      for (const app of apps) {
        await steps[i](app);
        images.push(await takeScreenScreenshot(app));
      }
      const difference = await compareImages(
          ...images, getCanvasTolerance(await apps[0].zoom()));
      if (difference) assert.fail(`Step ${i + 1}: ${difference.message}`);
    }
    for (const app of apps) assert.deepStrictEqual(app.errors, []);
  } finally {
    await Promise.all(apps.map(app => app.close()));
  }
}

// Runs in the page. Replaces the textures of walls with an image that only has
// one color, which is the color of walls in the theme without textures. Lines
// can't be told apart from the texture itself. Returns how many were replaced.
function replaceTexturesInPage() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 500;
  const context = canvas.getContext('2d');
  context.fillStyle = 'rgb(210, 210, 210)';
  context.fillRect(0, 0, 500, 500);
  const url = canvas.toDataURL('image/jpeg', 1);
  let count = 0;
  for (const {href, cssRules} of document.styleSheets) {
    if (!href || !href.includes('/themes/')) continue;
    for (const {style} of cssRules) {
      if (!style || !style.backgroundImage.includes('image/jpeg')) continue;
      style.backgroundImage = `url("${url}")`;
      count++;
    }
  }
  state.canvasRenderer.reloadTheme();
  return count;
}

// Runs in the page. Counts the pixels of walls, and those that aren't but are
// between two that are. Ignores what's next to the floor, since outlines of
// walls are supposed to be there.
function countLinesInPage() {
  const canvas = document.querySelector('.map-canvas');
  const {width, height} = canvas;
  const {data} =
      canvas.getContext('2d').getImageData(0, 0, width, height);
  const isColor = (i, tolerance) =>
    [0, 1, 2].every(j => Math.abs(data[i + j] - 210) <= tolerance);
  const isWall = i => isColor(i, 3);
  const isNearFloor = (x, y) => {
    for (let nearY = y - 5; nearY <= y + 5; nearY++) {
      for (let nearX = x - 5; nearX <= x + 5; nearX++) {
        if (data[(nearY * width + nearX) * 4] >= 250) return true;
      }
    }
    return false;
  };
  let walls = 0;
  let lines = 0;
  for (let y = 5; y < height - 5; y++) {
    for (let x = 5; x < width - 5; x++) {
      const i = (y * width + x) * 4;
      if (isWall(i)) {
        walls++;
      } else if ([8, 8 * width].some(
          offset => isWall(i - offset) && isWall(i + offset)) &&
          // Some themes have walls that slowly fade, which isn't visible yet
          // with colors that are this close.
          !isColor(i, 6) && !isNearFloor(x, y)) {
        lines++;
      }
    }
  }
  return {walls, lines};
}

// Compares the screen to how the map should look, after each step. Those are
// functions that get the app. The map is drawn by the same code that creates
// the pictures that other tests compare to the stored screenshots.
async function assertScreenIsCorrect(options, ...steps) {
  const app = await App.open(Object.assign({useCanvas: true}, options));
  try {
    // Whatever isn't the map itself.
    await app.page.addStyleTag({content: `
        #menuContainer, .map-resize-button, .status-bar, .action-pane,
        .mobile-cursor, .map-scrollbar { visibility: hidden !important; }`});
    for (let i = 0; i < steps.length; i++) {
      await steps[i](app);
      await app.settle();
      const screen = await app.page.screenshot();
      const expected = await app.page.evaluate(() => {
        const {left, top, scale, width, height} =
            state.canvasRenderer.getView_();
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        context.fillStyle =
            getComputedStyle(document.getElementById('app')).backgroundColor;
        context.fillRect(0, 0, width, height);
        // All at once, rather than reusing previous pictures.
        state.canvasRenderer.drawMap_(context, left, top, scale, true);
        return canvas.toDataURL();
      });
      const difference = await compareImages(
          expected, `data:image/png;base64,${screen.toString('base64')}`,
          getCanvasTolerance(1));
      if (difference) assert.fail(`Step ${i + 1}: ${difference.message}`);
    }
    assert.deepStrictEqual(app.errors, []);
  } finally {
    await app.close();
  }
}

// Changes the theme while files of themes are slow, and returns the different
// colors that the floor had on the screen in the meantime, in order.
async function getFloorColors(app, {theme, isNewMap, failingFile}) {
  await app.page.route('**/themes/**', async route => {
    await wait(200);
    // Fails if the page was closed in the meantime.
    await (failingFile && route.request().url().endsWith(failingFile) ?
      route.abort() : route.continue()).catch(() => {});
  });
  return await app.page.evaluate(async ({theme, isNewMap}) => {
    const colors = [];
    let isDone = false;
    const record = () => {
      const {left, top, scale} = state.canvasRenderer.getView_();
      const {offsetLeft, offsetTop, width, height} =
          state.theMap.cells.get('1,1');
      // Not in the middle, where there might be a line of the grid.
      const [r, g, b] = document.querySelector('.map-canvas')
          .getContext('2d').getImageData(
              left + (offsetLeft + width * 0.3) * scale,
              top + (offsetTop + height * 0.3) * scale, 1, 1).data;
      const color = `${r},${g},${b}`;
      if (colors[colors.length - 1] != color) colors.push(color);
      if (!isDone) requestAnimationFrame(record);
    };
    record();
    if (isNewMap) {
      const pstate = JSON.parse(JSON.stringify(state.pstate_));
      pstate.props = Object.assign({}, pstate.props, {[pk.theme]: theme});
      state.load(pstate);
    } else {
      state.setProperty(pk.theme, theme, true);
      state.reloadTheme();
    }
    await state.canvasRenderer.whenReady();
    await new Promise(resolve => setTimeout(resolve, 1000));
    isDone = true;
    return colors;
  }, {theme, isNewMap});
}

const zoomTo = zoom => app => app.setZoom(zoom);
const scrollBy = (x, y) => app =>
  app.page.evaluate(({x, y}) => mapView.scrollBy(x, y), {x, y});

function getCanvasSize(app) {
  return app.page.evaluate(() => {
    const {width, height} = document.querySelector('.map-canvas');
    return {width, height};
  });
}

describe('canvas', () => {
  setUp();

  for (const {name, propertyIndex} of themes) {
    const options = {map: {base: FEATURE_MAP, props: {theme: propertyIndex}}};
    const test = `looks the same on the screen, ${name}`;
    // Without a canvas, zoom levels like these show the wall color as faint
    // lines between the cells of these themes. Exported images don't have them,
    // and neither does the canvas.
    // In others, edges of ellipses are slightly moved for the same reason. Only
    // one has enough contrast for that to be over the limit.
    const difference = name.startsWith('Cross Hatch') ?
      'no lines between cells' :
      name == 'Old School' ? 'edges moved to the closest pixel' : null;
    const differentZooms = difference ? [1.37] : [];
    it(test, () => assertLooksTheSame(options, ...ZOOM_LEVELS
        .filter(zoom => !differentZooms.includes(zoom)).map(zoomTo)));
    for (const zoom of differentZooms) {
      addKnownDifference(`${test}, x${zoom}`, difference,
          () => assertLooksTheSame(options, zoomTo(zoom)));
    }
  }

  for (const [name, context] of [
    ['a phone', PHONE], ['a touch laptop', TOUCH_LAPTOP],
    ['a high-DPI screen', HIGH_DPI],
  ]) {
    const test = `looks the same with ${name}`;
    const options = {map: {base: FEATURE_MAP}, context};
    // The map is shown larger in this one, so edges of cells are between pixels,
    // and it fills most of a small screen.
    const differentZooms = context == PHONE ? [1, 2] : [];
    it(test, () => assertLooksTheSame(options, ...[0.73, 1, 2]
        .filter(zoom => !differentZooms.includes(zoom)).map(zoomTo),
    async app => {
      await app.setZoom(2);
      await scrollBy(37, 21)(app);
    }));
    for (const zoom of differentZooms) {
      addKnownDifference(`${test}, x${zoom}`,
          'edges moved to the closest pixel',
          () => assertLooksTheSame(options, zoomTo(zoom)));
    }
  }

  for (const [name, context] of [
    ['a phone', PHONE], ['a high-DPI phone', HIGH_DPI_PHONE],
  ]) {
    it(`isn't blurry on ${name}`, () => assertScreenIsCorrect(
        {map: {base: FEATURE_MAP}, context}, ...[0.73, 1, 2].map(zoomTo)));
  }

  it('follows the map', () => assertLooksTheSame({map: {base: FEATURE_MAP}},
      zoomTo(2), scrollBy(-150, 70), scrollBy(-5000, -5000),
      scrollBy(400, 300),
      app => app.page.evaluate(() => resizeGridBy(0, 2, 0, 3)),
      app => app.page.setViewportSize({width: 700, height: 600}),
      app => app.page.evaluate(() => {
        state.setProperty(pk.theme, 6, true);
        return state.reloadTheme();
      })));

  it('places narrow text the same on the screen', () => {
    const contents = {};
    const addText = (start, end, text, transform = '') => {
      const [firstRow, firstColumn] = start.split(',').map(Number);
      const [lastRow, lastColumn] = end.split(',').map(Number);
      for (let row = firstRow; row <= lastRow; row++) {
        for (let column = firstColumn; column <= lastColumn; column++) {
          contents[`${row},${column}`] = {
            text: `text.standard startCell=${start}`,
          };
        }
      }
      const extra = transform ? ` transform=${transform}` : '';
      contents[start] = {
        text: `text.standard endCell=${end} text=${text}${extra}`,
      };
    };
    addText('1,1', '3,1', 'I');
    addText('1,2', '3,2', '!');
    addText('1,3', '2,3', '\u2191');
    addText('1,4', '2,4', '\u2193');
    addText('4,1', '4,2', '\u27f6');
    addText('4,3', '4,4', '\u27f5');
    addText('5,1', '5,3', 'I', 'r90');
    return assertLooksTheSame(
        {map: {walls: emptyWalls(7, 6), contents}}, zoomTo(1), zoomTo(2));
  });

  describe('while a theme is loading', () => {
    const DEFAULT = '245,245,220';
    const WHITE = '255,255,255';
    const LOADING = '185,185,181';
    const options = {map: {walls: emptyWalls(4, 5)}, useCanvas: true};

    addAppTest('never shows a new map in the default theme', options,
        async app => assert.deepStrictEqual(
            await getFloorColors(app, {theme: 5, isNewMap: true}),
            [DEFAULT, LOADING, WHITE]));

    addAppTest('keeps showing the previous theme', options,
        async app => assert.deepStrictEqual(
            await getFloorColors(app, {theme: 5}), [DEFAULT, WHITE]));

    addAppTest('shows the map even if that fails', options,
        async app => assert.deepStrictEqual(
            await getFloorColors(
                app, {theme: 5, isNewMap: true, failingFile: '.css'}),
            [DEFAULT, LOADING, DEFAULT]));
  });

  const DIFFERENT_WALLS = {walls: emptyWalls(9, 10), draw: async app => {
    await app.choose('Walls', 'Line');
    await app.drag('0.5,0.5', '1.5,6.5');
    await app.drag('1.5,6.5', '5.5,2.5');
    await app.drag('5.5,2.5', '0.5,0.5');
    for (const [tool, ...cells] of [
      ['Ellipse', '5,5', '8,9'],
      ['Angled wall', '4,6', '4.5,6.5', '5,7', '5.5,7.5', '6,8'],
      ['Rectangle', '7,1', '8,6'],
      ['Paint Bucket', '2,3'],
    ]) {
      await app.choose('Walls', tool);
      await app.drag(...cells);
    }
  }};
  // Angled walls are drawn larger than their cells, and should still fit the
  // walls around them, wherever those are.
  const ANGLED_WALLS = {
    // Six rooms of 2x2 cells.
    walls: `
      #####################
      #####################
      #####################
      ###...###...###...###
      ###...###...###...###
      ###...###...###...###
      #####################
      #####################
      #####################
      #####################
      #####################
      ###...###...###...###
      ###...###...###...###
      ###...###...###...###
      #####################
      #####################
      #####################`,
    draw: async app => {
      // Two opposite corners of each room.
      await app.choose('Walls', 'Angled wall');
      for (const row of [1, 5]) {
        for (const column of [1, 4, 7]) {
          await app.click(`${row},${column}`);
          await app.click(`${row + 1},${column + 1}`);
        }
      }
    },
  };

  for (const [wallsName, {walls, draw}, themeName, deviceScaleFactor] of [
    ['walls', DIFFERENT_WALLS, 'Gridless Flat', 1],
    ['walls', DIFFERENT_WALLS, 'Gridless Flat', 1.5],
    ['walls', DIFFERENT_WALLS, 'Cross Hatch (gridless)', 1],
    ['walls', DIFFERENT_WALLS, 'Cross Hatch (gridless)', 1.25],
    ['walls', DIFFERENT_WALLS, 'Cross Hatch (gridless)', 1.5],
    ['angled walls', ANGLED_WALLS, 'Gridless Flat', 1],
    ['angled walls', ANGLED_WALLS, 'Cross Hatch (gridless)', 1],
    ['angled walls', ANGLED_WALLS, 'Cross Hatch (gridless)', 1.5],
  ]) {
    // The edges of cells are between pixels in most zoom levels. All walls have
    // the same color here, so anything else would be a line.
    addAppTest(`has no lines between ${wallsName}, ${themeName}, ` +
        `${deviceScaleFactor}x`, {
      map: {walls},
      context: {deviceScaleFactor},
      useCanvas: true,
    }, async app => {
      await draw(app);
      await app.leave();
      await app.page.evaluate(async themeName => {
        const {propertyIndex} = themes.find(theme => theme.name == themeName);
        state.setProperty(pk.theme, propertyIndex, true);
        await state.reloadTheme();
      }, themeName);
      const texturesCount = await app.page.evaluate(replaceTexturesInPage);
      assert.equal(texturesCount > 0, themeName.startsWith('Cross Hatch'));
      for (const zoom of [0.45, 0.7, 0.73, 1, 1.1, 1.3, 1.37, 1.6, 1.7, 2]) {
        await app.setZoom(zoom);
        await app.settle();
        const {walls, lines} = await app.page.evaluate(countLinesInPage);
        assert(walls > 4000, `Only ${walls} pixels of walls`);
        // There are a few where outlines meet.
        assert(lines < 40, `${lines} pixels of lines in zoom ${zoom}`);
      }
    });
  }

  addAppTest('has the size of the screen and not of the map',
      {map: {base: FEATURE_MAP}, useCanvas: true}, async app => {
        for (const zoom of ZOOM_LEVELS) {
          await app.setZoom(zoom);
          assert.deepStrictEqual(
              await getCanvasSize(app), {width: 1000, height: 800});
        }
        await app.page.setViewportSize({width: 700, height: 600});
        await wait(50);
        await app.settle();
        assert.deepStrictEqual(
            await getCanvasSize(app), {width: 700, height: 600});
      });

  describe('default', () => {
    // Production is the only address with a different mode. It's also served from
    // the local files here, and never actually accessed.
    for (const [name, origin, mode] of [
      ['in development', null, 'dev'],
      ['in production', 'https://www.mipui.net', 'prod'],
    ]) {
      it(`uses a canvas unless asked not to ${name}`, async () => {
        const app = await App.open();
        try {
          const {page} = app;
          const local = new URL(page.url()).origin;
          if (origin) {
            await page.context().route(`${origin}/**`, async route => {
              const url = route.request().url().replace(origin, local);
              await route.fulfill({response: await route.fetch({url})});
            });
          }
          const load = async query => {
            await page.goto(`${origin || local}/app/index.html${query}`);
            await page.waitForFunction(() => state.user && state.gesture);
            return page.evaluate(() => {
              const {mode, canvasRenderer, tilingEnabled} = state;
              // The address changes once there's a map.
              state.setMid('test');
              return [mode, !!canvasRenderer, tilingEnabled, location.search];
            });
          };
          assert.deepStrictEqual(
              await load(''), [mode, true, false, '?mid=test']);
          assert.deepStrictEqual(
              await load('?canvas=yes'), [mode, true, false, '?mid=test']);
          assert.deepStrictEqual(await load('?canvas=no'),
              [mode, false, true, '?mid=test&canvas=no']);
        } finally {
          await app.close();
        }
      });
    }
  });

  // Browsers do these by themselves, but only when they're the ones that
  // scroll.
  describe('touch', () => {
    const options = {
      map: {base: FEATURE_MAP}, context: PHONE, useCanvas: true,
    };
    const CENTER = {x: 200, y: 400};

    // Moves a finger to the right without stopping, and returns where the map
    // was when it was lifted. The pause is in milliseconds.
    async function swipe(app, pauseBeforeLifting = 0) {
      await app.setZoom(3);
      // These don't depend on how fast the computer is.
      let time = Date.now() / 1000;
      await app.sendTouch('touchStart', [CENTER], time);
      for (let i = 1; i <= 10; i++) {
        time += 0.016;
        await app.sendTouch(
            'touchMove', [{x: CENTER.x + 10 * i, y: CENTER.y}], time);
      }
      // Browsers only tell the page about movements once in each frame.
      await wait(100);
      await app.settle();
      const {left} = await app.mapRect();
      await app.sendTouch(
          'touchEnd', [], time + 0.001 + pauseBeforeLifting / 1000);
      return left;
    }

    addAppTest('the map keeps gliding after a swipe', options, async app => {
      const start = await swipe(app);
      await wait(1500);
      const {left: end} = await app.mapRect();
      assert(end - start > 50, `It only moved by ${end - start}`);
      await wait(100);
      assert.equal((await app.mapRect()).left, end, 'It never stops');
    });

    addAppTest('touching stops the gliding', options, async app => {
      await swipe(app);
      await app.sendTouch('touchStart', [CENTER]);
      const {left} = await app.mapRect();
      await wait(200);
      assert.equal((await app.mapRect()).left, left);
      await app.sendTouch('touchEnd', []);
    });

    addAppTest('does not glide after stopping', options, async app => {
      const start = await swipe(app, 150);
      await wait(200);
      assert.equal((await app.mapRect()).left, start);
    });

    addAppTest('tapping does not move the map', options, async app => {
      const before = await app.mapRect();
      await app.touch([[CENTER, {x: CENTER.x + 3, y: CENTER.y - 2}]]);
      assert.deepStrictEqual(await app.mapRect(), before);
    });
  });

  addAppTest('nothing scrolls, even with a huge map',
      {map: {base: FEATURE_MAP}, useCanvas: true}, async app => {
        await app.setZoom(6);
        await app.page.evaluate(() => {
          mapContainer.scrollLeft = 100;
          mapContainer.scrollTop = 100;
          mapView.scrollBy(5000, 5000);
        });
        await app.settle();
        const {scrollLeft, scrollTop} = await app.page.evaluate(() => {
          const {scrollLeft, scrollTop} = mapContainer;
          return {scrollLeft, scrollTop};
        });
        assert.deepStrictEqual({scrollLeft, scrollTop},
            {scrollLeft: 0, scrollTop: 0});
        const {right, bottom} = await app.mapRect();
        assert(Math.abs(right - 500) <= 1 && Math.abs(bottom - 400) <= 1);
      });

  describe('scrollbars', () => {
    const options = {
      map: {base: FEATURE_MAP}, context: {}, useCanvas: true,
    };
    const getBox = (app, selector) =>
      app.page.locator(`.map-scrollbar-${selector}`).boundingBox();
    const getThumb = (app, direction) =>
      getBox(app, `${direction} .map-scrollbar-thumb`);
    const getCenter = app => app.mapPointAt({x: 500, y: 400});
    const assertNear = (actual, expected, tolerance = 1) =>
      assert(Math.abs(actual - expected) <= tolerance,
          `${actual} should have been ${expected}`);

    addAppTest('are next to the menu', options, async app => {
      const menu = await app.page.locator('#menuContainer').boundingBox();
      assert.equal(menu.width, 985);
      assert.deepStrictEqual(await getBox(app, 'vertical'),
          {x: 985, y: 0, width: 15, height: 785});
      assert.deepStrictEqual(await getBox(app, 'horizontal'),
          {x: 0, y: 785, width: 985, height: 15});
    });

    addAppTest('show which part is visible', options, async app => {
      await app.setZoom(3);
      const {mapWidth, mapHeight} = await app.page.evaluate(() => {
        const {mapWidth, mapHeight} = state.theMap;
        return {mapWidth, mapHeight};
      });
      const assertAt = async (ratioX, ratioY) => {
        const {x, width} = await getThumb(app, 'horizontal');
        const {y, height} = await getThumb(app, 'vertical');
        assertNear(width, 985 * 1000 / (1000 + 3 * mapWidth));
        assertNear(height, 785 * 800 / (800 + 3 * mapHeight));
        assertNear(x, (985 - width) * ratioX);
        assertNear(y, (785 - height) * ratioY);
      };
      await assertAt(0.5, 0.5);
      await scrollBy(1e5, 1e5)(app);
      await assertAt(1, 1);
      await scrollBy(-1e5, -1e5)(app);
      await assertAt(0, 0);
      const before = await getThumb(app, 'horizontal');
      await app.setZoom(1);
      assert((await getThumb(app, 'horizontal')).width > before.width);
    });

    for (const direction of ['horizontal', 'vertical']) {
      const axis = direction == 'horizontal' ? 'x' : 'y';
      const otherAxis = direction == 'horizontal' ? 'y' : 'x';

      addAppTest(`move the map when dragged, ${direction}`, options,
          async app => {
            await app.setZoom(3);
            const {mouse} = app.page;
            const thumb = await getThumb(app, direction);
            const center = await getCenter(app);
            const start = {
              x: thumb.x + thumb.width / 2, y: thumb.y + thumb.height / 2,
            };
            await mouse.move(start.x, start.y);
            await mouse.down();
            // It continues also when the mouse is no longer above it.
            const end = {[axis]: start[axis] + 40, [otherAxis]: 300};
            await mouse.move(end.x, end.y, {steps: 4});
            await app.settle();
            const moved = await getThumb(app, direction);
            assertNear(moved[axis], thumb[axis] + 40);
            const newCenter = await getCenter(app);
            assert(newCenter[axis] > center[axis] + 10);
            assertNear(newCenter[otherAxis], center[otherAxis]);
            await mouse.up();
            await mouse.move(end.x + 50, end.y + 50);
            assert.deepStrictEqual(await getCenter(app), newCenter);
          });

      addAppTest(`jump to where they're clicked, ${direction}`, options,
          async app => {
            await app.setZoom(6);
            const track = await getBox(app, direction);
            const point = {
              x: track.x + track.width - 4, y: track.y + track.height - 4,
            };
            await app.page.mouse.click(point.x, point.y);
            await app.settle();
            const mapSize = await app.page.evaluate(axis =>
              state.theMap[axis == 'x' ? 'mapWidth' : 'mapHeight'], axis);
            assertNear((await getCenter(app))[axis], mapSize);
          });
    }

    addAppTest('do not draw on the map', options, async app => {
      const before = await app.page.evaluate(
          () => JSON.stringify(state.pstate_.content));
      const {x, y} = await getThumb(app, 'vertical');
      await app.page.mouse.move(x + 7, y + 20);
      await app.page.mouse.down();
      await app.page.mouse.move(600, 400, {steps: 5});
      await app.page.mouse.up();
      assert.equal(await app.page.evaluate(
          () => JSON.stringify(state.pstate_.content)), before);
    });

    addAppTest('can be dragged with a finger in phones',
        Object.assign({}, options, {context: PHONE}), async app => {
          await app.setZoom(3);
          const pane = await app.page.locator('.action-pane').boundingBox();
          const menu = await app.page.locator('#menuContainer').boundingBox();
          const track = await getBox(app, 'vertical');
          const bottom = await getBox(app, 'horizontal');
          assertNear(bottom.y + bottom.height, pane.y);
          assertNear(track.y + track.height, bottom.y);
          assertNear(menu.x + menu.width, track.x);
          for (const [direction, axis] of
            [['vertical', 'y'], ['horizontal', 'x']]) {
            const {x, y, width, height} = await getThumb(app, direction);
            const before = await app.mapRect();
            const start = {x: x + width / 2, y: y + height / 2};
            const end = Object.assign({}, start);
            end[axis] += 30;
            await app.touch([[start, end]]);
            await app.settle();
            assertNear((await getThumb(app, direction))[axis],
                (axis == 'x' ? x : y) + 30);
            const after = await app.mapRect();
            const [edge, otherEdge] =
                axis == 'x' ? ['left', 'top'] : ['top', 'left'];
            assert(after[edge] < before[edge] - 30);
            assertNear(after[otherEdge], before[otherEdge]);
          }
        });
  });

  describe('tools', () => {
    // The key of the cell in each of many points of the screen, according to
    // the browser. In a canvas, it's a list of what it could be.
    const findCells = app => app.page.evaluate(() => {
      const keys = {};
      const elementToKey = new Map();
      state.theMap.cells.forEach(cell => {
        if (cell.gridElement) elementToKey.set(cell.gridElement, cell.key);
      });
      for (let x = 1.5; x < innerWidth; x += 5) {
        for (let y = 1.5; y < innerHeight; y += 7) {
          const target = document.elementFromPoint(x, y);
          if (!target || !target.closest('#theMap')) continue;
          if (state.mapPointer) {
            // Browsers round the edges of cells to whole pixels, and the canvas
            // does so for the position of the entire map. Together that can be
            // up to two pixels.
            keys[`${x},${y}`] = [];
            for (const offsetX of [-2, -1, 0, 1, 2]) {
              for (const offsetY of [-2, -1, 0, 1, 2]) {
                state.mapPointer.update_({
                  clientX: x + offsetX, clientY: y + offsetY, buttons: 0,
                  target,
                });
                const {cell_: cell} = state.mapPointer;
                keys[`${x},${y}`].push(cell && cell.key);
              }
            }
          } else if (elementToKey.has(target)) {
            keys[`${x},${y}`] = elementToKey.get(target);
          }
        }
      }
      return keys;
    });

    for (const [name, context] of [['desktops', {}], ['phones', PHONE]]) {
      it(`find the same cells in ${name}`, async () => {
        const results = [];
        for (const useCanvas of [false, true]) {
          const app = await App.open({
            map: {base: FEATURE_MAP}, context, useCanvas,
          });
          // There are no cells under them.
          await app.page.addStyleTag({content: `
              .map-scrollbar { visibility: hidden !important; }`});
          results.push([]);
          for (const zoom of ZOOM_LEVELS) {
            await app.setZoom(zoom);
            results[results.length - 1].push(await findCells(app));
          }
          await app.close();
        }
        ZOOM_LEVELS.forEach((zoom, i) => {
          const [expected, actual] = results.map(result => result[i]);
          const expectedPoints = Object.keys(expected);
          // Rounding can also move the edges of the entire map.
          const points = expectedPoints.filter(point => actual[point]);
          assert(points.length > 50, `Only ${points.length} points`);
          assert(points.length > expectedPoints.length * 0.9,
              `x${zoom}: ${points.length} of ${expectedPoints.length} points`);
          const wrong =
              points.filter(point => !actual[point].includes(expected[point]));
          assert.equal(wrong.length, 0,
              `x${zoom}: ${wrong.length} of ${points.length} are different`);
        });
      });
    }

    it('show the same selection', async () => {
      await assertLooksTheSame({map: {base: FEATURE_MAP}},
          app => app.page.evaluate(() => {
            const gesture = new SelectGesture();
            state.gesture = gesture;
            let i = 0;
            state.theMap.cells.forEach(cell => {
              if (i++ % 5 < 3) gesture.addSelectedCell_(cell);
            });
          }),
          zoomTo(0.73), zoomTo(2),
          app => app.page.evaluate(() => { state.gesture.clearSelection(); }));
    });

    // There used to be thousands of elements even in small maps.
    addAppTest('don\'t need an element for each cell',
        {map: {base: FEATURE_MAP}, useCanvas: true}, async app => {
          const countElements = () => app.page.evaluate(
              () => document.querySelectorAll('#theMap *').length);
          assert.equal(await countElements(), 1);
          await app.hover('3,3');
          assert(await countElements() < 10);
        });

    addAppTest('mark what an undo has changed',
        {map: {base: FEATURE_MAP}, useCanvas: true}, async app => {
          const getMarked = () => app.page.evaluate(() => Array.from(
              document.querySelectorAll('.map-overlay > *'),
              ({style: {left, top}}) => `${left} ${top}`));
          const [change, expected] = await app.page.evaluate(() => {
            const cell = state.theMap.cells.get('1,1');
            cell.setLayerContent(ct.walls, null, true);
            state.opCenter.recordOperationComplete();
            state.opCenter.undo();
            return [cell.key, `${cell.offsetLeft}px ${cell.offsetTop}px`];
          });
          assert.equal(change, '1,1');
          assert.deepStrictEqual(await getMarked(), [expected]);
          await wait(2300);
          assert.deepStrictEqual(await getMarked(), []);
        });

    for (const useCanvas of [false, true]) {
      addAppTest('hover what\'s under the mouse after the map moves, ' +
          (useCanvas ? 'in a canvas' : 'without a canvas'),
      {map: {walls: emptyWalls(12, 12)}, useCanvas}, async app => {
        await app.page.evaluate(() => {
          window.hovered = [];
          state.gesture = Object.assign(new Gesture(), {
            startHover: cell => { hovered.push(cell.key); },
          });
        });
        await app.hover('5,5');
        await app.page.evaluate(() => { mapView.scrollBy(64, 32); });
        await wait(300);
        const hovered = await app.page.evaluate(() => hovered);
        assert.deepStrictEqual(hovered, ['5,5', '6,7']);
      });
    }
  });

  describe('partial redraws', () => {
    // What's in the canvas, and what would have been there after drawing
    // everything again.
    async function assertIsUpToDate(app, description) {
      await app.settle();
      const [actual, expected] = await app.page.evaluate(async () => {
        const {canvasRenderer: renderer} = state;
        const actual = renderer.canvas_.toDataURL();
        renderer.redrawAll();
        await renderer.whenReady();
        return [actual, renderer.canvas_.toDataURL()];
      });
      // Browsers smooth edges slightly differently at the borders of what's
      // drawn separately. Something that's actually missing is more different.
      const difference =
          await compareImages(expected, actual, {color: 48, pixels: 1e-5});
      if (difference) assert.fail(`${description}: ${difference.message}`);
    }

    // How far everything reaches is different in each theme.
    for (const {name: theme, propertyIndex} of themes) {
      it(`have the same result, ${theme}`, async () => {
        const app = await App.open({
          map: {base: FEATURE_MAP, props: {theme: propertyIndex}},
          useCanvas: true,
        });
        // One of each kind of content disappears, and then comes back.
        const count = await app.page.evaluate(() => {
          window.examples = new Map();
          state.canvasRenderer.views_.forEach((views, layer) => {
            views.forEach(({cell, content}) => {
              const key = `${layer.name} ${content[ck.kind]} ` +
                  `${content[ck.variation]} ${!!content[ck.endCell]}`;
              examples.set(key, {cell, layer, content});
            });
          });
          return examples.size;
        });
        assert(count > 20);
        await zoomTo(1.5)(app);
        for (const isRemoving of [true, false]) {
          await app.page.evaluate(isRemoving => {
            examples.forEach(({cell, layer, content}) => {
              state.canvasRenderer.setContent(
                  cell, layer, isRemoving ? null : content);
            });
          }, isRemoving);
          await assertIsUpToDate(
              app, isRemoving ? 'after removing' : 'after adding');
        }
        // While a tool shows what it's about to do.
        for (const action of ['editing', 'removing', 'adding']) {
          await app.page.evaluate(action => {
            examples.forEach(({cell, layer}) => {
              state.canvasRenderer.setAction(cell, layer, action);
            });
          }, action);
          await assertIsUpToDate(app, action);
        }
        // Separators depend on the walls below them.
        await app.page.evaluate(() => {
          state.canvasRenderer.views_.get(ct.separators).forEach(({cell}) => {
            state.canvasRenderer.setContent(cell, ct.walls, null);
          });
        });
        await assertIsUpToDate(app, 'after removing walls below separators');
        await app.page.evaluate(() => { state.theMap.updateAllCells(); });
        await assertIsUpToDate(app, 'after adding them back');
        for (const zoom of [0.4, 1, 2.3]) {
          await zoomTo(zoom)(app);
          await assertIsUpToDate(app, `x${zoom}`);
          for (const [x, y] of [[31, 0], [0, -17], [-90, 45], [700, 500]]) {
            await scrollBy(x, y)(app);
            await assertIsUpToDate(app, `x${zoom}, moved by ${x},${y}`);
          }
          await zoomTo(zoom)(app);
          await app.page.evaluate(async () => {
            // Both a change and a movement, without a frame between them.
            const wall = {
              [ck.kind]: ct.walls.smooth.id,
              [ck.variation]: ct.walls.smooth.square.id,
            };
            const change = key => {
              const cell = state.theMap.cells.get(key);
              cell.setLayerContent(ct.walls,
                  cell.hasLayerContent(ct.walls) ? null : wall, true);
            };
            ['1,1', '1,2', '4,6', '5,5'].forEach(change);
            pan(13, -9);
            ['2,2', '6,3'].forEach(change);
          });
          await assertIsUpToDate(app, `x${zoom}, after changes`);
          await app.page.evaluate(() => { state.opCenter.undo(); });
          await assertIsUpToDate(app, `x${zoom}, after an undo`);
        }
        assert.deepStrictEqual(app.errors, []);
        await app.close();
      });
    }

    addAppTest('only draw what has changed',
        {map: {base: FEATURE_MAP}, useCanvas: true}, async app => {
          const getDrawnRatio = async callback => {
            await app.page.evaluate(() => {
              const {canvasRenderer: renderer} = state;
              window.drawnArea = 0;
              renderer.drawRect_ = (picture, rect) => {
                drawnArea += rect.width * rect.height;
                return CanvasRenderer.prototype.drawRect_
                    .call(renderer, picture, rect);
              };
            });
            await app.page.evaluate(callback);
            await app.settle();
            return app.page.evaluate(() =>
              drawnArea / (innerWidth * innerHeight));
          };
          assert(await getDrawnRatio(() => { pan(10, 10); }) < 0.05);
          assert(await getDrawnRatio(() => {
            state.theMap.cells.get('4,4').setLayerContent(ct.walls, null, true);
            state.theMap.cells.get('3,3').setLayerContent(ct.floors, null);
          }) < 0.05);
          assert(await getDrawnRatio(() => {
            state.navigation.scale = 2;
            updateMapTransform(true);
          }) >= 1);
        });

    // Copying from a canvas takes longer the larger it is, even if only a part
    // of it is needed.
    addAppTest('use small canvases for curved walls',
        {map: {base: FEATURE_MAP}, useCanvas: true}, async app => {
          const [count, areas] = await app.page.evaluate(async () => {
            const {canvasRenderer: renderer} = state;
            const {painter_: painter} = renderer;
            // As if there was already something large.
            painter.getGroupContext_(1000, 1000);
            const areas = [];
            painter.getGroupContext_ = (width, height) => {
              const context = CanvasCellPainter.prototype.getGroupContext_
                  .call(painter, width, height);
              const {canvas} = context;
              areas.push(
                  canvas.width * canvas.height / Math.max(256, width * height));
              return context;
            };
            renderer.redrawAll();
            await renderer.whenReady();
            return [areas.length, areas];
          });
          assert(count > 50);
          const average = areas.reduce((sum, area) => sum + area, 0) / count;
          assert(average < 4, `${average} times larger than needed`);
        });

    addAppTest('take several frames when they are slow',
        {map: {base: FEATURE_MAP}, useCanvas: true}, async app => {
          await app.page.evaluate(() => {
            const {canvasRenderer: renderer} = state;
            window.shownScales = [];
            renderer.drawRect_ = (picture, rect) => {
              const end = performance.now() +
                  15 * rect.width * rect.height / (512 * 512);
              while (performance.now() < end);
              return CanvasRenderer.prototype.drawRect_
                  .call(renderer, picture, rect);
            };
            renderer.showPicture_ = (picture, view) => {
              shownScales.push([picture.scale, view.scale]);
              CanvasRenderer.prototype.showPicture_
                  .call(renderer, picture, view);
            };
            renderer.redrawAll();
          });
          await app.settle();
          // Zooming all the time, faster than it's possible to draw.
          await app.page.evaluate(async () => {
            shownScales = [];
            for (let i = 0; i < 20; i++) {
              state.navigation.scale = 1 + i / 20;
              updateMapTransform(true);
              pan(3, 2);
              await new Promise(resolve => requestAnimationFrame(resolve));
            }
          });
          const scales = await app.page.evaluate(() => shownScales);
          // The previous picture is shown in the meantime, and it's replaced
          // even if the user doesn't stop.
          assert(scales.length > 10, JSON.stringify(scales));
          assert(scales.some(([picture, view]) => picture != view));
          assert(new Set(scales.map(([picture]) => picture)).size > 1);
          await app.settle();
          await assertIsUpToDate(app, 'after zooming');
        });

    addAppTest('show gray where the map is not drawn yet',
        {map: {walls: emptyWalls(60, 60)}, useCanvas: true}, async app => {
          await app.setZoom(3);
          // Moves the map as if there's never enough time to draw, and returns
          // the color near one of the sides, both then and once it's drawn.
          const getColors = (move, x) => app.page.evaluate(`(async () => {
            const {canvasRenderer: renderer} = state;
            const getColor = () => renderer.canvas_.getContext('2d')
                .getImageData(${x}, 400, 1, 1)
                .data.join();
            renderer.updatePicture_ = () => false;
            ${move};
            await new Promise(resolve => requestAnimationFrame(
                () => requestAnimationFrame(resolve)));
            const before = getColor();
            delete renderer.updatePicture_;
            await renderer.whenReady();
            return [before, getColor()];
          })()`);
          const loading = '185,185,181,255';
          for (const move of [
            'state.navigation.scale = 2; updateMapTransform(true)',
            'pan(100, 0)', 'pan(700, 0)',
          ]) {
            const [before, after] = await getColors(
                move, move.startsWith('pan') ? 10 : 990);
            assert.equal(before, loading, move);
            assert.notEqual(after, loading, move);
          }
          await assertIsUpToDate(app, 'after moving');
        });

    // Runs code in the page, which can call addTokens to have a token in each
    // cell. Returns how many times icons were drawn, and how many times larger
    // than the map was everything that was drawn, since resetting the counts.
    const countWithTokens = (app, code) => app.page.evaluate(`(async () => {
      const {canvasRenderer: renderer} = state;
      const {painter_: painter} = renderer;
      const nextFrame = () => new Promise(requestAnimationFrame);
      const addTokens = getIcon => {
        let index = 0;
        state.theMap.cells.forEach(cell => {
          if (cell.role != 'primary') return;
          cell.setLayerContent(ct.images, {
            [ck.kind]: ct.images.image.id,
            [ck.variation]: ct.images.image.black.id,
            [ck.imageHash]: getIcon(index++).hash,
          }, true);
        });
      };
      const counts = {icons: 0, area: 0};
      painter.drawTransformedImage_ = (...args) => {
        counts.icons++;
        CanvasCellPainter.prototype.drawTransformedImage_
            .call(painter, ...args);
      };
      renderer.drawRect_ = (picture, rect) => {
        counts.area += rect.width * rect.height;
        return CanvasRenderer.prototype.drawRect_.call(renderer, picture, rect);
      };
      ${code}
      await renderer.whenReady();
      const {scale} = renderer.getView_();
      const {mapWidth, mapHeight} = state.theMap;
      counts.area /= mapWidth * mapHeight * scale * scale;
      return counts;
    })()`);

    addAppTest('only create an icon once while moving',
        {map: {walls: emptyWalls(40, 40)}, useCanvas: true}, async app => {
          const {icons} = await countWithTokens(app, `
              addTokens(() => gameIcons[0]);
              for (let i = 0; i < 30; i++) {
                pan(i < 15 ? -20 : 20, 7);
                await nextFrame();
              }`);
          assert.equal(icons, 1);
          await assertIsUpToDate(app, 'after panning');
        });

    addAppTest('only draw what is around an icon when it is loaded',
        {map: {walls: emptyWalls(10, 10)}, useCanvas: true}, async app => {
          const {area} = await countWithTokens(app, `
              await renderer.whenReady();
              const {fetch} = window;
              let requests = 0;
              window.fetch = async url => {
                const delay = 100 + 30 * (requests++ % 10);
                const response = await fetch(url);
                await new Promise(resolve => setTimeout(resolve, delay));
                return response;
              };
              addTokens(index => gameIcons[index]);
              await nextFrame();
              await nextFrame();
              counts.area = 0;`);
          // More than once, because of the margins.
          assert(area < 6, `Drew ${area} times the map`);
          await assertIsUpToDate(app, 'after loading');
        });
  });

  describe('pictures', () => {
    // Without a canvas, pictures only have fonts that are installed. They also
    // don't wait for the theme.
    async function prepareToExport(app, themeIndex) {
      await app.page.waitForFunction(themeIndex => {
        const {currentTheme, tileGridImager} = state;
        return currentTheme.propertyIndex == themeIndex &&
            currentTheme.files.every(file => tileGridImager.cssFiles_.some(
                cssFile => cssFile && cssFile.path.endsWith(file)));
      }, themeIndex);
      await app.page.evaluate(fontFace => {
        const {tileGridImager} = state;
        // Together with the rest, so that it isn't lost when they're reloaded.
        tileGridImager.cssFiles_.push({path: 'test font', content: fontFace});
        tileGridImager.recalculateStyleString();
      }, FONT_FACE);
    }

    async function assertExportsTheSame(theme, scale, crop) {
      const {propertyIndex} = themes.find(({name}) => name == theme);
      const pictures = [];
      for (const useCanvas of [false, true]) {
        const app = await App.open({
          map: {base: FEATURE_MAP, props: {theme: propertyIndex}}, useCanvas,
        });
        await prepareToExport(app, propertyIndex);
        pictures.push(await app.page.evaluate(async args => {
          let result = null;
          saveAs = blob => { result = blob; };
          await downloadPng(...args);
          return new Promise(resolve => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.readAsDataURL(result);
          });
        }, [scale, crop, crop]));
        assert.deepStrictEqual(app.errors, []);
        await app.close();
      }
      const difference =
          await compareImages(...pictures, getCanvasTolerance(scale));
      if (difference) assert.fail(difference.message);
    }

    for (const theme of ['Beige Land', 'Cross Hatch (with grid)', 'Cutout']) {
      const test = `exports the same picture, ${theme}`;
      for (const [scale, crop] of [[1, 0], [2, 0], [2, 4], [300 / 32, 0]]) {
        const callback = () => assertExportsTheSame(theme, scale, crop);
        const name = `${test}, x${scale}, cropped by ${crop}`;
        // See above. It's only between pixels in this one.
        if (theme.startsWith('Cross Hatch') && scale == 300 / 32) {
          addKnownDifference(name, 'no lines between cells', callback);
        } else {
          it(name, callback);
        }
      }
      // The map then starts between pixels, which never happens on the screen.
      addKnownDifference(`${test}, for other apps`,
          'smoothed edges', () => assertExportsTheSame(theme, 70 / 32, 4));
    }

    // Not compared to the minimap without a canvas, since that one leaves out
    // the first row and column of pixels.
    it('creates minimaps that look like the map', async () => {
      const app = await App.open({map: {base: FEATURE_MAP}, useCanvas: true});
      const minimap = await app.page.evaluate(() => renderMinimap());
      // They never show what's hidden from others, unlike the map.
      await app.page.evaluate(() => {
        document.getElementById('theMap').classList.remove('editor-view');
      });
      await app.settle();
      const screenshot = await app.takeScreenshot();
      const expected = await app.page.evaluate(async url => {
        const image = new Image();
        image.src = url;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        canvas.getContext('2d').drawImage(image, 0, 0);
        return shrinkCanvas_(canvas, 320).toDataURL('image/jpeg', 0.8);
      }, screenshot);
      await app.close();
      const difference = await compareImages(expected, minimap);
      if (difference) assert.fail(difference.message);
    });

    // Browsers refuse to save pictures that include such images.
    addAppTest('exports maps that have images from other sites',
        {map: {base: FEATURE_MAP}, useCanvas: true}, async app => {
          await app.page.context().route('https://example.com/**', route =>
            (route.request().headers()['sec-fetch-mode'] == 'cors' ?
              route.abort() : route.fulfill({
                contentType: 'image/svg+xml',
                body: '<svg xmlns="http://www.w3.org/2000/svg" ' +
                    'width="9" height="9"><rect width="9" height="9"/></svg>',
              })));
          await app.page.evaluate(() => {
            state.theMap.cells.get('3,3').setLayerContent(ct.images, {
              [ck.kind]: ct.images.image.id,
              [ck.variation]: ct.images.image.black.id,
              [ck.image]: 'https://example.com/image.png',
            }, true);
          });
          await app.settle();
          const [isShown, size] = await app.page.evaluate(async () => {
            let blob = null;
            saveAs = result => { blob = result; };
            await downloadPng(1, 0, 0);
            const {images_: images} = state.canvasRenderer;
            const entry = images.entries_.get('https://example.com/image.png');
            return [!!entry.image, blob.size];
          });
          assert(isShown);
          assert(size > 0);
        });
  });
});
