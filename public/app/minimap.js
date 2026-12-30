// Renders small pictures of the map, for the list of starred maps.

// The length of the longer side, in pixels. It's shown at half this size, to
// look sharp on high-DPI displays.
const MINIMAP_SIZE = 320;
// The map is first drawn at its actual size, or up to this one if it's larger,
// and only then made smaller. Otherwise parts of the grid would be missing.
const MINIMAP_DRAWING_SIZE = 2048;

// Returns a data URL with a picture of the entire map.
// The map appears exactly as it does to the current user. In particular, what's
// hidden from users who can't edit the map is also hidden in their minimaps.
async function renderMinimap() {
  const {mapWidth, mapHeight} = state.theMap;
  const picture = await state.canvasRenderer.renderPicture({
    scale: Math.min(1, MINIMAP_DRAWING_SIZE / Math.max(mapWidth, mapHeight)),
    isExport: true,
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
