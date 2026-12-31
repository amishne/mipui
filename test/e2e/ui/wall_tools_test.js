// Tests of the tools in the "Walls" menu, and "Line" from the debug menu.

const assert = require('assert');

const {addAppTest, addToolTest, emptyWalls, setUp} = require('./helpers');

const SOLID = `
  ###########
  ###########
  ###########
  ###########
  ###########
  ###########
  ###########
  ###########
  ###########`;

const ROOM = `
  ###########
  ###########
  ###########
  ###...#####
  ###...#####
  ###.....###
  ###########
  ###########
  ###########`;

// Moves to a position in pixels of the map from the center of a cell.
async function hoverAt(app, cell, x, y) {
  const position = await app.position(cell);
  const scale = await app.page.evaluate(() => state.navigation.scale);
  await app.page.mouse.move(position.x + x * scale, position.y + y * scale);
  await app.settle();
}

async function clickAt(app, cell, x, y) {
  await hoverAt(app, cell, x, y);
  await app.page.mouse.down();
  await app.release();
}

// Returns the positions of all of the cells that have walls.
function getWallCells(app) {
  return app.page.evaluate(() => [...state.theMap.cells.values()]
      .filter(cell => cell.hasLayerContent(ct.walls))
      .map(cell => `${cell.row},${cell.column}`));
}

describe('walls', () => {
  setUp();

  describe('auto', () => {
    const tool = ['Walls', 'Wall (auto)'];

    addToolTest('adds a cell with everything around it', {tool}, async app => {
      await app.hover('1,1');
      await app.capture();
      await app.assertUnchanged();
      await app.click('1,1');
      await app.leave();
      await app.capture();
      await app.assertMap({walls: `
        ...........
        ...........
        ..###......
        ..###......
        ..###......
        ...........
        ...........
        ...........
        ...........`});
    });

    addToolTest('leaving stops highlighting', {tool}, async app => {
      await app.capture();
      await app.hover('1,1');
      await app.hover('2,3');
      await app.capture();
      await app.leave();
      await app.capture();
      await app.assertUnchanged();
    });

    addToolTest('dragging adds cells', {tool}, async app => {
      await app.press('0,0');
      await app.hover('0.5,0');
      await app.hover('1,0');
      await app.capture();
      await app.hover('1,0.5');
      await app.hover('1,1');
      await app.release();
      await app.leave();
      await app.capture();
      await app.assertMap({walls: `
        ###........
        ###........
        #####......
        #####......
        #####......
        ...........
        ...........
        ...........
        ...........`});
    });

    addToolTest('adds dividers', {tool}, async app => {
      await app.hover('0.5,1');
      await app.capture();
      await app.click('0.5,1');
      await app.hover('2,2.5');
      await app.capture();
      await app.click('2,2.5');
      await app.leave();
      await app.capture();
      await app.assertMap({walls: `
        ...........
        ...........
        ..###......
        ...........
        ......#....
        ......#....
        ......#....
        ...........
        ...........`});
    });

    addToolTest('dragging on dividers skips cells', {tool}, async app => {
      await app.drag('0.5,1', '0.5,1.5', '0.5,2', '1,2', '1,2.5');
      await app.leave();
      await app.capture();
      await app.assertMap({walls: `
        ...........
        ...........
        ..#####....
        ......#....
        ......#....
        ...........
        ...........
        ...........
        ...........`});
    });

    addToolTest('removes a cell, but not walls of others',
        {tool, map: {walls: SOLID}}, async app => {
          await app.hover('1,1');
          await app.capture();
          await app.click('1,1');
          await app.leave();
          await app.capture();
          await app.assertMap({walls: `
            ###########
            ###########
            ###########
            ###.#######
            ###########
            ###########
            ###########
            ###########
            ###########`});
        });

    addToolTest('dragging digs a corridor', {tool, map: {walls: SOLID}},
        async app => {
          await app.drag('1,1', '1,1.5', '1,2', '1.5,2', '2,2');
          await app.leave();
          await app.capture();
          await app.assertMap({walls: `
            ###########
            ###########
            ###########
            ###...#####
            #####.#####
            #####.#####
            ###########
            ###########
            ###########`});
        });

    addToolTest('removes everything around a lone cell', {tool, map: {walls: `
      ...........
      ...........
      ..###......
      ..###......
      ..###......
      ...........
      ...........
      ...........
      ...........`}}, async app => {
      await app.click('1,1');
      await app.capture();
      await app.leave();
      await app.assertMap({walls: `
        ...........
        ...........
        ...........
        ...........
        ...........
        ...........
        ...........
        ...........
        ...........`});
    });

    addToolTest('keeps doors when removing cells next to them', {
      tool,
      map: {
        walls: SOLID,
        contents: {'1,1.5': {separators: 'door.single'}},
      },
    }, async app => {
      await app.click('1,1');
      await app.click('1,2');
      await app.leave();
      await app.capture();
      await app.assertMap({
        walls: `
          ###########
          ###########
          ###########
          ###.#.#####
          ###########
          ###########
          ###########
          ###########
          ###########`,
        contents: {'1,1.5': {separators: 'door.single'}},
      });
    });

    addToolTest('removes a door together with its wall', {
      tool,
      map: {
        walls: `
          ...........
          ...........
          ....#......
          ....#......
          ....#......
          ...........
          ...........
          ...........
          ...........`,
        contents: {'1,1.5': {separators: 'door.single'}},
      },
    }, async app => {
      await app.hover('1,1.5');
      await app.capture();
      await app.click('1,1.5');
      await app.leave();
      await app.capture();
      await app.assertMap({walls: `
        ...........
        ...........
        ...........
        ...........
        ...........
        ...........
        ...........
        ...........
        ...........`});
    });
  });

  describe('manual', () => {
    const tool = ['Walls', 'Wall (manual)'];

    addToolTest('adds single cells and dividers', {tool}, async app => {
      await app.hover('1,1');
      await app.capture();
      await app.click('1,1');
      await app.hover('0.5,2');
      await app.capture();
      await app.click('0.5,2');
      await app.click('1.5,2.5');
      await app.click('2,2.5');
      await app.leave();
      await app.capture();
      await app.assertMap({walls: `
        ...........
        ...........
        .....#.....
        ...#.......
        ......#....
        ......#....
        ...........
        ...........
        ...........`});
    });

    addToolTest('dragging adds everything on the way', {tool}, async app => {
      await app.drag('1,1', '1,1.5', '1,2', '1.5,2', '2,2');
      await app.leave();
      await app.capture();
      await app.assertMap({walls: `
        ...........
        ...........
        ...........
        ...###.....
        .....#.....
        .....#.....
        ...........
        ...........
        ...........`});
    });

    addToolTest('removes single cells and dividers',
        {tool, map: {walls: SOLID}}, async app => {
          await app.hover('1,1');
          await app.capture();
          await app.click('1,1');
          await app.drag('2,2', '2,2.5', '2,3');
          await app.leave();
          await app.capture();
          await app.assertMap({walls: `
            ###########
            ###########
            ###########
            ###.#######
            ###########
            #####...###
            ###########
            ###########
            ###########`});
        });
  });

  describe('angled', () => {
    const tool = ['Walls', 'Angled wall'];

    addToolTest('cuts the corners of a room', {tool, map: {walls: ROOM}},
        async app => {
          await app.hover('1,1');
          await app.capture();
          await app.assertUnchanged();
          await app.click('1,1');
          await app.leave();
          await app.capture();
          await app.assertMap({walls: `
            ###########
            ###########
            ###########
            ###/..#####
            ###...#####
            ###.....###
            ###########
            ###########
            ###########`});
        });

    addToolTest('connects to walls on its sides', {tool, map: {walls: `
      ...........
      ...........
      ...........
      ###........
      ###........
      ###........
      ...........
      ...........
      ...........`}}, async app => {
      await app.hover('1,1');
      await app.capture();
      await app.click('1,1');
      await app.leave();
      await app.capture();
      await app.assertMap({walls: `
        ...........
        ...........
        ...........
        ###/.......
        ###........
        ###........
        ...........
        ...........
        ...........`});
    });

    addToolTest('dragging makes a diagonal wall', {tool}, async app => {
      await app.drag('0,0', '0.5,0.5', '1,1', '1.5,1.5', '2,2');
      await app.leave();
      await app.capture();
      await app.assertMap({walls: `
        ...........
        ./.........
        ..#........
        .../.......
        ....#......
        ...../.....
        ...........
        ...........
        ...........`});
    });

    addToolTest('removes angled walls', {tool, map: {walls: ROOM}},
        async app => {
          await app.click('1,1');
          await app.leave();
          await app.hover('1,1');
          await app.capture();
          await app.click('1,1');
          await app.leave();
          await app.capture();
          await app.assertUnchanged();
        });
  });

  describe('rectangle', () => {
    const tool = ['Walls', 'Rectangle'];

    addToolTest('adds walls', {tool}, async app => {
      await app.hover('1,1');
      await app.capture();
      await app.press('1,1');
      await app.hover('1,2');
      await app.capture();
      await app.hover('2,3');
      await app.capture();
      await app.assertUnchanged();
      await app.release();
      await app.leave();
      await app.capture();
      await app.assertMap({walls: `
        ...........
        ...........
        ..#######..
        ..#######..
        ..#######..
        ..#######..
        ..#######..
        ...........
        ...........`});
    });

    addToolTest('can be dragged in any direction and made smaller', {tool},
        async app => {
          await app.press('3,4');
          await app.hover('0,0');
          await app.capture();
          await app.hover('2,3');
          // Dividers don't change anything.
          await app.hover('1.5,3');
          await app.capture();
          await app.release();
          await app.leave();
          await app.capture();
          await app.assertMap({walls: `
            ...........
            ...........
            ...........
            ...........
            ......#####
            ......#####
            ......#####
            ......#####
            ......#####`});
        });

    addToolTest('ignores dividers', {tool}, async app => {
      await app.hover('1.5,1');
      await app.capture();
      await app.drag('1.5,1', '2,1', '2,2');
      await app.leave();
      await app.capture();
      await app.assertUnchanged();
    });

    addToolTest('digs a room', {tool, map: {walls: SOLID}}, async app => {
      await app.press('1,1');
      await app.hover('2,3');
      await app.capture();
      await app.release();
      await app.leave();
      await app.capture();
      await app.assertMap({walls: `
        ###########
        ###########
        ###########
        ###.....###
        ###.....###
        ###.....###
        ###########
        ###########
        ###########`});
    });
  });

  for (const name of ['Rectangle', 'Rectangular Room', 'Ellipse',
    'Elliptical Room']) {
    addAppTest(`${name.toLowerCase()} does nothing when clicking a divider`,
        {}, async app => {
          await app.choose('Walls', name);
          for (const divider of ['2.5,2.5', '2,2.5', '2.5,2']) {
            await app.hover('1,1');
            await app.click(divider);
          }
          await app.leave();
          await app.assertUnchanged();
        });
  }

  describe('rectangular room', () => {
    const tool = ['Walls', 'Rectangular Room'];

    addToolTest('surrounds floor with walls', {tool}, async app => {
      await app.hover('1,1');
      await app.capture();
      await app.press('1,1');
      await app.hover('2,3');
      await app.capture();
      await app.release();
      await app.leave();
      await app.capture();
      await app.assertMap({walls: `
        ...........
        ...........
        ..#######..
        ..#.....#..
        ..#.....#..
        ..#.....#..
        ..#######..
        ...........
        ...........`});
    });

    addToolTest('also works inside walls', {tool, map: {walls: SOLID}},
        async app => {
          await app.drag('1,1', '2,2');
          await app.leave();
          await app.capture();
          await app.assertMap({walls: `
            ###########
            ###########
            ###########
            ###...#####
            ###...#####
            ###...#####
            ###########
            ###########
            ###########`});
        });
  });

  // Cells that are only partially walls also store the shape of the ellipses,
  // which can only be seen in the screenshots.
  describe('ellipse', () => {
    const tool = ['Walls', 'Ellipse'];

    addToolTest('adds walls', {tool}, async app => {
      await app.hover('1,1');
      await app.capture();
      await app.press('0,0');
      await app.hover('2,3');
      await app.capture();
      await app.assertUnchanged();
      await app.release();
      await app.leave();
      await app.capture();
      await app.assertMap({walls: `
        ..ooooo....
        ooo###ooo..
        o#######o..
        o#######o..
        o#######o..
        ooo###ooo..
        ..ooooo....
        ...........
        ...........`});
    });

    addToolTest('digs a cave', {tool, map: {walls: SOLID}}, async app => {
      await app.press('0,0');
      await app.hover('3,4');
      await app.capture();
      await app.release();
      await app.leave();
      await app.capture();
      await app.assertMap({walls: `
        #####o#####
        #ooooooooo#
        #o.......o#
        #o.......o#
        oo.......oo
        #o.......o#
        #o.......o#
        #ooooooooo#
        #####o#####`});
    });

    addToolTest('combines with other ellipses', {tool, map: {walls: SOLID}},
        async app => {
          await app.drag('0,0', '2,2');
          await app.drag('3,4', '3,3', '2,3');
          await app.drag('1,2', '3,2', '3,4');
          await app.leave();
          await app.capture();
        });
  });

  describe('elliptical room', () => {
    const tool = ['Walls', 'Elliptical Room'];

    addToolTest('surrounds floor with walls', {tool}, async app => {
      await app.hover('1,1');
      await app.capture();
      await app.press('0,0');
      await app.hover('3,4');
      await app.capture();
      await app.release();
      await app.leave();
      await app.capture();
      await app.assertMap({walls: `
        ...ooooo...
        .ooooooooo.
        .o.......o.
        oo.......oo
        oo.......oo
        oo.......oo
        .o.......o.
        .ooooooooo.
        ...ooooo...`});
    });
  });

  describe('paint bucket', () => {
    const tool = ['Walls', 'Paint Bucket'];
    // It waits before calculating.
    const hover = async (app, cell) => {
      await app.hover(cell);
      await app.page.waitForTimeout(100);
      await app.settle();
    };
    const TWO_ROOMS = `
      ###########
      #...#.....#
      #...#.....#
      #...#.....#
      ###########
      #.........#
      #.........#
      #.........#
      ###########`;

    addToolTest('fills a room', {tool, map: {walls: TWO_ROOMS}}, async app => {
      await hover(app, '0,0');
      await app.capture();
      await app.assertUnchanged();
      await hover(app, '0,3');
      await app.capture();
      await app.click('0,3');
      await app.leave();
      await app.capture();
      await app.assertMap({walls: `
        ###########
        #...#######
        #...#######
        #...#######
        ###########
        #.........#
        #.........#
        #.........#
        ###########`});
    });

    addToolTest('removes connected walls', {tool, map: {walls: `
      ###.....###
      ###.....###
      #######.###
      ........###
      ........###
      ...........
      ...........
      #####......
      #####......`}}, async app => {
      await hover(app, '0,0');
      await app.capture();
      await app.click('0,0');
      await app.leave();
      await app.capture();
      await app.assertMap({walls: `
        ........###
        ........###
        ........###
        ........###
        ........###
        ...........
        ...........
        #####......
        #####......`});
    });
  });

  // Only available in the debug menu for now.
  describe('line', () => {
    const tool = ['Debug', 'Line'];

    addToolTest('connects corners', {tool}, async app => {
      await app.hover('0.5,0.5');
      await app.capture();
      await app.press('0.5,0.5');
      await app.hover('2.5,3.5');
      await app.capture();
      await app.assertUnchanged();
      await app.release();
      await app.leave();
      await app.capture();
      await app.assertMap({walls: `
        ...........
        ...........
        ..#o.......
        ..oooo.....
        ....ooo....
        .....oooo..
        .......o#..
        ...........
        ...........`});
    });

    addToolTest('can be horizontal and vertical', {tool}, async app => {
      await app.drag('0.5,0.5', '0.5,2.5');
      await app.drag('0.5,2.5', '2.5,2.5');
      await app.leave();
      await app.capture();
      await app.assertMap({walls: `
        ...........
        ...........
        ..#####....
        ......#....
        ......#....
        ......#....
        ......#....
        ...........
        ...........`});
    });

    const map = {walls: emptyWalls(6, 7)};

    addToolTest('goes in every direction', {tool, map}, async app => {
      for (const end of ['-0.5,1.5', '-0.5,5.5', '0.5,6.5', '3.5,6.5',
        '5.5,4.5', '5.5,2.5', '4.5,-0.5', '1.5,-0.5']) {
        await app.drag('2.5,3.5', end);
      }
      await app.leave();
      await app.capture();
    });

    addToolTest('starts and ends at the closest corners', {tool, map},
        async app => {
          await hoverAt(app, '1,1', -8, -8);
          await app.capture();
          // Without leaving the cell.
          await hoverAt(app, '1,1', 8, -8);
          await app.capture();
          await app.page.mouse.down();
          await hoverAt(app, '4,4', -8, -8);
          await app.capture();
          await hoverAt(app, '4,4', 8, 8);
          await app.capture();
          await app.assertUnchanged();
          await app.release();
          // Next to the middle of the sides of a cell.
          await clickAt(app, '1,4.5', 0, -5);
          await clickAt(app, '3.5,1', 5, 0);
          await app.leave();
          await app.capture();
        });

    addAppTest('only changes the map where it is clicked', {map}, async app => {
      await app.choose(...tool);
      await app.hover('2.5,2.5');
      await hoverAt(app, '4,4', 8, 8);
      await app.page.mouse.down();
      await app.release();
      await app.leave();
      assert.deepStrictEqual(await getWallCells(app), ['4.5,4.5']);
    });

    addAppTest('shows the length', {map}, async app => {
      await app.choose(...tool);
      await app.press('0.5,0.5');
      await app.hover('3.5,4.5');
      const message = await app.page.evaluate(
          () => state.cursorStatusBar.element_.textContent);
      assert.strictEqual(message, 'Length: 5');
      await app.release();
    });

    addAppTest('drawing a line again changes nothing', {map}, async app => {
      await app.choose(...tool);
      const lines = [['0.5,0.5', '4.5,6.5'], ['3.5,1.5', '3.5,5.5']];
      const getContent = () => app.page.evaluate(() =>
        [...state.theMap.cells.values()]
            .map(cell => cell.getLayerContent(ct.walls)));
      for (const line of lines) await app.drag(...line);
      const content = await getContent();
      assert(content.some(value => value));
      for (const [start, end] of lines) {
        await app.drag(start, end);
        await app.drag(end, start);
      }
      assert.deepStrictEqual(await getContent(), content);
    });
  });

  // The upcoming replacement of the paint bucket, also in the debug menu.
  describe('new paint bucket', () => {
    addToolTest('fills a room', {
      tool: ['Debug', 'New Paint Bucket'],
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
      await app.hover('0,3');
      await app.capture();
      await app.assertUnchanged();
      await app.click('0,3');
      await app.leave();
      await app.capture();
      await app.assertMap({walls: `
        ###########
        #...#######
        #...#######
        #...#######
        ###########
        #.........#
        #.........#
        #.........#
        ###########`});
    });

    const tool = ['Debug', 'New Paint Bucket'];
    const drawLines = async (app, ...lines) => {
      await app.choose('Debug', 'Line');
      for (const [start, end] of lines) await app.drag(start, end);
      await app.choose(...tool);
    };
    const map = {walls: emptyWalls(6, 7)};

    addToolTest('fills a triangle of lines', {map}, async app => {
      await drawLines(app, ['0.5,0.5', '1.5,6.5'], ['1.5,6.5', '5.5,2.5'],
          ['5.5,2.5', '0.5,0.5']);
      await app.capture();
      await app.hover('2,3');
      await app.capture();
      await app.click('2,3');
      await app.leave();
      await app.capture();
    });

    addToolTest('fills each side of a line separately', {map}, async app => {
      await app.choose('Walls', 'Rectangular Room');
      await app.drag('0,1', '4,4');
      // This passes through the middle of a cell.
      await drawLines(app, ['-0.5,0.5', '4.5,3.5']);
      await hoverAt(app, '2,2', -10, 10);
      await app.capture();
      // Without leaving the cell.
      await hoverAt(app, '2,2', 10, -10);
      await app.capture();
      await clickAt(app, '2,2', 10, -10);
      await app.leave();
      await app.capture();
    });

    addToolTest('fills up to curves', {map}, async app => {
      await app.choose('Walls', 'Elliptical Room');
      await app.drag('0,0', '5,6');
      await drawLines(app, ['0.5,0.5', '4.5,6.5'], ['5.5,1.5', '0.5,4.5']);
      await app.click('1,2');
      await app.leave();
      await app.capture();
      await app.click('4,3');
      await app.leave();
      await app.capture();
    });

    addToolTest('fills up to angled walls', {map}, async app => {
      await app.choose('Walls', 'Rectangular Room');
      await app.drag('0,0', '5,6');
      await app.choose('Walls', 'Angled wall');
      await app.drag('0,4', '0.5,3.5', '1,3', '1.5,2.5', '2,2', '2.5,1.5',
          '3,1', '3.5,0.5', '4,0');
      await app.choose(...tool);
      await app.click('0,0');
      await app.leave();
      await app.capture();
    });

    addToolTest('clears everything that is connected', {map}, async app => {
      await drawLines(app, ['0.5,0.5', '1.5,6.5'], ['1.5,6.5', '5.5,2.5'],
          ['5.5,2.5', '0.5,0.5'], ['4.5,0.5', '5.5,1.5']);
      await app.click('2,3');
      await app.leave();
      await app.capture();
      await app.click('2,3');
      await app.leave();
      await app.capture();
    });
  });
});
