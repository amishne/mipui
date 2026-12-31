class AngledWallGesture extends ShapeGesture {
  constructor(layer, kind, variation) {
    super(layer, kind, variation, 4);
    this.wallRemovingGesture_ = new WallGesture(1, false);
    this.wallRemovingGesture_.toWall = false;
    this.highlightedCells_ = new Set();
    // Cells that had other shapes before adding angled walls to them.
    this.combinedCells_ = new Set();
  }

  startHover(cell) {
    this.combinedCells_.clear();
    super.startHover(cell);
    if (!cell || !this.isShape_(cell)) return;
    // There are already other walls in this cell. Only remove them if there's
    // nothing to add.
    this.hideHighlight_();
    this.mode_ = 'adding';
    this.populateCellMasks_(cell);
    if (this.calcFinalContents_().size == 0) {
      this.mode_ = 'removing';
      this.populateCellMasks_(cell);
    }
    this.showHighlight_();
  }

  // Whether the walls in a cell are ellipses, lines, or other shapes that
  // aren't angled walls.
  isShape_(cell) {
    const content = cell.getLayerContent(this.layer_);
    return WallAreas.isPartial(content) && !WallAreas.isAngled(content);
  }

  apply_() {
    this.calcFinalContents_().forEach((content, cell) => {
      cell.setLayerContent(this.layer_, content, true);
    });
  }

  showHighlight_() {
    this.calcFinalContents_().forEach((content, cell) => {
      this.highlightedCells_.add(cell);
      cell.showHighlight(this.layer_, content);
    });
  }

  hideHighlight_() {
    this.highlightedCells_.forEach(cell => {
      cell.hideHighlight(this.layer_);
    });
    this.highlightedCells_.clear();
  }

  calcFinalContents_() {
    const contents = new Map();
    const combinedCells = [];
    this.calcNewContent_().forEach((newContent, cell) => {
      if (cell.role != 'primary' || !this.isShape_(cell)) {
        contents.set(cell, this.calcFinalContent_(cell, newContent));
      } else if (this.mode_ == 'adding') {
        this.combinedCells_.add(cell);
        combinedCells.push(cell);
      } else if (!newContent) {
        contents.set(cell, null);
      }
    });
    // Cells that already have other shapes keep them, so the angled wall has to
    // become a regular shape as well. It's slightly larger than its cell, so
    // this includes the cells around it.
    combinedCells.forEach(cell => {
      const connections = this.cellMasks_.get(cell);
      const angledContent = {[ck.connections]: connections};
      const finalContent = this.calcFinalContent_(cell, angledContent);
      if (finalContent !== angledContent) {
        contents.set(cell, finalContent);
        return;
      }
      [cell, ...WallAreas.getCellsAround(cell)].forEach(other => {
        const content = contents.has(other) ?
          contents.get(other) : other.getLayerContent(this.layer_);
        const newContent =
            WallAreas.addAngledParts(other, content, cell, angledContent);
        if (!sameContent(newContent, content)) contents.set(other, newContent);
      });
    });
    return contents;
  }

  populateCellMasks_(cell) {
    this.cellMasks_ = new Map();
    if (!cell) return;
    switch (cell.role) {
      case 'primary':
        // Create mask reflecting existing walls.
        this.populateCellMask_(cell, this.mode_ == 'adding' ? 0 : null);
        break;
      case 'vertical':
        // Can't apply to dividers adjuscent to square walls.
        if (this.isAnySquare_(
            [cell.getNeighbor('right'), cell.getNeighbor('left')])) {
          break;
        }
        this.populateCellMask_(cell, this.mode_ == 'adding' ? 0 : null);
        // Connect the top and bottom corners.
        this.populateCellMask_(cell.getNeighbor('top', true), 4);
        this.populateCellMask_(cell.getNeighbor('bottom', true), 1);
        // Connect the left and right primaries.
        this.populateCellMask_(cell.getNeighbor('left'), 2);
        this.populateCellMask_(cell.getNeighbor('right'), 8);
        break;
      case 'horizontal':
        // Can't apply to dividers adjuscent to square walls.
        if (this.isAnySquare_(
            [cell.getNeighbor('top'), cell.getNeighbor('bottom')])) {
          break;
        }
        this.populateCellMask_(cell, this.mode_ == 'adding' ? 5 : null);
        // Connect the left and right corners.
        this.populateCellMask_(cell.getNeighbor('left', true), 2);
        this.populateCellMask_(cell.getNeighbor('right', true), 8);
        // Connect the top and bottom primaries.
        this.populateCellMask_(cell.getNeighbor('top'), 4);
        this.populateCellMask_(cell.getNeighbor('bottom'), 1);
        break;
      case 'corner':
        this.populateCellMask_(cell, this.mode_ == 'adding' ? 0 : null);
        // Connect primaries
        this.connectIfWallOrWillBecomeWall_(cell.getNeighbor('top-right'), 64);
        this.connectIfWallOrWillBecomeWall_(
            cell.getNeighbor('bottom-right'), 128);
        this.connectIfWallOrWillBecomeWall_(
            cell.getNeighbor('bottom-left'), 16);
        this.connectIfWallOrWillBecomeWall_(cell.getNeighbor('top-left'), 32);
        break;
    }
  }

  isWall_(cell) {
    return cell.isVariation(this.layer_, this.kind_, ct.walls.smooth.angled) ||
        cell.isVariation(this.layer_, this.kind_, ct.walls.smooth.square);
  }

  connectIfWallOrWillBecomeWall_(cell, mask) {
    if (!cell) return;
    if (this.isWall_(cell) || this.cellMasks_.has(cell) ||
        this.combinedCells_.has(cell)) {
      this.populateCellMask_(cell, mask);
    }
  }

  populateCellMaskIfWall_() {
    if (this.isNeighborWall_(cell)) {
      this.populateCellMask_(neighbor, mask);
    }
  }

  isNeighborWall_(cell, dir) {
    if (!cell) return false;
    let divider = null;
    switch (cell.role) {
      case 'primary':
      case 'corner':
        divider = true;
        break;
      case 'horizontal':
        divider = dir == 'right' || dir == 'left';
        break;
      case 'vertical':
        divider = dir == 'top' || dir == 'bootom';
        break;
    }
    const neighbor = cell.getNeighbor(dir, divider);
    if (!neighbor) return false;
    return this.isWall_(neighbor) || this.cellMasks_.get(neighbor) != null;
  }

  populateCellMask_(cell, mask) {
    if (!cell) return;
    // Update mask to reflect existing square walls before proceeding to set it.
    if (this.isNeighborWall_(cell, 'top')) mask |= 1;
    if (this.isNeighborWall_(cell, 'right')) mask |= 2;
    if (this.isNeighborWall_(cell, 'bottom')) mask |= 4;
    if (this.isNeighborWall_(cell, 'left')) mask |= 8;
    if (this.isNeighborWall_(cell, 'top-right')) mask |= 16;
    if (this.isNeighborWall_(cell, 'bottom-right')) mask |= 32;
    if (this.isNeighborWall_(cell, 'bottom-left')) mask |= 64;
    if (this.isNeighborWall_(cell, 'top-left')) mask |= 128;
    return super.populateCellMask_(cell, mask);
  }

  isAnySquare_(cells) {
    return cells.some(cell => cell != null &&
          cell.isVariation(
              this.layer_, ct.walls.smooth, ct.walls.smooth.square));
  }

  calcFinalContent_(cell, content) {
    if (!cell || !content) return null;
    const connections = content[ck.connections];
    const connectionlessContent = {
      [ck.kind]: ct.walls.smooth.id,
      [ck.variation]: ct.walls.smooth.square.id,
    };
    switch (cell.role) {
      case 'primary':
        if (connections == 0 && this.mode_ == 'removing') return null;
        if (connections == 255) return connectionlessContent;
        return content;
      case 'corner':
      case 'horizontal':
      case 'vertical':
        return this.mode_ == 'adding' ? connectionlessContent : null;
    }
  }
}
