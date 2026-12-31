// Fills everything that's connected to where the mouse is: either turns floors
// to walls, up to the walls around them, or removes walls.
//
// This works for areas and not for cells, since a cell can be only partially a
// wall. For example, when a line passes through it, there's a different area on
// each side of that line. See WallAreas. Areas are connected when they touch
// each other across the border between their cells, so it doesn't matter from
// which direction each cell is reached.
class NewPaintBucketGesture extends Gesture {
  constructor() {
    super();
    this.hoveredCell_ = null;
    this.mode_ = null;
    // Cell -> set of indices of the areas that should change.
    this.reachedAreas_ = new Map();
    // Areas whose neighbors weren't checked yet, as pairs of a cell and an
    // index.
    this.front_ = [];
    // Cell -> new content.
    this.cellsToSet_ = new Map();
    // Cell -> its areas. Only valid as long as the map doesn't change.
    this.areas_ = new Map();
    this.lastOp_ = null;
    this.timer_ = null;
    NewPaintBucketGesture.trackPointer_();
  }

  // Gestures only know the cell, but here the exact position matters.
  static trackPointer_() {
    if (this.pointer_) return;
    this.pointer_ = {x: null, y: null};
    const update = e => {
      const {clientX, clientY} = e.touches ? e.touches[0] || {} : e;
      if (clientX === undefined) return;
      this.pointer_ = {x: clientX, y: clientY};
      if (!(state.gesture instanceof NewPaintBucketGesture)) return;
      // When it's the map that moves, wait until it does.
      if (isTouchDevice) {
        requestAnimationFrame(() => {
          if (state.gesture instanceof NewPaintBucketGesture) {
            state.gesture.onPointerMove_();
          }
        });
      } else {
        state.gesture.onPointerMove_();
      }
    };
    ['mousemove', 'mousedown', 'touchmove'].forEach(type => {
      document.addEventListener(type, update, {capture: true, passive: true});
    });
  }

  // Returns the position in the page that's being hovered.
  static getPointer_() {
    if (!isTouchDevice) return this.pointer_;
    // Touch devices always use what's in the middle of the screen.
    const {left, top, width, height} = mapContainer.getBoundingClientRect();
    return {x: left + width / 2, y: top + height / 2};
  }

  startHover(cell) {
    super.startHover();
    if (!cell) return;
    this.hoveredCell_ = cell;
    this.update_();
  }

  // The mouse might have moved to another area of the same cell.
  onPointerMove_() {
    if (this.hoveredCell_ && this.getAreas_(this.hoveredCell_)) this.update_();
  }

  stopHover() {
    this.hoveredCell_ = null;
    // When moving to another cell that's about to change as well, everything
    // should remain highlighted.
    setTimeout(() => {
      if (!this.hoveredCell_) this.reset_();
    }, 1);
  }

  startGesture() {
    super.startGesture();
    if (!this.hoveredCell_) return;
    this.update_();
    this.stopTimer_();
    // There might be more than what's already highlighted.
    this.advance_(Infinity);
    const cellsToSet = new Map(this.cellsToSet_);
    this.reset_();
    cellsToSet.forEach((content, cell) => {
      cell.setLayerContent(ct.walls, content, true);
    });
    state.opCenter.recordOperationComplete(false);
  }

  onUnselect() {
    this.hoveredCell_ = null;
    this.reset_();
    super.onUnselect();
  }

  reset_() {
    this.stopTimer_();
    this.cellsToSet_.forEach((content, cell) => {
      cell.hideHighlight(ct.walls);
    });
    this.cellsToSet_.clear();
    this.reachedAreas_.clear();
    this.front_ = [];
    this.areas_.clear();
    this.mode_ = null;
    this.lastOp_ = null;
  }

  stopTimer_() {
    clearTimeout(this.timer_);
    this.timer_ = null;
  }

  // Starts over, unless this area is already one of those that should change.
  update_() {
    if (this.lastOp_ !== state.getLastOpNum()) this.reset_();
    const cell = this.hoveredCell_;
    const area = this.findHoveredArea_(cell);
    if (this.reachedAreas_.has(cell) &&
        this.reachedAreas_.get(cell).has(area)) {
      return;
    }
    this.reset_();
    this.lastOp_ = state.getLastOpNum();
    this.mode_ = this.isWallArea_(cell, area) ? 'toFloor' : 'toWall';
    this.reach_(cell, area);
    this.continue_();
  }

  findHoveredArea_(cell) {
    const areas = this.getAreas_(cell);
    if (!areas) return 0;
    const {x, y} = NewPaintBucketGesture.getPointer_();
    const {left, top, width} =
        document.getElementById('theMap').getBoundingClientRect();
    const scale = width / state.theMap.mapWidth;
    // There's a margin of a single pixel around the cells.
    const cellX = (x - left) / scale - 1 - cell.offsetLeft;
    const cellY = (y - top) / scale - 1 - cell.offsetTop;
    if (x === null || cellX < -1 || cellY < -1 || cellX > cell.width + 1 ||
        cellY > cell.height + 1) {
      const floor = areas.getLargestArea(false);
      return floor >= 0 ? floor : 0;
    }
    return areas.getAreaAt(cellX, cellY);
  }

  // Highlights as much as possible without blocking the app, and continues
  // later if there's more.
  continue_() {
    this.advance_(constants.paintBucketBatchSize);
    state.cursorStatusBar.showMessage(
        `Painting ${this.cellsToSet_.size} cells`);
    if (this.front_.length == 0) return;
    this.timer_ = setTimeout(() => { this.continue_(); }, 1);
  }

  // Adds up to a certain number of areas.
  advance_(maxAreas) {
    const changedCells = new Set(
        this.reachedAreas_.size == 1 ? this.reachedAreas_.keys() : []);
    for (let i = 0; i < maxAreas && this.front_.length > 0; i++) {
      if (this.reachedAreas_.size >= constants.paintBucketMaxSize) {
        this.front_ = [];
        break;
      }
      const [cell, area] = this.front_.shift();
      this.reachNeighbors_(cell, area, changedCells);
    }
    // What's around angled walls depends on their new content.
    changedCells.forEach(cell => {
      if (!WallAreas.isAngled(cell.getLayerContent(ct.walls))) return;
      WallAreas.getCellsAround(cell)
          .forEach(other => { changedCells.add(other); });
    });
    changedCells.forEach(cell => { this.updateContent_(cell); });
  }

  reachNeighbors_(cell, area, changedCells) {
    for (const [columnDiff, rowDiff]
        of [[-0.5, 0], [0.5, 0], [0, -0.5], [0, 0.5]]) {
      const neighbor =
          state.theMap.getCell(cell.row + rowDiff, cell.column + columnDiff);
      if (!neighbor) continue;
      const areas = this.getAreas_(cell);
      const neighborAreas = this.getAreas_(neighbor);
      const found = new Set();
      if (!areas && !neighborAreas) {
        found.add(0);
      } else {
        const side = areas ? areas.getSide(columnDiff, rowDiff) : null;
        const neighborSide =
            neighborAreas ? neighborAreas.getSide(-columnDiff, -rowDiff) : null;
        for (let i = 0; i < (side || neighborSide).length; i++) {
          if (side && side[i] != area) continue;
          found.add(neighborSide ? neighborSide[i] : 0);
        }
      }
      found.forEach(neighborArea => {
        if (this.isWallArea_(neighbor, neighborArea) !=
            (this.mode_ == 'toFloor')) {
          return;
        }
        if (this.reach_(neighbor, neighborArea)) changedCells.add(neighbor);
      });
    }
  }

  // Returns whether the area wasn't already reached.
  reach_(cell, area) {
    if (!this.reachedAreas_.has(cell)) this.reachedAreas_.set(cell, new Set());
    const areas = this.reachedAreas_.get(cell);
    if (areas.has(area)) return false;
    areas.add(area);
    this.front_.push([cell, area]);
    return true;
  }

  // Returns null for cells that only have a single area.
  getAreas_(cell) {
    if (!this.areas_.has(cell)) {
      const content = cell.getLayerContent(ct.walls);
      const isDivided = WallAreas.isPartial(content) ||
          (!content && WallAreas.hasAngledNeighbor(cell));
      this.areas_.set(cell, isDivided ? new WallAreas(cell, content) : null);
    }
    return this.areas_.get(cell);
  }

  isWallArea_(cell, area) {
    const areas = this.getAreas_(cell);
    return areas ? areas.areas[area].isWall : cell.hasLayerContent(ct.walls);
  }

  updateContent_(cell) {
    const content = this.calculateContent_(cell);
    if (sameContent(content, cell.getLayerContent(ct.walls))) {
      if (this.cellsToSet_.delete(cell)) cell.hideHighlight(ct.walls);
      return;
    }
    this.cellsToSet_.set(cell, content);
    cell.showHighlight(ct.walls, content);
  }

  calculateContent_(cell) {
    let content = this.calculateOwnContent_(cell);
    if (this.mode_ == 'toFloor' || cell.role == 'primary') return content;
    WallAreas.getCellsAround(cell).forEach(other => {
      const otherContent = other.getLayerContent(ct.walls);
      if (WallAreas.isAngled(otherContent) && this.reachedAreas_.has(other) &&
          !WallAreas.isAngled(this.calculateOwnContent_(other))) {
        content =
            WallAreas.addAngledParts(cell, content, other, otherContent);
      }
    });
    return content;
  }

  calculateOwnContent_(cell) {
    const areas = this.getAreas_(cell);
    const reachedAreas = this.reachedAreas_.get(cell);
    if (!reachedAreas) return cell.getLayerContent(ct.walls);
    if (this.mode_ == 'toFloor') {
      return areas && cell.hasLayerContent(ct.walls) ?
        areas.clear(reachedAreas) : null;
    }
    if (areas) {
      return areas.fill(reachedAreas, other => this.willBeWall_(other));
    }
    return {
      [ck.kind]: ct.walls.smooth.id,
      [ck.variation]: ct.walls.smooth.square.id,
    };
  }

  // Whether the entire cell is going to be a wall.
  willBeWall_(cell) {
    const areas = this.getAreas_(cell);
    if (!areas) {
      return cell.hasLayerContent(ct.walls) || this.reachedAreas_.has(cell);
    }
    const reachedAreas = this.reachedAreas_.get(cell);
    return areas.areas.every((area, index) =>
      area.isWall || (!!reachedAreas && reachedAreas.has(index)));
  }
}
