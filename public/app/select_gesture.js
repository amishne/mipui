class SelectGesture extends Gesture {
  constructor() {
    super();
    this.selectedCells_ = new Set();
    this.selectedTiles_ = new Set();
    this.hoveredCell_ = null;
    this.anchorCell_ = null;
  }

  startHover(cell) {
    this.hoveredCell_ = cell;
  }

  startGesture() {
    this.clearSelection();
    if (this.anchorCell_) {
      // Clicking anywhere when there's an active selection just cancels it.
      this.anchorCell_ = null;
    } else {
      this.anchorCell_ = this.hoveredCell_;
    }
  }

  onUnselect() {
    super.onUnselect();
    this.clearSelection();
    this.anchorCell_ = null;
  }

  stopHover() {}

  stopGesture() {}

  copy() {
    if (!this.anchorCell_) return;
    this.copyWithoutClearingSelection_();
    this.clearSelection();
    this.anchorCell_ = null;
  }

  copyWithoutClearingSelection_() {
    const cellMapping = [];
    this.selectedCells_.forEach(cell => {
      const layerContents = new Map();
      ct.children.forEach(layer => {
        layerContents.set(
            layer,
            cell.getLayerContent(layer));
      });
      cellMapping.push({
        location: this.locationForCopy_(this.anchorCell_, cell),
        key: cell.key,
        role: cell.role,
        layerContents,
      });
    });
    state.clipboard = {
      anchor: {
        role: this.anchorCell_.role,
        location: {
          row: this.anchorCell_.row,
          column: this.anchorCell_.column,
        },
      },
      cells: cellMapping,
    };
  }

  cut() {
    if (!this.anchorCell_) return;
    this.copyWithoutClearingSelection_();
    this.deleteSelection();
  }

  deleteSelection() {
    if (!this.anchorCell_) return;
    this.selectedCells_.forEach(cell => {
      ct.children.forEach(layer => {
        const affectedCells = [cell];
        const content = cell.getLayerContent(layer);
        if (content && (content[ck.endCell] || content[ck.startCell])) {
          // This cell is part of a multi-cell object; remove all of it.
          affectedCells.push(...this.getAllCellsOfObject_(
              layer, content[ck.startCell] || cell.key));
        }
        affectedCells.forEach(
            affectedCell => affectedCell.setLayerContent(layer, null, true));
      });
    });
    state.opCenter.recordOperationComplete();
    this.clearSelection();
    this.anchorCell_ = null;
  }

  // Returns the start cell and all the cells pointing to it. This goes over the
  // entire map, rather than the square between the start and end cells, because
  // separators are made of divider cells.
  getAllCellsOfObject_(layer, startCellKey) {
    return Array.from(state.theMap.cells.values()).filter(cell => {
      if (cell.key == startCellKey) return true;
      const content = cell.getLayerContent(layer);
      return !!content && content[ck.startCell] == startCellKey;
    });
  }

  locationForCopy_(anchorCell, cell) {
    return {
      row: cell.row - anchorCell.row,
      column: cell.column - anchorCell.column,
    };
  }

  invert() {
    const newCells = [];
    this.anchorCell_ = null;
    for (const cell of state.theMap.cells.values()) {
      if (!this.selectedCells_.has(cell)) {
        if (!this.anchorCell_) this.anchorCell_ = cell;
        newCells.push(cell);
      }
    }
    this.clearSelection();
    newCells.map(cell => this.addSelectedCell_(cell));
  }

  clearSelection() {
    this.selectedCells_.forEach(cell => {
      if (state.canvasRenderer) {
        state.canvasRenderer.setSelected(cell, false);
      } else {
        cell.gridElement.classList.remove('selected-cell');
      }
    });
    this.selectedTiles_.forEach(tile => {
      tile.unlock_('selection');
    });
    this.selectedCells_ = new Set();
  }

  addSelectedCell_(cell) {
    if (!cell) return;
    this.selectedCells_.add(cell);
    if (state.canvasRenderer) {
      state.canvasRenderer.setSelected(cell, true);
      return;
    }
    this.selectedTiles_.add(cell.tile);
    cell.tile.lock_('selection');
    cell.tile.invalidate();
    cell.gridElement.classList.add('selected-cell');
  }

  cropMapToThisSelection() {
    let minColumn = null;
    let maxColumn = null;
    let minRow = null;
    let maxRow = null;
    this.selectedCells_.forEach(cell => {
      minColumn =
          minColumn == null ? cell.column : Math.min(minColumn, cell.column);
      maxColumn =
          maxColumn == null ? cell.column : Math.max(maxColumn, cell.column);
      minRow = minRow == null ? cell.row : Math.min(minRow, cell.row);
      maxRow = maxRow == null ? cell.row : Math.max(maxRow, cell.row);
    });
    minColumn = Math.floor(minColumn - 0.5) + 1;
    minRow = Math.floor(minRow - 0.5) + 1;
    maxColumn = Math.ceil(maxColumn + 0.5);
    maxRow = Math.ceil(maxRow + 0.5);
    resizeGridBy(
        minColumn - state.getProperty(pk.firstColumn),
        maxColumn - state.getProperty(pk.lastColumn),
        minRow - state.getProperty(pk.firstRow),
        maxRow - state.getProperty(pk.lastRow));
  }
}
