class CellMap {
  constructor() {
    this.cells = new Map();

    // Used during construction.
    this.cellHeight = null;
    this.cellWidth = null;
    this.dividerHeight = null;
    this.dividerWidth = null;
    this.currX = null;
    this.currY = null;
    this.minColumn = null;
    this.minRow = null;
    this.maxColumn = null;
    this.maxRow = null;

    // For later use.
    this.mapWidth = null;
    this.mapHeight = null;
  }

  static dividerCellKey(previousRow, previousColumn, nextRow, nextColumn) {
    return `${previousRow},${previousColumn}:${nextRow},${nextColumn}`;
  }

  static primaryCellKey(row, column) {
    return `${row},${column}`;
  }

  static cellKey(row, column) {
    if (row == Math.floor(row) && column == Math.floor(column)) {
      return this.primaryCellKey(row, column);
    }
    return this.dividerCellKey(
        Math.floor(row), Math.floor(column), Math.ceil(row), Math.ceil(column));
  }

  getCell(row, column) {
    return this.cells.get(CellMap.cellKey(row, column));
  }

  resetToDefault() {
    this.cells.forEach(cell => {
      cell.resetToDefault();
    });
  }

  updateAllCells() {
    this.cells.forEach(cell => {
      cell.numNeighboringWalls_ = 0;
    });
    this.cells.forEach(cell => {
      cell.updateAllViewsToCurrentContent();
    });
  }

  create(mapElement, minX, minY, maxX, maxY) {
    this.clearMap_();
    this.minColumn = minX - 0.5;
    this.minRow = minY - 0.5;
    this.maxColumn = maxX - 0.5;
    this.maxRow = maxY - 0.5;
    this.currX = 0;
    this.currY = 0;
    this.measureCells_(mapElement);
    for (let i = minY; i < maxY; i++) {
      this.createDividerRow_(minX, maxX, i - 1, i);
      this.currX = 0;
      this.currY += this.dividerHeight;
      this.createCellRow_(minX, maxX, i);
      this.currX = 0;
      this.currY += this.cellHeight;
    }
    this.createDividerRow_(minX, maxX, maxY - 1, maxY);
    this.currY += this.dividerHeight;
    this.setMapSize_(mapElement, this.currX + 1, this.currY + 1);
  }

  setMapSize_(container, width, height) {
    this.cells.forEach(cell => {
      cell.offsetRight = (width - 1) - (cell.offsetLeft + cell.width);
      cell.offsetBottom = (height - 1) - (cell.offsetTop + cell.height);
    });
    container.style.width = width + 'px';
    container.style.height = height + 'px';
    this.mapWidth = width;
    this.mapHeight = height;
  }

  clearMap_() {
    this.cells = new Map();
    state.canvasRenderer.resetCells();
    const mapElement = document.getElementById('theMap');
    mapElement.innerHTML = '';
    state.mapOverlay = new MapOverlay(mapElement);
    state.mapPointer.resetCells();
  }

  // Finds the sizes of cells according to the CSS.
  measureCells_(mapElement) {
    const parent = createAndAppendDivWithClass(mapElement, 'map-content');
    const primary =
        createAndAppendDivWithClass(parent, 'grid-cell primary-cell');
    const corner = createAndAppendDivWithClass(parent, 'grid-cell corner-cell');
    this.cellWidth = primary.offsetWidth;
    this.cellHeight = primary.offsetHeight;
    this.dividerWidth = corner.offsetWidth;
    this.dividerHeight = corner.offsetHeight;
    mapElement.removeChild(parent);
  }

  // Returns the cell in a position of the map, which is in pixels of the map
  // regardless of the zoom level, or null if there isn't any.
  getCellAt(x, y) {
    // Returns the row or the column. Dividers are at the halves.
    const find = (position, dividerSize, cellSize, min) => {
      // There's a margin of a single pixel around the cells.
      const offset = position - 1;
      const size = dividerSize + cellSize;
      const index = Math.floor(offset / size);
      return min + index + (offset - index * size < dividerSize ? 0 : 0.5);
    };
    return this.getCell(
        find(y, this.dividerHeight, this.cellHeight, this.minRow),
        find(x, this.dividerWidth, this.cellWidth, this.minColumn)) || null;
  }

  createDividerRow_(minX, maxX, previousRow, nextRow) {
    for (let i = minX; i < maxX; i++) {
      this.createCornerCell_(previousRow, i - 1, nextRow, i);
      this.currX += this.dividerWidth;
      this.createHorizontalCell_(previousRow, nextRow, i);
      this.currX += this.cellWidth;
    }
    this.createCornerCell_(previousRow, maxX - 1, nextRow, maxX);
    this.currX += this.dividerWidth;
  }

  createCellRow_(minX, maxX, row) {
    for (let i = minX; i < maxX; i++) {
      this.createVerticalCell_(row, i - 1, i);
      this.currX += this.dividerWidth;
      this.createPrimaryCell_(row, i);
      this.currX += this.cellWidth;
    }
    this.createVerticalCell_(row, maxX - 1, maxX);
    this.currX += this.dividerWidth;
  }

  createCornerCell_(previousRow, previousColumn, nextRow, nextColumn) {
    const row = previousRow + 0.5;
    const column = previousColumn + 0.5;
    const key = CellMap.dividerCellKey(
        previousRow, previousColumn, nextRow, nextColumn);
    const cell = this.createCell_('corner', key, row, column);
    this.setCornerCellNeighborKeys_(
        cell, previousRow, previousColumn, nextRow, nextColumn);
    cell.height = this.dividerHeight;
    cell.width = this.dividerWidth;
    cell.row = row;
    cell.column = column;
  }

  createHorizontalCell_(previousRow, nextRow, column) {
    const row = previousRow + 0.5;
    const key = CellMap.dividerCellKey(previousRow, column, nextRow, column);
    const cell = this.createCell_('horizontal', key, row, column);
    this.setHorizontalCellNeighborKeys_(cell, previousRow, nextRow, column);
    cell.height = this.dividerHeight;
    cell.width = this.cellWidth;
    cell.row = row;
    cell.column = column;
  }

  createVerticalCell_(row, previousColumn, nextColumn) {
    const column = previousColumn + 0.5;
    const key = CellMap.dividerCellKey(row, previousColumn, row, nextColumn);
    const cell = this.createCell_('vertical', key, row, column);
    this.setVerticalCellNeighborKeys_(cell, row, previousColumn, nextColumn);
    cell.height = this.cellHeight;
    cell.width = this.dividerWidth;
    cell.row = row;
    cell.column = column;
  }

  createPrimaryCell_(row, column) {
    const key = CellMap.primaryCellKey(row, column);
    const cell = this.createCell_('primary', key, row, column);
    this.setPrimaryCellNeighborKeys_(cell, row, column);
    cell.height = this.cellHeight;
    cell.width = this.cellWidth;
    cell.row = row;
    cell.column = column;
  }

  createCell_(role, key, row, column) {
    const cell = new Cell(key, role);
    cell.offsetLeft = this.currX;
    cell.offsetTop = this.currY;
    cell.maxNumNeighboringWalls = this.calcNumNeighboringCells_(row, column);
    this.cells.set(key, cell);
    return cell;
  }

  calcNumNeighboringCells_(row, column) {
    let result = 0;
    for (let neighborRow = row - 2; neighborRow <= row + 2;
      neighborRow += 0.5) {
      for (let neighborColumn = column - 2; neighborColumn <= column + 2;
        neighborColumn += 0.5) {
        if (neighborRow >= this.minRow && neighborRow <= this.maxRow &&
            neighborColumn >= this.minColumn &&
            neighborColumn <= this.maxColumn) {
          // That neighbor is a real cell.
          const distance =
              Math.sqrt(
                  Math.pow(neighborRow - row, 2) +
                  Math.pow(neighborColumn - column, 2));
          if (distance < 0.001) continue;
          if (distance <= 0.5) result += 1000;    // Max 4*1000  = 4000
          else if (distance <= 1) result += 100;  // Max 8*100   =  800   < 1000
          else if (distance <= 1.5) result += 1;  // Max 12*1    =   12    < 100
          else if (distance <= 2) result += 0.01; // Max 16*0.01 =    0.16 < 1
        }
      }
    }
    return result;
  }

  setPrimaryCellNeighborKeys_(cell, row, column) {
    cell.addNeighborKey('top',
        CellMap.dividerCellKey(row - 1, column, row, column), [
          CellMap.primaryCellKey(row - 1, column),
        ]);
    cell.addNeighborKey('right',
        CellMap.dividerCellKey(row, column, row, column + 1), [
          CellMap.primaryCellKey(row, column + 1),
        ]);
    cell.addNeighborKey('bottom',
        CellMap.dividerCellKey(row, column, row + 1, column), [
          CellMap.primaryCellKey(row + 1, column),
        ]);
    cell.addNeighborKey('left',
        CellMap.dividerCellKey(row, column - 1, row, column), [
          CellMap.primaryCellKey(row, column - 1),
        ]);
    cell.addNeighborKey('top-right',
        CellMap.dividerCellKey(row - 1, column, row, column + 1), [
          CellMap.primaryCellKey(row - 1, column),
          CellMap.primaryCellKey(row, column + 1),
          CellMap.primaryCellKey(row - 1, column + 1),
          CellMap.dividerCellKey(row - 1, column, row - 1, column + 1),
          CellMap.dividerCellKey(row - 1, column + 1, row, column + 1),
        ]);
    cell.addNeighborKey('bottom-right',
        CellMap.dividerCellKey(row, column, row + 1, column + 1), [
          CellMap.primaryCellKey(row + 1, column),
          CellMap.primaryCellKey(row, column + 1),
          CellMap.primaryCellKey(row + 1, column + 1),
          CellMap.dividerCellKey(row, column + 1, row + 1, column + 1),
          CellMap.dividerCellKey(row + 1, column, row + 1, column + 1),
        ]);
    cell.addNeighborKey('bottom-left',
        CellMap.dividerCellKey(row, column - 1, row + 1, column), [
          CellMap.primaryCellKey(row + 1, column),
          CellMap.primaryCellKey(row, column - 1),
          CellMap.primaryCellKey(row + 1, column - 1),
          CellMap.dividerCellKey(row, column - 1, row + 1, column - 1),
          CellMap.dividerCellKey(row + 1, column - 1, row + 1, column),
        ]);
    cell.addNeighborKey('top-left',
        CellMap.dividerCellKey(row - 1, column - 1, row, column), [
          CellMap.primaryCellKey(row - 1, column),
          CellMap.primaryCellKey(row, column - 1),
          CellMap.primaryCellKey(row - 1, column - 1),
          CellMap.dividerCellKey(row - 1, column - 1, row - 1, column),
          CellMap.dividerCellKey(row - 1, column - 1, row, column - 1),
        ]);
    cell.addNeighborKey('all-similar', null, [
      CellMap.primaryCellKey(row - 1, column - 1),
      CellMap.primaryCellKey(row - 1, column),
      CellMap.primaryCellKey(row - 1, column + 1),
      CellMap.primaryCellKey(row, column - 1),
      CellMap.primaryCellKey(row, column + 1),
      CellMap.primaryCellKey(row + 1, column - 1),
      CellMap.primaryCellKey(row + 1, column),
      CellMap.primaryCellKey(row + 1, column + 1),
    ]);
  }

  setHorizontalCellNeighborKeys_(cell, fromRow, toRow, column) {
    cell.addNeighborKey('right',
        CellMap.dividerCellKey(fromRow, column, toRow, column + 1), [
          CellMap.dividerCellKey(fromRow, column, toRow - 1, column + 1),
          CellMap.dividerCellKey(fromRow, column + 1, toRow, column + 1),
          CellMap.dividerCellKey(fromRow + 1, column, toRow, column + 1),
        ]);
    cell.addNeighborKey('left',
        CellMap.dividerCellKey(fromRow, column - 1, toRow, column), [
          CellMap.dividerCellKey(fromRow, column - 1, toRow - 1, column),
          CellMap.dividerCellKey(fromRow, column - 1, toRow, column - 1),
          CellMap.dividerCellKey(fromRow + 1, column - 1, toRow, column),
        ]);
    cell.addNeighborKey('top', null, [
      CellMap.primaryCellKey(fromRow, column),
    ]);
    cell.addNeighborKey('bottom', null, [
      CellMap.primaryCellKey(toRow, column),
    ]);
    cell.addNeighborKey('right-same', null, [
      CellMap.dividerCellKey(fromRow, column + 1, toRow, column + 1),
    ]);
    cell.addNeighborKey('left-same', null, [
      CellMap.dividerCellKey(fromRow, column - 1, toRow, column - 1),
    ]);
    cell.addNeighborKey('all-similar', null, [
      CellMap.dividerCellKey(fromRow, column + 1, toRow, column + 1),
      CellMap.dividerCellKey(fromRow, column - 1, toRow, column - 1),
    ]);
  }

  setVerticalCellNeighborKeys_(cell, row, fromColumn, toColumn) {
    cell.addNeighborKey('top',
        CellMap.dividerCellKey(row - 1, fromColumn, row, toColumn), [
          CellMap.dividerCellKey(row - 1, fromColumn, row, toColumn - 1),
          CellMap.dividerCellKey(row - 1, fromColumn, row - 1, toColumn),
          CellMap.dividerCellKey(row - 1, fromColumn + 1, row, toColumn),
        ]);
    cell.addNeighborKey('bottom',
        CellMap.dividerCellKey(row, fromColumn, row + 1, toColumn), [
          CellMap.dividerCellKey(row, fromColumn, row + 1, toColumn - 1),
          CellMap.dividerCellKey(row + 1, fromColumn, row + 1, toColumn),
          CellMap.dividerCellKey(row, fromColumn + 1, row + 1, toColumn),
        ]);
    cell.addNeighborKey('right', null, [
      CellMap.primaryCellKey(row, toColumn),
    ]);
    cell.addNeighborKey('left', null, [
      CellMap.primaryCellKey(row, fromColumn),
    ]);
    cell.addNeighborKey('top-same', null, [
      CellMap.dividerCellKey(row - 1, fromColumn, row - 1, toColumn),
    ]);
    cell.addNeighborKey('bottom-same', null, [
      CellMap.dividerCellKey(row + 1, fromColumn, row + 1, toColumn),
    ]);
    cell.addNeighborKey('all-similar', null, [
      CellMap.dividerCellKey(row - 1, fromColumn, row - 1, toColumn),
      CellMap.dividerCellKey(row + 1, fromColumn, row + 1, toColumn),
    ]);
  }

  setCornerCellNeighborKeys_(
      cell, previousRow, previousColumn, nextRow, nextColumn) {
    cell.addNeighborKey('top',
        CellMap.dividerCellKey(
            previousRow, previousColumn, previousRow, nextColumn), []);
    cell.addNeighborKey('right',
        CellMap.dividerCellKey(
            previousRow, nextColumn, nextRow, nextColumn), []);
    cell.addNeighborKey('bottom',
        CellMap.dividerCellKey(
            nextRow, previousColumn, nextRow, nextColumn), []);
    cell.addNeighborKey('left',
        CellMap.dividerCellKey(
            previousRow, previousColumn, nextRow, previousColumn), []);
    cell.addNeighborKey('top-right', null, [
      CellMap.primaryCellKey(previousRow, nextColumn),
    ]);
    cell.addNeighborKey('bottom-right', null, [
      CellMap.primaryCellKey(nextRow, nextColumn),
    ]);
    cell.addNeighborKey('bottom-left', null, [
      CellMap.primaryCellKey(nextRow, previousColumn),
    ]);
    cell.addNeighborKey('top-left', null, [
      CellMap.primaryCellKey(previousRow, previousColumn),
    ]);
  }
}
