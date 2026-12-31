// Tests of tools where neighboring cells are connected: everything in the
// "Shapes" menu, and pits and passages.

const {addToolTest, setUp} = require('./helpers');

const COLORS =
    ['Green', 'Brown', 'Blue', 'Red', 'Orange', 'White', 'Black'];
const KINDS = ['Square', 'Circle', 'Diamond'];

// Runs the same tests for all of these tools.
//   layer: where the content is.
//   content: a description of it, without its connections.
//   Each test accepts the expected connections, since each layer represents
//   them in a different way.
function addConnectionTests({tool, layer, content, connections}) {
  // {'1,1': 2} -> {'1,1': {shapes: 'square.green connections=2'}}.
  const describe_ = cells => {
    const contents = {};
    for (const cell of Object.keys(cells)) {
      contents[cell] = {[layer]: `${content} connections=${cells[cell]}`};
    }
    return contents;
  };

  addToolTest('adds separate cells', {tool}, async app => {
    await app.hover('1,1');
    await app.capture();
    await app.assertUnchanged();
    await app.click('1,1');
    await app.click('1,2');
    await app.leave();
    await app.capture();
    await app.assertMap({contents: describe_(connections.separate)});
  });

  addToolTest('dividers connect cells', {tool}, async app => {
    await app.click('1,1');
    await app.click('1,2');
    await app.hover('1,1.5');
    await app.capture();
    await app.click('1,1.5');
    await app.hover('1.5,2');
    await app.capture();
    await app.click('1.5,2');
    await app.leave();
    await app.capture();
    await app.assertMap({contents: describe_(connections.divider)});
  });

  addToolTest('dragging connects cells', {tool}, async app => {
    await app.drag('1,1', '1,1.5', '1,2', '1.5,2', '2,2');
    await app.leave();
    await app.capture();
    await app.assertMap({contents: describe_(connections.drag)});
  });

  addToolTest('corners connect four cells', {tool}, async app => {
    await app.hover('1.5,1.5');
    await app.capture();
    await app.click('1.5,1.5');
    await app.leave();
    await app.capture();
    await app.assertMap({contents: describe_(connections.corner)});
  });

  const map = {contents: describe_(connections.drag)};

  addToolTest('removes a cell from the middle', {tool, map}, async app => {
    await app.hover('1,2');
    await app.capture();
    await app.assertUnchanged();
    await app.click('1,2');
    await app.leave();
    await app.capture();
    await app.assertMap({contents: describe_(connections.removeMiddle)});
  });

  addToolTest('removing a divider disconnects cells', {tool, map},
      async app => {
        await app.hover('1,1.5');
        await app.capture();
        await app.click('1,1.5');
        await app.leave();
        await app.capture();
        await app.assertMap({contents: describe_(connections.removeDivider)});
      });

  addToolTest('dragging removes cells', {tool, map}, async app => {
    await app.drag('1,1', '1,1.5', '1,2', '1.5,2', '2,2');
    await app.leave();
    await app.capture();
    await app.assertMap({contents: {}});
  });
}

describe('shapes', () => {
  setUp();

  for (const kind of KINDS) {
    describe(kind, () => {
      addConnectionTests({
        tool: ['Shapes', kind, 'Green'],
        layer: 'shapes',
        content: `${kind.toLowerCase()}.green`,
        // 1 is top, 2 is right, 4 is bottom and 8 is left.
        connections: {
          separate: {'1,1': 0, '1,2': 0},
          divider: {
            '1,1': 2, '1,1.5': 10, '1,2': 12, '1.5,2': 5, '2,2': 1,
          },
          drag: {
            '1,1': 2, '1,1.5': 10, '1,2': 12, '1.5,2': 5, '2,2': 1,
          },
          corner: {
            '1,1': 6, '1,1.5': 14, '1,2': 12,
            '1.5,1': 7, '1.5,1.5': 15, '1.5,2': 13,
            '2,1': 3, '2,1.5': 11, '2,2': 9,
          },
          removeMiddle: {'1,1': 0, '2,2': 0},
          removeDivider: {'1,1': 0, '1,2': 4, '1.5,2': 5, '2,2': 1},
        },
      });

      addToolTest('has all colors', {tool: ['Shapes', kind]}, async app => {
        const contents = {};
        for (let i = 0; i < COLORS.length; i++) {
          await app.choose('Shapes', COLORS[i]);
          const row = Math.floor(i / 5) * 2;
          await app.click(`${row},${i % 5}`);
          contents[`${row},${i % 5}`] = {
            shapes: `${kind}.${COLORS[i]} `.toLowerCase() + 'connections=0',
          };
        }
        await app.leave();
        await app.capture();
        await app.assertMap({contents});
      });
    });
  }

  describe('between shapes', () => {
    addToolTest('removes other kinds of shapes', {
      tool: ['Shapes', 'Square', 'Green'],
      map: {contents: {'1,1': {shapes: 'circle.red connections=0'}}},
    }, async app => {
      await app.hover('1,1');
      await app.capture();
      await app.click('1,1');
      await app.leave();
      await app.capture();
      await app.assertMap({contents: {}});
    });
  });

  describe('pit', () => {
    addConnectionTests({
      tool: ['Elevation', 'Pit'],
      layer: 'floors',
      content: 'pit.square',
      // The same as shapes, and also 16 is top-right, 32 is bottom-right, 64 is
      // bottom-left and 128 is top-left.
      connections: {
        separate: {'1,1': 0, '1,2': 0},
        divider: {'1,1': 2, '1,1.5': 10, '1,2': 12, '1.5,2': 5, '2,2': 1},
        drag: {'1,1': 2, '1,1.5': 10, '1,2': 12, '1.5,2': 5, '2,2': 1},
        corner: {
          '1,1': 38, '1,1.5': 14, '1,2': 76,
          '1.5,1': 7, '1.5,1.5': 15, '1.5,2': 13,
          '2,1': 19, '2,1.5': 11, '2,2': 137,
        },
        removeMiddle: {'1,1': 0, '2,2': 0},
        removeDivider: {'1,1': 0, '1,2': 4, '1.5,2': 5, '2,2': 1},
      },
    });
  });

  describe('passage', () => {
    addConnectionTests({
      tool: ['Elevation', 'Passage'],
      layer: 'elevation',
      content: 'passage.dashed',
      // The same as pits, except that they only connect to what already exists,
      // and that dividers remain when removing cells.
      connections: {
        separate: {'1,1': 0, '1,2': 0},
        divider: {'1,1': 2, '1,1.5': 10, '1,2': 12, '1.5,2': 1},
        drag: {'1,1': 2, '1,1.5': 10, '1,2': 12, '1.5,2': 5, '2,2': 1},
        corner: {
          '1,1': 38, '1,1.5': 14, '1,2': 76,
          '1.5,1': 7, '1.5,1.5': 16, '1.5,2': 13,
          '2,1': 19, '2,1.5': 11, '2,2': 137,
        },
        removeMiddle: {'1,1': 2, '1,1.5': 8, '1.5,2': 4, '2,2': 1},
        removeDivider: {'1,1': 0, '1,2': 4, '1.5,2': 5, '2,2': 1},
      },
    });

    addToolTest('looks different over walls', {
      tool: ['Elevation', 'Passage'],
      map: {walls: `
        ......#....
        ......#....
        ......#....
        ......#....
        ......#....
        ......#....
        ......#....
        ......#....
        ......#....`},
    }, async app => {
      await app.drag('1,1', '1,1.5', '1,2', '1,2.5', '1,3');
      await app.leave();
      await app.capture();
      // Also when the walls change later.
      await app.choose('Walls', 'Wall (manual)');
      await app.click('1,2.5');
      await app.click('1,1');
      await app.leave();
      await app.capture();
    });
  });
});
