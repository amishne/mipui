// How many pixels of icons to keep, in total and for a single icon. Each pixel
// uses 4 bytes.
const MAX_ICONS_AREA = 8e6;
const MAX_ICON_AREA = 1e6;

// The width and height, in pixels of the canvas, up to which there are separate
// temporary canvases for each size. See getGroupContext_.
const MAX_SMALL_GROUP = 256;

// How much larger than their cell angled walls are on each side, in pixels of
// the map. That's the size of a divider.
const ANGLED_WALL_MARGIN = 7;

// Draws what's in cells to a canvas, the way browsers would have drawn elements
// with the same CSS.
//
// All of the coordinates are in pixels of the map, no matter the zoom level.
// The canvas is expected to already have a matching transform.
class CanvasCellPainter {
  constructor(styles, images) {
    this.styles_ = styles;
    this.images_ = images;
    // Image -> canvas.
    this.scaledTiles_ = new WeakMap();
    // Temporary canvases, by how deeply they're nested and by their size.
    this.groupCanvases_ = new Map();
    this.groupDepth_ = 0;
    // Key -> SVG image that was already drawn to a canvas, from the least
    // recently used to the most recent.
    this.icons_ = new Map();
    this.iconsArea_ = 0;
    // Hash -> game icon.
    this.gameIcons_ = null;
  }

  // Finds everything that has to be drawn for a view, which is an object with
  // the cell, the layer, the content and the ongoing actions if any. Adds to
  // the list objects with a zIndex and a function called draw.
  addItems(view, isEditor, items) {
    const {cell, layer, content} = view;
    const hasCover = layer == ct.walls && state.shouldApplyCoverEffect() ?
      cell.getWallCoverType() : null;
    let className = this.getClassName_(view);
    if (hasCover) className += ' has-wall-cover';
    const style = this.styles_.getElement(layer, isEditor, className);
    if (!style.isVisible) return;

    const element = {view, isEditor, className, style};
    Object.assign(element, this.getRect_(cell, content, style));
    const isAngledWall =
        layer == ct.walls && content[ck.variation] == ct.walls.smooth.angled.id;
    if (isAngledWall) {
      element.maskImage = createAngledWallSvgMask(content[ck.connections]);
    } else if (content[ck.clipInclude] || content[ck.clipExclude]) {
      element.maskShapes = this.createMaskShapes_(element);
    } else if (style.clipPolygon) {
      const path = new Path2D();
      style.clipPolygon.forEach(getPoint => {
        const {x, y} = getPoint(element.width, element.height);
        path.lineTo(x, y);
      });
      path.closePath();
      element.maskShapes = [{path, isErased: false}];
    }

    const isGroup = style.opacity < 1 || !!element.maskImage ||
        !!element.maskShapes;
    const drawCover = hasCover ? this.getDrawCover_(element, hasCover) : null;
    items.push({
      zIndex: style.zIndex,
      draw: context => {
        this.transform_(context, element, () => {
          if (!isGroup) {
            this.drawElement_(context, element);
            return;
          }
          this.drawGroup_(context, element, groupContext => {
            this.drawElement_(groupContext, element);
            if (drawCover) drawCover(groupContext);
          });
        });
      },
    });
    // The covers are above the walls of all other cells, unless it's a group
    // which is always drawn at once.
    if (drawCover && !isGroup) items.push({zIndex: 1, draw: drawCover});
  }

  // The actions are the ones that a tool is about to do, if any. When there
  // are several, each class is set by the first one that's relevant for it.
  createClassName_({cell, layer, content}, actions) {
    const kind = layer.children[content[ck.kind]];
    const variation = kind.children[content[ck.variation]];
    const choose = (...options) =>
      actions.find(action => options.includes(action)) || '';
    return [].concat(
        layer.classNames || [],
        kind.classNames || [],
        variation.classNames || [])
        .join(' ')
        .replace(/_ROLE_/g, cell.role)
        .replace(/_ADDING-REMOVING_/g, choose('adding', 'removing'))
        .replace(/_ADDING_/g, choose('adding'))
        .replace(/_REMOVING_/g, choose('removing'))
        .replace(/_EDITING_/g, choose('editing'));
  }

  getClassName_(view) {
    if (!view.className) {
      view.className = this.createClassName_(view, view.actions);
    }
    if (!view.className.includes('_OVER-WALL_')) return view.className;
    // This depends on another layer, so it can change at any time.
    return view.className.replace(/_OVER-WALL_/g,
        state.canvasRenderer.hasView(view.cell, ct.walls) ?
          'over-wall' : 'over-floor');
  }

  getRect_(cell, content, style) {
    const endCell = content[ck.endCell] ?
      state.theMap.cells.get(content[ck.endCell]) || cell : cell;
    const [top, right, bottom, left] = style.margins;
    // Browsers always round these, even though margins can be fractions.
    const x = Math.round(cell.offsetLeft + left);
    const y = Math.round(cell.offsetTop + top);
    return {
      x, y,
      width: Math.round(endCell.offsetLeft + endCell.width - right) - x,
      height: Math.round(endCell.offsetTop + endCell.height - bottom) - y,
    };
  }

  // Returns the size of what's drawn for a view, both with its borders (offset)
  // and without them (client), like in elements.
  getSize(view, isEditor) {
    const style = this.styles_.getElement(
        view.layer, isEditor, this.getClassName_(view));
    const {width, height} = this.getRect_(view.cell, view.content, style);
    const [top, right, bottom, left] = style.borderWidths;
    return {
      offsetWidth: width,
      offsetHeight: height,
      clientWidth: width - left - right,
      clientHeight: height - top - bottom,
    };
  }

  // Returns how far outside of its cells a view can be drawn, in pixels of the
  // map. Most are much closer than the maximum, which is given.
  getReach(view, isEditor, maxReach) {
    const {layer} = view;
    // Text and images can be larger than their cells, and the covers of walls
    // have large shadows.
    if (layer == ct.text || layer == ct.images ||
        layer == ct.walls && state.shouldApplyCoverEffect()) {
      return maxReach;
    }
    const className = this.getClassName_(view);
    const key = `${this.styles_.version},${isEditor},${className}`;
    if (view.reachKey != key) {
      const style = this.styles_.getElement(layer, isEditor, className);
      const getShadowReach = ({x, y, blur, spread = 0}) =>
        Math.max(Math.abs(x), Math.abs(y)) + 3 * blur + spread;
      const reach =
          // For whatever is between pixels.
          2 +
          Math.max(0, ...style.margins.map(margin => -margin)) +
          Math.max(0, ...style.boxShadows.map(getShadowReach)) +
          this.styles_.getLayer(layer, isEditor).shadows
              .reduce((sum, shadow) => sum + getShadowReach(shadow), 0);
      view.reach = style.rotation ? maxReach : Math.min(maxReach, reach);
      view.reachKey = key;
    }
    return view.reach;
  }

  drawSelectedCell(context, {role, offsetLeft, offsetTop, width, height}) {
    // The layer doesn't matter, it only has to be one that always exists.
    const style = this.styles_.getElement(
        ct.mask, true, `grid-cell ${role}-cell selected-cell`);
    this.drawBox_(context, style, offsetLeft, offsetTop, width, height);
  }

  // Calls the function after moving the canvas such that the top-left corner of
  // the element is at 0,0, and rotating it if required.
  transform_(context, element, draw) {
    const {x, y, width, height, style} = element;
    context.save();
    context.translate(x, y);
    this.rotate_(context, width, height, style.rotation);
    draw();
    context.restore();
  }

  rotate_(context, width, height, angle) {
    if (!angle) return;
    context.translate(width / 2, height / 2);
    context.rotate(angle);
    context.translate(-width / 2, -height / 2);
  }

  drawElement_(context, element) {
    const {view, style, width, height} = element;
    const {cell, layer, content} = view;
    let backgroundPosition = null;
    const box = this.alignToPixels_(context, element);
    if (layer == ct.walls) {
      // Backgrounds continue from one wall to the next.
      backgroundPosition = [-cell.offsetLeft - box.x, -cell.offsetTop - box.y];
      if (element.maskImage) {
        backgroundPosition =
            backgroundPosition.map(value => value + ANGLED_WALL_MARGIN);
      }
    }
    this.drawBox_(
        context, style, box.x, box.y, box.width, box.height,
        backgroundPosition);
    this.drawSvg_(context, element);
    if (content[ck.text]) this.drawText_(context, element);
    this.drawImage_(context, element);
  }

  // Returns the box that a wall fills, relative to its top-left corner.
  // Edges that are between pixels are partially transparent. That's even more
  // so for walls with a mask, so there would be thin lines between them and the
  // walls next to them. So edges of such walls are moved to the closest pixel,
  // on both sides of the edge. The same goes for all walls that have a texture,
  // since what's under them usually has a very different color.
  alignToPixels_(context, element) {
    const {view: {cell, layer}, style, maskImage, width, height} = element;
    const box = {x: 0, y: 0, width, height};
    const {a: scale, b: skew, e, f} = context.getTransform();
    if (layer != ct.walls || skew) return box;
    const {row, column} = cell;
    const hasMask = (rowOffset, columnOffset) =>
      state.canvasRenderer.isClippedWall(
          row + rowOffset, column + columnOffset);
    const isAlwaysAligned = hasMask(0, 0) || (!!style.backgroundImage &&
        this.images_.isOpaquePhoto(style.backgroundImage));
    // Finds where one side of the wall starts and its new size, given where it
    // is in the canvas and whether there are walls with a mask next to it.
    const align = (start, size, isPreviousMasked, isNextMasked) => {
      // Angled walls are larger than their cell, and their mask is what makes
      // them end at its edges. So that's what has to be aligned.
      const margin = maskImage ? ANGLED_WALL_MARGIN : 0;
      // What's exactly between two pixels must always move in the same
      // direction, despite tiny errors in the calculation.
      const getEdge = (offset, isMasked) => {
        const position = start + offset * scale;
        const move = Math.floor(position + 0.5001) - position;
        return Math.abs(move) > 0.0001 && (isAlwaysAligned || isMasked) ?
          offset + move / scale : offset;
      };
      const first = getEdge(margin, isPreviousMasked);
      const last = getEdge(size - margin, isNextMasked);
      // Never make a wall disappear when it's too small.
      if ((last - first) * scale < 0.5) return [0, size];
      const ratio = (last - first) / (size - 2 * margin);
      return [first - margin * ratio, size * ratio];
    };
    [box.x, box.width] = align(e, width, hasMask(0, -0.5), hasMask(0, 0.5));
    [box.y, box.height] = align(f, height, hasMask(-0.5, 0), hasMask(0.5, 0));
    return box;
  }

  // -------------------------------------------------------------------------
  // Boxes: shadows, backgrounds and borders
  // -------------------------------------------------------------------------

  drawBox_(context, style, x, y, width, height, backgroundPosition = null) {
    if (width <= 0 || height <= 0) return;
    const radius = typeof style.borderRadius == 'string' ?
      [width, height].map(
          size => size * parseFloat(style.borderRadius) / 100) :
      [style.borderRadius, style.borderRadius];
    this.drawBoxShadows_(context, style, x, y, width, height, radius);

    // The color isn't used if it's completely covered by an image. Otherwise it
    // would be slightly visible at the edges when they're between pixels.
    if (style.backgroundColor && !(style.backgroundImage &&
        this.images_.isOpaquePhoto(style.backgroundImage))) {
      context.fillStyle = style.backgroundColor;
      if (radius[0] > 0 && style.borderStyle == 'dashed') {
        // Both clipping and filling make the edges softer, like in browsers.
        context.save();
        context.beginPath();
        this.addBoxToPath_(context, x, y, width, height, radius);
        context.clip();
        this.fillBox_(context, x, y, width, height, radius);
        context.restore();
      } else {
        // Otherwise it would be slightly visible around rounded borders.
        const inset = radius[0] > 0 && style.borderStyle == 'solid' ?
          style.borderWidths[0] / 2 : 0;
        this.fillBox_(context, x + inset, y + inset,
            width - 2 * inset, height - 2 * inset,
            radius.map(value => Math.max(0, value - inset)));
      }
    }
    if (style.gradient) {
      this.drawGradient_(context, style.gradient, x, y, width, height);
    } else if (style.backgroundImage) {
      this.drawBackgroundImage_(
          context, style, x, y, width, height, radius, backgroundPosition);
    }
    this.drawBorder_(context, style, x, y, width, height, radius);
  }

  addBoxToPath_(path, x, y, width, height, [radiusX, radiusY]) {
    if (radiusX <= 0 || radiusY <= 0) {
      path.rect(x, y, width, height);
      return;
    }
    path.moveTo(x + radiusX, y);
    const addCorner = (centerX, centerY, startAngle) => {
      path.ellipse(centerX, centerY, radiusX, radiusY, 0,
          startAngle, startAngle + Math.PI / 2);
    };
    addCorner(x + width - radiusX, y + radiusY, -Math.PI / 2);
    addCorner(x + width - radiusX, y + height - radiusY, 0);
    addCorner(x + radiusX, y + height - radiusY, Math.PI / 2);
    addCorner(x + radiusX, y + radiusY, Math.PI);
    path.closePath();
  }

  fillBox_(context, x, y, width, height, radius) {
    if (radius[0] <= 0 || radius[1] <= 0) {
      // Much faster than a path.
      context.fillRect(x, y, width, height);
      return;
    }
    context.beginPath();
    this.addBoxToPath_(context, x, y, width, height, radius);
    context.fill();
  }

  drawBoxShadows_(context, style, x, y, width, height, radius) {
    style.boxShadows.forEach(shadow => {
      const {color, x: offsetX, y: offsetY, blur, spread} = shadow;
      context.save();
      context.fillStyle = color;
      if (blur > 0) {
        // Shadows ignore the transform of the canvas. The box that casts it is
        // drawn far away, to only have its shadow.
        const {a: scale} = context.getTransform();
        const distance = 100000;
        context.shadowColor = color;
        context.shadowBlur = blur * scale;
        context.shadowOffsetX = offsetX * scale + distance;
        context.shadowOffsetY = offsetY * scale;
        context.translate(-distance / scale, 0);
      } else {
        context.translate(offsetX, offsetY);
      }
      const grow = value => value > 0 ? value + spread : 0;
      this.fillBox_(context, x - spread, y - spread,
          width + 2 * spread, height + 2 * spread, radius.map(grow));
      context.restore();
    });
  }

  drawGradient_(context, {angle, stops}, x, y, width, height) {
    // See "gradient line" in the specification of CSS.
    const directionX = Math.sin(angle);
    const directionY = -Math.cos(angle);
    const length = Math.abs(width * directionX) + Math.abs(height * directionY);
    const centerX = x + width / 2;
    const centerY = y + height / 2;
    const gradient = context.createLinearGradient(
        centerX - directionX * length / 2, centerY - directionY * length / 2,
        centerX + directionX * length / 2, centerY + directionY * length / 2);
    const period = stops[stops.length - 1].position;
    for (let start = 0; start < length; start += period) {
      stops.forEach(({color, position}, index) => {
        const offset = start + position;
        if (offset <= length) {
          gradient.addColorStop(offset / length, color);
        } else if (stops[index - 1].position + start < length) {
          // Colors are only constant between stops, or change abruptly.
          gradient.addColorStop(1, color);
        }
      });
    }
    context.fillStyle = gradient;
    context.fillRect(x, y, width, height);
  }

  drawBackgroundImage_(
      context, style, x, y, width, height, radius, backgroundPosition) {
    const [borderTop, borderRight, borderBottom, borderLeft] =
        style.borderWidths;
    const areaWidth = width - borderLeft - borderRight;
    const areaHeight = height - borderTop - borderBottom;
    const picture = this.images_.getCssImage(
        style.backgroundImage, areaWidth, areaHeight);
    if (!picture) return;
    const {image} = picture;
    let {width: imageWidth, height: imageHeight} = picture;
    if (style.backgroundSize == 'contain') {
      const ratio =
          Math.min(areaWidth / imageWidth, areaHeight / imageHeight);
      imageWidth *= ratio;
      imageHeight *= ratio;
    } else if (style.backgroundSize != 'auto') {
      const [newWidth, newHeight] =
          style.backgroundSize.split(' ').map(parseFloat);
      imageHeight = newHeight || imageHeight * newWidth / imageWidth;
      imageWidth = newWidth;
    }

    const [positionX, positionY] = backgroundPosition ||
        style.backgroundPosition.split(' ').map((value, index) => {
          if (!value.endsWith('%')) return parseFloat(value);
          return parseFloat(value) / 100 * (index == 0 ?
            areaWidth - imageWidth : areaHeight - imageHeight);
        });
    const left = x + borderLeft + positionX;
    const top = y + borderTop + positionY;
    const [repeatX, repeatY] = {
      'repeat': [true, true], 'repeat-x': [true, false],
      'repeat-y': [false, true], 'no-repeat': [false, false],
    }[style.backgroundRepeat];

    context.save();
    context.beginPath();
    this.addBoxToPath_(context, x, y, width, height, radius);
    context.clip();
    context.imageSmoothingEnabled = !style.isPixelated;
    const isSvg = style.backgroundImage.startsWith('url("data:image/svg');
    // How far the box is into the first repetition of the image that it shows.
    const skipX = x - left - Math.floor((x - left) / imageWidth) * imageWidth;
    const skipY = y - top - Math.floor((y - top) / imageHeight) * imageHeight;
    if (repeatX && repeatY && !isSvg && skipX + width <= imageWidth &&
        skipY + height <= imageHeight) {
      // It only shows a part of a single repetition. Browsers draw it in this
      // way as well, and the result is slightly different than a pattern.
      const ratioX = image.naturalWidth / imageWidth;
      const ratioY = image.naturalHeight / imageHeight;
      const drawPart = extra => {
        const left = Math.min(extra, skipX);
        const top = Math.min(extra, skipY);
        const fullWidth =
            left + width + Math.min(extra, imageWidth - skipX - width);
        const fullHeight =
            top + height + Math.min(extra, imageHeight - skipY - height);
        context.drawImage(image,
            (skipX - left) * ratioX, (skipY - top) * ratioY,
            fullWidth * ratioX, fullHeight * ratioY,
            x - left, y - top, fullWidth, fullHeight);
      };
      const {a: scale, e, f} = context.getTransform();
      const isBetweenPixels = [
        x * scale + e, (x + width) * scale + e,
        y * scale + f, (y + height) * scale + f,
      ].some(value => Math.abs(value - Math.round(value)) > 0.001);
      // Canvases don't draw the pixels that an image only partially covers. So
      // first draw slightly more of it, letting the clipping take care of the
      // edges. The rest is slightly different when drawn like that, so it's
      // then covered by exactly the required part.
      if (isBetweenPixels) drawPart(1 / scale);
      drawPart(0);
    } else if (repeatX && repeatY && !isSvg) {
      const pattern = context.createPattern(image, 'repeat');
      pattern.setTransform(new DOMMatrix([
        imageWidth / image.naturalWidth, 0,
        0, imageHeight / image.naturalHeight,
        left, top,
      ]));
      context.fillStyle = pattern;
      context.fillRect(x, y, width, height);
    } else {
      // Browsers create a pattern from the image as it is in this zoom level.
      const isRepeated = (repeatX && width > imageWidth) ||
          (repeatY && height > imageHeight);
      if (!isRepeated) {
        context.drawImage(image, left, top, imageWidth, imageHeight);
      } else {
        const {a: scale} = context.getTransform();
        const tile = this.getScaledTile_(
            image, Math.max(1, Math.ceil(imageWidth * scale)),
            Math.max(1, Math.ceil(imageHeight * scale)));
        const pattern = context.createPattern(tile, 'repeat');
        pattern.setTransform(new DOMMatrix([
          imageWidth / tile.width, 0, 0, imageHeight / tile.height, left, top,
        ]));
        context.fillStyle = pattern;
        context.fillRect(repeatX ? x : left, repeatY ? y : top,
            repeatX ? width : imageWidth, repeatY ? height : imageHeight);
      }
    }
    context.restore();
  }

  // Returns a canvas with an image in the given size. Only the last size of
  // each image is cached, since all cells are drawn in the same zoom level.
  getScaledTile_(image, width, height) {
    let canvas = this.scaledTiles_.get(image);
    if (canvas && canvas.width == width && canvas.height == height) {
      return canvas;
    }
    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').drawImage(image, 0, 0, width, height);
    this.scaledTiles_.set(image, canvas);
    return canvas;
  }

  drawBorder_(context, style, x, y, width, height, radius) {
    const {borderWidths, borderStyle, borderColor} = style;
    if (!borderColor || borderStyle == 'none') return;
    const [top, right, bottom, left] = borderWidths;
    if (borderStyle == 'dashed') {
      this.drawDashedBorder_(context, style, x, y, width, height, radius);
      return;
    }
    if (radius[0] > top) {
      // All sides have the same width.
      context.strokeStyle = borderColor;
      context.lineWidth = top;
      context.beginPath();
      this.addBoxToPath_(context, x + top / 2, y + top / 2,
          width - top, height - top, radius.map(value => value - top / 2));
      context.stroke();
      return;
    }
    context.fillStyle = borderColor;
    context.beginPath();
    this.addBoxToPath_(context, x, y, width, height, radius);
    context.rect(
        x + left, y + top, width - left - right, height - top - bottom);
    context.fill('evenodd');
  }

  // All sides are assumed to have the same width.
  drawDashedBorder_(context, style, x, y, width, height, radius) {
    const thickness = style.borderWidths[0];
    context.save();
    context.strokeStyle = style.borderColor;
    context.lineWidth = thickness;
    // Matches how Chrome chooses the length of dashes and of the gaps between
    // them. The specification lets browsers decide.
    const dash = thickness * (thickness >= 3 ? 2 : 3);
    const preferredGap = thickness * (thickness >= 3 ? 1 : 2);
    const setDash = (length, isClosed) => {
      const minDashes = Math.floor(
          (isClosed ? length : length + preferredGap) / (dash + preferredGap));
      const getGap = dashes =>
        (length - dashes * dash) / (isClosed ? dashes : dashes - 1);
      const minGap = getGap(minDashes);
      const maxGap = getGap(minDashes + 1);
      const gap = maxGap <= 0 || Math.abs(minGap - preferredGap) <
          Math.abs(maxGap - preferredGap) ? minGap : maxGap;
      context.setLineDash(gap > 0 && isFinite(gap) ? [dash, gap] : []);
    };
    const half = thickness / 2;
    const innerWidth = width - thickness;
    const innerHeight = height - thickness;
    if (radius[0] > thickness) {
      // Drawn twice as thick along the outer edge, without the outer half.
      setDash(2 * (innerWidth + innerHeight) - thickness, true);
      context.beginPath();
      this.addBoxToPath_(context, x, y, width, height, radius);
      context.clip();
      context.lineWidth = 2 * thickness;
      context.stroke();
    } else {
      if (radius[0] > 0) {
        // The corners are still rounded on the outside.
        context.beginPath();
        this.addBoxToPath_(context, x, y, width, height, radius);
        context.clip();
      }
      const drawLine = (x1, y1, x2, y2) => {
        setDash(Math.max(x2 - x1, y2 - y1), false);
        context.beginPath();
        context.moveTo(x1, y1);
        context.lineTo(x2, y2);
        context.stroke();
      };
      drawLine(x, y + half, x + width, y + half);
      drawLine(x, y + height - half, x + width, y + height - half);
      drawLine(x + half, y, x + half, y + height);
      drawLine(x + width - half, y, x + width - half, y + height);
    }
    context.restore();
  }

  // Returns a function that draws what hides the inner parts of thick walls.
  getDrawCover_(element, type) {
    const {view, isEditor, className} = element;
    const style = this.styles_.getElement(view.layer, isEditor, className,
        `wall-cover wall-cover-${type}`);
    if (!style.isVisible) return null;
    // Inside the border of the wall, when it has one.
    const [top, right, bottom, left] = element.style.borderWidths;
    return context => {
      const isInsideGroup = this.groupDepth_ > 0;
      this.drawBox_(context, style,
          (isInsideGroup ? 0 : element.x) + left,
          (isInsideGroup ? 0 : element.y) + top,
          element.width - left - right, element.height - top - bottom);
    };
  }

  // -------------------------------------------------------------------------
  // Content
  // -------------------------------------------------------------------------

  drawSvg_(context, element) {
    const {view, isEditor, className, style, width, height} = element;
    const {cell, layer, content} = view;
    const kind = layer.children[content[ck.kind]];
    const connections = content[ck.connections];
    let svgContent = null;
    if (layer == ct.shapes) {
      svgContent = createShapeSvgContent(kind, cell.role, connections);
    } else if (kind == ct.floors.pit) {
      svgContent = createPitSvgContent(cell.role, connections);
    } else if (kind == ct.elevation.passage) {
      svgContent = createPassageSvgContent(cell.role, connections);
    }
    if (!svgContent) return;
    context.save();
    context.beginPath();
    context.rect(0, 0, width, height);
    context.clip();
    this.styles_.getSvgShapes(layer, isEditor, className, svgContent)
        .forEach(shape => {
          if (shape.fill) {
            context.fillStyle = this.brighten_(shape.fill, style.brightness);
            context.fill(shape.path);
          }
          if (shape.stroke && shape.strokeWidth > 0) {
            context.strokeStyle =
                this.brighten_(shape.stroke, style.brightness);
            context.lineWidth = shape.strokeWidth;
            context.lineJoin = shape.strokeLinejoin;
            context.miterLimit = 4;
            context.setLineDash(shape.strokeDash);
            context.stroke(shape.path);
          }
        });
    context.restore();
  }

  brighten_(color, brightness) {
    if (brightness == 1) return color;
    const [red, green, blue, alpha = 1] =
        color.match(/[\d.]+/g).map(parseFloat);
    const channels =
        [red, green, blue].map(value => Math.min(255, value * brightness));
    return `rgba(${channels.join(', ')}, ${alpha})`;
  }

  // Returns the same as CanvasStyles.getTextLayout, with these widths:
  //   normalWidth: of the element that has the text.
  //   textWidth: of the text's box, which is different if it's rotated.
  getTextLayout(view, isEditor) {
    const {cell, layer, content} = view;
    // The border that appears while hovering shouldn't affect the text.
    const className = this.createClassName_(view, []);
    const {width, height} = this.getRect_(
        cell, content, this.styles_.getElement(layer, isEditor, className));
    const isRotated = !!content[ck.transform];
    const textWidth = isRotated ? height : width;
    const textHeight = isRotated ? width : height;
    const layout = this.styles_.getTextLayout(
        className, String(content[ck.text]), textWidth, textHeight);
    return Object.assign({normalWidth: width, textWidth}, layout);
  }

  drawText_(context, element) {
    const {view, isEditor, style, height} = element;
    const transform = view.content[ck.transform];
    const layout = this.getTextLayout(view, isEditor);
    const {normalWidth, textWidth} = layout;
    const [top, , bottom, left] = style.borderWidths;
    context.save();
    // Centered, even if it doesn't fit.
    context.translate(left + (normalWidth - textWidth) / 2,
        Math.round(top + (height - top - bottom - layout.height) / 2));
    this.rotate_(context, textWidth, layout.height,
        {'r90': Math.PI / 2, 'r270': -Math.PI / 2}[transform]);
    context.font = style.font.replace('FONT_SIZE', layout.fontSize);
    context.textRendering = 'geometricPrecision';
    // The baseline is always drawn at a whole pixel. When it's exactly halfway
    // between two of them, make sure it's the lower one, like for elements.
    const {a, b} = context.getTransform();
    const nudge = 0.01 / Math.hypot(a, b);
    const drawLines = (color, offsetX, offsetY) => {
      context.fillStyle = color;
      layout.lines.forEach(({text, x, y}) => {
        context.fillText(text, x + offsetX, y + offsetY + nudge);
      });
    };
    style.textShadows.forEach(({color, x, y}) => { drawLines(color, x, y); });
    drawLines(style.color, 0, 0);
    context.restore();
  }

  drawImage_(context, element) {
    const {view, isEditor, className, width, height} = element;
    const {layer, content} = view;
    const variation =
        layer.children[content[ck.kind]].children[content[ck.variation]];
    let url = content[ck.image];
    if (content[ck.imageHash]) {
      const icon = this.getGameIcon_(content[ck.imageHash]);
      if (icon) url = icon.path.replace('public/app/', '');
    }
    url = variation.imagePath || url;
    if (!url) return;
    const style = this.styles_.getElement(layer, isEditor, className,
        `image ${(variation.classNames || []).join(' ')}`);
    const image = this.images_.getContentImage(url, style.fill, element);
    if (!image) return;
    const transform = content[ck.transform] || '';
    const draw = target => {
      this.drawTransformedImage_(
          target, image, transform, width, height, style.isPixelated);
    };
    if (url.endsWith('.svg')) {
      const key = [url, style.fill, transform, width, height].join();
      this.drawIcon_(context, key, width, height, draw);
    } else {
      draw(context);
    }
  }

  // There are thousands of icons, so it's slow to search in all of them. In
  // some maps the hash is a string and not a number.
  getGameIcon_(hash) {
    if (!this.gameIcons_) {
      this.gameIcons_ = new Map(
          gameIcons.map(icon => [String(icon.hash), icon]));
    }
    return this.gameIcons_.get(String(hash));
  }

  // Draws an SVG image. Browsers draw all of its shapes again each time, which
  // is slow, and while moving the map the same icon is drawn many times: once
  // for each narrow part of it that becomes visible. So this keeps the result.
  // The key should be different for each different result of the function.
  drawIcon_(context, key, width, height, draw) {
    const {a: scale, b, c, d, e: x, f: y} = context.getTransform();
    // When it's rotated, it might be outside of its area.
    const margin = Math.ceil(Math.max(width, height) * scale / 4) + 2;
    const pixelWidth = Math.ceil(width * scale) + 2 * margin;
    const pixelHeight = Math.ceil(height * scale) + 2 * margin;
    const area = pixelWidth * pixelHeight;
    if (b != 0 || c != 0 || scale != d || area > MAX_ICON_AREA) {
      draw(context);
      return;
    }
    // It has to be copied to a whole pixel, or else it becomes blurry. So the
    // position inside of the pixel is a part of what's kept. It's rounded, so
    // that different cells can use the same one.
    const roundedX = Math.round(x * 16) / 16;
    const roundedY = Math.round(y * 16) / 16;
    const left = Math.floor(roundedX);
    const top = Math.floor(roundedY);
    const offsetX = roundedX - left;
    const offsetY = roundedY - top;
    const fullKey = [key, scale, offsetX, offsetY].join();
    let icon = this.icons_.get(fullKey);
    if (icon) {
      this.icons_.delete(fullKey);
    } else {
      icon = document.createElement('canvas');
      icon.width = pixelWidth;
      icon.height = pixelHeight;
      const iconContext = icon.getContext('2d');
      iconContext.setTransform(
          scale, 0, 0, scale, margin + offsetX, margin + offsetY);
      draw(iconContext);
      this.iconsArea_ += area;
    }
    this.icons_.set(fullKey, icon);
    while (this.iconsArea_ > MAX_ICONS_AREA) {
      const [oldKey, {width, height}] = this.icons_.entries().next().value;
      this.icons_.delete(oldKey);
      this.iconsArea_ -= width * height;
    }
    context.save();
    context.resetTransform();
    context.drawImage(icon, left - margin, top - margin);
    context.restore();
  }

  drawTransformedImage_(
      context, image, transform, width, height, isPixelated) {
    context.save();
    if (transform.startsWith('r')) {
      this.rotate_(context, width, height,
          parseFloat(transform.substr(1)) * Math.PI / 180);
    } else if (transform == 'm') {
      context.translate(width, 0);
      context.scale(-1, 1);
    }
    context.imageSmoothingEnabled = !isPixelated;
    context.drawImage(image, 0, 0, width, height);
    context.restore();
  }

  // -------------------------------------------------------------------------
  // Groups: what's first drawn separately, and only then added to the map
  // -------------------------------------------------------------------------

  // Applies the opacity and the mask of an element to everything that the
  // function draws. When it's called, 0,0 is the top-left corner of the
  // element.
  drawGroup_(context, element, draw) {
    const {style, width, height, maskImage, maskShapes} = element;
    // What's masked is never outside of the element itself, but shadows are.
    const margin = maskImage || maskShapes ? 0 :
      Math.max(1, ...style.boxShadows.map(
          ({blur, spread}) => 2 * blur + spread));
    const transform = context.getTransform();
    const corners = [
      [-margin, -margin], [width + margin, -margin],
      [-margin, height + margin], [width + margin, height + margin],
    ].map(([x, y]) => transform.transformPoint(new DOMPoint(x, y)));
    const xs = corners.map(({x}) => x);
    const ys = corners.map(({y}) => y);
    // Only the part that's inside the canvas is required.
    const left = Math.max(0, Math.floor(Math.min(...xs)));
    const top = Math.max(0, Math.floor(Math.min(...ys)));
    const right = Math.min(context.canvas.width, Math.ceil(Math.max(...xs)));
    const bottom = Math.min(context.canvas.height, Math.ceil(Math.max(...ys)));
    if (right <= left || bottom <= top) return;

    // Draws with the same transform to a temporary canvas.
    const createGroup = drawGroup => {
      const groupContext = this.getGroupContext_(right - left, bottom - top);
      groupContext.save();
      groupContext.setTransform(
          new DOMMatrix().translate(-left, -top).multiply(transform));
      this.groupDepth_++;
      drawGroup(groupContext);
      this.groupDepth_--;
      groupContext.restore();
      return groupContext.canvas;
    };
    const group = createGroup(groupContext => {
      draw(groupContext);
      if (!maskImage && !maskShapes) return;
      const mask = createGroup(maskContext => {
        // What reaches the edge of the wall must do so exactly.
        const box = this.alignToPixels_(maskContext, element);
        maskContext.translate(box.x, box.y);
        maskContext.scale(box.width / width, box.height / height);
        if (maskImage) this.drawMaskImage_(maskContext, maskImage);
        else this.drawMaskShapes_(maskContext, maskShapes);
      });
      groupContext.resetTransform();
      groupContext.globalCompositeOperation = 'destination-in';
      groupContext.drawImage(mask, 0, 0, right - left, bottom - top,
          0, 0, right - left, bottom - top);
      // Edges of elements that are between pixels are partially transparent.
      // In browsers that also applies to each edge of the mask, which makes
      // them even more transparent.
      groupContext.setTransform(
          new DOMMatrix().translate(-left, -top).multiply(transform));
      if (maskImage) {
        const box = this.alignToPixels_(groupContext, element);
        groupContext.fillStyle = 'black';
        groupContext.fillRect(box.x, box.y, box.width, box.height);
      }
    });
    context.save();
    context.resetTransform();
    context.globalAlpha *= style.opacity;
    context.drawImage(group, 0, 0, right - left, bottom - top,
        left, top, right - left, bottom - top);
    context.restore();
  }

  // Returns an empty canvas, which is at least as large as requested.
  // It isn't much larger if it's small, since browsers often copy all of a
  // canvas when a part of it is drawn to another one. That's very slow when
  // done for each of the many cells that are groups, such as curved walls.
  // But browsers smooth edges differently in the tiniest canvases.
  getGroupContext_(width, height) {
    const isSmall = width <= MAX_SMALL_GROUP && height <= MAX_SMALL_GROUP;
    const roundUp = size => 2 ** Math.ceil(Math.log2(Math.max(32, size)));
    const key = this.groupDepth_ +
        (isSmall ? `,${roundUp(width)},${roundUp(height)}` : '');
    if (!this.groupCanvases_.has(key)) {
      const canvas = document.createElement('canvas');
      canvas.width = isSmall ? roundUp(width) : width;
      canvas.height = isSmall ? roundUp(height) : height;
      this.groupCanvases_.set(key, canvas);
    }
    const canvas = this.groupCanvases_.get(key);
    const context = canvas.getContext('2d');
    if (canvas.width < width || canvas.height < height) {
      canvas.width = Math.max(canvas.width, width);
      canvas.height = Math.max(canvas.height, height);
    } else {
      context.clearRect(0, 0, width, height);
    }
    return context;
  }

  drawMaskImage_(context, maskImage) {
    const picture = this.images_.getCssImage(maskImage, 0, 0);
    if (!picture) return;
    context.drawImage(picture.image, 0, 0, picture.width, picture.height);
  }

  // Returns a list of paths, along with whether each of them should be erased.
  // The order matters.
  createMaskShapes_({view, width, height}) {
    const parse = value => (value || '').split('|').filter(shape => shape);
    const included = parse(view.content[ck.clipInclude]);
    const excluded = parse(view.content[ck.clipExclude]);
    const ellipses = included.filter(shape => shape.startsWith('e'));
    const polygons = included.filter(shape => shape.startsWith('p'));
    const shapes = [];
    const add = (shape, isErased) => {
      shapes.push({path: this.createClipPath_(shape), isErased});
    };
    if (ellipses.length == 0 && excluded.length > 0) {
      const path = new Path2D();
      // Slightly larger, since the edges of the element are already soft when
      // they're between pixels.
      path.rect(-10, -10, width + 20, height + 20);
      shapes.push({path, isErased: false});
    }
    ellipses.forEach(shape => { add(shape, false); });
    excluded.forEach(shape => { add(shape, true); });
    polygons.forEach(shape => { add(shape, false); });
    return shapes;
  }

  createClipPath_(shape) {
    const path = new Path2D();
    const numbers = shape.substr(2).split(/[,; ]+/).map(parseFloat);
    if (shape.startsWith('e')) {
      const [radiusX, radiusY, centerX, centerY] = numbers;
      path.ellipse(centerX, centerY, radiusX, radiusY, 0, 0, 2 * Math.PI);
    } else {
      for (let i = 0; i + 1 < numbers.length; i += 2) {
        path.lineTo(numbers[i], numbers[i + 1]);
      }
      path.closePath();
    }
    return path;
  }

  drawMaskShapes_(context, shapes) {
    shapes.forEach(({path, isErased}) => {
      context.globalCompositeOperation =
          isErased ? 'destination-out' : 'source-over';
      context.fill(path);
    });
  }
}
