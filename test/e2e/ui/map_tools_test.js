// Tests of the tools in the "Select" menu, and the eraser.

const assert = require('assert');

const {addToolTest, describeState, setUp} = require('./helpers');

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

    addToolTest('removes objects that are partially selected',
        {tool, map: MAP}, async app => {
          await app.click('1,2');
          await app.choose('Select', 'Delete Selection');
          await app.leave();
          await app.capture();
          await app.assertMap({contents: without(MAP.contents, '1,2', '1,3')});
        }, 'some of the cells of the object remain, though nothing is shown');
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
