// Checks scrolling, panning and zooming. Hovering is checked by the tests of
// each tool.

const assert = require('assert');
const {PHONE, TOUCH_LAPTOP, addAppTest, emptyWalls, setUp,
  wait} = require('./helpers');

const map = {walls: emptyWalls(12, 15)};
const ZOOM_LEVELS = [0.4, 1, 3];
const MIN_ZOOM = 0.2;
const MAX_ZOOM = 6;

const CENTER = {x: 500, y: 400};
const PHONE_CENTER = {x: 200, y: 400};

// Browsers might round scroll positions to whole pixels.
function assertNear(actual, expected, message, tolerance = 1.01) {
  for (const key of Object.keys(expected)) {
    assert(Math.abs(actual[key] - expected[key]) <= tolerance,
        `${message}: ${key} is ${actual[key]} instead of ${expected[key]}`);
  }
}

const add = (point, x, y) => ({x: point.x + x, y: point.y + y});

// Points along a straight line, including both ends.
function line(from, to, steps = 6) {
  return Array.from({length: steps + 1}, (_, i) => add(
      from, (to.x - from.x) * i / steps, (to.y - from.y) * i / steps));
}

// Asserts that something keeps the same points of the map under the cursor or
// the fingers.
async function assertContentFollows(
    app, from, to, callback, tolerance = 2.01) {
  const before = await Promise.all(from.map(point => app.mapPointAt(point)));
  await callback();
  const zoom = await app.zoom();
  const after = await Promise.all(to.map(point => app.mapPointAt(point)));
  before.forEach((point, i) => assertNear(
      after[i], point, `The map at point ${i}`,
      tolerance / Math.min(1, zoom)));
}

async function panWithMouse(app, points) {
  const {mouse} = app.page;
  await mouse.move(points[0].x, points[0].y);
  await mouse.down({button: 'middle'});
  for (const point of points.slice(1)) await mouse.move(point.x, point.y);
  await mouse.up({button: 'middle'});
  await app.settle();
}

// One after the other, since the page might only react once per frame.
async function wheel(app, x, y, times = 1) {
  for (let i = 0; i < times; i++) await app.page.mouse.wheel(x, y);
  await app.settle();
}

describe('interactions', () => {
  setUp();

  describe('scrolling', () => {
    for (const zoom of ZOOM_LEVELS) {
      addAppTest(`moves by the scrolled distance, zoom x${zoom}`, {map},
          async app => {
            await app.setZoom(zoom);
            await app.page.mouse.move(CENTER.x, CENTER.y);
            // Horizontal scrolling only exists in trackpads, so from now on the
            // wheel scrolls instead of zooming.
            await wheel(app, 10, 0);
            const before = await app.mapRect();
            await wheel(app, 30, 40);
            const after = await app.mapRect();
            assertNear(after, {
              left: before.left - 30, top: before.top - 40,
              right: before.right - 30, bottom: before.bottom - 40,
            }, 'The map');
            assert.equal(await app.zoom(), zoom);
          });

      addAppTest(
          `stops when the map ends at the center, zoom x${zoom}`, {map},
          async app => {
            await app.setZoom(zoom);
            await app.page.mouse.move(CENTER.x, CENTER.y);
            await wheel(app, 10, 0);
            await wheel(app, -5000, -5000);
            const {left, top} = await app.mapRect();
            assertNear({x: left, y: top}, CENTER, 'The top left of the map');
            await wheel(app, 5000, 5000);
            const {right, bottom} = await app.mapRect();
            assertNear(
                {x: right, y: bottom}, CENTER, 'The bottom right of the map');
          });
    }
  });

  describe('panning', () => {
    for (const zoom of ZOOM_LEVELS) {
      addAppTest(`the map follows the mouse, zoom x${zoom}`, {map},
          async app => {
            await app.setZoom(zoom);
            const from = add(CENTER, -20, 10);
            const to = add(CENTER, 35, -30);
            await assertContentFollows(app, [from], [to],
                () => panWithMouse(app, line(from, to)));
            // It isn't a click.
            await app.assertUnchanged();
          });

      addAppTest(
          `stops when the map ends at the center, zoom x${zoom}`, {map},
          async app => {
            await app.setZoom(zoom);
            for (let i = 0; i < 4; i++) {
              await panWithMouse(app, line({x: 20, y: 200}, {x: 980, y: 780}));
            }
            const {left, top} = await app.mapRect();
            assertNear({x: left, y: top}, CENTER, 'The top left of the map');
            for (let i = 0; i < 6; i++) {
              await panWithMouse(app, line({x: 980, y: 780}, {x: 20, y: 200}));
            }
            const {right, bottom} = await app.mapRect();
            assertNear(
                {x: right, y: bottom}, CENTER, 'The bottom right of the map');
          });

      // Browsers do this by themselves. They usually lock the direction, so
      // each is tested separately.
      for (const [direction, x, y] of
        [['horizontally', 1, 0], ['vertically', 0, 1]]) {
        addAppTest(
            `the map follows a finger ${direction}, zoom x${zoom}`,
            {map, context: PHONE}, async app => {
              await app.setZoom(zoom);
              // Starts far enough from the middle for the first few pixels to
              // be ignored, which is how browsers tell apart taps.
              const start = add(PHONE_CENTER, -40 * x, 60 - 40 * y);
              const points = [0, 10, 20, 30, 45, 60].map(
                  distance => add(start, distance * x, distance * y));
              let pointInMap = null;
              await app.touch([points], async i => {
                if (i == 3) pointInMap = await app.mapPointAt(points[i]);
              });
              assertNear(await app.mapPointAt(points[points.length - 1]),
                  pointInMap, 'The map', 2.01 / Math.min(1, zoom));
              await app.assertUnchanged();
            });
      }
    }
  });

  describe('zooming', () => {
    addAppTest('the wheel zooms in steps', {map}, async app => {
      await app.page.mouse.move(CENTER.x, CENTER.y);
      const zooms = [];
      for (const direction of [-1, -1, 1, 1, 1]) {
        await wheel(app, 0, direction * 100);
        zooms.push(Math.round(await app.zoom() * 100) / 100);
      }
      assert.deepStrictEqual(zooms, [1.2, 1.4, 1.2, 1, 0.8]);
    });

    for (const [name, direction] of [['in', -1], ['out', 1]]) {
      addAppTest(
          `zooming ${name} keeps the point under the mouse`, {map},
          async app => {
            await app.setZoom(2);
            const point = add(CENTER, 70, -40);
            await app.page.mouse.move(point.x, point.y);
            for (let i = 0; i < 4; i++) {
              await assertContentFollows(
                  app, [point], [point], () => wheel(app, 0, direction * 100));
            }
          });
    }

    addAppTest('stops at the minimum and maximum', {map}, async app => {
      await app.page.mouse.move(CENTER.x, CENTER.y);
      await wheel(app, 0, -100, 40);
      assertNear({zoom: await app.zoom()}, {zoom: MAX_ZOOM}, 'Maximum', 0.001);
      await wheel(app, 0, 100, 40);
      assertNear({zoom: await app.zoom()}, {zoom: MIN_ZOOM}, 'Minimum', 0.001);
      await wheel(app, 0, -100);
      assertNear({zoom: await app.zoom()}, {zoom: 0.4}, 'Back', 0.001);
    });

    addAppTest('zooms with a trackpad, up to the same limits', {map},
        async app => {
          await app.page.mouse.move(CENTER.x, CENTER.y);
          // This is how browsers report pinching a trackpad.
          await app.page.keyboard.down('Control');
          await wheel(app, 0, -10);
          assertNear({zoom: await app.zoom()}, {zoom: 1.06}, 'Zoom', 0.001);
          await wheel(app, 0, -10, 80);
          const max = await app.zoom();
          assert(max > 5.8 && max < 6.4, `Maximum is ${max}`);
          await wheel(app, 0, 10, 100);
          const min = await app.zoom();
          assert(min > 0.2 && min <= 0.3, `Minimum is ${min}`);
        });

    addAppTest('the menu zooms and resets', {map}, async app => {
      const original = await app.mapRect();
      await app.choose('Map', 'Zoom in');
      assert(await app.zoom() > 1);
      await app.choose('Map', 'Zoom out');
      await app.choose('Map', 'Zoom out');
      assert(await app.zoom() < 1);
      await panWithMouse(app, line(CENTER, add(CENTER, 50, 50)));
      await app.choose('Map', 'Reset view');
      assert.equal(await app.zoom(), 1);
      assertNear(await app.mapRect(), original, 'The map');
    });
  });

  // What's under each of the fingers should always move with that finger. It's
  // the same with phones and with laptops that have a touch screen.
  for (const [device, context, center] of [
    ['phone', PHONE, PHONE_CENTER], ['touch laptop', TOUCH_LAPTOP, CENTER],
  ]) {
    describe(`pinching, ${device}`, () => {
      addPinchTests({map, context}, center);
    });
  }

  // Phones don't do that, since the page asks them not to.
  addAppTest('pinching with a touch laptop does not zoom the page',
      {map, context: TOUCH_LAPTOP}, async app => {
        await app.touch([
          line(add(CENTER, -40, 0), add(CENTER, -120, 0), 10),
          line(add(CENTER, 40, 0), add(CENTER, 120, 0), 10),
        ]);
        assert.equal(await app.page.evaluate(() => visualViewport.scale), 1);
      });

  describe('resize buttons', () => {
    const assertResizeButtons = async app => {
      const {hasTransformingClass, buttons} = await app.page.evaluate(() => {
        const hasTransformingClass =
            document.getElementById('app').classList
                .contains('transforming-map');
        const buttons = mapResizeButtons.map(({name, pos}) => {
          const el =
              document.getElementsByClassName('map-resize-button-' + name)[0];
          const rect = el.getBoundingClientRect();
          return {
            name,
            pos,
            visibility: getComputedStyle(el).visibility,
            left: rect.left,
            top: rect.top,
          };
        });
        return {hasTransformingClass, buttons};
      });
      assert.equal(hasTransformingClass, false);
      assert.equal(buttons.length, 8);
      const mapRect = await app.mapRect();
      for (const button of buttons) {
        assert.equal(
            button.visibility, 'visible', `${button.name} should be visible`);
        if (button.pos == 'left') {
          assertNear(
              {left: button.left}, {left: mapRect.left - 70},
              button.name, 2);
        } else if (button.pos == 'right') {
          assertNear(
              {left: button.left}, {left: mapRect.right + 50},
              button.name, 2);
        } else if (button.pos == 'top') {
          assertNear(
              {top: button.top}, {top: mapRect.top - 70},
              button.name, 2);
        } else if (button.pos == 'bottom') {
          assertNear(
              {top: button.top}, {top: mapRect.bottom + 50},
              button.name, 2);
        }
      }
    };

    addAppTest('are always visible and follow the map', {map}, async app => {
      await assertResizeButtons(app);

      await app.page.click('.map-resize-button-remove-row-top');
      await app.settle();
      await assertResizeButtons(app);

      await app.page.click('.map-resize-button-add-row-top');
      await app.settle();
      await assertResizeButtons(app);

      await app.page.click('.map-resize-button-add-column-right');
      await app.settle();
      await assertResizeButtons(app);

      await app.page.click('.map-resize-button-remove-column-right');
      await app.settle();
      await assertResizeButtons(app);

      await panWithMouse(app, line(CENTER, add(CENTER, 80, -60)));
      await assertResizeButtons(app);

      await app.page.mouse.move(CENTER.x, CENTER.y);
      await wheel(app, 0, -100);
      await assertResizeButtons(app);

      await app.page.setViewportSize({width: 700, height: 600});
      await app.settle();
      await assertResizeButtons(app);
    });
  });
});

function addPinchTests(options, center) {
  const [left, right] = [add(center, -40, 0), add(center, 40, 0)];
  const pinch = (app, from, to) => assertContentFollows(app, from, to,
      () => app.touch(from.map((point, i) => line(point, to[i], 10))));

  for (const zoom of [1, 2]) {
    const addPinchTest = (name, to) => addAppTest(
        `${name}, zoom x${zoom}`, options, async app => {
          await app.setZoom(zoom);
          await pinch(app, [left, right], to);
          const distance = to[1].x - to[0].x;
          assertNear({zoom: await app.zoom()}, {zoom: zoom * distance / 80},
              'Zoom', 0.1);
        });
    addPinchTest('spreading fingers zooms in',
        [add(left, -40, 0), add(right, 40, 0)]);
    addPinchTest('closing fingers zooms out',
        [add(left, 20, 0), add(right, -20, 0)]);
    addPinchTest('moving both fingers pans',
        [add(left, 30, 50), add(right, 30, 50)]);
    addPinchTest('zooms and pans at once',
        [add(left, -10, 40), add(right, 50, 40)]);
  }

  addAppTest('stops at the limits', options, async app => {
    const [near1, near2] = [add(center, -8, 0), add(center, 8, 0)];
    const [far1, far2] = [add(center, -160, 0), add(center, 160, 0)];
    await app.touch([line(near1, far1, 10), line(near2, far2, 10)]);
    assertNear({zoom: await app.zoom()}, {zoom: MAX_ZOOM}, 'Maximum', 0.5);
    for (let i = 0; i < 2; i++) {
      await app.touch([line(far1, near1, 10), line(far2, near2, 10)]);
    }
    assertNear({zoom: await app.zoom()}, {zoom: MIN_ZOOM}, 'Minimum', 0.1);
  });

  // The browser has its own way of panning with two fingers, which might happen
  // in addition to ours.
  addAppTest('the map never moves back while panning', options,
      async app => {
        await app.delayTouchMoves();
        await app.page.evaluate(() => {
          window.positions = [];
          const addPosition = () => {
            positions.push(mapView.getMap().left);
            requestAnimationFrame(addPosition);
          };
          addPosition();
        });
        const to = [add(left, 80, 0), add(right, 80, 0)];
        await assertContentFollows(app, [left, right], to, async () => {
          await app.sendTouch('touchStart', [left, right]);
          for (let i = 1; i <= 40; i++) {
            await app.sendTouch(
                'touchMove', [add(left, 2 * i, 0), add(right, 2 * i, 0)]);
            await wait(16);
          }
          // Until the page knows about the last movement.
          await wait(300);
          const positions = await app.page.evaluate(() => positions);
          const largestStepBack = Math.max(
              ...positions.slice(1).map((left, i) => positions[i] - left));
          assert(largestStepBack < 5,
              `The map moved back by ${largestStepBack} pixels`);
          await app.sendTouch('touchEnd', []);
          await app.settle();
        });
      });

  addAppTest('the second finger can join later', options, async app => {
    // Enough for the browser to start panning.
    for (let i = 0; i <= 10; i++) {
      await app.sendTouch(i == 0 ? 'touchStart' : 'touchMove',
          [add(left, 0, 4 * i - 40)]);
      await app.settle();
    }
    const to = [add(left, 30, 50), add(right, 30, 50)];
    await assertContentFollows(app, [left, right], to, async () => {
      await app.sendTouch('touchStart', [left, right]);
      await app.settle();
      for (let i = 1; i <= 10; i++) {
        await app.sendTouch(
            'touchMove', [add(left, 3 * i, 5 * i), add(right, 3 * i, 5 * i)]);
        await app.settle();
      }
      await app.sendTouch('touchEnd', []);
      await app.settle();
      // The browser might still be panning a bit.
    }, 10);
  });

  for (const [name, remaining] of [
    ['both fingers', []], ['one finger and then the other', [left]],
  ]) {
    addAppTest(`lifting ${name} quickly keeps the position`, options,
        async app => {
          const before = await app.mapPointAt(center);
          await app.sendTouch('touchStart', [left, right]);
          await app.settle();
          await app.withinOneFrame(async () => {
            await app.sendTouch(
                'touchMove', [add(left, 2, 2), add(right, 2, 2)]);
            await app.sendTouch('touchEnd', remaining);
          });
          if (remaining.length > 0) await app.sendTouch('touchEnd', []);
          await app.settle();
          // It doesn't matter whether the last movement was applied.
          assertNear(await app.mapPointAt(center), before, 'The map', 10);
        });
  }
}
