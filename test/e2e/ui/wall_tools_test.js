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

    addAppTest('continues through angled walls', {map}, async app => {
      await app.choose('Walls', 'Angled wall');
      await app.click('2,3');
      await app.choose(...tool);
      await app.drag('0.5,1.5', '4.5,4.5');
      const content = await app.page.evaluate(() =>
        state.theMap.getCell(2, 3).getLayerContent(ct.walls)[ck.clipInclude]);
      assert(content, 'The line stops at the angled wall');
    }, 'lines have gaps where there are angled walls');

    addAppTest('drawing a line again changes nothing', {map},
        async app => {
          await app.choose(...tool);
          await app.drag('0.5,0.5', '4.5,6.5');
          const getContent = () => app.page.evaluate(
              () => state.theMap.getCell(2, 3).getLayerContent(ct.walls));
          const content = await getContent();
          assert(content);
          await app.drag('0.5,0.5', '4.5,6.5');
          assert.deepStrictEqual(await getContent(), content);
        }, 'the same line is stored again each time');

    for (const [menu, name, first] of
      [['Debug', 'Line', '2.5,2.5'], ['Walls', 'Rectangle', '2,2']]) {
      const second = name == 'Line' ? '4,4' : '3.5,3.5';
      addAppTest(`clicking where ${name} cannot start does nothing`,
          {map}, async app => {
            await app.choose(menu, name);
            await app.hover(first);
            await app.click(second);
            await app.leave();
            await app.assertUnchanged();
          }, 'it draws in the last place that was possible');
    }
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
    // Moves to a position in pixels of the map from the center of a cell.
    const hoverAt = async (app, cell, x, y) => {
      const position = await app.position(cell);
      const scale = await app.page.evaluate(() => state.navigation.scale);
      await app.page.mouse.move(position.x + x * scale, position.y + y * scale);
      await app.settle();
    };
    const clickAt = async (app, cell, x, y) => {
      await hoverAt(app, cell, x, y);
      await app.page.mouse.down();
      await app.page.mouse.up();
      await app.settle();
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

    // Compares the walls to those that an independent calculation expects, for
    // all kinds of walls that cross each other in random ways.
    addAppTest('fills exactly what is enclosed',
        {map: {walls: emptyWalls(8, 9)}}, async app => {
          await app.choose(...tool);
          const result = await app.page.evaluate(fillRandomMapsInPage);
          assert.deepStrictEqual(result.mistakes, []);
          assert(result.count > 40, `Only ${result.count} were checked`);
        });
  });
});

// Fills parts of random maps, and returns the mistakes.
function fillRandomMapsInPage() {
  const SAMPLES = 4;
  let seed = 1;
  // From 0 up to the given number, always in the same order.
  const random = max => {
    seed = (seed * 48271) % 2147483647;
    return Math.floor(seed / 2147483647 * max);
  };
  const columns = state.theMap.mapWidth * SAMPLES;
  const rows = state.theMap.mapHeight * SAMPLES;
  const drag = (gesture, start, end) => {
    gesture.startHover(state.theMap.getCell(...start));
    gesture.startGesture();
    gesture.continueGesture(state.theMap.getCell(...end));
    gesture.stopGesture();
    gesture.stopHover();
  };
  // All of the map: 1 for walls, 0 for floors and 255 outside of the cells.
  const getSamples = () => {
    const samples = new Uint8Array(columns * rows).fill(255);
    state.theMap.cells.forEach(cell => {
      const content = cell.getLayerContent(ct.walls);
      const areas = WallAreas.isPartial(content) ||
          (!content && WallAreas.hasAngledNeighbor(cell)) ?
        new WallAreas(cell, content) : null;
      const width = cell.width * SAMPLES;
      for (let y = 0; y < cell.height * SAMPLES; y++) {
        for (let x = 0; x < width; x++) {
          samples[(cell.offsetTop * SAMPLES + y) * columns +
              cell.offsetLeft * SAMPLES + x] =
                  areas ? areas.walls_[y * width + x] : (content ? 1 : 0);
        }
      }
    });
    return samples;
  };
  // Changes everything that's connected to a sample.
  const flood = (samples, first) => {
    const result = samples.slice();
    const value = samples[first];
    const stack = [first];
    result[first] = 1 - value;
    while (stack.length > 0) {
      const sample = stack.pop();
      [sample - 1, sample + 1, sample - columns, sample + columns]
          .filter(other => result[other] == value).forEach(other => {
            result[other] = 1 - value;
            stack.push(other);
          });
    }
    return result;
  };
  const click = (x, y) => {
    const {left, top, width} =
        document.getElementById('theMap').getBoundingClientRect();
    const scale = width / state.theMap.mapWidth;
    NewPaintBucketGesture.pointer_ =
        {x: left + (x + 1) * scale, y: top + (y + 1) * scale};
    state.gesture.startHover(state.theMap.getCellAt(x + 1, y + 1));
    state.gesture.startGesture();
    state.gesture.stopGesture();
  };

  const mistakes = [];
  let count = 0;
  for (let i = 0; i < 20; i++) {
    const walls = [];
    for (let j = 0; j < 5; j++) {
      const kind = ['line', 'line', 'ellipse', 'ellipse room', 'room',
        'angled'][random(6)];
      const offset = kind == 'line' ? 0.5 : 0;
      const [start, end] = [0, 1].map(() =>
        [random(8) + offset, random(9) + offset]);
      walls.push([kind, start, end]);
      drag({
        'line': () => new LineGesture(),
        'ellipse': () => new OvalRoomGesture(false),
        'ellipse room': () => new OvalRoomGesture(true),
        'room': () => new SquareRoomGesture(true),
        'angled': () => new AngledWallGesture(
            ct.walls, ct.walls.smooth, ct.walls.smooth.angled),
      }[kind](), start, end);
    }
    // The last one is where everything was just filled, so it clears it.
    let position = null;
    for (const isFilling of [true, true, true, false]) {
      const samples = getSamples();
      for (let tries = 0; isFilling && tries < 1000; tries++) {
        position = random(rows) * columns + random(columns);
        if (samples[position] == 0) break;
      }
      if (samples[position] != (isFilling ? 0 : 1)) continue;
      const x = (position % columns + 0.5) / SAMPLES;
      const y = (Math.floor(position / columns) + 0.5) / SAMPLES;
      const expected = flood(samples, position);
      click(x, y);
      count++;
      const differences = getSamples().reduce((sum, value, sample) =>
        sum + (value != expected[sample] ? 1 : 0), 0);
      if (differences > 0) mistakes.push({walls, x, y, isFilling, differences});
    }
    while (state.opCenter.latestAppliedOperationIndex_ >= 0) {
      state.opCenter.undo();
    }
  }
  return {mistakes, count};
}
