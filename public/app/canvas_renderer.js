// Renders the map to a canvas instead of to DOM elements.
//
// This is a work in progress, enabled by adding "canvas=yes" to the URL. Until
// it's complete, the DOM elements remain and are in charge of everything that
// the canvas doesn't do yet. The canvas is behind them, and whatever it already
// draws is hidden from the DOM; see .canvas-rendering in grid_interactions.css.
//
// The canvas always has the size of the viewport, no matter how large the map
// is. It never moves; instead, the visible part of the map is drawn again
// whenever the position or the zoom level changes.
class CanvasRenderer {
  constructor(mapContainer) {
    this.canvas_ = document.createElement('canvas');
    this.canvas_.className = 'map-canvas';
    mapContainer.parentElement.insertBefore(this.canvas_, mapContainer);
    document.getElementById('theMap').classList.add('canvas-rendering');

    // Never visible. Used for finding what the CSS of the current theme says.
    this.styleProbe_ = createAndAppendDivWithClass(
        mapContainer.parentElement, 'canvas-style-probe');

    this.redrawRequested_ = false;
    // URL -> promise of a loaded image, or of null if it can't be loaded.
    this.images_ = new Map();
    // How the current theme looks, or null while it's loading.
    this.theme_ = null;
    this.themePromise_ = null;
    this.reloadTheme();
  }

  // Should be called whenever the CSS changes.
  reloadTheme() {
    const promise = this.loadTheme_().then(theme => {
      // Ignore it if the theme was changed again in the meantime.
      if (this.themePromise_ != promise) return;
      this.theme_ = theme;
      this.requestRedraw();
    });
    this.themePromise_ = promise;
  }

  // Resolves once everything required for drawing the current theme is loaded.
  async whenReady() {
    let promise = null;
    while (promise != this.themePromise_) {
      promise = this.themePromise_;
      await promise;
    }
  }

  async loadTheme_() {
    const probe = createAndAppendDivWithClass(this.styleProbe_, 'the-map');
    // These are only valid as long as the element is in the page.
    const {
      backgroundColor, backgroundImage, backgroundSize, backgroundPosition,
    } = getComputedStyle(probe);
    this.styleProbe_.removeChild(probe);
    // Both are always in pixels, for example '32px 32px'.
    const [width, height] = backgroundSize.split(' ').map(parseFloat);
    const [x, y] = backgroundPosition.split(' ').map(parseFloat);
    return {
      floor: {
        color: backgroundColor,
        image: await this.loadCssImage_(backgroundImage),
        imageWidth: width,
        imageHeight: height,
        imageX: x,
        imageY: y,
      },
    };
  }

  // Loads an image from a CSS value such as 'url("image.png")'.
  loadCssImage_(cssValue) {
    const match = /^url\("(.*)"\)$/.exec(cssValue);
    if (!match) return Promise.resolve(null);
    const url = match[1].replace(/\\(.)/g, '$1');
    if (!this.images_.has(url)) {
      this.images_.set(url, new Promise(resolve => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => {
          debug(`Failed loading ${url}`);
          // Allow trying again the next time it's needed.
          this.images_.delete(url);
          resolve(null);
        };
        image.src = url;
      }));
    }
    return this.images_.get(url);
  }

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

  redraw_() {
    const canvas = this.canvas_;
    // These are in screen coordinates, so they already include the scaling of
    // the entire app in mobile mode.
    const canvasRect = canvas.getBoundingClientRect();
    const mapElement = document.getElementById('theMap');
    const mapRect = mapElement.getBoundingClientRect();
    const pixelRatio = window.devicePixelRatio || 1;

    const width = Math.round(canvasRect.width * pixelRatio);
    const height = Math.round(canvasRect.height * pixelRatio);
    const context = canvas.getContext('2d');
    if (canvas.width != width || canvas.height != height) {
      // This also clears it.
      canvas.width = width;
      canvas.height = height;
    } else {
      context.clearRect(0, 0, width, height);
    }
    // Like browsers do when scrolling, always start from a whole pixel.
    this.drawMap(
        context,
        Math.round((mapRect.left - canvasRect.left) * pixelRatio),
        Math.round((mapRect.top - canvasRect.top) * pixelRatio),
        mapRect.width / mapElement.offsetWidth * pixelRatio);
  }

  // Draws the map to any canvas, such that its top-left corner is at the given
  // position. Scale is the number of canvas pixels in each pixel of the map.
  drawMap(context, left, top, scale) {
    if (!this.theme_) return;
    context.save();
    context.translate(left, top);
    context.scale(scale, scale);
    this.drawFloor_(context);
    context.restore();
  }

  drawFloor_(context) {
    const {mapWidth, mapHeight} = state.theMap;
    const {
      color, image, imageWidth, imageHeight, imageX, imageY,
    } = this.theme_.floor;
    context.fillStyle = color;
    context.fillRect(0, 0, mapWidth, mapHeight);
    if (!image) return;
    const pattern = context.createPattern(image, 'repeat');
    pattern.setTransform(new DOMMatrix([
      imageWidth / image.naturalWidth, 0,
      0, imageHeight / image.naturalHeight,
      imageX, imageY,
    ]));
    // Same as "image-rendering: pixelated".
    context.imageSmoothingEnabled = false;
    context.fillStyle = pattern;
    context.fillRect(0, 0, mapWidth, mapHeight);
  }
}
