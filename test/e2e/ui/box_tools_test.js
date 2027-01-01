// Tests of tools for objects that can have any size: text, tokens and stairs.

const assert = require('assert');

const {addToolTest, emptyWalls, setUp} = require('./helpers');

// The default token.
const TOKEN = 'imageHash=-663071863';

const TOOLS = [
  {
    name: 'text',
    tool: ['Text', 'Text'],
    layer: 'text',
    type: 'text.standard',
    value: 'text=Text',
    // Text is only added after typing something.
    finish: async app => {
      await app.type('Text');
      await app.pressKey('Enter');
    },
  },
  {
    name: 'token',
    tool: ['Tokens', 'Black', 'Upright'],
    layer: 'images',
    type: 'image.black',
    value: TOKEN,
    finish: () => {},
  },
  {
    name: 'stairs',
    tool: ['Elevation', 'Horizontal stairs'],
    layer: 'elevation',
    type: 'horizontal.generic',
    value: '',
    finish: () => {},
  },
];

// Describes an object that covers the cells from start to end.
function describeBox({layer, type, value}, start, end = start) {
  const [firstRow, firstColumn] = start.split(',').map(Number);
  const [lastRow, lastColumn] = end.split(',').map(Number);
  const result = {};
  for (let row = firstRow; row <= lastRow; row++) {
    for (let column = firstColumn; column <= lastColumn; column++) {
      result[`${row},${column}`] = {[layer]: `${type} startCell=${start}`};
    }
  }
  // Fields are always in the same order.
  const fields = [type];
  if (end != start) fields.push(`endCell=${end}`);
  if (value) fields.push(value);
  result[start] = {[layer]: fields.join(' ')};
  return result;
}

describe('boxes', () => {
  setUp();

  for (const options of TOOLS) {
    const {name, tool, finish} = options;
    const box = (...cells) => describeBox(options, ...cells);

    describe(name, () => {
      addToolTest('adds to a single cell', {tool}, async app => {
        await app.hover('1,1');
        await app.capture();
        await app.assertUnchanged();
        await app.click('1,1');
        await app.capture();
        await finish(app);
        await app.leave();
        await app.capture();
        await app.assertMap({contents: box('1,1')});
      });

      addToolTest('dragging makes it larger', {tool}, async app => {
        await app.press('1,1');
        await app.hover('1,2');
        await app.capture();
        await app.hover('2,3');
        await app.capture();
        await app.assertUnchanged();
        await app.release();
        await finish(app);
        await app.leave();
        await app.capture();
        await app.assertMap({contents: box('1,1', '2,3')});
      });

      addToolTest('can be dragged in any direction', {tool}, async app => {
        await app.drag('3,3', '3,2', '1,2');
        await finish(app);
        await app.leave();
        await app.capture();
        await app.assertMap({contents: box('1,2', '3,3')});
      });

      addToolTest('ignores dividers', {tool}, async app => {
        await app.hover('1,1.5');
        await app.capture();
        await app.click('1,1.5');
        await app.leave();
        await app.capture();
        await app.assertUnchanged();
      });

      addToolTest('does not cover others', {
        tool, map: {contents: box('1,3')},
      }, async app => {
        await app.press('1,1');
        await app.hover('1,2');
        await app.hover('1,3');
        await app.capture();
        await app.release();
        await finish(app);
        await app.leave();
        await app.capture();
        await app.assertMap(
            {contents: Object.assign(box('1,1'), box('1,3'))});
      });

      const map = {contents: box('1,1', '2,2')};

      addToolTest('hovering shows handles', {tool, map}, async app => {
        // Any part of it, including the dividers in the middle.
        for (const cell of ['1,1', '2,2', '1.5,1', '1.5,1.5']) {
          await app.hover(cell);
          await app.capture();
          await app.leave();
        }
        await app.capture();
        await app.assertUnchanged();
      });

      // When the object is partially behind the menu, the mouse goes between
      // them without passing over any other cell.
      addToolTest('returning from the menu shows handles again', {
        tool, map: {walls: emptyWalls(16, 5), contents: map.contents},
      }, async app => {
        const {y} = await app.position('1,1');
        const menuBottom = await app.page.evaluate(() => {
          let y = 0;
          while (document.elementFromPoint(500, y).closest('#menuContainer')) {
            y++;
          }
          return y;
        });
        await app.page.evaluate(
            distance => mapView.scrollBy(0, distance), y - menuBottom - 6);
        await app.settle();
        const point = await app.position('1,1');
        const {mouse} = app.page;
        const assertHandles = async () => {
          await app.settle();
          assert.strictEqual(
              await app.page.locator('.resize-widget').count(), 1);
        };
        await mouse.move(point.x, point.y + 200);
        await mouse.move(point.x, point.y, {steps: 40});
        await assertHandles();
        await mouse.move(point.x, menuBottom - 30, {steps: 20});
        await app.settle();
        await mouse.move(point.x, point.y, {steps: 20});
        await assertHandles();
        await app.capture();
      });

      addToolTest('removes it', {tool, map}, async app => {
        await app.hoverCorner('1,2', 'top right');
        await app.capture();
        await app.assertUnchanged();
        await app.page.mouse.down();
        await app.release();
        await app.leave();
        await app.capture();
        await app.assertMap({contents: {}});
      });

      addToolTest('resizes it', {tool, map}, async app => {
        await app.hoverCorner('2,2', 'bottom right');
        await app.page.mouse.down();
        await app.hover('2,3');
        await app.hover('3,3');
        await app.capture();
        await app.release();
        await app.leave();
        await app.capture();
        await app.assertMap({contents: box('1,1', '3,3')});

        await app.hover('0,0');
        await app.hoverCorner('3,3', 'bottom right');
        await app.page.mouse.down();
        await app.hover('2,2');
        await app.hover('1,1');
        await app.capture();
        await app.release();
        await app.leave();
        await app.capture();
        await app.assertMap({contents: box('1,1')});
      });

      addToolTest('moves it', {tool, map}, async app => {
        await app.hoverCorner('1,1', 'top left');
        await app.page.mouse.down();
        await app.hover('1,2');
        await app.hover('2,3');
        await app.capture();
        await app.release();
        await app.leave();
        await app.capture();
        await app.assertMap({contents: box('2,3', '3,4')});
      });
    });
  }

  describe('editing text', () => {
    const tool = ['Text', 'Text'];
    const text = value => ({layer: 'text', type: 'text.standard', value});
    const map = {contents: describeBox(text('text=Old'), '1,1', '1,2')};

    addToolTest('typing replaces the default text', {tool}, async app => {
      await app.click('1,1');
      await app.type('4');
      await app.capture();
      await app.type('2');
      await app.pressKey('Enter');
      await app.leave();
      await app.capture();
      await app.assertMap({contents: describeBox(text('text=42'), '1,1')});
    });

    addToolTest('default text is not added without typing', {tool},
        async app => {
          await app.click('1,1');
          await app.capture();
          await app.pressKey('Enter');
          await app.leave();
          await app.capture();
          await app.assertUnchanged();
        });

    addToolTest('clicking places the cursor in existing text', {tool, map},
        async app => {
          await app.click('1,1');
          await app.type('A');
          await app.pressKey('Enter');
          await app.leave();
          await app.capture();
          await app.assertMap(
              {contents: describeBox(text('text=AOld'), '1,1', '1,2')});
          await app.click('1,2');
          await app.type('B');
          await app.pressKey('Enter');
          await app.leave();
          await app.capture();
          await app.assertMap(
              {contents: describeBox(text('text=AOldB'), '1,1', '1,2')});
        });

    addToolTest('edits existing text', {tool, map}, async app => {
      await app.click('1,1');
      await app.pressKey('Control+a');
      await app.type('New');
      await app.capture();
      await app.pressKey('Enter');
      await app.leave();
      await app.capture();
      await app.assertMap(
          {contents: describeBox(text('text=New'), '1,1', '1,2')});
    });

    addToolTest('Escape cancels', {tool, map}, async app => {
      await app.click('1,1');
      await app.type('New');
      await app.pressKey('Escape');
      await app.leave();
      await app.capture();
      await app.click('3,3');
      await app.type('New');
      await app.pressKey('Escape');
      await app.leave();
      await app.capture();
      await app.assertUnchanged();
    });

    addToolTest('clicking elsewhere finishes', {tool}, async app => {
      await app.click('1,1');
      await app.type('Hi');
      await app.click('3,3');
      await app.leave();
      await app.capture();
      await app.assertMap({contents: describeBox(text('text=Hi'), '1,1')});
    });

    addToolTest('empty text is removed', {tool, map}, async app => {
      await app.click('1,1');
      await app.pressKey('Control+a');
      await app.pressKey('Backspace');
      await app.pressKey('Enter');
      await app.leave();
      await app.capture();
      await app.assertMap({contents: {}});
    });

    addToolTest('has several lines, and fits its size', {tool}, async app => {
      await app.drag('0,0', '1,2');
      await app.type('one');
      await app.pressKey('Shift+Enter');
      await app.type('two');
      await app.pressKey('Enter');
      await app.click('3,0');
      await app.type('A long text');
      await app.pressKey('Enter');
      await app.drag('2,1', '3,4');
      await app.type('A long text');
      await app.pressKey('Enter');
      await app.leave();
      await app.capture();
      await app.assertMap({contents: Object.assign(
          describeBox(text('text=one\ntwo'), '0,0', '1,2'),
          describeBox(text('text=A long text'), '3,0'),
          describeBox(text('text=A long text'), '2,1', '3,4'))});
    });

    // The letter is so large that wider ones wouldn't have fit.
    addToolTest('is centered in a tall and narrow box', {tool}, async app => {
      await app.drag('0,1', '2,1');
      await app.type('I');
      await app.pressKey('Enter');
      await app.leave();
      await app.capture();
      await app.assertMap(
          {contents: describeBox(text('text=I'), '0,1', '2,1')});
    });

    const directions = [['90° Text', 'r90'], ['270° Text', 'r270']];
    for (const [name, transform] of directions) {
      addToolTest(name, {tool: ['Text', name]}, async app => {
        await app.press('1,1');
        await app.hover('3,1');
        await app.capture();
        await app.release();
        await app.type('Up');
        await app.capture();
        await app.pressKey('Enter');
        await app.leave();
        await app.capture();
        await app.assertMap({contents: describeBox(
            text(`text=Up transform=${transform}`), '1,1', '3,1')});
      });
    }

    addToolTest('numbers rooms', {
      tool: ['Text', 'Text'],
      map: {walls: `
        ###########
        #...#.....#
        #...#.....#
        #...#.....#
        ###########
        #.........#
        #.........#
        #.........#
        ###########`},
    }, async app => {
      await app.choose('Text', 'Number rooms');
      await app.capture();
    });
  });

  describe('token options', () => {
    const colors = ['Black', 'Green', 'Brown', 'Blue', 'Red'];
    const token = (color, transform) => ({
      layer: 'images',
      type: `image.${color.toLowerCase()}`,
      value: TOKEN + (transform ? ` transform=${transform}` : ''),
    });

    addToolTest('has all colors and directions', {}, async app => {
      const contents = {};
      const add = async (cell, color, name, transform) => {
        await app.choose('Tokens', color, name);
        await app.click(cell);
        Object.assign(contents, describeBox(token(color, transform), cell));
      };
      for (let i = 0; i < colors.length; i++) {
        await add(`0,${i}`, colors[i], 'Upright');
      }
      await add('2,0', 'Black', 'Rotated 90°', 'r90');
      await add('2,1', 'Black', 'Rotated 180°', 'r180');
      await add('2,2', 'Black', 'Rotated 270°', 'r270');
      await add('2,3', 'Black', 'Mirrored', 'm');
      await app.leave();
      await app.capture();
      await app.assertMap({contents});
    });

    addToolTest('keeps its direction when moved and resized', {
      tool: ['Tokens', 'Black', 'Upright'],
      map: {contents: describeBox(token('Red', 'r90'), '1,1')},
    }, async app => {
      await app.hoverCorner('1,1', 'top left');
      await app.page.mouse.down();
      await app.hover('1,2');
      await app.release();
      await app.hover('0,0');
      await app.hoverCorner('1,2', 'bottom right');
      await app.page.mouse.down();
      await app.hover('2,3');
      await app.release();
      await app.leave();
      await app.capture();
      // The color of the other cells is of the chosen tool, but isn't used.
      await app.assertMap({contents: Object.assign(
          describeBox(token('Black'), '1,2', '2,3'),
          {'1,2': {images: `image.red endCell=2,3 ${TOKEN} transform=r90`}})});
    });

    addToolTest('can be found by name', {tool: ['Tokens', 'Black']},
        async app => {
          await app.page.fill('#tokenSelector input', 'treasure-map');
          await app.settle();
          await app.page.click('#token_treasure-map');
          await app.drag('1,1', '2,2');
          await app.leave();
          await app.capture();
        });
  });

  describe('stairs options', () => {
    const kinds = [
      ['Horizontal stairs', 'horizontal.generic'],
      ['Ascending left', 'horizontal.ascendingLeft'],
      ['Ascending right', 'horizontal.ascendingRight'],
      ['Vertical stairs', 'vertical.generic'],
      ['Ascending top', 'vertical.ascendingTop'],
      ['Ascending bottom', 'vertical.ascendingBottom'],
      ['Spiral stairs 1', 'spiral.generic'],
      ['Spiral stairs 2', 'spiral.rotated90'],
      ['Spiral stairs 3', 'spiral.rotated180'],
      ['Spiral stairs 4', 'spiral.rotated270'],
    ];

    addToolTest('has all kinds', {}, async app => {
      const contents = {};
      for (let i = 0; i < kinds.length; i++) {
        const [name, type] = kinds[i];
        const cell = `${Math.floor(i / 5) * 2},${i % 5}`;
        await app.choose('Elevation', name);
        await app.click(cell);
        Object.assign(contents, describeBox({layer: 'elevation', type}, cell));
      }
      await app.leave();
      await app.capture();
      await app.assertMap({contents});
    });
  });
});
