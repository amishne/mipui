// Loads the images that are drawn to the canvas.
//
// Browsers only load images asynchronously, even if they're part of the CSS,
// but drawing is synchronous. So images are requested while drawing, and if one
// isn't loaded yet then it's skipped, and everything is drawn again later.
class CanvasImages {
  // The callback is called whenever another image is ready, with its key.
  constructor(callback) {
    this.callback_ = callback;
    // Key -> {image, isLoaded, isSavable}. If loading failed then the image is
    // null.
    this.entries_ = new Map();
    this.pending_ = new Set();
    // Whether anything was requested before it was ready, since the last call
    // to resetMissing.
    this.isMissingImages = false;
    this.isMissingRequiredImages = false;
    // Where images that weren't ready should have been, as objects with the key
    // of the image and its area.
    this.missingAreas = [];
    // Whether to pretend that some images don't exist: those from other sites
    // that don't allow using them in pictures.
    this.skipUnsavable = false;
  }

  resetMissing() {
    this.isMissingImages = false;
    this.isMissingRequiredImages = false;
    this.missingAreas = [];
  }

  hasPending() {
    return this.pending_.size > 0;
  }

  // Resolves when there's nothing left to load.
  async whenLoaded() {
    while (this.pending_.size > 0) await Promise.all(this.pending_);
  }

  // Forgets images that are unlikely to be used again, and allows to try again
  // those that failed.
  clear() {
    this.entries_.forEach((entry, key) => {
      if (entry.isLoaded) this.entries_.delete(key);
    });
  }

  // Returns the image of a CSS value such as 'url("image.png")', and its size
  // when it has to fill an area of the given size. SVG images are allowed to
  // depend on that size, for example by having a width of 100%.
  getCssImage(cssValue, areaWidth, areaHeight) {
    const match = /^url\("(.*)"\)$/.exec(cssValue);
    if (!match) return null;
    const url = match[1].replace(/\\(.)/g, '$1');
    if (!url.startsWith('data:image/svg+xml;utf8,')) {
      const image = this.get_(url, () => url, true);
      return image && {
        image, width: image.naturalWidth, height: image.naturalHeight,
      };
    }
    const {root, width, height} = this.parseSvg_(url, areaWidth, areaHeight);
    const image = this.get_(`${width},${height},${url}`, () => {
      const sizedRoot = root.cloneNode(true);
      sizedRoot.setAttribute('width', width);
      sizedRoot.setAttribute('height', height);
      return CanvasImages.svgToUrl_(sizedRoot);
    }, true);
    return image && {image, width, height};
  }

  // Whether a CSS value is an image that can't have any transparent parts.
  isOpaquePhoto(cssValue) {
    return cssValue.startsWith('url("data:image/jpeg');
  }

  // Finds the size of an SVG image in a given area.
  parseSvg_(url, areaWidth, areaHeight) {
    if (!this.svgs_) this.svgs_ = new Map();
    if (!this.svgs_.has(url)) {
      const text = url.substr(url.indexOf(',') + 1)
          .replace(/%([0-9a-f]{2})/gi,
              (match, code) => String.fromCharCode(parseInt(code, 16)));
      this.svgs_.set(url, new DOMParser()
          .parseFromString(text, 'image/svg+xml').documentElement);
    }
    const root = this.svgs_.get(url);
    const getSize = (attribute, areaSize) => {
      const value = root.getAttribute(attribute) || '100%';
      return value.endsWith('%') ?
        areaSize * parseFloat(value) / 100 : parseFloat(value);
    };
    return {
      root,
      width: getSize('width', areaWidth),
      height: getSize('height', areaHeight),
    };
  }

  // Returns an image which is a part of the map itself, such as an icon, or
  // null if it isn't ready. SVGs get the given color. The area is where it's
  // going to be, in pixels of the map.
  getContentImage(url, color, area) {
    const {width, height} = area;
    if (!url.endsWith('.svg')) return this.get_(url, () => url, false, area);
    return this.get_(`${width},${height},${color},${url}`, async () => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(response.status);
      const root = new DOMParser().parseFromString(
          await response.text(), 'image/svg+xml').documentElement;
      Array.from(root.children)
          .forEach(child => { child.removeAttribute('fill'); });
      root.setAttribute('width', width);
      root.setAttribute('height', height);
      root.style.fill = color;
      return CanvasImages.svgToUrl_(root);
    }, false, area);
  }

  static svgToUrl_(root) {
    return 'data:image/svg+xml,' +
        encodeURIComponent(new XMLSerializer().serializeToString(root));
  }

  // Returns an image, or null if it isn't ready or can't be loaded. The
  // function creates its URL, and can be asynchronous.
  // It's better to wait a moment for required images than to draw without them.
  // They're only those used by the CSS, which are nearly always ready at once.
  get_(key, createUrl, isRequired, area = null) {
    let entry = this.entries_.get(key);
    if (!entry) {
      entry = {image: null, isLoaded: false, isSavable: true};
      this.entries_.set(key, entry);
      const promise = this.load_(createUrl).then(({image, isSavable}) => {
        entry.image = image;
        entry.isSavable = isSavable;
      }).catch(error => {
        debug(`Failed loading an image: ${key.substr(0, 200)}`);
      }).then(() => {
        entry.isLoaded = true;
        this.pending_.delete(promise);
        this.callback_(key);
      });
      this.pending_.add(promise);
    }
    if (!entry.isLoaded) {
      this.isMissingImages = true;
      if (isRequired) this.isMissingRequiredImages = true;
      if (area) this.missingAreas.push({key, area});
    }
    return this.skipUnsavable && !entry.isSavable ? null : entry.image;
  }

  async load_(createUrl) {
    const url = await createUrl();
    const load = async isSavable => {
      const image = new Image();
      if (isSavable) image.crossOrigin = 'anonymous';
      image.src = url;
      await image.decode();
      return {image, isSavable};
    };
    try {
      return await load(true);
    } catch (error) {
      // Perhaps it's from a site that only allows showing it.
      if (new URL(url, location.href).origin == location.origin) throw error;
      return await load(false);
    }
  }
}
