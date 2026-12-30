// Renders the map to a canvas instead of to DOM elements.
//
// Enabled by adding "canvas=yes" to the URL. Cells then don't have any elements.
// The canvas is behind #theMap, which only has what the canvas doesn't draw,
// such as widgets; see MapOverlay.
//
// The canvas always has the size of the viewport, no matter how large the map
// is. It never moves; instead, the visible part of the map is drawn again
// whenever anything changes, including the position and the zoom level.
class CanvasRenderer {
  constructor(mapContainer) {
    this.canvas_ = document.createElement('canvas');
    this.canvas_.className = 'map-canvas';
    mapContainer.parentElement.insertBefore(this.canvas_, mapContainer);
    const mapElement = document.getElementById('theMap');
    mapElement.classList.add('canvas-rendering');
    mapContainer.classList.add('canvas-rendering-container');

    // What's drawn next, and only copied to the visible canvas when complete.
    this.buffer_ = document.createElement('canvas');
    // For layers that have shadows, which apply to the entire layer at once.
    this.layerCanvases_ =
        [document.createElement('canvas'), document.createElement('canvas')];

    this.redrawRequested_ = false;
    this.images_ = new CanvasImages(() => { this.requestRedraw(); });
    this.styles_ = new CanvasStyles(mapContainer.parentElement);
    this.painter_ = new CanvasCellPainter(this.styles_, this.images_);
    this.resetCells();

    // Whether it's an editor affects what's visible.
    new MutationObserver(() => { this.requestRedraw(); })
        .observe(mapElement, {attributes: true, attributeFilter: ['class']});
  }

  // -------------------------------------------------------------------------
  // What to draw
  // -------------------------------------------------------------------------

  // Should be called when the map is about to have entirely different cells.
  resetCells() {
    // Layer -> array with what each cell shows in that layer, if anything. It's
    // in the same order as cells are created, from left to right and then from
    // top to bottom. This makes it fast to find those that are visible.
    this.views_ = new Map(ct.children.map(layer => [layer, []]));
    // Layer -> indices of what's larger than a single cell. These need to be
    // checked separately, since they can be visible even if the cell isn't.
    this.largeViews_ = new Map(ct.children.map(layer => [layer, new Set()]));
    this.selectedCells_ = new Set();
    this.requestRedraw();
  }

  // Sets what's shown in a cell. This isn't always its actual content, since
  // tools also show what's about to change.
  setContent(cell, layer, content) {
    const index = this.getIndex_(cell.row, cell.column);
    // Whatever has a start cell is a part of what's shown in that cell.
    if (content && !content[ck.startCell]) {
      this.views_.get(layer)[index] = {cell, layer, content, actions: []};
    } else {
      delete this.views_.get(layer)[index];
    }
    if (content && content[ck.endCell]) {
      this.largeViews_.get(layer).add(index);
    } else {
      this.largeViews_.get(layer).delete(index);
    }
    this.requestRedraw();
  }

  // Sets whether a tool is about to change what's shown in a cell: 'adding',
  // 'removing' or 'editing'. They accumulate until the next setContent, for
  // example when moving from the middle of a text to its delete button.
  setAction(cell, layer, action) {
    const view = this.views_.get(layer)[this.getIndex_(cell.row, cell.column)];
    if (!view) return;
    if (!view.actions.includes(action)) view.actions.push(action);
    view.className = null;
    this.requestRedraw();
  }

  hasView(cell, layer) {
    return !!this.views_.get(layer)[this.getIndex_(cell.row, cell.column)];
  }

  setSelected(cell, isSelected) {
    if (isSelected) this.selectedCells_.add(cell);
    else this.selectedCells_.delete(cell);
    this.requestRedraw();
  }

  // See Cell.getContentSize.
  getContentSize(cell, layer, initialContent) {
    return this.painter_.getSize(
        this.getViewOrCreate_(cell, layer, initialContent), this.isEditor_());
  }

  // See Cell.getTextGeometry.
  getTextGeometry(cell, layer, initialContent) {
    const view = this.getViewOrCreate_(cell, layer, initialContent);
    if (!view) return null;
    const {clientWidth, clientHeight} =
        this.painter_.getSize(view, this.isEditor_());
    const {fontSize, height} =
        this.painter_.getTextLayout(view, this.isEditor_());
    return {
      fontSize: `${fontSize}px`,
      textHeight: height,
      width: clientWidth,
      height: clientHeight,
    };
  }

  getViewOrCreate_(cell, layer, content) {
    return this.views_.get(layer)[this.getIndex_(cell.row, cell.column)] ||
        content && {cell, layer, content, actions: []};
  }

  isEditor_() {
    return document.getElementById('theMap').classList.contains('editor-view');
  }

  getIndex_(row, column) {
    const {minRow, minColumn, maxColumn} = state.theMap;
    // Dividers are also cells, which are at the halves.
    const cellsInRow = 2 * (maxColumn - minColumn) + 1;
    return 2 * (row - minRow) * cellsInRow + 2 * (column - minColumn);
  }

  // Should be called whenever the CSS changes.
  reloadTheme() {
    this.styles_.reset();
    this.images_.clear();
    this.requestRedraw();
  }

  // -------------------------------------------------------------------------
  // When to draw
  // -------------------------------------------------------------------------

  // Redraws the visible part of the map before the next frame is shown. It's
  // fine to call this many times.
  requestRedraw() {
    if (this.redrawRequested_) return;
    this.redrawRequested_ = true;
    requestAnimationFrame(() => {
      this.redrawRequested_ = false;
      this.redraw_();
    });
  }

  // Resolves once everything that was requested is on the screen.
  async whenReady() {
    while (this.redrawRequested_ || this.images_.hasPending()) {
      await this.images_.whenLoaded();
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
  }

  redraw_() {
    const canvas = this.canvas_;
    const {mapViewport} = state;
    if (!mapViewport || !state.theMap.mapWidth) return;
    const pixelRatio = mapViewport.getPixelRatio();
    const width = Math.round(canvas.offsetWidth * pixelRatio);
    const height = Math.round(canvas.offsetHeight * pixelRatio);
    if (width == 0 || height == 0) return;
    const {left, top} = mapViewport.getMapPosition();
    const buffer = this.buffer_.getContext('2d');
    this.prepareCanvas_(this.buffer_, width, height);
    const isComplete = this.drawMap_(
        buffer, Math.round(left * pixelRatio), Math.round(top * pixelRatio),
        state.navigation.scale * pixelRatio, true);
    // Avoids flickering. There will be another redraw in a moment.
    if (!isComplete) return;
    this.prepareCanvas_(canvas, width, height);
    canvas.getContext('2d').drawImage(this.buffer_, 0, 0);
  }

  // Makes a canvas empty, and with the given size.
  prepareCanvas_(canvas, width, height) {
    if (canvas.width != width || canvas.height != height) {
      // This also clears it.
      canvas.width = width;
      canvas.height = height;
    } else {
      canvas.getContext('2d').clearRect(0, 0, width, height);
    }
  }

  // Returns a new canvas with a picture of the map, once everything in it is
  // loaded. Options:
  //   scale: the number of canvas pixels in each pixel of the map.
  //   crop: how much to remove from each of the sides, in pixels of the map.
  //   isExport: whether the picture is going to be saved. Browsers don't allow
  //     that if it includes images from other sites, so those are left out.
  //   hasSelection: whether to include what's selected by the user, if any.
  async renderPicture(
      {scale = 1, crop = 0, isExport = false, hasSelection = false} = {}) {
    const {mapWidth, mapHeight} = state.theMap;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor((mapWidth - 2 * crop) * scale));
    canvas.height = Math.max(1, Math.floor((mapHeight - 2 * crop) * scale));
    const context = canvas.getContext('2d');
    // Drawn in parts, since the shadows need several more canvases of the same
    // size. That's too much memory for large pictures.
    const partSize = 1024;
    const part = document.createElement('canvas');
    for (let top = 0; top < canvas.height; top += partSize) {
      for (let left = 0; left < canvas.width; left += partSize) {
        const width = Math.min(partSize, canvas.width - left);
        const height = Math.min(partSize, canvas.height - top);
        do {
          await this.images_.whenLoaded();
          this.prepareCanvas_(part, width, height);
          this.images_.skipUnsavable = isExport;
          this.drawMap_(part.getContext('2d'),
              -crop * scale - left, -crop * scale - top, scale,
              hasSelection);
          this.images_.skipUnsavable = false;
        } while (this.images_.isMissingImages);
        context.drawImage(part, left, top);
      }
      // Lets the page react to the user in the middle of large pictures.
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    return canvas;
  }

  // -------------------------------------------------------------------------
  // Drawing
  // -------------------------------------------------------------------------

  // Draws the map to any canvas, such that its top-left corner is at the given
  // position. Returns false if it's better to try again soon, when more images
  // are loaded.
  drawMap_(context, left, top, scale, hasSelection) {
    this.images_.resetMissing();
    const {mapWidth, mapHeight} = state.theMap;
    const isEditor = this.isEditor_();
    context.save();
    context.translate(left, top);
    context.scale(scale, scale);
    // Before clipping, which would make its edges too transparent when they're
    // between pixels.
    this.drawFloor_(context);
    // Nothing is ever visible outside of the map.
    context.beginPath();
    context.rect(0, 0, mapWidth, mapHeight);
    context.clip();
    // There's a margin of a single pixel around the cells.
    context.translate(1, 1);
    // From the bottom to the top. It isn't the order in which they're defined.
    [
      ct.floors, ct.walls, ct.elevation, ct.shapes, ct.images, ct.separators,
      ct.text, ct.gmoverlay, ct.mask,
    ].forEach(layer => { this.drawLayer_(context, layer, isEditor); });
    if (hasSelection) this.drawSelection_(context);
    context.restore();
    return !this.images_.isMissingRequiredImages;
  }

  drawFloor_(context) {
    const {mapWidth, mapHeight} = state.theMap;
    const {color, image, size, position} = this.styles_.getFloor();
    context.fillStyle = color;
    context.fillRect(0, 0, mapWidth, mapHeight);
    const picture = this.images_.getCssImage(image, mapWidth, mapHeight);
    if (!picture) return;
    const pattern = context.createPattern(picture.image, 'repeat');
    pattern.setTransform(new DOMMatrix([
      size[0] / picture.width, 0, 0, size[1] / picture.height, ...position,
    ]));
    context.save();
    // Same as "image-rendering: pixelated".
    context.imageSmoothingEnabled = false;
    context.fillStyle = pattern;
    context.fillRect(0, 0, mapWidth, mapHeight);
    context.restore();
  }

  drawLayer_(context, layer, isEditor) {
    const layerStyle = this.styles_.getLayer(layer, isEditor);
    if (!layerStyle.isVisible) return;
    const items = [];
    this.getVisibleViews_(context, layer).forEach(view => {
      this.painter_.addItems(view, isEditor, items);
    });
    if (items.length == 0) return;
    // Sorting keeps the order of those with the same index.
    items.sort((item1, item2) => item1.zIndex - item2.zIndex);

    context.save();
    if (layerStyle.clipInset > -Infinity) {
      const {mapWidth, mapHeight} = state.theMap;
      const inset = layerStyle.clipInset;
      context.beginPath();
      context.rect(inset, inset,
          mapWidth - 1 - 2 * inset, mapHeight - 1 - 2 * inset);
      context.clip();
    }
    if (layerStyle.shadows.length == 0) {
      items.forEach(item => { item.draw(context); });
    } else {
      this.drawWithShadows_(context, layerStyle.shadows, layerContext => {
        items.forEach(item => { item.draw(layerContext); });
      });
    }
    context.restore();
  }

  drawSelection_(context) {
    if (this.selectedCells_.size == 0) return;
    const {left, top, right, bottom} = this.getVisibleArea_(context);
    this.selectedCells_.forEach(cell => {
      const {offsetLeft, offsetTop, width, height} = cell;
      if (offsetLeft < right && offsetLeft + width > left &&
          offsetTop < bottom && offsetTop + height > top) {
        this.painter_.drawSelectedCell(context, cell);
      }
    });
  }

  // Draws to a separate canvas, and then adds the shadows of the result.
  drawWithShadows_(context, shadows, draw) {
    const transform = context.getTransform();
    const scale = transform.a;
    // What's right outside of the canvas can have a shadow inside of it.
    const margin = Math.ceil(scale * shadows.reduce((sum, {x, y, blur}) =>
      sum + Math.max(Math.abs(x), Math.abs(y)) + 2 * blur, 0)) + 1;
    const width = context.canvas.width + 2 * margin;
    const height = context.canvas.height + 2 * margin;
    let [current, next] = this.layerCanvases_;
    this.prepareCanvas_(current, width, height);
    const layerContext = current.getContext('2d');
    layerContext.save();
    layerContext.setTransform(
        new DOMMatrix().translate(margin, margin).multiply(transform));
    draw(layerContext);
    layerContext.restore();
    shadows.forEach(({color, x, y, blur}) => {
      this.prepareCanvas_(next, width, height);
      const nextContext = next.getContext('2d');
      nextContext.save();
      nextContext.shadowColor = color;
      // None of these are affected by the transform.
      nextContext.shadowOffsetX = x * scale;
      nextContext.shadowOffsetY = y * scale;
      nextContext.shadowBlur = 2 * blur * scale;
      nextContext.drawImage(current, 0, 0);
      nextContext.restore();
      [current, next] = [next, current];
    });
    context.save();
    context.resetTransform();
    context.drawImage(current, -margin, -margin);
    context.restore();
  }

  // Returns the part of the map that fits in the canvas.
  getVisibleArea_(context) {
    const inverse = context.getTransform().inverse();
    const {x: left, y: top} = inverse.transformPoint(new DOMPoint(0, 0));
    const {x: right, y: bottom} = inverse.transformPoint(
        new DOMPoint(context.canvas.width, context.canvas.height));
    return {left, top, right, bottom};
  }

  // Returns what's in the part of the map that fits in the canvas.
  getVisibleViews_(context, layer) {
    const {
      minRow, maxRow, minColumn, maxColumn, cellWidth, cellHeight,
      dividerWidth, dividerHeight,
    } = state.theMap;
    const {left, top, right, bottom} = this.getVisibleArea_(context);
    // Some things are drawn outside of their cell, especially shadows.
    const margin = 50;
    const getFirst = (position, size, min) => Math.max(
        min, min + Math.floor((position - margin) / size));
    const getLast = (position, size, min, max) => Math.min(
        max, min + Math.ceil((position + margin) / size));
    const firstRow = getFirst(top, cellHeight + dividerHeight, minRow);
    const lastRow = getLast(bottom, cellHeight + dividerHeight, minRow, maxRow);
    const firstColumn = getFirst(left, cellWidth + dividerWidth, minColumn);
    const lastColumn =
        getLast(right, cellWidth + dividerWidth, minColumn, maxColumn);

    const views = this.views_.get(layer);
    const largeViews = this.largeViews_.get(layer);
    const result = Array.from(largeViews, index => views[index]);
    for (let row = firstRow; row <= lastRow; row += 0.5) {
      const rowStart = this.getIndex_(row, firstColumn);
      const rowEnd = rowStart + 2 * (lastColumn - firstColumn);
      for (let index = rowStart; index <= rowEnd; index++) {
        const view = views[index];
        if (view && !largeViews.has(index)) result.push(view);
      }
    }
    return result;
  }
}
