// Checks how a map that has a bit of everything looks, in every theme and in
// several zoom levels.

const fs = require('fs');
const path = require('path');
const {addAppTest, assertScreenshot, setUp} = require('./helpers');

// It isn't a module, and only exists in the app as a global.
const themes = new Function(`
  ${fs.readFileSync(
      path.join(__dirname, '../../../public/app/themes.js'), 'utf8')}
  return themes;
`)();

// The first and last are the limits when zooming with the mouse.
const ZOOM_LEVELS = [0.2, 0.5, 1, 2, 6];

// Has all the kinds of content, and most of the variations. It was drawn using
// the app itself, and is stored so that problems with tools don't change it.
const FEATURE_MAP = require('./feature_map.json');

describe('rendering', () => {
  setUp();

  for (const {name, propertyIndex} of themes) {
    const fileName = name.toLowerCase().replace(/[^a-z]+/g, ' ').trim()
        .replace(/ /g, '_');
    const map = {base: FEATURE_MAP, props: {theme: propertyIndex}};

    describe(name, () => {
      for (const zoom of ZOOM_LEVELS) {
        addAppTest(`zoom x${zoom}`, {map}, async app => {
          await app.setZoom(zoom);
          await assertScreenshot(`rendering/${fileName}_x${zoom}`,
              await app.takeScreenshot(zoom));
        });
      }

      // What only editors should see is hidden.
      addAppTest('read-only', {map, isReadOnly: true}, async app => {
        await assertScreenshot(
            `rendering/${fileName}_read_only`, await app.takeScreenshot());
      });
    });
  }
});
