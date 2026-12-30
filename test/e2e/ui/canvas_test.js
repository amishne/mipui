// Compares what's actually on the screen when rendering to a canvas to how it
// looks without one. Other tests only check pictures of the entire map.

const assert = require('assert');
const {
  App, PHONE, TOUCH_LAPTOP, addAppTest, compareImages, getCanvasTolerance,
  setUp, themes, wait,
} = require('./helpers');

const FEATURE_MAP = require('./feature_map.json');

// Also has some that aren't round, which are common when pinching.
const ZOOM_LEVELS = [0.2, 0.73, 1, 1.37, 2, 6];
const HIGH_DPI = {viewport: {width: 1000, height: 800}, deviceScaleFactor: 2};

// A picture of the screen, without what disappears by itself.
async function takeScreenScreenshot(app) {
  await app.page.addStyleTag({content: `
    .map-resize-button, .status-bar { visibility: hidden !important; }`});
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
    const zoomsWithLines = name.startsWith('Cross Hatch') ? [1.37] : [];
    it(test, () => assertLooksTheSame(options, ...ZOOM_LEVELS
        .filter(zoom => !zoomsWithLines.includes(zoom)).map(zoomTo)));
    for (const zoom of zoomsWithLines) {
      it(`${test}, x${zoom} [known difference: no lines between cells]`,
          async function() {
            let isSame = true;
            try {
              await assertLooksTheSame(options, zoomTo(zoom));
            } catch (error) {
              if (!error.message.includes('pixels are different')) throw error;
              isSame = false;
            }
            if (!isSame) this.skip();
            assert.fail('This is no longer a known difference.');
          });
    }
  }

  for (const [name, context] of [
    ['a phone', PHONE], ['a touch laptop', TOUCH_LAPTOP],
    ['a high-DPI screen', HIGH_DPI],
  ]) {
    it(`looks the same with ${name}`, () => assertLooksTheSame(
        {map: {base: FEATURE_MAP}, context},
        ...[0.73, 1, 2].map(zoomTo), scrollBy(37, 21)));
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

  // Browsers do these by themselves, but only when they're the ones that
  // scroll.
  describe('touch', () => {
    const options = {
      map: {base: FEATURE_MAP}, context: PHONE, useCanvas: true,
    };
    const CENTER = {x: 200, y: 400};

    // Moves a finger to the right without waiting between movements, and
    // returns where the map was when it was lifted.
    async function swipe(app, pauseBeforeLifting = 0) {
      await app.setZoom(3);
      await app.sendTouch('touchStart', [CENTER]);
      for (let i = 1; i <= 10; i++) {
        await app.sendTouch('touchMove', [{x: CENTER.x + 10 * i, y: CENTER.y}]);
        await wait(10);
      }
      await wait(pauseBeforeLifting);
      const {left} = await app.mapRect();
      await app.sendTouch('touchEnd', []);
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
});
