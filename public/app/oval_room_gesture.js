class OvalRoomGesture extends RoomGesture {
  constructor(hollow) {
    super();
    this.hollow_ = hollow;
    // This maps each cell to either fully inside the ellipse, fully outside it,
    // or on the border - and if so, its x and y offsets from the top-left cell.
    this.cellValues_ = new Map();
    this.wallContent_ = {
      [ck.kind]: ct.walls.smooth.id,
      [ck.variation]: ct.walls.smooth.square.id,
    };
  }

  startHover(cell) {
    this.cellValues_ = new Map();
    super.startHover(cell);
  }

  process_() {
    if (this.mode_ == 'toWall' || this.mode_ == 'hollow') {
      this.mapCellsToValues_(true, 'w');
    }
    if (this.mode_ == 'toFloor' || this.mode_ == 'hollow') {
      this.mapCellsToValues_(false, 'f');
    }
  }

  mapCellsToValues_(includeBoundaries, mapKey) {
    // Outline:
    // 1. Find the ellipse center point.
    // 2. For each cell, find the point in that cell closest to the center and
    //    the point furthest away from the center.
    // 3. If the ellipse passes between those points, it means the cell needs
    //    a special clip path.

    // This is in rows/cols, not pixels.
    const {minX, minY, maxX, maxY} =
        this.calculateMinMaxCellPositions_(includeBoundaries);
    const [centerX, centerY] =
        [minX + (maxX - minX) / 2, minY + (maxY - minY) / 2];

    const topLeftCell = state.theMap.cells.get(CellMap.cellKey(minY, minX));
    const bottomRightCell = state.theMap.cells.get(CellMap.cellKey(maxY, maxX));
    const topLeftPoint = {
      x: topLeftCell.offsetLeft,
      y: topLeftCell.offsetTop,
    };
    const bottomRightPoint = {
      x: bottomRightCell.offsetLeft + bottomRightCell.width,
      y: bottomRightCell.offsetTop + bottomRightCell.height,
    };
    const centerPoint = {
      x: topLeftPoint.x + (bottomRightPoint.x - topLeftPoint.x) / 2,
      y: topLeftPoint.y + (bottomRightPoint.y - topLeftPoint.y) / 2,
    };
    const axes = {
      x: bottomRightPoint.x - topLeftPoint.x,
      y: bottomRightPoint.y - topLeftPoint.y,
    };
    const check = (x, y) => this.ellipseEquation_(
        x, y, centerPoint.x, centerPoint.y, axes.x / 2, axes.y / 2);
    this.cells_.forEach(cell => {
      const cellValue = this.cellValues_.get(cell) || {};
      this.cellValues_.set(cell, cellValue);
      const keyedValue = {};
      cellValue[mapKey] = keyedValue;
      const closestPixel = {
        x: clamp(cell.offsetLeft, centerPoint.x, cell.offsetLeft + cell.width),
        y: clamp(cell.offsetTop, centerPoint.y, cell.offsetTop + cell.height),
      };
      if (check(closestPixel.x, closestPixel.y) > 1) {
        keyedValue.pos = 'outside';
        return;
      }
      const furthestPixel = {
        x: cell.offsetLeft + (cell.column >= centerX ? cell.width : 0),
        y: cell.offsetTop + (cell.row >= centerY ? cell.height : 0),
      };
      if (check(furthestPixel.x, furthestPixel.y) < 1) {
        keyedValue.pos = 'inside';
        return;
      }
      keyedValue.pos = 'intersects';
      keyedValue.shape = `e:${axes.x / 2},${axes.y / 2},` +
          `${centerPoint.x - cell.offsetLeft},` +
          `${centerPoint.y - cell.offsetTop}`;
    });
  }

  ellipseEquation_(x, y, h, k, rx, ry) {
    return Math.pow(x - h, 2) / Math.pow(rx, 2) +
        Math.pow(y - k, 2) / Math.pow(ry, 2);
  }

  // Returns what's added to the walls of a cell and then what's removed from
  // them. Each of these can be null, a shape in the format of ck.clipInclude,
  // or 'all' for the entire cell.
  getChange_(cell) {
    const getShape = value => {
      if (!value || value.pos == 'outside') return null;
      return value.pos == 'inside' ? 'all' : value.shape;
    };
    const {w, f} = this.cellValues_.get(cell) || {};
    return {added: getShape(w), removed: getShape(f)};
  }

  changeContent_(cell, content) {
    const {added, removed} = this.getChange_(cell);
    if (removed == 'all') return null;
    if (WallAreas.isPartial(content) && added != 'all' &&
        WallAreas.isAlreadyChanged(cell, content, added, removed)) {
      return content;
    }
    if (added == 'all') content = this.wallContent_;
    else if (added) content = WallAreas.addShape(cell, content, added);
    return removed ? WallAreas.cutEllipse(cell, content, removed) : content;
  }

  calculateContents_() {
    // Angled walls that change become regular shapes. They are slightly larger
    // than their cell, so the cells around them have to include what remains.
    const contents = new Map();
    this.findChangedAngledCells_().forEach(angledCell => {
      const angledContent = angledCell.getLayerContent(ct.walls);
      WallAreas.getCellsAround(angledCell).forEach(cell => {
        const content = contents.has(cell) ?
          contents.get(cell) : cell.getLayerContent(ct.walls);
        contents.set(cell, WallAreas.addAngledParts(
            cell, content, angledCell, angledContent));
      });
      if (!contents.has(angledCell)) contents.set(angledCell, angledContent);
    });
    this.cells_.forEach(cell => {
      const content = contents.has(cell) ?
        contents.get(cell) : cell.getLayerContent(ct.walls);
      contents.set(cell, this.changeContent_(cell, content));
    });
    contents.forEach((content, cell) => {
      // When making a room, everything inside it is highlighted even if it's
      // already the same.
      const {added, removed} = this.getChange_(cell);
      if (this.mode_ == 'hollow' && (added == 'all' || removed == 'all')) {
        return;
      }
      if (sameContent(content, cell.getLayerContent(ct.walls))) {
        contents.delete(cell);
      }
    });
    return contents;
  }

  findChangedAngledCells_() {
    const cells = new Set();
    this.cells_.forEach(cell => {
      [cell, ...WallAreas.getCellsAround(cell)].forEach(other => {
        if (WallAreas.isAngled(other.getLayerContent(ct.walls))) {
          cells.add(other);
        }
      });
    });
    return [...cells].filter(angledCell => {
      const content = angledCell.getLayerContent(ct.walls);
      if (!sameContent(this.changeContent_(angledCell, content), content)) {
        return true;
      }
      return WallAreas.getCellsAround(angledCell).some(cell => {
        const {removed} = this.getChange_(cell);
        // Only dividers can include parts of angled walls.
        if (!removed || cell.role == 'primary') return false;
        return removed == 'all' || WallAreas.isAngledPartCut(
            cell, removed, angledCell, content[ck.connections]);
      });
    });
  }

  calculateMode_() {
    return this.hollow_ ? 'hollow' : super.calculateMode_();
  }
}
