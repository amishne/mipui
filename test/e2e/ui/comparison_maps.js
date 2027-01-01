// Creates the maps that comparison_test.js uses. They're generated from the
// definitions of the content that maps can have, so that whatever is added to
// the app is automatically tested too.
//
// Each map has many small and independent cases, far enough from each other.

const {ct, ck, pk} = require('../../../public/app/content.js');

// How far apart are the left sides of adjacent cells, and their sizes.
const CELL_DISTANCE = 32;
const DIVIDER_SIZE = 7;

const DRAGON = -663071863;
const CHEST = -831254805;

// Row and column are of cells, and those of dividers are in the middle between
// them: 2,3.5 is the vertical divider between columns 3 and 4.
function toKey(row, column) {
  const top = Math.floor(row);
  const left = Math.floor(column);
  const bottom = Math.ceil(row);
  const right = Math.ceil(column);
  return top == bottom && left == right ?
    `${top},${left}` : `${top},${left}:${bottom},${right}`;
}

const getTop = row => Math.floor(row) * CELL_DISTANCE +
    (Number.isInteger(row) ? DIVIDER_SIZE : CELL_DISTANCE);

// A map that's being created.
class MapBuilder {
  constructor(rows, columns) {
    this.rows = rows;
    this.columns = columns;
    this.content = {};
  }

  // The fields are names of content keys and their values.
  set(row, column, variation, fields = {}) {
    const {layer, kind} = PARENTS.get(variation);
    if (row < -0.5 || column < -0.5 || row > this.rows - 0.5 ||
        column > this.columns - 0.5) {
      throw new Error(`Outside of the map: ${row},${column}`);
    }
    const content = {[ck.kind]: kind.id, [ck.variation]: variation.id};
    for (const name of Object.keys(fields)) {
      if (fields[name] != null) content[ck[name]] = fields[name];
    }
    const key = toKey(row, column);
    if (!this.content[key]) this.content[key] = {};
    this.content[key][layer.id] = content;
  }

  // Something that fills several cells, or dividers in the same direction.
  setBox(row, column, height, width, variation, fields = {}) {
    for (let i = 0; i < height; i++) {
      for (let j = 0; j < width; j++) {
        if (i > 0 || j > 0) {
          this.set(row + i, column + j, variation,
              {startCell: toKey(row, column)});
        }
      }
    }
    this.set(row, column, variation, Object.assign({}, fields,
        height * width > 1 ?
          {endCell: toKey(row + height - 1, column + width - 1)} : {}));
  }

  // The same in each of the cells and dividers of an area, including its ends.
  fill(top, left, bottom, right, variation) {
    for (let row = top; row <= bottom; row += 0.5) {
      for (let column = left; column <= right; column += 0.5) {
        this.set(row, column, variation);
      }
    }
  }

  build() {
    return {
      ver: '2.0',
      props: {[pk.lastRow]: this.rows, [pk.lastColumn]: this.columns},
      content: this.content,
      lastOpNum: 0,
    };
  }
}

// Variation -> its kind and layer.
const PARENTS = new Map();
ct.children.forEach(layer => layer.children.forEach(kind =>
  kind.children.forEach(variation => {
    PARENTS.set(variation, {layer, kind});
  })));

const getVariations = (...parents) =>
  [].concat(...parents.map(({children}) =>
    children[0].children.length > 0 ? getVariations(...children) : children));

const WALL = ct.walls.smooth.square;

// The bits of connections.
const [TOP, RIGHT, BOTTOM, LEFT] = [1, 2, 4, 8];

// Calls the function with the top-left cell of each case.
function forEachPlace(items, perRow, height, width, callback) {
  items.forEach((item, i) => callback(
      item, 1 + Math.floor(i / perRow) * height, 1 + (i % perRow) * width, i));
}

// Always creates the same numbers, for the same seed.
function createRandom(seed) {
  const next = () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = max => Math.floor(next() * max);
  return {
    chance: odds => next() < odds,
    int,
    pick: list => list[int(list.length)],
  };
}

// ---------------------------------------------------------------------------
// Maps
// ---------------------------------------------------------------------------

// Each text is chosen for how it's placed: letters that are narrower and wider
// than others, that reach above or below the line, lines that wrap or don't,
// and sizes that are limited by the width or by the height.
const TEXTS = [
  'I', 'W', 'x', '.', 'gj', 'Ág', '42', 'Crypt', 'The old crypt',
  'one\ntwo', 'a\n\nb', 'end\n', '  in', 'Supercalifragilistic',
  'A longer text that has to wrap several times',
];
// The height, width, row and column of several boxes that fit together.
const TEXT_BOXES = [
  [1, 1, 0, 0], [1, 2, 0, 1], [2, 1, 1, 0], [2, 3, 1, 1], [1, 4, 3, 0],
  [4, 1, 1, 4],
];

function createTextMap(transform) {
  const perRow = 5;
  const builder =
      new MapBuilder(Math.ceil(TEXTS.length / perRow) * 6 + 1, perRow * 6 + 1);
  forEachPlace(TEXTS, perRow, 6, 6, (text, row, column, i) => {
    const variation =
        i % 3 == 2 ? ct.text.gmNote.standard : ct.text.text.standard;
    for (const [height, width, y, x] of TEXT_BOXES) {
      builder.setBox(
          row + y, column + x, height, width, variation, {text, transform});
    }
  });
  return builder.build();
}

function createImagesMap() {
  const builder = new MapBuilder(17, 17);
  const variations = getVariations(ct.images);
  const sizes = [[1, 1], [1, 3], [3, 1], [2, 2]];
  const places = [[0, 0], [0, 1], [1, 0], [1, 1]];
  const transforms = [null, 'r90', 'r180', 'r270', 'm', 'r45'];
  const cases = [];
  for (let i = 0; i < 16; i++) {
    cases.push([variations[i % variations.length],
      {transform: transforms[i % transforms.length],
        imageHash: i % 4 < 2 ? DRAGON : CHEST}]);
  }
  forEachPlace(cases, 4, 4, 4, ([variation, fields], row, column) => {
    sizes.forEach(([height, width], i) => {
      builder.setBox(row + places[i][0], column + places[i][1], height, width,
          variation, fields);
    });
  });
  return builder.build();
}

// Each of them in both directions, short and long, in a wall and without it.
function createSeparatorsMap() {
  const variations = getVariations(ct.separators);
  const builder = new MapBuilder(Math.ceil(variations.length / 2) * 4 + 1, 19);
  forEachPlace(variations, 2, 4, 9, (variation, row, column) => {
    [false, true].forEach((hasWall, i) => {
      const left = column + i * 4;
      if (hasWall) {
        builder.fill(row - 0.5, left - 0.5, row + 2.5, left - 0.5, WALL);
        builder.fill(row - 0.5, left + 0.5, row - 0.5, left + 2.5, WALL);
      }
      builder.set(row, left - 0.5, variation);
      builder.setBox(row + 1, left - 0.5, 2, 1, variation);
      builder.set(row - 0.5, left, variation);
      builder.setBox(row - 0.5, left + 1, 1, 2, variation);
      // Next to nothing else.
      if (!hasWall) builder.setBox(row + 1.5, left + 1, 1, 2, variation);
    });
  });
  return builder.build();
}

// Every combination of connections, with what it's connected to.
function setConnections(builder, row, column, connections, variation) {
  builder.set(row, column, variation, {connections});
  if (connections & TOP) {
    builder.set(row - 0.5, column, variation, {connections: TOP | BOTTOM});
  }
  if (connections & BOTTOM) {
    builder.set(row + 0.5, column, variation, {connections: TOP | BOTTOM});
  }
  if (connections & LEFT) {
    builder.set(row, column - 0.5, variation, {connections: LEFT | RIGHT});
  }
  if (connections & RIGHT) {
    builder.set(row, column + 0.5, variation, {connections: LEFT | RIGHT});
  }
}

// An area of 2x2 cells without any edges inside. Shapes don't keep which of
// their corners are connected.
function setConnectedSquare(builder, row, column, variation, hasCorners) {
  for (let y = 0; y <= 1; y += 0.5) {
    for (let x = 0; x <= 1; x += 0.5) {
      const connections = (y > 0 ? TOP : 0) | (x < 1 ? RIGHT : 0) |
          (y < 1 ? BOTTOM : 0) | (x > 0 ? LEFT : 0) |
          (!hasCorners ? 0 :
            (y > 0 && x < 1 ? 16 : 0) | (y < 1 && x < 1 ? 32 : 0) |
            (y < 1 && x > 0 ? 64 : 0) | (y > 0 && x > 0 ? 128 : 0));
      builder.set(row + y, column + x, variation, {connections});
    }
  }
}

function createShapesMap() {
  const variations = getVariations(ct.shapes);
  const builder = new MapBuilder(13, 33);
  ct.shapes.children.forEach((kind, i) => {
    for (let connections = 0; connections < 16; connections++) {
      setConnections(builder, 1 + i * 2, 1 + connections * 2, connections,
          kind.children[connections % kind.children.length]);
    }
  });
  forEachPlace(variations, 11, 3, 3, (variation, row, column) => {
    setConnectedSquare(builder, row + 6, column, variation, false);
  });
  return builder.build();
}

function createFloorsMap() {
  const variations = [ct.floors.pit.square, ...getVariations(
      ct.elevation.passage)];
  const builder = new MapBuilder(variations.length * 7 + 1, 33);
  variations.forEach((variation, i) => {
    const row = 1 + i * 7;
    // In half of them, there's nothing in the corners.
    for (let connections = 0; connections < 16; connections++) {
      for (const corners of [0, 240]) {
        const y = row + (corners ? 2 : 0);
        const x = 1 + connections * 2;
        setConnections(builder, y, x, connections, variation);
        builder.set(y, x, variation, {connections: connections | corners});
      }
    }
    setConnectedSquare(builder, row + 4, 1, variation, true);
    setConnectedSquare(builder, row + 4, 5, variation, true);
    builder.fill(row + 3.5, 4.5, row + 5.5, 6.5, WALL);
  });
  return builder.build();
}

function createStairsMap() {
  const variations = getVariations(ct.elevation)
      .filter(variation => PARENTS.get(variation).kind != ct.elevation.passage);
  const builder = new MapBuilder(11, 21);
  forEachPlace(variations, 5, 5, 4, (variation, row, column) => {
    builder.set(row, column, variation);
    builder.setBox(row, column + 1, 1, 2, variation);
    builder.setBox(row + 1, column, 3, 1, variation);
    builder.setBox(row + 1, column + 1, 2, 2, variation);
  });
  return builder.build();
}

// An ellipse, in the same format as the app's tools use. They only clip what's
// drawn inside of each cell, and the numbers are relative to it.
function setEllipse(builder, top, left, height, width, {hasHole}) {
  const centerX = (getTop(left) + getTop(left + width - 1) + 25) / 2;
  const centerY = (getTop(top) + getTop(top + height - 1) + 25) / 2;
  const radiusX = width * CELL_DISTANCE / 2;
  const radiusY = height * CELL_DISTANCE / 2;
  for (let row = top - 0.5; row < top + height; row += 0.5) {
    for (let column = left - 0.5; column < left + width; column += 0.5) {
      const center =
          [centerX - getTop(column), centerY - getTop(row)].join(',');
      const clip = offset =>
        `e:${radiusX + offset},${radiusY + offset},${center}`;
      builder.set(row, column, ct.walls.smooth.oval, {
        clipInclude: clip(3.5),
        clipExclude: hasHole ? clip(-10) : null,
      });
    }
  }
}

function setDiagonal(builder, top, left, length) {
  for (let row = top; row < top + length; row += 0.5) {
    for (let column = left; column < left + length; column += 0.5) {
      const [x, y] = [getTop(left) - getTop(column), getTop(top) - getTop(row)];
      const end = (length - 0.5) * CELL_DISTANCE;
      builder.set(row, column, ct.walls.smooth.oval, {clipInclude: 'p:' +
          [[x, y], [x + 9, y], [x + end, y + end - 9], [x + end, y + end],
            [x + end - 9, y + end], [x, y + 9]].map(point => point.join(','))
              .join(';')});
    }
  }
}

function createWallsMap() {
  const builder = new MapBuilder(18, 24);
  const random = createRandom(1);
  // Angled walls with each of their connections, and some combinations.
  const connections = [0, 15, 240, 255, 197, 176, 51, 102, 204, 153];
  for (let i = 0; i < 8; i++) connections.push(1 << i, random.int(256));
  forEachPlace(connections.slice(0, 22), 11, 2, 2, (value, row, column) => {
    builder.set(row, column, ct.walls.smooth.angled, {connections: value});
  });
  setEllipse(builder, 5, 1, 4, 5, {hasHole: true});
  setEllipse(builder, 5, 7, 3, 3, {hasHole: false});
  setDiagonal(builder, 5, 11, 4);
  // Walls that are mostly connected, for the parts that are inside of them.
  builder.fill(5, 16, 9, 20, WALL);
  builder.fill(10, 16, 10, 20, WALL);
  for (let row = 10; row < 17; row += 0.5) {
    for (let column = 1; column < 15; column += 0.5) {
      if (random.chance(0.55)) builder.set(row, column, WALL);
    }
  }
  builder.fill(11.5, 16, 16, 22, WALL);
  return builder.build();
}

// Each pair of layers in the same cells, with a wall and without it.
function createOverlapsMap() {
  const samples = [
    [ct.floors.pit.square, {connections: RIGHT}],
    [ct.images.image.red, {imageHash: DRAGON}],
    [ct.text.text.standard, {text: 'Hi'}],
    [ct.text.gmNote.standard, {text: 'gm'}],
    [ct.shapes.circle.blue, {connections: 0}],
    [ct.elevation.horizontal.generic, {}],
    [ct.elevation.passage.dashed, {connections: LEFT}],
    [ct.gmoverlay.shape.square, {}],
    [ct.mask.hidden.black, {}],
    [WALL, {}],
  ];
  const pairs = [];
  samples.forEach((first, i) => samples.slice(i + 1).forEach(second => {
    const [layer1, layer2] =
        [first, second].map(([variation]) => PARENTS.get(variation).layer);
    if (layer1 != layer2) pairs.push([first, second]);
  }));
  const perRow = 9;
  const builder =
      new MapBuilder(Math.ceil(pairs.length / perRow) * 2 + 1, perRow * 2 + 1);
  forEachPlace(pairs, perRow, 2, 2, (pair, row, column, i) => {
    pair.forEach(([variation, fields]) => {
      builder.set(row, column, variation, fields);
    });
    // Something on the edge of the cell, which others can hide.
    builder.set(row, column - 0.5,
        getVariations(ct.separators)[i % getVariations(ct.separators).length]);
  });
  return builder.build();
}

// Everything everywhere, which finds what nobody thought of.
function createRandomMap(seed) {
  const size = 9;
  const builder = new MapBuilder(size, size);
  const random = createRandom(seed);
  for (let row = -0.5; row < size; row += 0.5) {
    for (let column = -0.5; column < size; column += 0.5) {
      if (random.chance(0.3)) builder.set(row, column, WALL);
    }
  }
  const taken = new Set();
  const addBox = (variations, maxSize, getFields) => {
    const variation = random.pick(variations);
    const [height, width] = [1 + random.int(maxSize), 1 + random.int(maxSize)];
    const row = random.int(size - height + 1);
    const column = random.int(size - width + 1);
    const keys = [];
    for (let i = 0; i < height * width; i++) {
      keys.push(`${PARENTS.get(variation).layer.id} ` +
          toKey(row + Math.floor(i / width), column + i % width));
    }
    if (keys.some(key => taken.has(key))) return;
    keys.forEach(key => taken.add(key));
    builder.setBox(row, column, height, width, variation, getFields());
  };
  const transforms = [null, null, 'r90', 'r270'];
  for (let i = 0; i < 14; i++) {
    addBox(getVariations(ct.text), 4, () => (
      {text: random.pick(TEXTS), transform: random.pick(transforms)}));
    addBox(getVariations(ct.images), 3, () => ({
      imageHash: random.pick([DRAGON, CHEST]),
      transform: random.pick([...transforms, 'm']),
    }));
    addBox(getVariations(...ct.elevation.children.slice(0, 3)), 3, () => ({}));
    addBox(getVariations(ct.shapes), 1,
        () => ({connections: random.int(16)}));
    addBox([ct.floors.pit.square], 1, () => ({connections: random.int(256)}));
    if (i % 4 == 0) {
      addBox(getVariations(ct.gmoverlay, ct.mask), 1, () => ({}));
    }
    const isVertical = random.chance(0.5);
    builder.set(random.int(size) - (isVertical ? 0 : 0.5),
        random.int(size) - (isVertical ? 0.5 : 0),
        random.pick(getVariations(ct.separators)));
  }
  return builder.build();
}

// What tools show before changing something: each of the variations while it's
// being added, edited and removed. Returns the map, and what to highlight.
function createHighlights() {
  const perRow = 10;
  const variations = getVariations(...ct.children)
      .filter(variation => variation != ct.floors.floor.generic);
  const builder = new MapBuilder(
      Math.ceil(variations.length / perRow) * 2 + 1, perRow * 4 + 1);
  const highlights = [];
  forEachPlace(variations, perRow, 2, 4, (variation, row, column) => {
    const {layer} = PARENTS.get(variation);
    const isSeparator = layer == ct.separators;
    const fields = {
      [ct.text.id]: {text: 'Hi'},
      [ct.images.id]: {imageHash: DRAGON},
      [ct.shapes.id]: {connections: 0},
      [ct.floors.id]: {connections: 0},
      [ct.elevation.id]: {connections: 0},
      [ct.walls.id]: {connections: 255},
    }[layer.id] || {};
    ['adding', 'editing', 'removing'].forEach((action, i) => {
      const x = column + i - (isSeparator ? 0.5 : 0);
      if (action != 'adding') builder.set(row, x, variation, fields);
      const {kind} = PARENTS.get(variation);
      const content = {[ck.kind]: kind.id, [ck.variation]: variation.id};
      Object.keys(fields).forEach(
          name => { content[ck[name]] = fields[name]; });
      if (action == 'editing' && fields.text) content[ck.text] = 'New';
      highlights.push({key: toKey(row, x), layerId: layer.id,
        content: action == 'removing' ? null : content});
    });
  });
  return {map: builder.build(), highlights};
}

module.exports = {
  createFloorsMap, createHighlights, createImagesMap, createOverlapsMap,
  createRandomMap, createSeparatorsMap, createShapesMap, createStairsMap,
  createTextMap, createWallsMap, getVariations,
};
