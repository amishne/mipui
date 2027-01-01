// Renders small pictures of the map, for the list of starred maps.

// The length of the longer side, in pixels. It's shown at half this size, to
// look sharp on high-DPI displays.
const MINIMAP_SIZE = 320;
// The map is first drawn at its actual size, or up to this one if it's larger,
// and only then made smaller. Otherwise there would be visible lines between
// tiles, and parts of the grid would be missing.
const MINIMAP_DRAWING_SIZE = 2048;

// Returns a data URL with a picture of the entire map, or null if the map isn't
// ready yet.
// The map always appears as it does to users who can't edit it, even if the
// current user can. This way the list of maps never reveals what's hidden, for
// example when sharing the screen with players.
async function renderMinimap() {
  const {mapWidth, mapHeight} = state.theMap;
  if (state.canvasRenderer) return await renderMinimapFromCanvas_();
  const tiles = Array.from(state.theMap.tiles.values());
  // Tiles that already have an image are much faster to draw, so if a lot of
  // them don't then the map was probably just loaded and it's worth waiting.
  if (state.tilingCachingEnabled &&
      tiles.filter(tile => !tile.hasValidImage()).length > 20) {
    return null;
  }

  const scale =
      Math.min(1, MINIMAP_DRAWING_SIZE / Math.max(mapWidth, mapHeight));
  const imager = state.tileGridImager.clone({
    scale, margins: 0, disableSmoothing: false,
  });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(mapWidth * scale));
  canvas.height = Math.max(1, Math.round(mapHeight * scale));
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';

  // Whatever is behind the map shows through some of the themes.
  context.fillStyle =
      getComputedStyle(document.getElementById('app')).backgroundColor;
  context.fillRect(0, 0, canvas.width, canvas.height);
  // The floor is the background of the map element, rather than part of tiles.
  const floor = document.getElementById('theMap').cloneNode(false);
  floor.classList.remove('editor-view');
  context.drawImage(
      await imager.node2canvas(floor, mapWidth, mapHeight),
      0, 0, canvas.width, canvas.height);

  // One by one, to not slow down whatever the user is doing. Lower tiles are
  // drawn first.
  tiles.sort((tile1, tile2) => tile1.zIndex - tile2.zIndex);
  for (const tile of tiles) {
    const {image, left, top, width, height} =
        await tile.getReadOnlyImage(imager);
    context.drawImage(
        image, left * scale, top * scale, width * scale, height * scale);
  }
  // JPEG since it's small, and unlike WebP all browsers can create it.
  return shrinkCanvas_(canvas, MINIMAP_SIZE).toDataURL('image/jpeg', 0.8);
}

async function renderMinimapFromCanvas_() {
  const {mapWidth, mapHeight} = state.theMap;
  const picture = await state.canvasRenderer.renderPicture({
    scale: Math.min(1, MINIMAP_DRAWING_SIZE / Math.max(mapWidth, mapHeight)),
    isExport: true,
    isEditor: false,
  });
  // Whatever is behind the map shows through some of the themes.
  const context = picture.getContext('2d');
  context.globalCompositeOperation = 'destination-over';
  context.fillStyle =
      getComputedStyle(document.getElementById('app')).backgroundColor;
  context.fillRect(0, 0, picture.width, picture.height);
  // JPEG since it's small, and unlike WebP all browsers can create it.
  return shrinkCanvas_(picture, MINIMAP_SIZE).toDataURL('image/jpeg', 0.8);
}

// Shrinks a canvas until its longer side is at most the given size. Never by
// more than half at once, since some browsers skip pixels otherwise.
function shrinkCanvas_(canvas, size) {
  const ratio = Math.max(canvas.width, canvas.height) / size;
  if (ratio <= 1) return canvas;
  const step = Math.min(2, ratio);
  const result = document.createElement('canvas');
  result.width = Math.max(1, Math.round(canvas.width / step));
  result.height = Math.max(1, Math.round(canvas.height / step));
  const context = result.getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.drawImage(canvas, 0, 0, result.width, result.height);
  return shrinkCanvas_(result, size);
}
