// The few elements that are above the map when it's rendered to a canvas, such
// as widgets and the text box. They move along with the map; see
// MapViewport.applyPosition.
//
// They're always inside an element which has the location and the size of the
// cell that they belong to. It only exists while it's needed.
class MapOverlay {
  constructor(mapElement) {
    this.root_ =
        createAndAppendDivWithClass(mapElement, 'tile-map map-overlay');
    // Cell -> element, and the other way around.
    this.elements_ = new Map();
    this.cells_ = new WeakMap();
    // Cells that are currently marked as recently changed.
    this.changedCells_ = new Set();
  }

  getElement(cell) {
    this.removeUnused_();
    if (!this.elements_.has(cell)) {
      const element = createAndAppendDivWithClass(
          this.root_, `grid-cell ${cell.role}-cell`);
      element.style.left = cell.offsetLeft + 'px';
      element.style.top = cell.offsetTop + 'px';
      this.elements_.set(cell, element);
      this.cells_.set(element, cell);
    }
    return this.elements_.get(cell);
  }

  removeUnused_() {
    this.elements_.forEach((element, cell) => {
      if (element.firstChild || this.changedCells_.has(cell)) return;
      element.remove();
      this.elements_.delete(cell);
    });
  }

  // Returns the cell that an element belongs to, if any. Widgets can be larger
  // than their cell, or outside of it.
  findCell(element) {
    while (element && element.parentElement != this.root_) {
      element = element.parentElement;
    }
    return this.cells_.get(element) || null;
  }

  // Temporarily marks cells as changed.
  showChanged(cells) {
    // Nothing else can be seen before the marks disappear. This matters when
    // all of a large map changes at once.
    const {left, top, right, bottom} = state.mapViewport.getVisibleArea();
    const visibleCells = cells.filter(cell =>
      cell.offsetLeft < right && cell.offsetLeft + cell.width > left &&
          cell.offsetTop < bottom && cell.offsetTop + cell.height > top);
    // Otherwise each call to getElement would remove the previous ones.
    visibleCells.forEach(cell => { this.changedCells_.add(cell); });
    const elements = visibleCells.map(cell => this.getElement(cell));
    elements.forEach(element => { element.classList.add('recently-changed'); });
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        // They now start fading out.
        elements.forEach(element => {
          element.classList.remove('recently-changed');
        });
        setTimeout(() => {
          visibleCells.forEach(cell => { this.changedCells_.delete(cell); });
          this.removeUnused_();
        }, 2000);
      });
    });
  }
}
