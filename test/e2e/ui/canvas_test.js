// Compares what's actually on the screen when rendering to a canvas to how it
// looks without one. Other tests only check pictures of the entire map.

const assert = require('assert');
const {
  App, PHONE, TOUCH_LAPTOP, addAppTest, compareImages, setUp, themes, wait,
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
      const difference = await compareImages(...images);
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
    it(`looks the same on the screen, ${name}`, () => assertLooksTheSame(
        {map: {base: FEATURE_MAP, props: {theme: propertyIndex}}},
        ...ZOOM_LEVELS.map(zoomTo)));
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
});
