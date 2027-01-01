// Checks how a map that has a bit of everything looks, in every theme and in
// several zoom levels.

const {
  addAppTest, addKnownDifference, assertScreenshot, runAppTest, setUp,
  shouldUseCanvas, themes,
} = require('./helpers');

// The first and last are the limits when zooming with the mouse.
const ZOOM_LEVELS = [0.2, 0.5, 1, 2, 6];

// Has all the kinds of content, and most of the variations. It was drawn using
// the app itself, and is stored so that problems with tools don't change it.
const FEATURE_MAP = require('./feature_map.json');

// Without a canvas, there are lines between walls when zoomed out. These are
// where they're visible enough to be over the limit, since the screenshots are
// of the canvas.
const ZOOMS_WITH_LINES = {
  'Cutout': [0.2],
  'Old School': [0.2],
  'Cross Hatch (with grid)': [0.2, 0.5],
  'Cross Hatch (gridless)': [0.2, 0.5],
};

// Without a canvas, parts of pits are above each other in the order in which they
// were created, which makes one of the corners slightly uneven. It's only
// visible when magnified, and in themes with enough contrast.
const ZOOMS_WITH_UNEVEN_PITS = {
  'Graph Paper (single)': [6],
  'Old School': [6],
};

function getKnownDifference(name, zoom) {
  if (shouldUseCanvas()) return null;
  if ((ZOOMS_WITH_LINES[name] || []).includes(zoom)) {
    return 'no lines between cells';
  }
  if ((ZOOMS_WITH_UNEVEN_PITS[name] || []).includes(zoom)) {
    return 'no uneven corners of pits';
  }
  return null;
}

describe('rendering', () => {
  setUp();

  for (const {name, propertyIndex} of themes) {
    const fileName = name.toLowerCase().replace(/[^a-z]+/g, ' ').trim()
        .replace(/ /g, '_');
    const map = {base: FEATURE_MAP, props: {theme: propertyIndex}};

    describe(name, () => {
      for (const zoom of ZOOM_LEVELS) {
        const callback = async app => {
          await app.setZoom(zoom);
          await assertScreenshot(`rendering/${fileName}_x${zoom}`,
              await app.takeScreenshot(zoom), zoom);
        };
        const difference = getKnownDifference(name, zoom);
        if (difference) {
          addKnownDifference(`zoom x${zoom}`, difference,
              () => runAppTest(null, {map}, callback));
        } else {
          addAppTest(`zoom x${zoom}`, {map}, callback);
        }
      }

      // What only editors should see is hidden.
      addAppTest('read-only', {map, isReadOnly: true}, async app => {
        await assertScreenshot(
            `rendering/${fileName}_read_only`, await app.takeScreenshot());
      });
    });
  }
});
