// How many samples there are along each pixel of the map.
const AREA_SAMPLES = 4;
// How far filled areas continue below the wall around them, in samples. This
// hides their edges, which are less accurate than those of the wall.
const AREA_OVERLAP = 8;
// How far filled areas stay from whatever is on the other side of that wall.
const AREA_CLEARANCE = 4;
// How far beyond the cell its polygons continue, in pixels. Otherwise there
// would have been a visible gap between cells when their edges are between
// pixels of the screen.
const AREA_BLEED = 8;

// The parts of a single cell that are separated by its walls, for cells that
// are only partially walls: those that have ellipses, polygons (such as lines)
// or an angled wall.
//
// The cell is divided into small samples, each of which is either a wall or
// not. An area is a group of samples of the same type that touch each other. So
// a line that crosses the cell results in three areas: the line itself, and
// what's on each side of it.
//
// The samples only determine what's connected to what. The shapes that were
// already in the cell remain exactly as they were when something is filled.
class WallAreas {
  // Angled walls are slightly larger than their cell, so what's in the cells
  // around this one has to be known as well.
  constructor(cell, content) {
    this.cell = cell;
    this.content = content;
    this.columns = Math.round(cell.width * AREA_SAMPLES);
    this.rows = Math.round(cell.height * AREA_SAMPLES);
    // 1 for each sample that's a wall.
    this.walls_ = new Uint8Array(this.columns * this.rows);
    this.addContent_();
    this.addAngledNeighbors_();
    // The index of the area of each sample.
    this.areaOfSample_ = new Int32Array(this.columns * this.rows).fill(-1);
    // Objects with isWall and size, which is a number of samples.
    this.areas = [];
    this.findAreas_();
  }

  static isPartial(content) {
    return !!content && (!!content[ck.clipInclude] ||
        !!content[ck.clipExclude] || WallAreas.isAngled(content));
  }

  static isAngled(content) {
    return !!content && content[ck.kind] === ct.walls.smooth.id &&
        content[ck.variation] === ct.walls.smooth.angled.id;
  }

  // Whether an angled wall in one of the cells around this one might reach it.
  static hasAngledNeighbor(cell) {
    return cell.role != 'primary' && WallAreas.getCellsAround(cell).some(
        other => WallAreas.isAngled(other.getLayerContent(ct.walls)));
  }

  static getCellsAround({row, column}) {
    const result = [];
    for (let y = -0.5; y <= 0.5; y += 0.5) {
      for (let x = -0.5; x <= 0.5; x += 0.5) {
        const other =
            x || y ? state.theMap.getCell(row + y, column + x) : null;
        if (other) result.push(other);
      }
    }
    return result;
  }

  // Returns lists of points, in pixels from the corner of the angled cell.
  static getAngledPolygons_(connections) {
    const directions = {};
    ['t', 'r', 'b', 'l', 'tr', 'br', 'bl', 'tl'].forEach((name, index) => {
      directions[name] = (connections & (1 << index)) != 0;
    });
    // Angled walls start 7 pixels outside of their cell.
    return createPolygons(directions).map(polygon =>
      /points='([^']*)'/.exec(polygon)[1].split(',').map(point => {
        const [x, y] = point.trim().split(' ').map(Number);
        return [x - 7, y - 7];
      }));
  }

  // Follows the order in which these are drawn. See Cell.createMaskSvgFromClip_
  // and CanvasCellPainter.createMaskShapes_.
  addContent_() {
    const {content} = this;
    if (!content) return;
    if (WallAreas.isAngled(content)) {
      WallAreas.getAngledPolygons_(content[ck.connections])
          .forEach(polygon => { this.setPolygon_(this.walls_, polygon, 1); });
      return;
    }
    const {ellipses, excluded, polygons} = WallAreas.parse_(content);
    if (ellipses.length == 0 && (excluded.length > 0 || polygons.length == 0)) {
      this.walls_.fill(1);
    }
    ellipses.forEach(shape => { this.setEllipse_(shape, 1); });
    excluded.forEach(shape => { this.setEllipse_(shape, 0); });
    polygons.forEach(shape => {
      this.setPolygon_(this.walls_, WallAreas.parsePolygon_(shape), 1);
    });
  }

  addAngledNeighbors_() {
    if (this.cell.role == 'primary') return;
    WallAreas.getCellsAround(this.cell).forEach(other => {
      const content = other.getLayerContent(ct.walls);
      if (!WallAreas.isAngled(content)) return;
      const left = other.offsetLeft - this.cell.offsetLeft;
      const top = other.offsetTop - this.cell.offsetTop;
      WallAreas.getAngledPolygons_(content[ck.connections]).forEach(polygon => {
        this.setPolygon_(
            this.walls_, polygon.map(([x, y]) => [x + left, y + top]), 1);
      });
    });
  }

  static parse_(content) {
    const parse = value => (value || '').split('|').filter(shape => shape);
    const included = parse(content[ck.clipInclude]);
    return {
      ellipses: included.filter(shape => shape.startsWith('e')),
      polygons: included.filter(shape => shape.startsWith('p')),
      excluded: parse(content[ck.clipExclude]),
    };
  }

  static parsePolygon_(shape) {
    return shape.substr(2).split(';')
        .map(point => point.split(',').map(Number));
  }

  setEllipse_(shape, value) {
    const [radiusX, radiusY, centerX, centerY] =
        shape.substr(2).split(',').map(Number);
    for (let row = 0; row < this.rows; row++) {
      const y = ((row + 0.5) / AREA_SAMPLES - centerY) / radiusY;
      if (Math.abs(y) > 1) continue;
      const halfWidth = radiusX * Math.sqrt(1 - y * y);
      this.setSamples_(
          this.walls_, row, centerX - halfWidth, centerX + halfWidth, value);
    }
  }

  setPolygon_(samples, points, value) {
    for (let row = 0; row < this.rows; row++) {
      const y = (row + 0.5) / AREA_SAMPLES;
      const crossings = [];
      points.forEach(([x1, y1], index) => {
        const [x2, y2] = points[(index + 1) % points.length];
        if ((y1 > y) == (y2 > y)) return;
        crossings.push({
          x: x1 + (x2 - x1) * (y - y1) / (y2 - y1),
          direction: y2 > y1 ? 1 : -1,
        });
      });
      crossings.sort((crossing1, crossing2) => crossing1.x - crossing2.x);
      let winding = 0;
      crossings.forEach(({x, direction}, index) => {
        winding += direction;
        if (winding != 0) {
          this.setSamples_(samples, row, x, crossings[index + 1].x, value);
        }
      });
    }
  }

  // Sets the samples of a row whose centers are between two positions.
  setSamples_(samples, row, left, right, value) {
    const start = Math.max(0, Math.ceil(left * AREA_SAMPLES - 0.5));
    const end =
        Math.min(this.columns, Math.ceil(right * AREA_SAMPLES - 0.5));
    if (end > start) {
      samples.fill(
          value, row * this.columns + start, row * this.columns + end);
    }
  }

  findAreas_() {
    const stack = [];
    for (let first = 0; first < this.walls_.length; first++) {
      if (this.areaOfSample_[first] >= 0) continue;
      const isWall = this.walls_[first];
      const index = this.areas.length;
      let size = 0;
      const add = sample => {
        if (this.areaOfSample_[sample] >= 0 || this.walls_[sample] != isWall) {
          return;
        }
        this.areaOfSample_[sample] = index;
        size++;
        stack.push(sample);
      };
      add(first);
      while (stack.length > 0) this.forEachNeighbor_(stack.pop(), add);
      this.areas.push({isWall: !!isWall, size});
    }
  }

  forEachNeighbor_(sample, callback) {
    const column = sample % this.columns;
    if (column > 0) callback(sample - 1);
    if (column < this.columns - 1) callback(sample + 1);
    if (sample >= this.columns) callback(sample - this.columns);
    if (sample < this.walls_.length - this.columns) {
      callback(sample + this.columns);
    }
  }

  // Returns the area at a position, in pixels from the corner of the cell.
  getAreaAt(x, y) {
    const find = (position, count) =>
      clamp(0, Math.floor(position * AREA_SAMPLES), count - 1);
    return this.areaOfSample_[
        find(y, this.rows) * this.columns + find(x, this.columns)];
  }

  // Returns the largest area of a certain type, or -1 if there isn't any.
  getLargestArea(isWall) {
    return this.areas.reduce((best, area, index) =>
      area.isWall == isWall &&
          (best < 0 || area.size > this.areas[best].size) ? index : best, -1);
  }

  // Returns the areas along the side that's in the given direction.
  getSide(columnDiff, rowDiff) {
    const result = [];
    if (columnDiff != 0) {
      const column = columnDiff < 0 ? 0 : this.columns - 1;
      for (let row = 0; row < this.rows; row++) {
        result.push(this.areaOfSample_[row * this.columns + column]);
      }
    } else {
      const row = rowDiff < 0 ? 0 : this.rows - 1;
      for (let column = 0; column < this.columns; column++) {
        result.push(this.areaOfSample_[row * this.columns + column]);
      }
    }
    return result;
  }

  // Returns the content of the cell after turning some of its areas to walls.
  // isFilled returns whether another cell is about to become a wall.
  fill(filledAreas, isFilled) {
    const square = {
      [ck.kind]: ct.walls.smooth.id,
      [ck.variation]: ct.walls.smooth.square.id,
    };
    if (this.areas.every((area, index) =>
      area.isWall || filledAreas.has(index))) {
      return square;
    }
    if (WallAreas.isAngled(this.content)) {
      const connected = this.connect_(filledAreas, isFilled);
      if (connected) return connected;
    }

    // The shapes that are already in the cell.
    let included = [];
    if (WallAreas.isAngled(this.content)) {
      included = WallAreas.getAngledPolygons_(this.content[ck.connections])
          .map(WallAreas.formatPolygon_);
    } else if (this.content && this.content[ck.clipInclude]) {
      included = this.content[ck.clipInclude].split('|');
    }
    const result = Object.assign({}, square, {
      [ck.variation]: ct.walls.smooth.oval.id,
      [ck.clipInclude]:
          included.concat(this.createFilledPolygons_(filledAreas)).join('|'),
    });
    if (this.content && this.content[ck.clipExclude]) {
      result[ck.clipExclude] = this.content[ck.clipExclude];
    }
    return result;
  }

  // Angled walls already know how to continue towards walls that are around
  // them. Returns null if that isn't the same as filling these areas.
  connect_(filledAreas, isFilled) {
    let connections = this.content[ck.connections];
    [[0, -0.5], [0.5, 0], [0, 0.5], [-0.5, 0],
      [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5], [-0.5, -0.5],
    ].forEach(([x, y], index) => {
      const other =
          state.theMap.getCell(this.cell.row + y, this.cell.column + x);
      if (other && isFilled(other)) connections |= 1 << index;
    });
    const samples = new Uint8Array(this.walls_.length);
    WallAreas.getAngledPolygons_(connections)
        .forEach(polygon => { this.setPolygon_(samples, polygon, 1); });
    const differences = samples.reduce((sum, value, sample) =>
      sum + (value != this.shouldBeWall_(sample, filledAreas) ? 1 : 0), 0);
    // Up to about two square pixels, for samples that are exactly on an edge.
    if (differences > 2 * AREA_SAMPLES * AREA_SAMPLES) return null;
    return Object.assign({}, this.content, {[ck.connections]: connections});
  }

  shouldBeWall_(sample, filledAreas) {
    return this.walls_[sample] ||
        filledAreas.has(this.areaOfSample_[sample]) ? 1 : 0;
  }

  // Returns the content of the cell after removing some of its walls.
  clear(clearedAreas) {
    const isCleared = sample => clearedAreas.has(this.areaOfSample_[sample]);
    if (this.areas.every((area, index) =>
      !area.isWall || clearedAreas.has(index))) {
      return null;
    }
    // Keep the shapes that are entirely in the other walls.
    const samples = new Uint8Array(this.walls_.length);
    const touches = (shapes, setShape) => {
      samples.fill(0);
      shapes.forEach(setShape);
      return samples.some((value, sample) => value && isCleared(sample));
    };
    const {ellipses, excluded, polygons} = WallAreas.parse_(this.content);
    const hasEllipses = ellipses.length > 0 || excluded.length > 0;
    const remaining = polygons.filter(shape => !touches([shape], () => {
      this.setPolygon_(samples, WallAreas.parsePolygon_(shape), 1);
    }));
    const result = {
      [ck.kind]: ct.walls.smooth.id,
      [ck.variation]: ct.walls.smooth.oval.id,
    };
    if (hasEllipses || WallAreas.isAngled(this.content)) {
      // There's no simple way to tell which walls come from which ellipse. So
      // draw whatever remains.
      const areas = new Set();
      this.areas.forEach((area, index) => {
        if (area.isWall && !clearedAreas.has(index)) areas.add(index);
      });
      result[ck.clipInclude] = this.createPolygons_(
          this.walls_.map((_, sample) =>
            areas.has(this.areaOfSample_[sample]) ? 1 : 0),
          null).join('|');
    } else {
      result[ck.clipInclude] = remaining.join('|');
    }
    return result;
  }

  // Returns the content of a cell after adding the parts of an angled wall that
  // are outside of its own cell. This is for when it's no longer an angled
  // wall, which would have otherwise removed these.
  static addAngledParts(cell, content, angledCell, angledContent) {
    if (content && !content[ck.clipInclude] && !content[ck.clipExclude]) {
      return content;
    }
    const left = angledCell.offsetLeft - cell.offsetLeft;
    const top = angledCell.offsetTop - cell.offsetTop;
    const shapes =
        WallAreas.getAngledPolygons_(angledContent[ck.connections])
            .map(polygon => polygon.map(([x, y]) => [x + left, y + top]))
            // They're all convex, and only the ones between the cells matter.
            .filter(polygon => [0, 1].every(axis => {
              const positions = polygon.map(point => point[axis]);
              return Math.max(...positions) > 0 && Math.min(...positions) <
                  (axis == 0 ? cell.width : cell.height);
            }))
            .map(WallAreas.formatPolygon_);
    if (shapes.length == 0) return content;
    const included = content && content[ck.clipInclude];
    return Object.assign({
      [ck.kind]: ct.walls.smooth.id,
      [ck.variation]: ct.walls.smooth.oval.id,
    }, content, {
      [ck.clipInclude]: (included ? [included] : []).concat(shapes).join('|'),
    });
  }

  // Returns polygons that cover the filled areas, as strings.
  createFilledPolygons_(filledAreas) {
    const count = this.walls_.length;
    const filled = new Uint8Array(count);
    const open = new Uint8Array(count);
    for (let sample = 0; sample < count; sample++) {
      if (filledAreas.has(this.areaOfSample_[sample])) filled[sample] = 1;
      else if (!this.walls_[sample]) open[sample] = 1;
    }
    // Continue below the walls, but not up to their other side.
    const nearFilled = this.expand_(filled, AREA_OVERLAP);
    const nearOpen = this.expand_(open, AREA_CLEARANCE);
    const samples = filled.map((value, sample) =>
      value || (nearFilled[sample] && !nearOpen[sample]) ? 1 : 0);
    return this.createPolygons_(samples, open, filled);
  }

  // Returns the samples that are up to a certain distance from the given ones.
  expand_(samples, distance) {
    // First each row and then each column, so the distance is to the sides of a
    // square and not a circle.
    const expandLines = (source, lineCount, length, lineStep, step) => {
      const result = new Uint8Array(source.length);
      for (let line = 0; line < lineCount; line++) {
        let last = -Infinity;
        for (let i = 0; i < length; i++) {
          if (source[line * lineStep + i * step]) last = i;
          if (i - last <= distance) result[line * lineStep + i * step] = 1;
        }
        last = Infinity;
        for (let i = length - 1; i >= 0; i--) {
          if (source[line * lineStep + i * step]) last = i;
          if (last - i <= distance) result[line * lineStep + i * step] = 1;
        }
      }
      return result;
    };
    return expandLines(
        expandLines(samples, this.rows, this.columns, this.columns, 1),
        this.columns, this.rows, 1, this.columns);
  }

  // Returns polygons for samples, as strings. The polygons are as simple as
  // possible while still covering everything that's required, and nothing
  // that's forbidden.
  createPolygons_(samples, forbidden, required = samples) {
    const outlines = this.findOutlines_(samples);
    if (!outlines) {
      // There's a hole, which a single polygon can't have. Divide it.
      const [left, right] = [0, 1].map(() => new Uint8Array(samples.length));
      const middle = Math.max(1, this.holePosition_[0]);
      samples.forEach((value, sample) => {
        if (!value) return;
        (sample % this.columns < middle ? left : right)[sample] = 1;
      });
      return [left, right].reduce((polygons, half) =>
        polygons.concat(this.createPolygons_(half, forbidden)), []);
    }
    return outlines.map(outline => {
      const polygonSamples = new Uint8Array(samples.length);
      for (const tolerance of forbidden ? [3, 2, 1, 0.5] : [1, 0.5]) {
        const points = this.simplify_(outline, tolerance)
            .map(point => point.map(position => position / AREA_SAMPLES));
        polygonSamples.fill(0);
        this.setPolygon_(polygonSamples, points, 1);
        const isValid = polygonSamples.every((value, sample) => value ?
          !(forbidden && forbidden[sample]) :
          !(required[sample] && this.isInOutline_(outlines, outline, sample)));
        if (isValid || tolerance == 0.5) {
          return WallAreas.formatPolygon_(this.bleed_(points));
        }
      }
    });
  }

  // Whether a sample is in this outline and not in another one.
  isInOutline_(outlines, outline, sample) {
    if (outlines.length == 1) return true;
    if (!outline.samples) {
      outline.samples = new Uint8Array(this.walls_.length);
      this.setPolygon_(outline.samples, outline.map(
          point => point.map(position => position / AREA_SAMPLES)), 1);
    }
    return outline.samples[sample];
  }

  static formatPolygon_(points) {
    const format = value => Math.round(value * 100) / 100;
    return 'p:' +
        points.map(([x, y]) => `${format(x)},${format(y)}`).join(';');
  }

  // Moves whatever is on the edge of the cell to outside of it.
  bleed_(points) {
    const {width, height} = this.cell;
    const move = (position, size) => position <= 0 ? -AREA_BLEED :
      (position >= size ? size + AREA_BLEED : position);
    const result = [];
    points.forEach(([x, y], index) => {
      const [previousX, previousY] =
          points[(index + points.length - 1) % points.length];
      const [nextX, nextY] = points[(index + 1) % points.length];
      const isOnEdge = (value, size) => value <= 0 || value >= size;
      const isCorner = isOnEdge(x, width) && isOnEdge(y, height);
      const moved = [move(x, width), move(y, height)];
      if (isCorner || (!isOnEdge(x, width) && !isOnEdge(y, height))) {
        result.push(moved);
        return;
      }
      // Keep the point itself as well, so that the slope inside of the cell
      // doesn't change.
      const isAlongEdge = (otherX, otherY) =>
        (isOnEdge(x, width) && otherX == x) ||
            (isOnEdge(y, height) && otherY == y);
      if (isAlongEdge(previousX, previousY)) result.push(moved);
      result.push([x, y]);
      if (isAlongEdge(nextX, nextY)) result.push(moved);
    });
    return result;
  }

  // Returns the outline of each group of samples, as lists of points in
  // samples, or null if there's a hole in one of them.
  findOutlines_(samples) {
    const {columns, rows} = this;
    const has = (x, y) =>
      x >= 0 && y >= 0 && x < columns && y < rows && samples[y * columns + x];
    // Each edge has a sample to its right, so outlines are clockwise.
    const edges = new Map();
    const addEdge = (x1, y1, x2, y2) => {
      const key = y1 * (columns + 1) + x1;
      if (!edges.has(key)) edges.set(key, []);
      edges.get(key).push([x2, y2]);
    };
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < columns; x++) {
        if (!has(x, y)) continue;
        if (!has(x, y - 1)) addEdge(x, y, x + 1, y);
        if (!has(x + 1, y)) addEdge(x + 1, y, x + 1, y + 1);
        if (!has(x, y + 1)) addEdge(x + 1, y + 1, x, y + 1);
        if (!has(x - 1, y)) addEdge(x, y + 1, x, y);
      }
    }
    const outlines = [];
    while (edges.size > 0) {
      const [firstKey] = edges.keys();
      const first =
          [firstKey % (columns + 1), Math.floor(firstKey / (columns + 1))];
      const outline = [];
      let area = 0;
      let [x, y] = first;
      let previous = null;
      do {
        const key = y * (columns + 1) + x;
        const options = edges.get(key);
        // When two samples only touch at their corners, turn right. That's how
        // each of them gets its own outline.
        let index = 0;
        if (options.length > 1 && previous) {
          const [previousX, previousY] = previous;
          index = options.findIndex(([nextX, nextY]) =>
            (x - previousX) * (nextY - y) - (y - previousY) * (nextX - x) > 0);
        }
        const [next] = options.splice(Math.max(0, index), 1);
        if (options.length == 0) edges.delete(key);
        const [nextX, nextY] = next;
        area += x * nextY - nextX * y;
        // Skip points that are in the middle of a straight line.
        if (!previous || (x - previous[0]) * (nextY - y) !=
            (y - previous[1]) * (nextX - x)) {
          outline.push([x, y]);
        }
        previous = [x, y];
        [x, y] = next;
      } while (x != first[0] || y != first[1]);
      if (area < 0) {
        this.holePosition_ = first;
        return null;
      }
      outlines.push(outline);
    }
    return outlines;
  }

  // The Ramer-Douglas-Peucker algorithm: removes points that are close to a
  // line between the ones that remain.
  simplify_(outline, tolerance) {
    const getDistance = ([x, y], [x1, y1], [x2, y2]) => {
      const length = Math.hypot(x2 - x1, y2 - y1);
      if (length == 0) return Math.hypot(x - x1, y - y1);
      return Math.abs((x2 - x1) * (y1 - y) - (x1 - x) * (y2 - y1)) / length;
    };
    const simplify = points => {
      if (points.length <= 2) return points;
      const start = points[0];
      const end = points[points.length - 1];
      let furthest = 0;
      let maxDistance = 0;
      points.forEach((point, index) => {
        const distance = getDistance(point, start, end);
        if (distance > maxDistance) {
          maxDistance = distance;
          furthest = index;
        }
      });
      if (maxDistance <= tolerance) return [start, end];
      return simplify(points.slice(0, furthest + 1)).slice(0, -1)
          .concat(simplify(points.slice(furthest)));
    };
    // Points where the outline reaches or leaves an edge of the cell always
    // remain. If there aren't any, start from two that are far from each other.
    const getEdges = ([x, y]) => (x == 0 ? 1 : 0) | (y == 0 ? 2 : 0) |
        (x == this.columns ? 4 : 0) | (y == this.rows ? 8 : 0);
    let fixed = [];
    outline.forEach((point, index) => {
      if (getEdges(point)) fixed.push(index);
    });
    if (fixed.length < 2) {
      const start = fixed.length == 1 ? fixed[0] : 0;
      const distances = outline.map(([x, y]) =>
        Math.hypot(x - outline[start][0], y - outline[start][1]));
      fixed = [start, distances.indexOf(Math.max(...distances))]
          .sort((index1, index2) => index1 - index2);
    }
    const result = [];
    fixed.forEach((start, i) => {
      const end = fixed[(i + 1) % fixed.length];
      const points = end > start ? outline.slice(start, end + 1) :
        outline.slice(start).concat(outline.slice(0, end + 1));
      result.push(...simplify(points).slice(0, -1));
    });
    return result;
  }
}
