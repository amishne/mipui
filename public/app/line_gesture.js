// Draws straight walls between corners. Everywhere on the map can be used for
// starting and ending them, since corners are small: it's always the one that's
// closest to the pointer.
class LineGesture extends OvalRoomGesture {
  constructor() {
    super(false);
    this.startCorner_ = null;
    this.endCorner_ = null;
    // The cell that the pointer is in.
    this.pointedCell_ = null;
    this.isDragging_ = false;
    ExactPointer.track();
  }

  findClosestCorner_(cell) {
    const position = ExactPointer.getPositionIn(cell) || {x: 0, y: 0};
    // Dividers are at the halves.
    const find = (index, offset, size) =>
      index % 1 != 0 ? index : index + (offset < size / 2 ? -0.5 : 0.5);
    return state.theMap.getCell(
        find(cell.row, position.y, cell.height),
        find(cell.column, position.x, cell.width));
  }

  getPrimaryNearCorner_(cornerCell) {
    let primaryCell = cornerCell.getNeighbor('top-right', false);
    if (!primaryCell) {
      primaryCell = cornerCell.getNeighbor('bottom-right', false);
    }
    if (!primaryCell) {
      primaryCell = cornerCell.getNeighbor('bottom-left', false);
    }
    if (!primaryCell) {
      primaryCell = cornerCell.getNeighbor('top-left', false);
    }
    return primaryCell;
  }

  startHover(cell) {
    this.pointedCell_ = cell;
    this.cellValues_ = new Map();
    const corner = cell ? this.findClosestCorner_(cell) : null;
    const primaryCell = corner ? this.getPrimaryNearCorner_(corner) : null;
    this.startCorner_ = corner;
    this.endCorner_ = corner;
    super.startHover(primaryCell);
  }

  stopHover() {
    if (!this.isDragging_) this.pointedCell_ = null;
    super.stopHover();
  }

  startGesture() {
    this.isDragging_ = true;
    super.startGesture();
  }

  stopGesture() {
    this.isDragging_ = false;
    super.stopGesture();
  }

  onUnselect() {
    this.isDragging_ = false;
    super.onUnselect();
  }

  // The pointer might have become closer to another corner of the same cell.
  onPointerMove() {
    const cell = this.pointedCell_;
    if (!cell || !ExactPointer.getPositionIn(cell)) return;
    if (this.findClosestCorner_(cell) == this.endCorner_) return;
    if (this.isDragging_) this.continueGesture(cell);
    else this.startHover(cell);
  }

  calculateMode_() {
    return 'toWall';
  }

  continueGesture(cell) {
    if (!this.anchorCell_ || !cell) return;
    this.pointedCell_ = cell;
    this.endCorner_ = this.findClosestCorner_(cell);
    super.continueGesture(this.getPrimaryNearCorner_(this.endCorner_));
  }

  createStatusBarMessage_() {
    const length = Math.hypot(this.endCorner_.row - this.startCorner_.row,
        this.endCorner_.column - this.startCorner_.column);
    return `Length: ${Math.round(length * 10) / 10}`;
  }

  addFullCell_(column, row) {
    const cell = state.theMap.getCell(row, column);
    this.cellValues_.set(cell, {pos: 'full'});
  }

  process_() {
    this.cellValues_.clear();

    // Add start and end corners as full cells.
    this.addFullCell_(this.startCorner_.column, this.startCorner_.row);
    if (this.startCorner_ === this.endCorner_) return;
    this.addFullCell_(this.endCorner_.column, this.endCorner_.row);

    // Corner-case for vertical or horizontal lines.
    if (this.startCorner_.row === this.endCorner_.row) {
      const step =
          this.startCorner_.column < this.endCorner_.column ? 0.5 : -0.5;
      for (let column = this.startCorner_.column + step;
          column != this.endCorner_.column; column += step) {
        this.addFullCell_(column, this.startCorner_.row);
      }
      return;
    }
    if (this.startCorner_.column === this.endCorner_.column) {
      const step = this.startCorner_.row < this.endCorner_.row ? 0.5 : -0.5;
      for (let row = this.startCorner_.row + step;
          row != this.endCorner_.row; row += step) {
        this.addFullCell_(this.startCorner_.column, row);
      }
      return;
    }

    this.processAngledLine_();
  }

  verticalLineIntersection_(verticalLineX, minY, maxY, x1, y1, x2, y2) {
    // https://en.wikipedia.org/wiki/Line%E2%80%93line_intersection
    const [x3, y3] = [verticalLineX, minY];
    const [x4, y4] = [verticalLineX, maxY];
    const intersectionY =
        ((x1 * y2 - y1 * x2) * (y3 - y4) - (y1 - y2) * (x3 * y4 - y3 * x4)) /
        ((x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4));
    if (intersectionY < Math.min(y1, y2) || intersectionY > Math.max(y1, y2)) {
      // The intersection is not actually on the angled line.
      return null;
    }
    if (intersectionY < minY || intersectionY > maxY) {
      // The intersection is not actually on the vertical line.
      return null;
    }
    return  {x: verticalLineX, y: intersectionY};
  }

  horizontalLineIntersection_(horizontalLineY, minX, maxX, x1, y1, x2, y2) {
    // https://en.wikipedia.org/wiki/Line%E2%80%93line_intersection
    const [x3, y3] = [minX, horizontalLineY];
    const [x4, y4] = [maxX, horizontalLineY];
    const intersectionX =
        ((x1 * y2 - y1 * x2) * (x3 - x4) - (x1 - x2) * (x3 * y4 - y3 * x4)) /
        ((x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4));
    if (intersectionX < Math.min(x1, x2) || intersectionX > Math.max(x1, x2)) {
      // The intersection is not actually on the angled line.
      return null;
    }
    if (intersectionX < minX || intersectionX > maxX) {
      // The intersection is not actually on the horizontal line.
      return null;
    }
    return {x: intersectionX, y: horizontalLineY};
  }

  calculateExternalLines_() {
    const rowBefore = this.startCorner_.row < this.endCorner_.row;
    const columnBefore = this.startCorner_.column < this.endCorner_.column;
    const [start, end] = [this.startCorner_, this.endCorner_].map(cell => ({
      left: cell.offsetLeft,
      right: cell.offsetLeft + cell.width,
      top: cell.offsetTop,
      bottom: cell.offsetTop + cell.height,
    }));
    return {
      line1: {
        x1: rowBefore ? start.left : start.right,
        y1: columnBefore ? start.bottom : start.top,
        x2: rowBefore ? end.left : end.right,
        y2: columnBefore ? end.bottom : end.top,
      },
      line2: {
        x1: rowBefore ? start.right : start.left,
        y1: columnBefore ? start.top : start.bottom,
        x2: rowBefore ? end.right : end.left,
        y2: columnBefore ? end.top : end.bottom,
      },
    };
  }

  processAngledLine_() {
    // Outline:
    // 1. There are 4 imaginary lines - from each corner of startCorner to each
    //    corresponding corner of endCorner.
    //    Isolate the 2 external lines among these 4, using the relation between
    //    end and start corners.
    // 2. For each one of the four boundary line of each cell, find its
    //    intersection with the first line and then the second line. If there
    //    are at least two distinct intersections, add a clip to the cell of a
    //    polygon using the 4 endpoints of the two external lines.
    //    We require at least two distinct intersections to skip cases where
    //    only the external point of a line intersects the cell, at its corner.
    const externalLines = this.calculateExternalLines_();

    this.cells_.forEach(cell => {
      // Skip the endpoint corners.
      if (cell == this.startCorner_ || cell == this.endCorner_) return;
      // Skip any full walls in-between.
      if (cell.hasLayerContent(ct.walls) &&
          !WallAreas.isPartial(cell.getLayerContent(ct.walls))) {
        return;
      }
      const [left, right, top, bottom] = [
        cell.offsetLeft,
        cell.offsetLeft + cell.width,
        cell.offsetTop,
        cell.offsetTop + cell.height,
      ];
      let hasIntersections = false;
      let intersection1 = null;
      [externalLines.line1, externalLines.line2].forEach(
          (externalLine, index) => {
            if (hasIntersections) return;
            [top, bottom].forEach(horizontalLineY => {
              if (hasIntersections) return;
              const intersection = this.horizontalLineIntersection_(
                  horizontalLineY,
                  left,
                  right,
                  externalLine.x1, externalLine.y1,
                  externalLine.x2, externalLine.y2);
              if (intersection) {
                if (!intersection1) {
                  intersection1 = intersection;
                } else if (intersection1.x != intersection.x ||
                    intersection1.y != intersection.y) {
                  hasIntersections = true;
                }
              }
            });
            [left, right].forEach(verticalLineX => {
              if (hasIntersections) return;
              const intersection = this.verticalLineIntersection_(
                  verticalLineX,
                  top,
                  bottom,
                  externalLine.x1, externalLine.y1,
                  externalLine.x2, externalLine.y2);
              if (intersection) {
                if (!intersection1) {
                  intersection1 = intersection;
                } else if (intersection1.x != intersection.x ||
                    intersection1.y != intersection.y) {
                  hasIntersections = true;
                }
              }
            });
      });
      if (hasIntersections) {
        this.cellValues_.set(cell, {
          pos: 'intersects',
          shape: 'p:' + [
            `${externalLines.line1.x1 - left},${externalLines.line1.y1 - top}`,
            `${externalLines.line1.x2 - left},${externalLines.line1.y2 - top}`,
            `${externalLines.line2.x2 - left},${externalLines.line2.y2 - top}`,
            `${externalLines.line2.x1 - left},${externalLines.line2.y1 - top}`,
          ].join(';'),
        });
      }
    });
  }

  getChange_(cell) {
    const {pos, shape} = this.cellValues_.get(cell) || {};
    return {added: pos == 'full' ? 'all' : shape || null, removed: null};
  }
}
