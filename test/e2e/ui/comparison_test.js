// Compares maps on the screen with and without a canvas, by taking screenshots
// of both. Nothing here is stored: DOM elements are always what's right.
//
// Each map has many cases next to each other, and each of them has to look the
// same by itself. See comparison_maps.js.

const assert = require('assert');
const {App, assertSimilarEverywhere, setUp, themes} = require('./helpers');
const {
  createFloorsMap, createHighlights, createImagesMap, createOverlapsMap,
  createRandomMap, createSeparatorsMap, createShapesMap, createStairsMap,
  createTextMap, createWallsMap,
} = require('./comparison_maps');
const {pk} = require('../../../public/app/content.js');

// Pixels that are this close to the map are also compared.
const MARGIN = 20;

// Large enough for all of the maps when zoomed in, since changing it is slow.
const CONTEXT = {viewport: {width: 3400, height: 2200}};

const HIGHLIGHTS = createHighlights();
const MAPS = {
  'text': createTextMap(),
  'text rotated by 90': createTextMap('r90'),
  'text rotated by 270': createTextMap('r270'),
  'images': createImagesMap(),
  'separators': createSeparatorsMap(),
  'shapes': createShapesMap(),
  'pits and passages': createFloorsMap(),
  'stairs': createStairsMap(),
  'walls': createWallsMap(),
  'overlaps': createOverlapsMap(),
  'random 1': createRandomMap(1),
  'random 2': createRandomMap(2),
};

// The app in both modes, always doing the same things.
class Comparison {
  static async open(options = {}) {
    const comparison = new Comparison();
    comparison.apps = [];
    try {
      for (const useCanvas of [false, true]) {
        const app = await App.open(
            Object.assign({context: CONTEXT}, options, {useCanvas}));
        comparison.apps.push(app);
        // Only leaves the map itself.
        await app.page.addStyleTag({content: `
            #menuContainer, .map-resize-button, .status-bar, .map-scrollbar
            { visibility: hidden !important; }`});
      }
    } catch (error) {
      await comparison.close();
      throw error;
    }
    return comparison;
  }

  close() { return Promise.all(this.apps.map(app => app.close())); }

  // Calls the function with each of the apps, and returns its results.
  async inBoth(callback) {
    const results = [];
    for (const app of this.apps) results.push(await callback(app));
    return results;
  }

  load(map, theme) {
    const pstate = Object.assign({}, map,
        {props: Object.assign({}, map.props, {[pk.theme]: theme})});
    return this.inBoth(async app => {
      await app.page.evaluate(async pstate => {
        state.load(pstate);
        await state.reloadTheme();
      }, pstate);
      await app.settle();
    });
  }

  // Shows the entire map.
  show(zoom) { return this.inBoth(app => app.setZoom(zoom)); }

  async assertSame(name) {
    const [expected, actual] = await this.inBoth(async app => {
      await app.settle();
      const {left, top, right, bottom} = await app.mapRect();
      const clip = {
        x: Math.floor(left) - MARGIN,
        y: Math.floor(top) - MARGIN,
        width: Math.ceil(right - left) + 2 * MARGIN,
        height: Math.ceil(bottom - top) + 2 * MARGIN,
      };
      assert(clip.x >= 0 && clip.y >= 0, 'The map is larger than the screen');
      const image = await app.page.screenshot({clip});
      assert.deepStrictEqual(app.errors, []);
      return `data:image/png;base64,${image.toString('base64')}`;
    });
    await assertSimilarEverywhere(
        `comparison/${name.toLowerCase().replace(/[^a-z0-9.]+/g, '_')}`,
        expected, actual);
  }
}

// Changes some of the cells to have the given content, like tools do. They're
// far from each other, to find what isn't drawn again even though it should be.
function changeContentInPage({content, step}) {
  let index = 0;
  state.theMap.cells.forEach((cell, key) => {
    if (index++ % 23 != step) return;
    ct.children.forEach(layer => {
      const newContent = (content[key] || {})[layer.id] || null;
      if (!sameContent(cell.getLayerContent(layer), newContent)) {
        cell.setLayerContent(layer, newContent, false);
      }
    });
  });
}

function showHighlightsInPage(highlights) {
  highlights.forEach(({key, layerId, content}) => {
    state.theMap.cells.get(key).showHighlight(ct.children[layerId], content);
  });
}

function hideHighlightsInPage(highlights) {
  highlights.forEach(({key, layerId}) => {
    state.theMap.cells.get(key).hideHighlight(ct.children[layerId]);
  });
}

// Defines tests that share the same pages, since opening them is slow.
function describeComparison(name, options, callback) {
  describe(name, () => {
    let comparison = null;
    before(async () => { comparison = await Comparison.open(options); });
    after(() => comparison && comparison.close());
    callback(() => comparison);
  });
}

describe('comparison', () => {
  setUp();

  for (const {name: themeName, propertyIndex: theme} of themes) {
    describeComparison(themeName, {}, getComparison => {
      for (const name of Object.keys(MAPS)) {
        it(name, async () => {
          const comparison = getComparison();
          await comparison.load(MAPS[name], theme);
          await comparison.show(2);
          await comparison.assertSame(`${themeName}/${name}`);
        });
      }

      it('highlights', async () => {
        const comparison = getComparison();
        const {map, highlights} = HIGHLIGHTS;
        await comparison.load(map, theme);
        await comparison.show(2);
        await comparison.assertSame(`${themeName}/before highlights`);
        await comparison.inBoth(
            app => app.page.evaluate(showHighlightsInPage, highlights));
        await comparison.assertSame(`${themeName}/highlights`);
        await comparison.inBoth(
            app => app.page.evaluate(hideHighlightsInPage, highlights));
        await comparison.assertSame(`${themeName}/after highlights`);
      });

      // Only what changed is drawn again.
      it('changing the map', async () => {
        const comparison = getComparison();
        await comparison.load(createRandomMap(3), theme);
        await comparison.show(2);
        const {content} = createRandomMap(4);
        for (const step of [0, 7, 15]) {
          await comparison.inBoth(app =>
            app.page.evaluate(changeContentInPage, {content, step}));
          await comparison.assertSame(`${themeName}/changing step ${step}`);
        }
      });

      it('selection', async () => {
        const comparison = getComparison();
        await comparison.load(MAPS.overlaps, theme);
        await comparison.show(2);
        await comparison.inBoth(async app => {
          await app.choose('Select', 'Select Region');
          await app.drag('1,1', '4,7');
          await app.leave();
        });
        await comparison.assertSame(`${themeName}/selection`);
        await comparison.inBoth(app => app.choose('Walls', 'Rectangle'));
        await comparison.assertSame(`${themeName}/after selection`);
      });
    });
  }

  describeComparison('read-only', {isReadOnly: true}, getComparison => {
    for (const name of ['text', 'separators', 'overlaps', 'random 1']) {
      it(name, async () => {
        const comparison = getComparison();
        await comparison.load(MAPS[name], 0);
        await comparison.show(2);
        await comparison.assertSame(`read-only/${name}`);
      });
    }
  });

  for (const zoom of [1, 3]) {
    describeComparison(`zoom x${zoom}`, {}, getComparison => {
      for (const name of Object.keys(MAPS)) {
        it(name, async () => {
          const comparison = getComparison();
          await comparison.load(MAPS[name], 0);
          await comparison.show(zoom);
          await comparison.assertSame(`x${zoom}/${name}`);
        });
      }
    });
  }

  describeComparison('random maps', {}, getComparison => {
    for (let seed = 10; seed < 30; seed++) {
      const {name, propertyIndex} = themes[seed % themes.length];
      it(`${seed}, ${name}`, async () => {
        const comparison = getComparison();
        await comparison.load(createRandomMap(seed), propertyIndex);
        await comparison.show(2);
        await comparison.assertSame(`random/${seed}`);
      });
    }
  });

  // Tools use these to place what's shown while editing.
  describeComparison('sizes', {}, getComparison => {
    for (const name of Object.keys(MAPS)) {
      it(name, async () => {
        const comparison = getComparison();
        await comparison.load(MAPS[name], 0);
        const [expected, actual] = await comparison.inBoth(app =>
          app.page.evaluate(() => {
            const sizes = {};
            state.theMap.cells.forEach((cell, key) => {
              ct.children.forEach(layer => {
                const content = cell.getLayerContent(layer);
                // Cells that are a part of another one aren't shown.
                if (!content || content[ck.startCell]) return;
                sizes[`${key} ${layer.name}`] =
                    cell.getContentSize(layer, content);
              });
            });
            return sizes;
          }));
        assert(Object.keys(expected).length > 0);
        assert.deepStrictEqual(actual, expected);
      });
    }
  });
});
