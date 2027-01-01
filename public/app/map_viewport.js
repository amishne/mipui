// Which part of the map is visible when rendering to a canvas.
//
// There's no scrolling by the browser, which would have limited the size of the
// map. Instead, everything is calculated from two numbers: the point of the map
// that's in the middle of the screen. They are in pixels of the app after
// applying the zoom level, so {0, 0} is the map's top-left corner and
// {mapWidth * scale, mapHeight * scale} is the bottom-right one. Those are also
// the limits, so some of the map is always visible.
class MapViewport {
  // Container is what the map is shown in. Calls onMove whenever the visible
  // part of the map changes, except for changing the zoom level.
  constructor(container, onMove) {
    this.container_ = container;
    this.onMove_ = onMove;
    this.x_ = 0;
    this.y_ = 0;
    this.glideRequest_ = null;
    this.width_ = container.offsetWidth;
    this.height_ = container.offsetHeight;
    this.scrollbars_ = new MapScrollbars(this, container.parentElement);
  }

  get x() { return this.x_; }
  get y() { return this.y_; }
  // The size of the container.
  get width() { return this.width_; }
  get height() { return this.height_; }

  moveTo(x, y) {
    const {scale} = state.navigation;
    const {mapWidth, mapHeight} = state.theMap;
    const newX = clamp(0, x, mapWidth * scale);
    const newY = clamp(0, y, mapHeight * scale);
    if (newX == this.x_ && newY == this.y_) return false;
    this.x_ = newX;
    this.y_ = newY;
    this.applyPosition();
    this.onMove_();
    return true;
  }

  moveBy(x, y) {
    return this.moveTo(this.x_ + x, this.y_ + y);
  }

  // Where the map's top-left corner is in the container. It's always at a whole
  // pixel of the screen, which keeps lines sharp.
  getMapPosition() {
    const pixelRatio = this.getPixelRatio();
    const round = value => Math.round(value * pixelRatio) / pixelRatio;
    return {
      left: round(this.container_.offsetWidth / 2 - this.x_),
      top: round(this.container_.offsetHeight / 2 - this.y_),
    };
  }

  // Should be called when the size of the container might have changed. The map
  // remains where it was on the screen, so what's in the middle changes.
  handleResize() {
    const {offsetWidth, offsetHeight} = this.container_;
    const [x, y] =
        [(offsetWidth - this.width_) / 2, (offsetHeight - this.height_) / 2];
    this.width_ = offsetWidth;
    this.height_ = offsetHeight;
    if (!this.moveBy(x, y)) this.applyPosition();
  }

  // How many pixels of the screen are in a pixel of the app. In mobile mode the
  // entire app is scaled.
  getPixelRatio() {
    const {width} = this.container_.getBoundingClientRect();
    // Unlike offsetWidth, this isn't rounded.
    const appWidth = parseFloat(getComputedStyle(this.container_).width);
    const appScale = width / appWidth || 1;
    return appScale * (window.devicePixelRatio || 1);
  }

  // Moves the elements that are above the canvas. Should be called whenever the
  // zoom level or the sizes of the map or the screen change.
  applyPosition() {
    const {left, top} = this.getMapPosition();
    document.getElementById('theMap').style.transform =
        `translate(${left}px, ${top}px) scale(${state.navigation.scale})`;
    refreshMapResizeButtonLocations({left, top});
    this.scrollbars_.refresh();
    state.canvasRenderer.requestRedraw();
    state.mapPointer.refresh();
  }

  // Returns which part of the map is on the screen, in pixels of the map.
  getVisibleArea() {
    const {scale} = state.navigation;
    const {left, top} = this.getMapPosition();
    return {
      left: -left / scale,
      top: -top / scale,
      right: (this.container_.offsetWidth - left) / scale,
      bottom: (this.container_.offsetHeight - top) / scale,
    };
  }

  // Keeps moving in the same direction, slower and slower, like browsers do
  // when a finger is lifted while moving. The speeds are in pixels of the app
  // per millisecond.
  glide(speedX, speedY) {
    this.stopGliding();
    // The time it takes to become about a third as fast.
    const slowdownTime = 325;
    const minSpeed = 0.02;
    let previousTime = performance.now();
    const step = time => {
      // The first frame may have started before the finger was lifted.
      const elapsed = Math.max(0, time - previousTime);
      previousTime = Math.max(time, previousTime);
      const slowdown = Math.exp(-elapsed / slowdownTime);
      const distanceRatio = slowdownTime * (1 - slowdown);
      const hasMoved =
          this.moveBy(speedX * distanceRatio, speedY * distanceRatio);
      speedX *= slowdown;
      speedY *= slowdown;
      const isStuck = elapsed > 0 && !hasMoved;
      this.glideRequest_ = isStuck || Math.hypot(speedX, speedY) < minSpeed ?
        null : requestAnimationFrame(step);
    };
    this.glideRequest_ = requestAnimationFrame(step);
  }

  stopGliding() {
    if (this.glideRequest_) cancelAnimationFrame(this.glideRequest_);
    this.glideRequest_ = null;
  }
}

// Moves the map with a single finger. Browsers do that by themselves only when
// they're the ones that scroll.
class TouchPanning {
  constructor(viewport) {
    this.viewport_ = viewport;
    // Where the finger was recently, with the latest one last.
    this.positions_ = [];
    this.isMoving_ = false;
  }

  // The time is of the event, like in the other functions.
  start(touch, time) {
    this.viewport_.stopGliding();
    this.positions_ = [this.getPosition_(touch, time)];
    this.isMoving_ = false;
  }

  cancel() {
    this.positions_ = [];
    this.isMoving_ = false;
  }

  move(touch, time) {
    const position = this.getPosition_(touch, time);
    if (this.positions_.length == 0) {
      this.positions_ = [position];
      return;
    }
    const previous = this.positions_[this.positions_.length - 1];
    if (!this.isMoving_) {
      // Fingers always move slightly, even when only tapping.
      const minDistance = 8;
      if (Math.hypot(position.x - previous.x, position.y - previous.y) <
          minDistance) {
        return;
      }
      this.isMoving_ = true;
    }
    this.positions_.push(position);
    if (this.positions_.length > 20) this.positions_.shift();
    this.viewport_.moveBy(
        previous.x - position.x, previous.y - position.y);
  }

  end(time) {
    if (this.isMoving_) {
      // A finger that stops before it's lifted shouldn't keep moving the map.
      const recent =
          this.positions_.filter(position => time - position.time < 100);
      const first = recent[0];
      const last = recent[recent.length - 1];
      if (recent.length > 1 && last.time > first.time &&
          time - last.time < 70) {
        const duration = last.time - first.time;
        this.viewport_.glide(
            (first.x - last.x) / duration, (first.y - last.y) / duration);
      }
    }
    this.cancel();
  }

  // In pixels of the app.
  getPosition_(touch, time) {
    const {width} = mapContainer.getBoundingClientRect();
    const appScale = width / mapContainer.offsetWidth;
    return {x: touch.clientX / appScale, y: touch.clientY / appScale, time};
  }
}
