// Some things are drawn outside of their cell, especially shadows. This is more
// than the distance they can reach, in pixels of the map. See also
// CanvasCellPainter.getReach.
const VIEW_MARGIN = 50;

// How long to draw in each frame, in milliseconds. This leaves some time for
// everything else, so that movement remains smooth.
const MAX_DRAW_DURATION = 12;

// Renders the map to a canvas instead of to DOM elements.
//
// Used unless "canvas=no" is in the URL. When it's used, cells don't have any
// elements. The canvas is behind #theMap, which only has what the canvas
// doesn't draw, such as widgets; see MapOverlay.
//
// The canvas always has the size of the viewport, no matter how large the map
// is. It never moves; instead, what's drawn in it is updated whenever anything
// changes, including the position and the zoom level.
class CanvasRenderer {
  constructor(mapContainer) {
    this.container_ = mapContainer;
    this.canvas_ = document.createElement('canvas');
    this.canvas_.className = 'map-canvas';
    mapContainer.parentElement.insertBefore(this.canvas_, mapContainer);
    const mapElement = document.getElementById('theMap');
    mapElement.classList.add('canvas-rendering');
    mapContainer.classList.add('canvas-rendering-container');
    mapContainer.parentElement.classList.add('canvas-rendering-app');

    // What's on the screen, and what's going to replace it once complete, if
    // anything. The spare one is to not create them again each time.
    this.picture_ = new CanvasPicture();
    this.nextPicture_ = null;
    this.sparePicture_ = new CanvasPicture();
    // For the part of the picture that's currently being drawn.
    this.buffer_ = document.createElement('canvas');
    // A guess of how long it takes, according to the last time.
    this.durationPerPixel_ = 0;
    this.isWaitingForImages_ = false;
    this.isLoadingTheme_ = false;
    // For layers that have shadows, which apply to the entire layer at once.
    this.layerCanvases_ =
        [document.createElement('canvas'), document.createElement('canvas')];

    this.redrawRequested_ = false;
    this.images_ = new CanvasImages(key => {
      this.forEachPicture_(picture => { picture.stopWaiting(key); });
      this.requestRedraw();
    });
    this.styles_ = new CanvasStyles(mapContainer.parentElement);
    this.painter_ = new CanvasCellPainter(this.styles_, this.images_);
    this.resetCells();

    // Whether it's an editor affects what's visible.
    new MutationObserver(() => { this.updateIsEditor_(); })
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
    this.redrawAll();
  }

  // Sets what's shown in a cell. This isn't always its actual content, since
  // tools also show what's about to change.
  setContent(cell, layer, content) {
    const index = this.getIndex_(cell.row, cell.column);
    // Separators look different when they're over a wall.
    const separator =
        layer == ct.walls ? this.views_.get(ct.separators)[index] : null;
    this.invalidateView_(separator);
    this.invalidateView_(this.views_.get(layer)[index]);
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
    this.invalidateView_(this.views_.get(layer)[index]);
    this.invalidateView_(separator);
  }

  // Sets whether a tool is about to change what's shown in a cell: 'adding',
  // 'removing' or 'editing'. They accumulate until the next setContent, for
  // example when moving from the middle of a text to its delete button.
  setAction(cell, layer, action) {
    const view = this.views_.get(layer)[this.getIndex_(cell.row, cell.column)];
    if (!view) return;
    this.invalidateView_(view);
    if (!view.actions.includes(action)) view.actions.push(action);
    view.className = null;
    this.invalidateView_(view);
  }

  hasView(cell, layer) {
    return !!this.views_.get(layer)[this.getIndex_(cell.row, cell.column)];
  }

  // Whether there's a wall in a cell that only fills a part of it.
  isClippedWall(row, column) {
    const view = this.views_.get(ct.walls)[this.getIndex_(row, column)];
    // Beyond the edges of the map, the index is of another cell.
    return !!view && view.cell.row == row && view.cell.column == column &&
        !!(view.content[ck.clipInclude] || view.content[ck.clipExclude]);
  }

  setSelected(cell, isSelected) {
    if (isSelected) this.selectedCells_.add(cell);
    else this.selectedCells_.delete(cell);
    this.invalidateArea_(cell, cell);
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

  // Redraws where a view is, if there is one.
  invalidateView_(view) {
    if (!view) return;
    this.invalidateArea_(view.cell, this.getEndCell_(view),
        this.painter_.getReach(view, this.isEditor_(), VIEW_MARGIN));
  }

  getEndCell_({cell, content}) {
    return state.theMap.cells.get(content[ck.endCell]) || cell;
  }

  // Redraws what's around cells, from the given one to another that isn't above
  // it or to its left. The margin is in pixels of the map.
  invalidateArea_(startCell, endCell, margin = VIEW_MARGIN) {
    const {offsetLeft, offsetTop} = startCell;
    const right = endCell.offsetLeft + endCell.width;
    const bottom = endCell.offsetTop + endCell.height;
    this.forEachPicture_(picture => {
      const {scale} = picture;
      picture.invalidate({
        x: picture.left + (offsetLeft - margin) * scale,
        y: picture.top + (offsetTop - margin) * scale,
        width: (right - offsetLeft + 2 * margin) * scale,
        height: (bottom - offsetTop + 2 * margin) * scale,
      });
    });
    this.requestRedraw();
  }

  redrawAll() {
    this.forEachPicture_(picture => { picture.invalidateAll(); });
    this.requestRedraw();
  }

  forEachPicture_(callback) {
    callback(this.picture_);
    if (this.nextPicture_) callback(this.nextPicture_);
  }

  // Other classes of the map don't affect the canvas.
  updateIsEditor_() {
    if (this.wasEditor_ == this.isEditor_()) return;
    this.wasEditor_ = this.isEditor_();
    this.redrawAll();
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

  // Should be called when the CSS is about to change. Nothing is drawn until
  // reloadTheme is called, since meanwhile it would have used the CSS of the
  // default theme. The previous picture stays, unless it's of another map.
  startLoadingTheme() {
    this.isLoadingTheme_ = true;
    this.requestRedraw();
  }

  // Forgets what's on the screen, for when it's better to show a gray area than
  // to keep showing it until there's a new picture.
  discardPicture() {
    this.picture_.scale = 0;
    this.nextPicture_ = null;
    this.redrawAll();
  }

  // Should be called whenever the CSS changes.
  reloadTheme() {
    this.isLoadingTheme_ = false;
    this.styles_.reset();
    this.images_.clear();
    this.redrawAll();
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
    while (this.redrawRequested_ || this.isLoadingTheme_ ||
        this.images_.hasPending()) {
      await this.images_.whenLoaded();
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
  }

  // Updates the visible canvas. Usually this only moves the previous picture,
  // and draws what has changed. When everything has to be drawn, such as after
  // zooming, that can take longer than a frame. So it's done in the background,
  // and until it's complete the previous picture is shown in the new size.
  // Whatever isn't drawn yet is gray; see showPicture_.
  redraw_() {
    const view = this.getView_();
    if (!view) return;
    if (this.isLoadingTheme_) {
      this.showPicture_(this.picture_, view);
      return;
    }
    if (!this.nextPicture_) {
      if (this.picture_.canMoveTo(view)) {
        this.picture_.moveTo(view);
      } else {
        this.nextPicture_ = this.sparePicture_;
        this.nextPicture_.reset(view);
      }
    }
    const isBlank = this.picture_.scale == 0;
    if (this.nextPicture_) {
      // This always continues with the same view that it started with, even if
      // the current one has changed. Otherwise it would never be complete while
      // the user keeps zooming.
      const hasEnded =
          this.updatePicture_(
              this.nextPicture_, isBlank ? Infinity : MAX_DRAW_DURATION);
      if (hasEnded) {
        this.sparePicture_ = this.picture_;
        this.picture_ = this.nextPicture_;
        this.nextPicture_ = null;
        // Finishes what has happened in the meantime. If the zoom level isn't
        // the same then it starts again in the next frame.
        if (this.picture_.canMoveTo(view)) {
          this.picture_.moveTo(view);
          this.updatePicture_(this.picture_, MAX_DRAW_DURATION);
        }
      }
    } else {
      this.updatePicture_(this.picture_, MAX_DRAW_DURATION);
    }
    this.showPicture_(this.picture_, view);
    const isComplete = !this.nextPicture_ && this.picture_.isComplete();
    if (!this.isWaitingForImages_ &&
        (!isComplete || !this.picture_.matches(view))) {
      this.requestRedraw();
    }
  }

  // Makes each pixel of the canvas exactly one pixel of the screen. The size of
  // the container isn't always a whole number of those, and in mobile mode the
  // entire app is also scaled.
  resizeCanvas_({width, height}) {
    const {devicePixelRatio} = window;
    const scale = devicePixelRatio / state.mapViewport.getPixelRatio();
    const {style} = this.canvas_;
    style.width = `${width / devicePixelRatio}px`;
    style.height = `${height / devicePixelRatio}px`;
    style.transform = Math.abs(scale - 1) < 0.001 ? '' : `scale(${scale})`;
  }

  // Returns what should be on the screen, in pixels of the canvas.
  getView_() {
    const {mapViewport} = state;
    if (!mapViewport || !state.theMap.mapWidth) return null;
    const pixelRatio = mapViewport.getPixelRatio();
    const rect = this.container_.getBoundingClientRect();
    const width = Math.round(rect.width * window.devicePixelRatio);
    const height = Math.round(rect.height * window.devicePixelRatio);
    if (width == 0 || height == 0) return null;
    const {left, top} = mapViewport.getMapPosition();
    return {
      left: Math.round(left * pixelRatio),
      top: Math.round(top * pixelRatio),
      scale: state.navigation.scale * pixelRatio,
      width,
      height,
    };
  }

  // Draws what's missing in a picture. If that seems to take longer than the
  // given number of milliseconds, does only some of it and returns false.
  updatePicture_(picture, maxDuration = Infinity) {
    const start = performance.now();
    this.isWaitingForImages_ = false;
    // Up to two frames are better than first having to show a blurry picture,
    // or gray areas.
    if (picture.getInvalidArea() * this.durationPerPixel_ < 2 * maxDuration) {
      maxDuration = Infinity;
    }
    const notReady = [];
    let area = 0;
    while (!picture.isComplete() && performance.now() - start < maxDuration) {
      const rect = picture.takeInvalid();
      area += rect.width * rect.height;
      if (!this.drawRect_(picture, rect)) notReady.push(rect);
    }
    if (area > 100000) {
      this.durationPerPixel_ = (performance.now() - start) / area;
    }
    // Drawing without them would have flickered. They're requested again when
    // more images are loaded.
    notReady.forEach(rect => { picture.invalidate(rect); });
    this.isWaitingForImages_ = notReady.length > 0;
    return picture.isComplete();
  }

  // Draws a part of a picture. Returns false if it's better to do that later.
  drawRect_(picture, rect) {
    const {x, y, width, height} = rect;
    prepareCanvas(this.buffer_, width, height);
    const isReady = this.drawMap_(this.buffer_.getContext('2d'),
        picture.left - x, picture.top - y, picture.scale, true);
    if (!isReady) return false;
    this.images_.missingAreas.forEach(({key, area}) => {
      // Images can be rotated and have shadows, which are outside of the area.
      const margin = Math.max(area.width, area.height) / 4 + 10;
      picture.addWaiting({
        key,
        x: picture.left + (area.x - margin) * picture.scale,
        y: picture.top + (area.y - margin) * picture.scale,
        width: (area.width + 2 * margin) * picture.scale,
        height: (area.height + 2 * margin) * picture.scale,
      });
    });
    const context = picture.canvas.getContext('2d');
    context.clearRect(x, y, width, height);
    context.drawImage(this.buffer_, x, y);
    return true;
  }

  showPicture_(picture, view) {
    const {left, top, scale, width, height} = view;
    prepareCanvas(this.canvas_, width, height);
    this.resizeCanvas_(view);
    const context = this.canvas_.getContext('2d');
    if (!picture.matches(view) || !picture.isComplete()) {
      // Some of what's visible might not be in the picture yet. A part of the
      // map that only has a floor would have looked as if it's really empty.
      context.fillStyle = this.styles_.getLoadingColor();
      context.fillRect(left, top,
          state.theMap.mapWidth * scale, state.theMap.mapHeight * scale);
    }
    // There's no picture yet.
    if (picture.scale == 0) return;
    const ratio = scale / picture.scale;
    context.drawImage(picture.canvas,
        left - picture.left * ratio, top - picture.top * ratio,
        picture.width * ratio, picture.height * ratio);
  }

  // Returns a new canvas with a picture of the map, once everything in it is
  // loaded. Options:
  //   scale: the number of canvas pixels in each pixel of the map.
  //   crop: how much to remove from each of the sides, in pixels of the map.
  //   isExport: whether the picture is going to be saved. Browsers don't allow
  //     that if it includes images from other sites, so those are left out.
  //   hasSelection: whether to include what's selected by the user, if any.
  //   isEditor: whether to include what's hidden from users who can't edit the
  //     map. By default it's the same as on the screen.
  async renderPicture({
    scale = 1, crop = 0, isExport = false, hasSelection = false,
    isEditor = this.isEditor_(),
  } = {}) {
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
          prepareCanvas(part, width, height);
          this.images_.skipUnsavable = isExport;
          this.drawMap_(part.getContext('2d'),
              -crop * scale - left, -crop * scale - top, scale,
              hasSelection, isEditor);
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
  drawMap_(context, left, top, scale, hasSelection,
      isEditor = this.isEditor_()) {
    this.images_.resetMissing();
    const {mapWidth, mapHeight} = state.theMap;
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
    this.getVisibleViews_(context, layer, isEditor).forEach(view => {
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
    prepareCanvas(current, width, height);
    const layerContext = current.getContext('2d');
    layerContext.save();
    layerContext.setTransform(
        new DOMMatrix().translate(margin, margin).multiply(transform));
    draw(layerContext);
    layerContext.restore();
    shadows.forEach(({color, x, y, blur}) => {
      prepareCanvas(next, width, height);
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
  getVisibleViews_(context, layer, isEditor) {
    const {
      minRow, maxRow, minColumn, maxColumn, cellWidth, cellHeight,
      dividerWidth, dividerHeight,
    } = state.theMap;
    const {left, top, right, bottom} = this.getVisibleArea_(context);
    const margin = VIEW_MARGIN;
    const isInside = ({offsetLeft, offsetTop, width, height}, reach) =>
      offsetLeft - reach < right && offsetLeft + width + reach > left &&
          offsetTop - reach < bottom && offsetTop + height + reach > top;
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
    const result = Array.from(largeViews, index => views[index])
        .filter(view => {
          const {offsetLeft, offsetTop} = view.cell;
          const endCell = this.getEndCell_(view);
          return offsetLeft - margin < right && offsetTop - margin < bottom &&
              endCell.offsetLeft + endCell.width + margin > left &&
              endCell.offsetTop + endCell.height + margin > top;
        });
    for (let row = firstRow; row <= lastRow; row += 0.5) {
      const rowStart = this.getIndex_(row, firstColumn);
      const rowEnd = rowStart + 2 * (lastColumn - firstColumn);
      for (let index = rowStart; index <= rowEnd; index++) {
        const view = views[index];
        // First the quick check, since most cells are usually inside.
        if (view && !largeViews.has(index) && (isInside(view.cell, 0) ||
            isInside(view.cell,
                this.painter_.getReach(view, isEditor, margin)))) {
          result.push(view);
        }
      }
    }
    return result;
  }
}
