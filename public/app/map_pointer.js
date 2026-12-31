// Finds which cell the mouse is on when rendering to a canvas, since cells then
// don't have elements that could have received mouse events by themselves.
class MapPointer {
  constructor(mapElement) {
    this.mapElement_ = mapElement;
    this.cell_ = null;
    // Where the mouse was last seen, if it's still on the map.
    this.lastEvent_ = null;
    this.refreshRequested_ = false;

    // Browsers send mouseover also when it's the elements that move, for
    // example when a widget that was under the mouse is removed.
    ['mouseover', 'mousemove'].forEach(type => {
      mapElement.addEventListener(type, e => { this.update_(e); });
    });
    mapElement.addEventListener('mouseleave', e => {
      this.lastEvent_ = null;
      this.setCell_(null, e.buttons);
    });
    mapElement.addEventListener('mousedown', e => {
      this.update_(e);
      if (this.cell_) this.cell_.onMouseDown(e);
    });
    mapElement.addEventListener('mouseup', e => {
      this.update_(e);
      if (this.cell_) this.cell_.onMouseUp(e);
    });
    // After tapping, browsers behave as if there's a mouse in that position.
    // It shouldn't affect anything once the map moves.
    document.addEventListener('touchstart', () => {
      this.lastEvent_ = null;
    }, {capture: true, passive: true});
  }

  // Should be called when the map is about to have entirely different cells.
  resetCells() {
    this.cell_ = null;
    this.refresh();
  }

  // Should be called when the map moves, since that can change which cell the
  // mouse is on.
  refresh() {
    if (this.refreshRequested_) return;
    this.refreshRequested_ = true;
    requestAnimationFrame(() => {
      this.refreshRequested_ = false;
      if (!this.lastEvent_) return;
      const {clientX, clientY, buttons} = this.lastEvent_;
      const target = document.elementFromPoint(clientX, clientY);
      if (!this.mapElement_.contains(target)) {
        this.setCell_(null, buttons);
        return;
      }
      this.update_({clientX, clientY, buttons, target});
    });
  }

  update_({clientX, clientY, buttons, target}) {
    this.lastEvent_ = {clientX, clientY, buttons};
    let cell = state.mapOverlay.findCell(target);
    if (!cell) {
      const {left, top, width} = this.mapElement_.getBoundingClientRect();
      const scale = width / state.theMap.mapWidth;
      cell = state.theMap.getCellAt(
          (clientX - left) / scale, (clientY - top) / scale);
    }
    this.setCell_(cell, buttons);
  }

  setCell_(cell, buttons) {
    if (cell == this.cell_) return;
    const previousCell = this.cell_;
    this.cell_ = cell;
    // The original event has to reach whatever else listens to it.
    const event = {buttons, stopPropagation: () => {}};
    if (previousCell) previousCell.onMouseLeave(event);
    if (cell) cell.onMouseEnter(event);
  }
}
