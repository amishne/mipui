// There's an issue where mouseenter during panning (which can happen when the
// mouse is being moved quickly) registers as a mouseevent with buttons == 1,
// which is a left click - incorrect! So this global state is here to ensure
// no clicks correctly register in this case.
let panning = false;

class Cell {
  constructor(key, role) {
    this.key = key;
    this.role = role;
    this.offsetLeft = null;
    this.offsetTop = null;
    this.width = null;
    this.height = null;
    this.offsetRight = null;
    this.offsetBottom = null;
    this.row = null;
    this.column = null;

    // Counts neighboring walls for cover effect.
    this.numNeighboringWalls_ = 0;
    this.maxNumNeighboringWalls = 0;

    // Initialization.
    this.neighborKeys_ = new Map();
  }

  getLayerContent(layer) {
    return state.getLayerContent(this.key, layer);
  }

  setLayerContent(layer, content, recordChange) {
    const oldContent = this.getLayerContent(layer);
    state.setLayerContent(this.key, layer, content);
    const newContent = this.getLayerContent(layer);
    if (!sameContent(oldContent, newContent)) {
      if (recordChange) {
        state.opCenter
            .recordCellChange(this.key, layer.id, oldContent, newContent);
      }
      this.updateView_(layer, oldContent, newContent);
    }
  }

  hasLayerContent(layer) {
    return !!this.getLayerContent(layer);
  }

  isKind(layer, kind) {
    const content = this.getLayerContent(layer);
    return content ? content[ck.kind] === kind.id : false;
  }

  isVariation(layer, kind, variation) {
    const content = this.getLayerContent(layer);
    return this.contentIsVariation_(content, kind, variation);
  }

  contentIsVariation_(content, kind, variation) {
    if (!content) return false;
    if (content[ck.kind] !== kind.id) return false;
    if (content[ck.variation] !== variation.id) return false;
    return true;
  }

  hasHiddenContent() {
    return this.hasLayerContent(ct.gmoverlay) ||
        this.isVariation(
            ct.separators,
            ct.separators.door,
            ct.separators.door.hiddenSecret) ||
        this.isKind(ct.text, ct.text.gmNote) ||
        this.isKind(ct.mask, ct.mask.hidden);
  }

  getVal(layer, contentKey) {
    const content = this.getLayerContent(layer);
    return content ? content[contentKey] : null;
  }

  // Returns all the cells in a square between this cell and 'cell', in row
  // and then col order.
  getPrimaryCellsInSquareTo(cell) {
    if (!cell || !this.role == 'primary' || !cell.role == 'primary') return [];

    const startCellKey =
        CellMap.primaryCellKey(
            Math.min(this.row, cell.row), Math.min(this.column, cell.column));
    const endCellKey =
        CellMap.primaryCellKey(
            Math.max(this.row, cell.row), Math.max(this.column, cell.column));
    const startCell = state.theMap.cells.get(startCellKey);
    if (!startCell) return [];
    const endCell = state.theMap.cells.get(endCellKey);
    if (!endCell) return [];
    const width = 1 + endCell.column - startCell.column;
    const height = 1 + endCell.row - startCell.row;

    const result = [];
    let rowStart = startCell;
    for (let i = 0; i < height; i++) {
      let currCell = rowStart;
      for (let j = 0; j < width; j++) {
        result.push(currCell);
        currCell = currCell.getNeighbors('right').cells[0];
        if (!currCell) break;
      }
      rowStart = rowStart.getNeighbors('bottom').cells[0];
      if (!rowStart) break;
    }
    return result;
  }

  changeNumNeighboringWalls(diff) {
    const before = this.getNeighboringWallsStatus_();
    this.numNeighboringWalls_ += diff;
    const after = this.getNeighboringWallsStatus_();
    if (before != after && this.hasLayerContent(ct.walls)) {
      state.canvasRenderer.setContent(
          this, ct.walls, this.getLayerContent(ct.walls));
    }
  }

  // Returns how to hide the inside of the wall when using the cover effect:
  // 'inner', 'boundary', or null to not hide it.
  getWallCoverType() {
    return {'max': 'inner', 'max-boundary': 'boundary'}[
        this.getNeighboringWallsStatus_()] || null;
  }

  getNeighboringWallsStatus_() {
    if (Math.abs(
        this.numNeighboringWalls_ - this.maxNumNeighboringWalls) < 0.001) {
      return 'max';
    }
    if (this.numNeighboringWalls_ >= Math.floor(this.maxNumNeighboringWalls)) {
      return 'max-boundary';
    }
    return 'not-max';
  }

  // Updates what the canvas shows. When it's only a highlight, the content
  // isn't the actual one and shouldn't affect other cells.
  updateView_(layer, oldContent, newContent, isHighlight = false) {
    if (!isHighlight && layer == ct.walls) {
      const wasSolidWall =
          oldContent && oldContent[ck.variation] == ct.walls.smooth.square.id;
      const isSolidWall =
          newContent && newContent[ck.variation] == ct.walls.smooth.square.id;
      let diff = 0;
      if (wasSolidWall && !isSolidWall) {
        diff = -1;
      } else if (!wasSolidWall && isSolidWall) {
        diff = 1;
      }
      if (diff != 0) {
        for (let row = this.row - 2; row <= this.row + 2; row += 0.5) {
          for (let column = this.column - 2;
            column <= this.column + 2; column += 0.5) {
            const distance =
                Math.sqrt(
                    Math.pow(this.row - row, 2) +
                    Math.pow(this.column - column, 2));
            if (distance < 0.001 || distance > 2) continue;
            let factor = 0;
            if (distance <= 0.5) factor = 1000;
            else if (distance <= 1) factor = 100;
            else if (distance <= 1.5) factor = 1;
            else if (distance <= 2) factor = 0.01;
            const cell = state.theMap.getCell(row, column);
            if (!cell) continue;
            cell.changeNumNeighboringWalls(diff * factor);
          }
        }
      }
    }
    state.canvasRenderer.setContent(this, layer, newContent);
  }

  updateViewToCurrentContent_(layer, isHighlight) {
    const content = this.getLayerContent(layer);
    if (content) {
      // This method can be called during an update, just before applying
      // additional operations, and thus might include outdated elements. It's
      // fine unless those elements refer to nonexisting ones, so we verify that
      // first.
      const endCellKey = content[ck.endCell];
      const endCell = endCellKey ? state.theMap.cells.get(endCellKey) : this;
      const startCellKey = content[ck.startCell];
      const startCell =
          startCellKey ? state.theMap.cells.get(startCellKey) : this;
      if (!endCell || !startCell) {
        debug('Updating layer to nonexisting content');
        return;
      }
    }
    this.updateView_(layer, null, content, isHighlight);
  }

  updateAllViewsToCurrentContent() {
    ct.children.forEach(layer => {
      this.updateViewToCurrentContent_(layer, false);
    });
  }

  resetToDefault() {
    ct.children.forEach(layer => {
      this.setLayerContent(layer, null, true);
    });
    this.numNeighboringWalls_ = 0;
  }

  onMouseEnter(e) {
    const isContinuingGesture = !!state.gesture && !panning && e.buttons == 1;
    if (isContinuingGesture) {
      this.processMouseEnter_(e);
    } else {
      // If we're not mid-gesture, defer reaction until the next frame.
      this.mouseEnterRequest_ = requestAnimationFrame(() => {
        this.processMouseEnter_(e);
      });
    }
    e.stopPropagation();
  }

  processMouseEnter_(e) {
    state.cursorStatusBar.showMessage(`x: ${this.column} y: ${this.row}`);
    this.mouseEnterRequest_ = 0;
    if (!state.gesture) return;
    if (e.buttons == 0) {
      state.gesture.startHover(this);
    } else if (!panning && e.buttons == 1) {
      state.gesture.continueGesture(this);
    }
  }

  onMouseLeave(e) {
    if (this.mouseEnterRequest_ != 0) {
      // This means we haven't had time to process the enter event, so no need
      // to process the leave event.
      cancelAnimationFrame(this.mouseEnterRequest_);
      this.mouseEnterRequest_ = 0;
    } else {
      requestAnimationFrame(() => {
        if (!state.gesture) {
          state.cursorStatusBar.hideMessage();
          return;
        }
        if (e.buttons == 0) {
          state.gesture.stopHover();
          state.cursorStatusBar.hideMessage();
        }
      });
    }
    e.stopPropagation();
  }

  onMouseDown(e) {
    if (!state.gesture) return;
    if (e.buttons == 1) {
      state.gesture.startGesture();
    }
    if (e.buttons == 4) {
      panning = true;
    }
    e.preventDefault();
    e.stopPropagation();
  }

  onMouseUp(e) {
    panning = false;
    if (!state.gesture) return;
    if (e.button == 0) {
      state.gesture.stopGesture();
    }
    state.gesture.startHover(this);
    e.stopPropagation();
  }

  addNeighborKey(direction, dividerKey, cellKeys) {
    this.neighborKeys_.set(direction, {
      dividerKey,
      cellKeys,
    });
  }

  getNeighbors(direction) {
    const neighborKeysInDirection = this.neighborKeys_.get(direction);
    if (!neighborKeysInDirection) return null;
    return {
      dividerCell:
          state.theMap.cells.get(neighborKeysInDirection.dividerKey),
      cells: neighborKeysInDirection.cellKeys
          .map(cellKey => state.theMap.cells.get(cellKey))
          .filter(cell => !!cell),
    };
  }

  getNeighbor(direction, divider) {
    const neighbors = this.getNeighbors(direction);
    if (!neighbors) return null;
    if (divider) {
      return neighbors.dividerCell;
    }
    if (!neighbors.cells || neighbors.cells.length == 0) return null;
    return neighbors.cells[0];
  }

  getAllNeighbors() {
    const neighbors = [];
    for (const direction of this.neighborKeys_.keys()) {
      const neighborsOfDirection = this.getNeighbors(direction);
      neighbors.push({
        direction,
        dividerCell: neighborsOfDirection.dividerCell,
        cells: neighborsOfDirection.cells,
      });
    };
    return neighbors;
  }

  // Shows what a tool is about to do: change the content of a layer, or remove
  // it if there's no given content.
  showHighlight(layer, content) {
    const existingContent = this.getLayerContent(layer);
    const action = existingContent && content ? 'editing' :
      (existingContent ? 'removing' : 'adding');
    if (content) {
      this.updateView_(layer, existingContent, content, true);
    }
    state.canvasRenderer.setAction(this, layer, action);
  }

  hideHighlight(layer) {
    this.updateViewToCurrentContent_(layer, true);
  }
}
