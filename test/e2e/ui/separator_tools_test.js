// Tests of the tools in the "Separators" menu.

const {addToolTest, setUp} = require('./helpers');

const NO_WALLS = `
  ...........
  ...........
  ...........
  ...........
  ...........
  ...........
  ...........
  ...........
  ...........`;

// Two rooms, with a wall between them.
const ROOMS = `
  ###########
  #...#.....#
  #...#.....#
  #...#.....#
  #...#.....#
  #...#.....#
  #...#.....#
  #...#.....#
  ###########`;

const SEPARATORS = [
  {name: 'Single door', content: 'door.single', hasWall: true},
  {name: 'Double door', content: 'door.double', hasWall: true},
  {name: 'Marked door', content: 'door.marked', hasWall: true},
  {name: 'Secret door', content: 'door.secret', hasWall: true},
  {name: 'Window', content: 'window.generic', hasWall: true},
  {name: 'Bars', content: 'bars.generic', hasWall: false},
  {name: 'Fence', content: 'fence.generic', hasWall: false},
  {name: 'Curtain', content: 'curtain.generic', hasWall: false},
  {name: 'Archway', content: 'archway.generic', hasWall: false},
];

describe('separators', () => {
  setUp();

  for (const {name, content, hasWall} of SEPARATORS) {
    describe(name, () => {
      const tool = ['Separators', name];

      addToolTest(
          hasWall ? 'adds it with a wall' : 'adds it without a wall', {tool},
          async app => {
            await app.hover('1,1.5');
            await app.capture();
            await app.assertUnchanged();
            await app.click('1,1.5');
            await app.hover('2.5,3');
            await app.capture();
            await app.click('2.5,3');
            await app.leave();
            await app.capture();
            await app.assertMap({
              walls: hasWall ? `
                ...........
                ...........
                ....#......
                ....#......
                ....#......
                ...........
                ......###..
                ...........
                ...........` : NO_WALLS,
              contents: {
                '1,1.5': {separators: content},
                '2.5,3': {separators: content},
              },
            });
          });

      addToolTest('dragging makes it longer', {tool, map: {walls: ROOMS}},
          async app => {
            await app.drag('1,1.5', '1.5,1.5', '2,1.5');
            await app.drag('2.5,2', '2.5,2.5', '2.5,3', '2.5,3.5', '2.5,4');
            await app.leave();
            await app.capture();
            await app.assertMap({
              walls: hasWall ? `
                ###########
                #...#.....#
                #...#.....#
                #...#.....#
                #...#.....#
                #...#.....#
                #...#######
                #...#.....#
                ###########` : ROOMS,
              contents: {
                '1,1.5': {separators: `${content} endCell=2,1.5`},
                '2,1.5': {separators: `${content} startCell=1,1.5`},
                '2.5,2': {separators: `${content} endCell=2.5,4`},
                '2.5,3': {separators: `${content} startCell=2.5,2`},
                '2.5,4': {separators: `${content} startCell=2.5,2`},
              },
            });
          });
    });
  }

  // These are the same for all of them.
  const tool = ['Separators', 'Single door'];

  addToolTest('dragging backwards makes it longer', {tool}, async app => {
    await app.drag('1.5,3', '1.5,2', '1.5,1');
    await app.leave();
    await app.capture();
    await app.assertMap({
      walls: `
        ...........
        ...........
        ...........
        ...........
        ..#######..
        ...........
        ...........
        ...........
        ...........`,
      contents: {
        '1.5,1': {separators: 'door.single endCell=1.5,3'},
        '1.5,2': {separators: 'door.single startCell=1.5,1'},
        '1.5,3': {separators: 'door.single startCell=1.5,1'},
      },
    });
  });

  addToolTest('ignores cells and corners', {tool}, async app => {
    await app.hover('1,1.5');
    await app.click('1,1');
    await app.capture();
    await app.click('1.5,1.5');
    await app.leave();
    await app.capture();
    await app.assertUnchanged();
  });

  addToolTest('ignores cells also before hovering over dividers', {tool},
      async app => {
        await app.hover('1,1');
        await app.capture();
        await app.click('1,1');
        await app.leave();
        await app.assertUnchanged();
      });

  addToolTest('ignores drags that start from cells at the edge', {tool},
      async app => {
        await app.drag('0,0', '0,0.5');
        await app.leave();
        await app.capture();
        await app.assertUnchanged();
      });

  const map = {
    walls: `
      ...........
      ...........
      ..#######..
      ...........
      ....#......
      ....#......
      ....#......
      ...........
      ...........`,
    contents: {
      '0.5,1': {separators: 'door.single endCell=0.5,3'},
      '0.5,2': {separators: 'door.single startCell=0.5,1'},
      '0.5,3': {separators: 'door.single startCell=0.5,1'},
      '2,1.5': {separators: 'window.generic'},
    },
  };

  addToolTest('removes the entire separator, but not the wall', {tool, map},
      async app => {
        await app.hover('0.5,2');
        await app.capture();
        await app.assertUnchanged();
        await app.click('0.5,2');
        await app.leave();
        await app.capture();
        await app.assertMap({
          contents: {'2,1.5': {separators: 'window.generic'}},
        });
      });

  addToolTest('hovering over a corner in the middle removes everything',
      {tool, map}, async app => {
        await app.hover('0.5,1.5');
        await app.capture();
        await app.click('0.5,1.5');
        await app.leave();
        await app.capture();
        await app.assertMap({
          contents: {'2,1.5': {separators: 'window.generic'}},
        });
      });

  addToolTest('removes other kinds of separators', {tool, map}, async app => {
    await app.hover('2,1.5');
    await app.capture();
    await app.click('2,1.5');
    await app.leave();
    await app.capture();
    const contents = Object.assign({}, map.contents);
    delete contents['2,1.5'];
    await app.assertMap({contents});
  });
});
