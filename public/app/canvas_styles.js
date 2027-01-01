// Finds how things should look according to the CSS of the current theme, for
// drawing them to a canvas.
//
// It works by creating elements that are never visible but have the same
// classes, and asking the browser for their style. This way themes only have to
// be defined once, as regular CSS. Everything is cached.
class CanvasStyles {
  constructor(parent) {
    this.root_ = createAndAppendDivWithClass(parent, 'canvas-style-probe');
    // Unlike the rest, it has a layout.
    this.textRoot_ =
        createAndAppendDivWithClass(parent, 'canvas-text-probe the-map');
    this.reset();
  }

  // Should be called whenever the CSS changes.
  reset() {
    this.root_.innerHTML = '';
    this.cache_ = new Map();
    this.probes_ = new Map();
    this.textLayouts_ = new Map();
    // Changes whenever the rest does, for whatever is cached elsewhere.
    this.version = (this.version || 0) + 1;
  }

  getCached_(key, create) {
    if (!this.cache_.has(key)) this.cache_.set(key, create());
    return this.cache_.get(key);
  }

  // The same structure of elements as in the map itself.
  getProbe_(layer, isEditor) {
    const key = `${layer.name} ${isEditor}`;
    if (!this.probes_.has(key)) {
      const map = createAndAppendDivWithClass(
          this.root_, 'the-map' + (isEditor ? ' editor-view' : ''));
      const tile = createAndAppendDivWithClass(map, 'tile-map');
      const container = createAndAppendDivWithClass(
          tile, `layer-container ${layer.name}-layer-container`);
      const element = createAndAppendDivWithClass(
          container, `layer ${layer.name}-layer`);
      this.probes_.set(key, {map, container, element});
    }
    return this.probes_.get(key);
  }

  // The background of the entire map.
  getFloor() {
    return this.getCached_('floor', () => {
      const style = getComputedStyle(this.getProbe_(ct.floors, true).map);
      return {
        color: style.backgroundColor,
        image: style.backgroundImage,
        // Both are always in pixels, for example '32px 32px'.
        size: style.backgroundSize.split(' ').map(parseFloat),
        position: style.backgroundPosition.split(' ').map(parseFloat),
      };
    });
  }

  // The color of what isn't drawn yet.
  getLoadingColor() {
    return this.getCached_('loading', () =>
      getComputedStyle(this.root_).getPropertyValue('--ui-loading').trim());
  }

  getLayer(layer, isEditor) {
    return this.getCached_(`layer ${layer.name} ${isEditor}`, () => {
      const {container, element} = this.getProbe_(layer, isEditor);
      const containerStyle = getComputedStyle(container);
      const style = getComputedStyle(element);
      // The first shadow is applied to the layer, the second one is applied to
      // the result including the first shadow, and so on.
      const shadows = Array.from(style.filter.matchAll(
          /drop-shadow\((rgba?\([^)]*\)) (\S+)px (\S+)px (\S+)px\)/g),
      ([_, color, x, y, blur]) => ({color, x: +x, y: +y, blur: +blur}));
      return {
        isVisible: containerStyle.display != 'none',
        // How far from the edge of the layer it's clipped.
        clipInset: Math.max(
            this.parseInset_(containerStyle.clipPath),
            this.parseInset_(style.clipPath)),
        shadows,
      };
    });
  }

  parseInset_(clipPath) {
    const match = /^inset\((\S+)px\)$/.exec(clipPath);
    return match ? parseFloat(match[1]) : -Infinity;
  }

  // The style of something that's directly inside a layer. An optional child
  // can be used for something that's inside of it.
  getElement(layer, isEditor, className, childClassName = null) {
    const key = `element ${layer.name} ${isEditor} ${className}` +
        (childClassName ? ` > ${childClassName}` : '');
    return this.getCached_(key, () => {
      const parent = this.getProbe_(layer, isEditor).element;
      const element = createAndAppendDivWithClass(parent, className);
      const target = childClassName ?
        createAndAppendDivWithClass(element, childClassName) : element;
      const result = this.parseElementStyle_(getComputedStyle(target));
      parent.removeChild(element);
      return result;
    });
  }

  parseElementStyle_(style) {
    const sides = ['Top', 'Right', 'Bottom', 'Left'];
    const getSides = property => sides.map(
        side => parseFloat(style[property.replace('*', side)]) || 0);
    const borderWidths = getSides('border*Width');
    // Borders always have the same color and style in all sides that have one.
    const borderSide = sides[borderWidths.findIndex(width => width > 0)];
    return {
      isVisible: style.display != 'none' && style.visibility != 'hidden',
      margins: getSides('margin*'),
      zIndex: parseInt(style.zIndex) || 0,
      // Filters aren't used for opacity and for anything else at once.
      opacity: parseFloat(style.opacity) *
          this.parseFilter_(style.filter, 'opacity'),
      brightness: this.parseFilter_(style.filter, 'brightness'),
      rotation: this.parseRotation_(style.transform),
      clipPolygon: this.parsePolygon_(style.clipPath),
      backgroundColor: this.parseColor_(style.backgroundColor),
      backgroundImage:
          style.backgroundImage == 'none' ? null : style.backgroundImage,
      backgroundSize: style.backgroundSize,
      backgroundPosition: style.backgroundPosition,
      backgroundRepeat: style.backgroundRepeat,
      gradient: this.parseGradient_(style.backgroundImage),
      isPixelated: style.imageRendering == 'pixelated',
      borderWidths,
      borderStyle: borderSide ? style[`border${borderSide}Style`] : 'none',
      borderColor: borderSide ?
        this.parseColor_(style[`border${borderSide}Color`]) : null,
      // Either pixels, or a percentage as a string.
      borderRadius: style.borderTopLeftRadius.endsWith('%') ?
        style.borderTopLeftRadius : parseFloat(style.borderTopLeftRadius) || 0,
      boxShadows: this.parseShadows_(style.boxShadow),
      color: style.color,
      fill: style.fill,
      font: `${style.fontWeight} FONT_SIZEpx ${style.fontFamily}`,
      textShadows: this.parseShadows_(style.textShadow),
    };
  }

  // Returns null if it's completely transparent.
  parseColor_(color) {
    return /, 0\)$/.test(color) && color.startsWith('rgba') ? null : color;
  }

  parseFilter_(filter, name) {
    const match = new RegExp(`${name}\\(([^)]*)\\)`).exec(filter);
    return match ? parseFloat(match[1]) : 1;
  }

  // Returns an angle in radians.
  parseRotation_(transform) {
    const match = /^matrix\(([^,]*), ([^,]*),/.exec(transform);
    return match ? Math.atan2(parseFloat(match[2]), parseFloat(match[1])) : 0;
  }

  // Returns a list of functions, that convert the size of an element to the
  // position of a point.
  parsePolygon_(clipPath) {
    const match = /^polygon\((.*)\)$/.exec(clipPath);
    if (!match) return null;
    // Such as '9px', '100%' or 'calc(100% - 9px)'.
    const parse = value => {
      let ratio = 0;
      let offset = 0;
      const regex = /([+-]?)\s*([\d.]+)(px|%)/g;
      for (const [_, sign, number, unit] of value.matchAll(regex)) {
        const signed = parseFloat(number) * (sign == '-' ? -1 : 1);
        if (unit == '%') ratio += signed / 100;
        else offset += signed;
      }
      return size => size * ratio + offset;
    };
    return match[1].split(',').map(point => {
      const [x, y] = point.match(/calc\([^)]*\)|\S+/g).map(parse);
      return (width, height) => ({x: x(width), y: y(height)});
    });
  }

  // Only supports repeating gradients with positions in pixels.
  parseGradient_(backgroundImage) {
    const match = /^repeating-linear-gradient\(([\d.]+)deg, (.*)\)$/
        .exec(backgroundImage);
    if (!match) return null;
    const stops = Array.from(
        match[2].matchAll(/(rgba?\([^)]*\))(?: ([\d.]+)px)?/g),
        ([_, color, position]) => ({color, position: +position || 0}));
    return {angle: parseFloat(match[1]) * Math.PI / 180, stops};
  }

  // From the one that's behind the others to the one in front.
  parseShadows_(value) {
    return Array.from(value.matchAll(
        /(rgba?\([^)]*\)) (\S+)px (\S+)px (\d\S*)px(?: (\S+)px)?/g),
    ([_, color, x, y, blur, spread]) => ({
      color, x: +x, y: +y, blur: +blur, spread: +spread || 0,
    })).reverse();
  }

  // Returns the shapes in the content of an SVG that's inside an element, along
  // with their styles.
  getSvgShapes(layer, isEditor, className, svgContent) {
    const key = `svg ${layer.name} ${isEditor} ${className} ${svgContent}`;
    return this.getCached_(key, () => {
      const parent = this.getProbe_(layer, isEditor).element;
      const element = createAndAppendDivWithClass(parent, className);
      element.innerHTML =
          `<svg xmlns="http://www.w3.org/2000/svg">${svgContent}</svg>`;
      const shapes = Array.from(element.firstChild.children, shape => {
        const style = getComputedStyle(shape);
        return {
          path: this.createPath_(shape),
          fill: style.fill == 'none' ? null : this.parseColor_(style.fill),
          stroke:
              style.stroke == 'none' ? null : this.parseColor_(style.stroke),
          strokeWidth: parseFloat(style.strokeWidth),
          strokeLinejoin: style.strokeLinejoin,
          strokeDash: style.strokeDasharray == 'none' ? [] :
            style.strokeDasharray.split(/[ ,]+/).map(parseFloat),
        };
      });
      parent.removeChild(element);
      return shapes;
    });
  }

  createPath_(shape) {
    const get = attribute => parseFloat(shape.getAttribute(attribute));
    const path = new Path2D();
    switch (shape.tagName) {
      case 'path':
        return new Path2D(shape.getAttribute('d'));
      case 'polygon':
        const numbers =
            shape.getAttribute('points').trim().split(/[ ,]+/).map(Number);
        for (let i = 0; i < numbers.length; i += 2) {
          path.lineTo(numbers[i], numbers[i + 1]);
        }
        path.closePath();
        break;
      case 'circle':
        path.arc(get('cx'), get('cy'), get('r'), 0, 2 * Math.PI);
        break;
      case 'line':
        path.moveTo(get('x1'), get('y1'));
        path.lineTo(get('x2'), get('y2'));
        break;
    }
    return path;
  }

  // Finds the largest font size with which a text fits in the given size, and
  // then where the browser places each of its lines.
  getTextLayout(className, text, width, height) {
    const key = `${width},${height},${className},${text}`;
    if (!this.textLayouts_.has(key)) {
      // Texts keep changing while they're being typed.
      if (this.textLayouts_.size > 5000) this.textLayouts_ = new Map();
      this.textLayouts_.set(
          key, this.createTextLayout_(className, text, width, height));
    }
    return this.textLayouts_.get(key);
  }

  createTextLayout_(className, text, width, height) {
    const element = createAndAppendDivWithClass(
        this.textRoot_, `${className} inner-text-cell`);
    element.style.display = 'inline-block';
    element.style.width = `${width}px`;
    element.style.maxHeight = `${height}px`;
    element.textContent = text;
    let fontSize = 14;
    const setFontSize = newSize => {
      fontSize = newSize;
      element.style.fontSize = `${fontSize}pt`;
    };
    const fits = () =>
      element.scrollWidth <= width && element.scrollHeight <= height;
    setFontSize(fontSize);
    while (fits()) setFontSize(fontSize + 1);
    while (fontSize > 1 && !fits()) setFontSize(fontSize - 1);

    // Another one without margins, borders and limits.
    const inner =
        createAndAppendDivWithClass(this.textRoot_, 'inner-text-cell');
    const style = getComputedStyle(element);
    inner.style.position = 'absolute';
    inner.style.fontFamily = style.fontFamily;
    inner.style.fontWeight = style.fontWeight;
    inner.style.fontSize = style.fontSize;
    inner.style.width = `${width}px`;
    inner.textContent = text;
    const textHeight = inner.offsetHeight;
    // In phones the entire app is scaled.
    const rect = inner.getBoundingClientRect();
    const scale = rect.width / width;
    const lines = [];
    const range = document.createRange();
    const textNode = inner.firstChild;
    let lastTop = null;
    for (let i = 0; i < text.length; i++) {
      if (text[i] == '\n') {
        lastTop = null;
        continue;
      }
      range.setStart(textNode, i);
      range.setEnd(textNode, i + 1);
      const rects = range.getClientRects();
      if (rects.length == 0) {
        // The second half of an emoji, for example.
        if (lines.length > 0) lines[lines.length - 1].text += text[i];
        continue;
      }
      const {left, top} = rects[rects.length - 1];
      if (lastTop == null || Math.abs(top - lastTop) > 0.01) {
        lines.push({
          text: '', x: (left - rect.left) / scale, y: (top - rect.top) / scale,
        });
        lastTop = top;
      }
      lines[lines.length - 1].text += text[i];
    }
    // An empty element is placed exactly on the baseline. It has to be in the
    // same line as the letter, even if the letter fills the entire width.
    inner.style.whiteSpace = 'nowrap';
    inner.textContent = 'x';
    const baseline = document.createElement('span');
    baseline.style.display = 'inline-block';
    inner.appendChild(baseline);
    range.selectNodeContents(inner.firstChild);
    const ascent = (baseline.getBoundingClientRect().bottom -
        range.getBoundingClientRect().top) / scale;
    lines.forEach(line => { line.y += ascent; });

    const result =
        {fontSize: parseFloat(style.fontSize), height: textHeight, lines};
    this.textRoot_.removeChild(element);
    this.textRoot_.removeChild(inner);
    return result;
  }
}
