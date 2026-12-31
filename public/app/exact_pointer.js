// Gestures are only told which cell is being hovered. This is for the ones that
// also need the exact position in that cell. While they are active, their
// onPointerMove is called whenever it changes.
class ExactPointer {
  static track() {
    if (this.position_) return;
    this.position_ = {x: null, y: null};
    const update = e => {
      const {clientX, clientY} = e.touches ? e.touches[0] || {} : e;
      if (clientX === undefined) return;
      this.position_ = {x: clientX, y: clientY};
      const notify = () => {
        if (state.gesture && state.gesture.onPointerMove) {
          state.gesture.onPointerMove();
        }
      };
      // On touch devices it's the map that moves, so wait until it does.
      if (isTouchDevice) requestAnimationFrame(notify);
      else notify();
    };
    ['mousemove', 'mousedown', 'touchmove'].forEach(type => {
      document.addEventListener(type, update, {capture: true, passive: true});
    });
  }

  // Returns the position in the page.
  static get_() {
    if (!isTouchDevice) return this.position_;
    // Touch devices always use what's in the middle of the screen.
    const {left, top, width, height} = mapContainer.getBoundingClientRect();
    return {x: left + width / 2, y: top + height / 2};
  }

  // Returns the position in pixels from the corner of a cell, or null if it
  // isn't in that cell.
  static getPositionIn(cell) {
    const {x, y} = this.get_();
    if (x === null) return null;
    const {left, top, width} =
        document.getElementById('theMap').getBoundingClientRect();
    const scale = width / state.theMap.mapWidth;
    // There's a margin of a single pixel around the cells.
    const cellX = (x - left) / scale - 1 - cell.offsetLeft;
    const cellY = (y - top) / scale - 1 - cell.offsetTop;
    const isInside = cellX >= -1 && cellY >= -1 &&
        cellX <= cell.width + 1 && cellY <= cell.height + 1;
    return isInside ? {x: cellX, y: cellY} : null;
  }
}
