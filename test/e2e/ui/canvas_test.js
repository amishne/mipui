// Checks what's actually on the screen, moving around, and exported images.
// Other tests only check how the entire map would have looked.

const assert = require('assert');
const {
  App, PHONE, TOUCH_LAPTOP, addAppTest, compareImages,
  emptyWalls, getScreenshotTolerance, setUp, themes, wait,
} = require('./helpers');

const FEATURE_MAP = require('./feature_map.json');

// Also has some that aren't round, which are common when pinching.
const ZOOM_LEVELS = [0.2, 0.73, 1, 1.37, 2, 6];
const HIGH_DPI = {viewport: {width: 1000, height: 800}, deviceScaleFactor: 2};
// Its size isn't a whole number of pixels, like in many phones.
const HIGH_DPI_PHONE = Object.assign({}, PHONE, {
  viewport: {width: 411, height: 731}, deviceScaleFactor: 2.625,
});

// Compares the screen to how the map should look, after each step. Those are
// functions that get the app. The map is drawn by the same code that creates the
// pictures that other tests compare to the stored screenshots.
async function assertScreenIsCorrect(options, ...steps) {
  const app = await App.open(options);
  try {
    // Whatever isn't the map itself.
    await app.page.addStyleTag({content: `
        #menuContainer, .map-resize-button, .status-bar, .action-pane,
        .mobile-cursor { visibility: hidden !important; }`});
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
          getScreenshotTolerance(1));
      if (difference) assert.fail(`Step ${i + 1}: ${difference.message}`);
    }
    assert.deepStrictEqual(app.errors, []);
  } finally {
    await app.close();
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
    it(`appears on the screen, ${name}`,
        () => assertScreenIsCorrect(options, ...ZOOM_LEVELS.map(zoomTo)));
  }

  for (const [name, context] of [
    ['a phone', PHONE], ['a high-DPI phone', HIGH_DPI_PHONE],
    ['a touch laptop', TOUCH_LAPTOP], ['a high-DPI screen', HIGH_DPI],
  ]) {
    it(`appears on ${name}`, () => assertScreenIsCorrect(
        {map: {base: FEATURE_MAP}, context},
        ...[0.73, 1, 2].map(zoomTo), scrollBy(37, 21)));
  }

  it('follows the map', () => assertScreenIsCorrect({map: {base: FEATURE_MAP}},
      zoomTo(2), scrollBy(-150, 70), scrollBy(-5000, -5000),
      scrollBy(400, 300),
      app => app.page.evaluate(() => resizeGridBy(0, 2, 0, 3)),
      app => app.page.setViewportSize({width: 700, height: 600}),
      app => app.page.evaluate(() => {
        state.setProperty(pk.theme, 6, true);
        return state.reloadTheme();
      })));

  addAppTest('has the size of the screen and not of the map',
      {map: {base: FEATURE_MAP}}, async app => {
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
      map: {base: FEATURE_MAP}, context: PHONE,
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
      {map: {base: FEATURE_MAP}}, async app => {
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

  addAppTest('the menu has the width of the screen',
      {}, async app => {
        const {width} = await app.page.locator('#menuContainer').boundingBox();
        assert.equal(width, 1000);
      });

  describe('tools', () => {
    for (const [name, context] of [['desktops', {}], ['phones', PHONE]]) {
      addAppTest(`find the cell under the mouse in ${name}`,
          {map: {base: FEATURE_MAP}, context}, async app => {
            for (const zoom of ZOOM_LEVELS) {
              await app.setZoom(zoom);
              const wrong = await app.page.evaluate(() => {
                const wrong = [];
                const {left, top, scale} = mapView.getMap();
                state.theMap.cells.forEach(cell => {
                  // There's a margin of a single pixel around the cells.
                  const start = {x: cell.offsetLeft + 1, y: cell.offsetTop + 1};
                  for (const ratioX of [0.01, 0.5, 0.99]) {
                    for (const ratioY of [0.01, 0.5, 0.99]) {
                      state.mapPointer.update_({
                        clientX: left + (start.x + cell.width * ratioX) * scale,
                        clientY: top + (start.y + cell.height * ratioY) * scale,
                        buttons: 0,
                        target: document.getElementById('theMap'),
                      });
                      if (state.mapPointer.cell_ != cell) wrong.push(cell.key);
                    }
                  }
                });
                return wrong;
              });
              assert.deepStrictEqual(wrong, [], `x${zoom}`);
            }
          });
    }

    it('show what is selected', async () => {
      await assertScreenIsCorrect({map: {base: FEATURE_MAP}},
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
        {map: {base: FEATURE_MAP}}, async app => {
          const countElements = () => app.page.evaluate(
              () => document.querySelectorAll('#theMap *').length);
          assert.equal(await countElements(), 1);
          await app.hover('3,3');
          assert(await countElements() < 10);
        });

    addAppTest('mark what an undo has changed',
        {map: {base: FEATURE_MAP}}, async app => {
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

    addAppTest('hover what\'s under the mouse after the map moves',
      {map: {walls: emptyWalls(12, 12)}}, async app => {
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

    // Cross Hatch has the largest shadows, and Cutout has the wall covers.
    for (const theme of ['Beige Land', 'Cross Hatch (with grid)', 'Cutout']) {
      it(`have the same result, ${theme}`, async () => {
        const {propertyIndex} = themes.find(({name}) => name == theme);
        const app = await App.open({
          map: {base: FEATURE_MAP, props: {theme: propertyIndex}},
        });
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
        {map: {base: FEATURE_MAP}}, async app => {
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

    addAppTest('take several frames when they are slow',
        {map: {base: FEATURE_MAP}}, async app => {
          await app.page.evaluate(() => {
            const {canvasRenderer: renderer} = state;
            window.shownScales = [];
            renderer.drawRect_ = (picture, rect) => {
              const end = performance.now() + 15;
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
  });

  describe('pictures', () => {
    const FROM_FILE = `async (...args) => {
      let blob = null;
      saveAs = result => { blob = result; };
      await downloadPng(...args);
      const image = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      canvas.getContext('2d').drawImage(image, 0, 0);
      return canvas;
    }`;

    // The picture itself is the one that other tests use.
    addAppTest('are exported in the requested size',
        {map: {base: FEATURE_MAP}}, async app => {
          const {mapWidth, mapHeight} = await app.page.evaluate(
              () => ({
                mapWidth: state.theMap.mapWidth,
                mapHeight: state.theMap.mapHeight,
              }));
          for (const [scale, crop] of [[1, 0], [2, 0], [300 / 32, 0],
            [70 / 32, 4]]) {
            const size = await app.page.evaluate(`(async () => {
              const {width, height} = await (${FROM_FILE})(${scale}, ${crop});
              return [width, height];
            })()`);
            assert.deepStrictEqual(size, [mapWidth, mapHeight].map(
                size => Math.floor((size - 2 * crop) * scale)));
          }
          // For importing to other apps, where each cell is 70 pixels.
          assert.deepStrictEqual(await app.page.evaluate(`(async () =>
            (await (${FROM_FILE})(70 / 32, 4)).width % 70)()`), 0);
        });

    addAppTest('can be cropped', {map: {base: FEATURE_MAP}}, async app => {
      const [expected, actual] = await app.page.evaluate(`(async () => {
        const full = await (${FROM_FILE})(2, 0);
        const cropped = await (${FROM_FILE})(2, 4);
        const canvas = document.createElement('canvas');
        canvas.width = cropped.width;
        canvas.height = cropped.height;
        canvas.getContext('2d').drawImage(full, -8, -8);
        return [canvas.toDataURL(), cropped.toDataURL()];
      })()`);
      const difference = await compareImages(expected, actual);
      if (difference) assert.fail(difference.message);
    });

    it('creates minimaps that look like the map', async () => {
      const app = await App.open({map: {base: FEATURE_MAP}});
      const minimap = await app.page.evaluate(() => renderMinimap());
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
        {map: {base: FEATURE_MAP}}, async app => {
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
            await downloadPng(1, 0);
            const {images_: images} = state.canvasRenderer;
            const entry = images.entries_.get('https://example.com/image.png');
            return [!!entry.image, blob.size];
          });
          assert(isShown);
          assert(size > 0);
        });
  });
});
