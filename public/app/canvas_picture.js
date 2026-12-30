// Used for moving what's in the canvas of any picture. There's only one of
// these since canvases use a lot of memory.
let spareCanvas = document.createElement('canvas');

// A picture of a part of the map, in some zoom level. It's kept between frames
// so that only what has changed is drawn again.
//
// Everything is in pixels of the canvas. The map's top-left corner is at (left,
// top), which are always whole numbers, so that moving the map only moves the
// picture and doesn't change it.
class CanvasPicture {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.left = 0;
    this.top = 0;
    this.scale = 0;
    // Rectangles that have to be drawn again, as {x, y, width, height}.
    this.invalid_ = [];
    // Where images that aren't loaded yet should be, as {key, x, y, width,
    // height}. The key is of the image.
    this.waiting_ = [];
  }

  get width() { return this.canvas.width; }
  get height() { return this.canvas.height; }

  isComplete() { return this.invalid_.length == 0; }

  matches({left, top, scale, width, height}) {
    return this.left == left && this.top == top && this.scale == scale &&
        this.width == width && this.height == height;
  }

  // Starts over with an empty picture of another part of the map. The view has
  // the same properties as this object.
  reset({left, top, scale, width, height}) {
    Object.assign(this, {left, top, scale});
    this.canvas.width = width;
    this.canvas.height = height;
    this.invalidateAll();
  }

  // Whether it's possible to get to another view by moving the picture, and
  // enough of it would remain for that to be useful.
  canMoveTo({left, top, scale, width, height}) {
    return this.scale == scale &&
        this.width == width && this.height == height &&
        Math.abs(left - this.left) < width / 2 &&
        Math.abs(top - this.top) < height / 2;
  }

  moveTo({left, top}) {
    const x = left - this.left;
    const y = top - this.top;
    if (x == 0 && y == 0) return;
    this.left = left;
    this.top = top;
    const {width, height} = this;
    // Copying a canvas to itself is slow in some browsers.
    const previous = this.canvas;
    this.canvas = spareCanvas;
    spareCanvas = previous;
    prepareCanvas(this.canvas, width, height);
    this.canvas.getContext('2d').drawImage(previous, x, y);

    const move = rect =>
      Object.assign({}, rect, {x: rect.x + x, y: rect.y + y});
    const invalid = this.invalid_.map(move);
    const waiting = this.waiting_.map(move);
    this.invalid_ = [];
    this.waiting_ = [];
    invalid.forEach(rect => { this.invalidate(rect); });
    waiting.forEach(rect => { this.addWaiting(rect); });
    // What has just become visible. It's transparent until it's drawn.
    if (x != 0) {
      this.invalidate(
          {x: x > 0 ? 0 : width + x, y: 0, width: Math.abs(x), height});
    }
    if (y != 0) {
      this.invalidate(
          {x: 0, y: y > 0 ? 0 : height + y, width, height: Math.abs(y)});
    }
  }

  invalidateAll() {
    const {width, height} = this;
    this.waiting_ = [];
    this.invalid_ = [];
    // In blocks, since there might not be enough time for all of them at once.
    const size = 512;
    for (let y = 0; y < height; y += size) {
      for (let x = 0; x < width; x += size) {
        this.invalid_.push({
          x, y,
          width: Math.min(size, width - x), height: Math.min(size, height - y),
        });
      }
    }
  }

  invalidate(rect) { this.addRect_(this.invalid_, rect); }

  addWaiting(rect) {
    const {key, x, y, width, height} = rect;
    if (x >= this.width || y >= this.height ||
        x + width <= 0 || y + height <= 0) {
      return;
    }
    // Each image is usually drawn in several parts.
    const isKnown = this.waiting_.some(other => other.key == key &&
        Math.abs(other.x - x) < 1 && Math.abs(other.y - y) < 1);
    if (!isKnown) this.waiting_.push(rect);
  }

  // Should be called when an image is loaded.
  stopWaiting(key) {
    const waiting = this.waiting_;
    this.waiting_ = waiting.filter(rect => rect.key != key);
    waiting.filter(rect => rect.key == key)
        .forEach(rect => { this.invalidate(rect); });
  }

  // Returns the next rectangle that should be drawn, and considers it as valid.
  takeInvalid() { return this.invalid_.shift(); }

  // How many pixels have to be drawn again, approximately.
  getInvalidArea() {
    return this.invalid_.reduce(
        (sum, {width, height}) => sum + width * height, 0);
  }

  addRect_(rects, {x, y, width, height}) {
    // Limits it to the picture, and to whole pixels.
    let left = Math.max(0, Math.floor(x));
    let top = Math.max(0, Math.floor(y));
    let right = Math.min(this.width, Math.ceil(x + width));
    let bottom = Math.min(this.height, Math.ceil(y + height));
    if (left >= right || top >= bottom) return;
    // Cells that change together are usually close, so join their rectangles.
    // Unless the result is much larger than what's actually needed, such as for
    // the two sides that appear when moving the map diagonally.
    for (let i = rects.length - 1; i >= 0; i--) {
      const rect = rects[i];
      const joinedLeft = Math.min(left, rect.x);
      const joinedTop = Math.min(top, rect.y);
      const joinedRight = Math.max(right, rect.x + rect.width);
      const joinedBottom = Math.max(bottom, rect.y + rect.height);
      const joinedArea =
          (joinedRight - joinedLeft) * (joinedBottom - joinedTop);
      const separateArea =
          (right - left) * (bottom - top) + rect.width * rect.height;
      if (joinedArea > separateArea && rects.length < 50) continue;
      rects.splice(i, 1);
      [left, top, right, bottom] =
          [joinedLeft, joinedTop, joinedRight, joinedBottom];
    }
    rects.push({x: left, y: top, width: right - left, height: bottom - top});
  }
}

// Makes a canvas empty, and with the given size.
function prepareCanvas(canvas, width, height) {
  if (canvas.width != width || canvas.height != height) {
    // This also clears it.
    canvas.width = width;
    canvas.height = height;
  } else {
    canvas.getContext('2d').clearRect(0, 0, width, height);
  }
}
