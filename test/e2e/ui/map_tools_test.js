// Tests of the tools in the "Select" menu, and the eraser.

const assert = require('assert');

const {App, addToolTest, describeState, setUp, wait} = require('./helpers');

// A room with something from every layer.
const MAP = {
  walls: `
    .............
    .............
    ..#######....
    ..#.....#....
    ..#.....#....
    ..#.....#....
    ..#.....#....
    ..#.....#....
    ..#######....
    .............
    .............
    .............
    .............`,
  contents: {
    '0.5,1': {separators: 'door.single'},
    '1,1': {shapes: 'square.green connections=0'},
    '1,2': {text: 'text.standard endCell=1,3 text=Hi'},
    '1,3': {text: 'text.standard startCell=1,2'},
    '2,1': {elevation: 'horizontal.generic'},
    '3,1': {floors: 'pit.square connections=0'},
    '3,3': {images: 'image.black imageHash=-663071863'},
  },
};

const without = (contents, ...cells) => {
  const result = Object.assign({}, contents);
  cells.forEach(cell => { delete result[cell]; });
  return result;
};

const NO_WALLS = `
  .............
  .............
  .............
  .............
  .............
  .............
  .............
  .............
  .............
  .............
  .............
  .............
  .............`;

describe('select', () => {
  setUp();

  describe('region', () => {
    const tool = ['Select', 'Select Region'];

    addToolTest('dragging selects cells and what is around them',
        {tool, map: MAP}, async app => {
          await app.hover('1,1');
          await app.capture();
          await app.press('1,1');
          await app.capture();
          await app.hover('2,3');
          await app.capture();
          await app.hover('2,2');
          await app.release();
          await app.leave();
          await app.capture();
          await app.assertUnchanged();
        });

    addToolTest('can be dragged in any direction', {tool, map: MAP},
        async app => {
          await app.drag('3,4', '2,3', '1,2');
          await app.leave();
          await app.capture();
        });

    addToolTest('clicking again cancels', {tool, map: MAP}, async app => {
      await app.drag('1,1', '2,2');
      await app.click('4,4');
      await app.capture();
      await app.drag('3,3', '4,4');
      await app.capture();
    });

    addToolTest('choosing another tool cancels', {tool, map: MAP},
        async app => {
          await app.drag('1,1', '2,2');
          await app.choose('Walls', 'Wall (auto)');
          await app.capture();
        });

    addToolTest('ignores dividers', {tool, map: MAP}, async app => {
      await app.drag('1,1.5', '1,2', '2,2');
      await app.leave();
      await app.capture();
    });

    addToolTest('inverts', {tool, map: MAP}, async app => {
      await app.drag('1,1', '3,3');
      await app.choose('Select', 'Invert Selection');
      await app.leave();
      await app.capture();
      await app.choose('Select', 'Delete Selection');
      await app.capture();
      await app.assertMap({contents: MAP.contents});
    });
  });

  describe('magic wand', () => {
    const tool = ['Select', 'Magic Wand Selection'];

    addToolTest('selects a room', {tool, map: MAP}, async app => {
      await app.click('2,2');
      await app.leave();
      await app.capture();
      await app.assertUnchanged();
    });

    addToolTest('selects walls', {tool, map: MAP}, async app => {
      await app.click('0.5,2');
      await app.leave();
      await app.capture();
    });

    addToolTest('dragging selects other areas', {tool, map: {
      walls: `
        ...#...#...
        ...#...#...
        ...#...#...
        ...#...#...
        ...#...#...`,
    }}, async app => {
      await app.drag('0,0', '0,2');
      await app.leave();
      await app.capture();
    });
  });

  describe('delete', () => {
    const tool = ['Select', 'Select Region'];

    addToolTest('removes everything', {tool, map: MAP}, async app => {
      await app.drag('1,1', '3,3');
      await app.choose('Select', 'Delete Selection');
      await app.leave();
      await app.capture();
      await app.assertMap({walls: NO_WALLS});
    });

    addToolTest('removes only what is selected', {tool, map: MAP},
        async app => {
          await app.drag('1,1', '2,1');
          await app.choose('Select', 'Delete Selection');
          await app.leave();
          await app.capture();
          await app.assertMap({
            walls: `
              .............
              .............
              .....####....
              ........#....
              ........#....
              ........#....
              ........#....
              ..#.....#....
              ..#######....
              .............
              .............
              .............
              .............`,
            contents: without(MAP.contents, '0.5,1', '1,1', '2,1'),
          });
        });

    // Every cell of an object points to its top-left one, so no matter which of
    // them is selected, it should be possible to find and remove all of them.
    const OBJECTS = [
      ['text', 'text', 'text.standard', 'text=Hi'],
      ['a token', 'images', 'image.black', 'imageHash=-663071863'],
      ['stairs', 'elevation', 'horizontal.generic', ''],
    ];
    const BUG = 'the other cells still point to the object that was removed';
    const createObject = (layer, type, value) => {
      const contents = {};
      for (const cell of ['1,2', '1,3', '2,1', '2,2', '2,3']) {
        contents[cell] = {[layer]: `${type} startCell=1,1`};
      }
      contents['1,1'] = {[layer]: `${type} endCell=2,3 ${value}`.trim()};
      return {contents};
    };

    for (const [name, layer, type, value] of OBJECTS) {
      const objectMap = createObject(layer, type, value);
      for (const [part, cell] of [['start', '1,1'], ['end', '2,3']]) {
        addToolTest(`removes ${name} when only its ${part} is selected`,
            {tool, map: objectMap}, async app => {
              await app.click(cell);
              await app.capture();
              await app.choose('Select', 'Delete Selection');
              await app.leave();
              await app.capture();
              await app.assertMap({contents: {}});
            }, BUG);
      }
    }

    addToolTest('removes a door when only a part of it is selected', {
      tool,
      map: {contents: {
        '1,1.5': {separators: 'door.single endCell=3,1.5'},
        '2,1.5': {separators: 'door.single startCell=1,1.5'},
        '3,1.5': {separators: 'door.single startCell=1,1.5'},
      }},
    }, async app => {
      await app.drag('1,1', '1,2');
      await app.choose('Select', 'Delete Selection');
      await app.leave();
      await app.capture();
      await app.assertMap({contents: {}});
    }, BUG);

    const tokenMap = createObject(...OBJECTS[1].slice(1));

    addToolTest('cutting a part of an object removes all of it',
        {tool, map: tokenMap}, async app => {
          await app.drag('2,3', '3,4');
          await app.choose('Select', 'Cut');
          await app.leave();
          await app.capture();
          await app.assertMap({contents: {}});
        }, BUG);

    addToolTest('allows adding where an object was partially deleted',
        {tool, map: tokenMap}, async app => {
          await app.click('2,3');
          await app.choose('Select', 'Delete Selection');
          await app.choose('Tokens', 'Black', 'Upright');
          await app.click('2,2');
          await app.leave();
          await app.capture();
          const {contents} = describeState(await app.state());
          assert.equal((contents['2,2'] || {}).images,
              'image.black imageHash=-663071863');
        }, 'nothing can be added to the cells that remained');
  });

  describe('copy and paste', () => {
    const tool = ['Select', 'Select Region'];
    const copy = async (app, ...cells) => {
      await app.drag(...cells);
      await app.choose('Select', 'Copy');
      await app.choose('Select', 'Paste');
    };

    addToolTest('pastes everything', {tool, map: MAP}, async app => {
      await copy(app, '1,1', '1,3');
      await app.capture();
      await app.hover('4,2');
      await app.capture();
      await app.assertUnchanged();
      await app.click('4,2');
      await app.leave();
      await app.capture();
      await app.assertMap({
        walls: `
          .............
          .............
          ..#######....
          ..#.....#....
          ..#.....#....
          ..#.....#....
          ..#.....#....
          ..#.....#....
          ..#########..
          ....#.....#..
          ....#.....#..
          .............
          .............`,
        contents: Object.assign({}, MAP.contents, {
          '3.5,2': {separators: 'door.single'},
          '4,2': {shapes: 'square.green connections=0'},
          '4,3': {text: 'text.standard endCell=4,4 text=Hi'},
          '4,4': {text: 'text.standard startCell=4,3'},
        }),
      });
    });

    addToolTest('replaces what is there', {tool, map: MAP}, async app => {
      await copy(app, '5,5', '4,4');
      await app.hover('2,3');
      await app.capture();
      await app.click('2,3');
      await app.leave();
      await app.capture();
      await app.assertMap({
        walls: `
          .............
          .............
          ..###........
          ..#..........
          ..#..........
          ..#..........
          ..#..........
          ..#.....#....
          ..#######....
          .............
          .............
          .............
          .............`,
        contents: without(MAP.contents, '1,2', '1,3'),
      });
    });

    addToolTest('can be next to the edge', {tool, map: MAP}, async app => {
      await copy(app, '1,1', '1,3');
      await app.hover('5,4');
      await app.capture();
      await app.click('5,4');
      await app.leave();
      await app.capture();
    });

    addToolTest('objects are only copied entirely', {tool, map: MAP},
        async app => {
          await copy(app, '1,1', '1,2');
          await app.hover('5,1');
          await app.capture();
          await app.click('5,1');
          await app.leave();
          await app.capture();
        });

    addToolTest('cut removes the original', {tool, map: MAP}, async app => {
      await app.drag('3,3', '2,3');
      await app.choose('Select', 'Cut');
      await app.leave();
      await app.capture();
      await app.choose('Select', 'Paste');
      await app.hover('5,5');
      await app.capture();
      await app.click('5,5');
      await app.leave();
      await app.capture();
      await app.assertMap({
        walls: `
          .............
          .............
          ..#######....
          ..#.....#....
          ..#..........
          ..#..........
          ..#..........
          ..#..........
          ..####......#
          ............#
          ............#
          ............#
          ..........###`,
        contents: Object.assign(without(MAP.contents, '3,3'),
            {'5,5': {images: 'image.black imageHash=-663071863'}}),
      });
    });
  });

  describe('crop', () => {
    const options = {tool: ['Select', 'Select Region'], map: MAP};
    const crop = async app => {
      await app.drag('1,1', '2,3');
      await app.choose('Select', 'Crop to Selection');
      await app.leave();
      await app.capture();
      const {walls, contents} = describeState(await app.state());
      assert.equal(walls, `
#######
#.....#
#.....#
#.....#
#.....#
`);
      assert.deepStrictEqual(contents, without(MAP.contents, '3,1', '3,3'));
    };

    addToolTest('changes the size of the map',
        Object.assign({canRedo: false}, options), crop);

    addToolTest('can be redone', options, crop,
        'what was outside is not removed again, though it is not shown');

    addToolTest('what was removed does not return when enlarging the map',
        Object.assign({canRedo: false}, options), async app => {
          await crop(app);
          await app.pressKey('Control+z');
          await app.pressKey('Control+y');
          await app.page.evaluate(() => resizeGridBy(0, 0, 0, 1));
          await app.settle();
          await app.capture();
          const {contents} = describeState(await app.state());
          assert.deepStrictEqual(contents, without(MAP.contents, '3,1', '3,3'));
        }, 'what was outside returns after undoing and redoing');

    addToolTest('is the same for others who have the map open',
        Object.assign({canRedo: false}, options), async app => {
          await crop(app);
          const operation = await app.page.evaluate(() => {
            const {appliedOperations_: operations} = state.opCenter;
            return JSON.parse(
                JSON.stringify(operations[operations.length - 1].data));
          });
          const other = await App.open(options);
          try {
            // This is what happens when receiving it from the server.
            await other.page.evaluate(data => {
              state.opCenter.applyRemoteOperation_(
                  state.getLastOpNum() + 1, new Operation(data));
            }, operation);
            await wait(50);
            await other.settle();
            const actual = describeState(await other.state());
            const expected = describeState(await app.state());
            assert.equal(actual.walls, expected.walls);
            assert.deepStrictEqual(actual.contents, expected.contents);
          } finally {
            await other.close();
          }
        }, 'what was outside is not removed for others');
  });

  describe('eraser', () => {
    const tool = ['Map', 'Eraser'];

    addToolTest('erases one thing at a time', {tool, map: MAP}, async app => {
      const contents = Object.assign({}, MAP.contents);
      const objects = [['1,1'], ['1,3', '1,2'], ['2,1'], ['3,1'], ['3,3']];
      for (const cells of objects) {
        await app.hover(cells[0]);
        await app.capture();
        await app.click(cells[0]);
        await app.leave();
        cells.forEach(cell => { delete contents[cell]; });
        await app.assertMap({contents});
      }
      await app.capture();
    });

    addToolTest('erases doors and walls', {tool, map: MAP}, async app => {
      await app.hover('0.5,1');
      await app.capture();
      await app.click('0.5,1');
      await app.click('0.5,3');
      await app.leave();
      await app.capture();
    });

    addToolTest('dragging erases everything on the way', {tool, map: MAP},
        async app => {
          await app.drag('0,1', '0.5,1', '1,1', '1.5,1', '2,1', '2.5,1', '3,1',
              '3,1.5', '3,2', '3,2.5', '3,3', '3,3.5', '3,4');
          await app.leave();
          await app.capture();
          await app.assertMap({
            walls: `
              .............
              .............
              ..#.#####....
              ..#.....#....
              ..#.....#....
              ..#.....#....
              ..#.....#....
              ..#..........
              ..#######....
              .............
              .............
              .............
              .............`,
            contents: {
              '1,2': MAP.contents['1,2'],
              '1,3': MAP.contents['1,3'],
            },
          });
        });
  });
});
