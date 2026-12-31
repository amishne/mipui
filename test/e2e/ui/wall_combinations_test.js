// Tests of walls that are drawn on top of other walls. Each cell can have parts
// of many lines, ellipses, angled walls and filled areas, so whatever draws or
// removes one of them has to keep the others.

const assert = require('assert');

const {addAppTest, addToolTest, emptyWalls, setUp} = require('./helpers');

const map = {walls: emptyWalls(6, 7)};

const LINE = ['Debug', 'Line'];
const FILL = ['Debug', 'New Paint Bucket'];
const ANGLED = ['Walls', 'Angled wall'];
const ELLIPSE = ['Walls', 'Ellipse'];
const ELLIPTICAL_ROOM = ['Walls', 'Elliptical Room'];

const DIAGONAL =
    ['1,1', '1.5,1.5', '2,2', '2.5,2.5', '3,3', '3.5,3.5', '4,4'];
const OTHER_DIAGONAL =
    ['4,1', '3.5,1.5', '3,2', '2.5,2.5', '2,3', '1.5,3.5', '1,4'];

// The walls that are already in the map. Clicking the position clears them, and
// the ellipse is of one that removes a part of them.
const EXISTING = [
  {
    position: '2,3',
    ellipse: ['2,3', '4,5'],
    draw: app => draw(app, LINE, '0.5,0.5', '4.5,6.5'),
  },
  {
    position: '3,3',
    ellipse: ['3,3', '4,5'],
    draw: app => draw(app, ELLIPSE, '1,1', '4,5'),
  },
  {
    position: '0.5,3',
    ellipse: ['1,1', '3,2'],
    draw: app => draw(app, ELLIPTICAL_ROOM, '1,1', '4,5'),
  },
  {
    position: '3,3',
    ellipse: ['3,3', '4,5'],
    draw: app => draw(app, ANGLED, ...DIAGONAL),
  },
  {
    position: '3,3',
    ellipse: ['3,3', '1,2'],
    draw: async app => {
      await draw(app, LINE, '0.5,0.5', '1.5,6.5');
      await app.drag('1.5,6.5', '5.5,2.5');
      await app.drag('5.5,2.5', '0.5,0.5');
      await draw(app, FILL, '2,3');
    },
  },
];

async function draw(app, tool, ...cells) {
  await app.choose(...tool);
  await app.drag(...cells);
}

function undoEverything(app) {
  return app.page.evaluate(() => {
    while (state.opCenter.latestAppliedOperationIndex_ >= 0) {
      state.opCenter.undo();
    }
  });
}

describe('wall combinations', () => {
  setUp();

  // In the resulting images there's a part for each of the existing walls: a
  // line, an ellipse, an elliptical room, an angled wall and a filled area.
  const addCombinationTest = (name, callback) => {
    addToolTest(name, {map}, async app => {
      for (const existing of EXISTING) {
        await undoEverything(app);
        await existing.draw(app);
        await callback(app, existing);
        await app.leave();
        await app.capture();
      }
    });
  };

  addCombinationTest('line',
      app => draw(app, LINE, '4.5,0.5', '0.5,5.5'));
  addCombinationTest('horizontal line',
      app => draw(app, LINE, '2.5,-0.5', '2.5,6.5'));
  addCombinationTest('ellipse', app => draw(app, ELLIPSE, '5,0', '2,4'));
  // Starting on a wall removes instead of adding.
  addCombinationTest('ellipse that removes',
      (app, {ellipse}) => draw(app, ELLIPSE, ...ellipse));
  addCombinationTest('elliptical room',
      app => draw(app, ELLIPTICAL_ROOM, '2,2', '5,5'));
  addCombinationTest('angled walls',
      app => draw(app, ANGLED, ...OTHER_DIAGONAL));
  addCombinationTest('rectangle',
      app => draw(app, ['Walls', 'Rectangle'], '5,0', '3,4'));
  addCombinationTest('rectangular room',
      app => draw(app, ['Walls', 'Rectangular Room'], '2,2', '4,4'));
  addCombinationTest('filling the outside', app => draw(app, FILL, '5,6'));
  addCombinationTest('clearing',
      (app, {position}) => draw(app, FILL, position));

  addToolTest('highlights are the same as the result', {map}, async app => {
    await EXISTING[4].draw(app);
    await draw(app, ANGLED, ...OTHER_DIAGONAL);
    await app.choose(...ELLIPSE);
    await app.press('3,3');
    await app.hover('1,2');
    const before = await app.state();
    await app.capture();
    // Going back shouldn't leave anything behind.
    await app.hover('3,3');
    await app.capture();
    await app.hover('1,2');
    assert.deepStrictEqual(await app.state(), before);
    await app.release();
    await app.leave();
    await app.capture();
  });

  addToolTest('clicking with the angled wall tool adds and then removes',
      {map}, async app => {
        await draw(app, ELLIPTICAL_ROOM, '0,0', '5,5');
        await app.choose(...ANGLED);
        for (let i = 0; i < 2; i++) {
          await app.click('0,1');
          await app.leave();
          await app.capture();
        }
      });

  addToolTest('an ellipse only removes what is inside of it',
      {map: {walls: emptyWalls(6, 7).replace(/\./g, '#')}}, async app => {
        // Each of these overlaps the previous ones.
        await draw(app, ELLIPSE, '0,0', '3,3');
        await draw(app, LINE, '-0.5,1.5', '4.5,2.5');
        await draw(app, ELLIPSE, '1,2', '4,6');
        await app.leave();
        await app.capture();
        await draw(app, ELLIPTICAL_ROOM, '2,1', '5,4');
        await app.leave();
        await app.capture();
      });

  addAppTest('drawing the same thing again changes nothing', {map},
      async app => {
        await draw(app, ELLIPSE, '0,0', '3,3');
        await draw(app, LINE, '0.5,0.5', '4.5,6.5');
        const getContents = () => app.page.evaluate(() =>
          [...state.theMap.cells.values()]
              .map(cell => cell.getLayerContent(ct.walls)));
        for (const [tool, ...cells] of [
          [ELLIPTICAL_ROOM, '1,1', '4,5'],
          [LINE, '3.5,1.5', '1.5,5.5'],
          [LINE, '2.5,-0.5', '2.5,6.5'],
          [['Walls', 'Rectangular Room'], '2,0', '5,4'],
        ]) {
          await app.leave();
          await draw(app, tool, ...cells);
          const contents = await getContents();
          await app.leave();
          await draw(app, tool, ...cells);
          assert.deepStrictEqual(await getContents(), contents, tool[1]);
        }
      });

  // These compare the walls to what an independent calculation expects, after
  // drawing in random ways on top of each other. They always draw the same.
  describe('random maps', () => {
    const options = {map: {walls: emptyWalls(8, 9)}};

    for (const seed of [1, 2, 3, 4]) {
      addAppTest(`drawing is exact (${seed})`, options, async app => {
        await app.page.evaluate(defineRandomMapsInPage, seed);
        const result = await app.page.evaluate(() => drawRandomMaps(15));
        assert.deepStrictEqual(result.mistakes, []);
        assert(result.count > 40, `Only ${result.count} were checked`);
      });
    }

    for (const seed of [5, 6]) {
      addAppTest(`filling is exact (${seed})`, options, async app => {
        await app.choose(...FILL);
        await app.page.evaluate(defineRandomMapsInPage, seed);
        const result = await app.page.evaluate(() => fillRandomMaps(20));
        assert.deepStrictEqual(result.mistakes, []);
        assert(result.count > 40, `Only ${result.count} were checked`);
      });
    }
  });
});

// Defines drawRandomMaps and fillRandomMaps. They return how many changes were
// checked, and the ones that were wrong.
function defineRandomMapsInPage(seed) {
  const SAMPLES = 4;
  const columns = state.theMap.mapWidth * SAMPLES;
  const rows = state.theMap.mapHeight * SAMPLES;

  // From 0 up to the given number, always in the same order.
  const random = max => {
    seed = (seed * 48271) % 2147483647;
    return Math.floor(seed / 2147483647 * max);
  };
  // The first few are too similar for similar seeds.
  for (let i = 0; i < 10; i++) random(1);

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

  const countDifferences = (samples, expected, isIgnored) =>
    samples.reduce((sum, value, sample) =>
      sum + (value != expected[sample] && !isIgnored(sample) ? 1 : 0), 0);

  const drag = (gesture, start, ...others) => {
    gesture.startHover(state.theMap.getCell(...start));
    gesture.startGesture();
    others.forEach(other => {
      const cell = state.theMap.getCell(...other);
      if (cell) gesture.continueGesture(cell);
    });
    gesture.stopGesture();
    gesture.stopHover();
  };

  // Returns the start and the end of something, either cells or corners.
  const getRandomEnds = isCorner => {
    const offset = isCorner ? 0.5 : 0;
    return [0, 1].map(() => [random(8) + offset, random(9) + offset]);
  };

  const drawAngledWalls = start => {
    const direction = random(2) ? 0.5 : -0.5;
    drag(new AngledWallGesture(
        ct.walls, ct.walls.smooth, ct.walls.smooth.angled), start,
    ...[1, 2, 3, 4].map(
        i => [start[0] + i * 0.5, start[1] + i * direction]));
  };

  // What should be inside of a line: the area around both of its corners.
  const isInLine = (start, end) => {
    const [a, b] = [start, end].map(position => {
      const {offsetLeft, offsetTop} = state.theMap.getCell(...position);
      return [offsetLeft, offsetTop];
    });
    const size = state.theMap.dividerWidth;
    // Inside for some position between the corners. Each axis limits it.
    return (x, y) => {
      let [min, max] = [0, 1];
      for (const [position, from, to] of [[x, a[0], b[0]], [y, a[1], b[1]]]) {
        if (from == to) {
          if (position < from || position > from + size) return false;
          continue;
        }
        const limits = [(position - size - from) / (to - from),
          (position - from) / (to - from)].sort((p, q) => p - q);
        min = Math.max(min, limits[0]);
        max = Math.min(max, limits[1]);
      }
      return min <= max;
    };
  };

  // With or without the dividers around these cells.
  const isInEllipse = (start, end, offset) => {
    const [first, last] = [Math.min, Math.max].map((find, index) =>
      state.theMap.getCell(
          find(start[0], end[0]) + (index ? offset : -offset),
          find(start[1], end[1]) + (index ? offset : -offset)));
    const radiusX =
        (last.offsetLeft + last.width - first.offsetLeft) / 2;
    const radiusY =
        (last.offsetTop + last.height - first.offsetTop) / 2;
    return (x, y) => Math.hypot((x - first.offsetLeft - radiusX) / radiusX,
        (y - first.offsetTop - radiusY) / radiusY) <= 1;
  };

  const change = (samples, isInside, value) => {
    samples.forEach((previous, sample) => {
      if (previous != 255 && isInside((sample % columns + 0.5) / SAMPLES,
          (Math.floor(sample / columns) + 0.5) / SAMPLES)) {
        samples[sample] = value;
      }
    });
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

  // Uses the current tool, at a position in pixels.
  const click = (x, y) => {
    const {left, top, width} =
        document.getElementById('theMap').getBoundingClientRect();
    const scale = width / state.theMap.mapWidth;
    ExactPointer.position_ =
        {x: left + (x + 1) * scale, y: top + (y + 1) * scale};
    state.gesture.startHover(state.theMap.getCellAt(x + 1, y + 1));
    state.gesture.startGesture();
    state.gesture.stopGesture();
  };

  // Also checks that undoing removes everything, and that redoing restores it.
  const finishMap = (walls, mistakes) => {
    const getContents = () => JSON.stringify([...state.theMap.cells.values()]
        .map(cell => cell.getLayerContent(ct.walls)));
    const hasWalls = () => [...state.theMap.cells.values()]
        .some(cell => cell.hasLayerContent(ct.walls));
    const contents = getContents();
    const count = state.opCenter.latestAppliedOperationIndex_ + 1;
    for (let i = 0; i < count; i++) state.opCenter.undo();
    if (hasWalls()) mistakes.push({walls, problem: 'undo'});
    for (let i = 0; i < count; i++) state.opCenter.redo();
    if (getContents() != contents) mistakes.push({walls, problem: 'redo'});
    for (let i = 0; i < count; i++) state.opCenter.undo();
  };

  window.drawRandomMaps = mapCount => {
    const mistakes = [];
    let count = 0;
    for (let i = 0; i < mapCount; i++) {
      const walls = [];
      for (let j = 0; j < 7; j++) {
        const kind = ['line', 'line', 'ellipse', 'ellipse', 'ellipse room',
          'room', 'angled', 'fill'][random(8)];
        const [start, end] = getRandomEnds(kind == 'line');
        const isWall =
            state.theMap.getCell(...start).hasLayerContent(ct.walls);
        walls.push([kind, start, end, isWall]);
        const expected = getSamples();
        switch (kind) {
          case 'line':
            drag(new LineGesture(), start, end);
            change(expected, isInLine(start, end), 1);
            break;
          case 'ellipse':
            drag(new OvalRoomGesture(false), start, end);
            change(expected, isInEllipse(start, end, isWall ? 0 : 0.5),
                isWall ? 0 : 1);
            break;
          case 'ellipse room':
            drag(new OvalRoomGesture(true), start, end);
            change(expected, isInEllipse(start, end, 0.5), 1);
            change(expected, isInEllipse(start, end, 0), 0);
            break;
          // The rest are only for having more to draw on.
          case 'room':
            drag(new SquareRoomGesture(true), start, end);
            continue;
          case 'angled':
            drawAngledWalls(start);
            continue;
          case 'fill':
            drag(new NewPaintBucketGesture(), start);
            continue;
        }
        count++;
        // Edges can be a quarter of a pixel away.
        const isNearEdge = sample =>
          [-columns, 0, columns].some(y => [-1, 0, 1].some(x =>
            expected[sample + x + y] == 1 - expected[sample]));
        const differences =
            countDifferences(getSamples(), expected, isNearEdge);
        // Up to a single pixel, for narrow gaps that can't be seen.
        if (differences > SAMPLES * SAMPLES) {
          mistakes.push({walls: walls.slice(), differences});
        }
      }
      finishMap(walls, mistakes);
    }
    return {mistakes, count};
  };

  window.fillRandomMaps = mapCount => {
    const mistakes = [];
    let count = 0;
    for (let i = 0; i < mapCount; i++) {
      const walls = [];
      for (let j = 0; j < 5; j++) {
        const kind = ['line', 'line', 'ellipse', 'ellipse room', 'room',
          'angled'][random(6)];
        const [start, end] = getRandomEnds(kind == 'line');
        walls.push([kind, start, end]);
        if (kind == 'angled') {
          drawAngledWalls(start);
          continue;
        }
        drag({
          'line': () => new LineGesture(),
          'ellipse': () => new OvalRoomGesture(false),
          'ellipse room': () => new OvalRoomGesture(true),
          'room': () => new SquareRoomGesture(true),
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
        // Filling never moves the edges of other walls. When clearing, whatever
        // remains of an ellipse is drawn again.
        const isNearEdge = sample => !isFilling &&
            [-columns, 0, columns].some(y => [-1, 0, 1].some(x =>
              expected[sample + x + y] == 1 - expected[sample]));
        const differences =
            countDifferences(getSamples(), expected, isNearEdge);
        if (differences > 0) {
          mistakes.push({walls, x, y, isFilling, differences});
        }
      }
      finishMap(walls, mistakes);
    }
    return {mistakes, count};
  };
}
