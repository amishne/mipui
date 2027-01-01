// Scrollbars for MapViewport. The browser can't show its own, since it's not
// the one that scrolls.
//
// They're above the edges of the map rather than next to it, so they don't
// affect which point is in the middle of the screen.
class MapScrollbars {
  constructor(viewport, parent) {
    this.viewport_ = viewport;
    this.horizontal_ = this.create_(parent, 'horizontal', 'clientX', 'left');
    this.vertical_ = this.create_(parent, 'vertical', 'clientY', 'top');
    createAndAppendDivWithClass(parent, 'map-scrollbar map-scrollbar-corner');
    // Their length also depends on what else is on the screen; see ui.css.
    const observer = new ResizeObserver(() => { this.refresh(); });
    observer.observe(this.horizontal_.track);
    observer.observe(this.vertical_.track);
  }

  // Should be called whenever the visible part of the map, its size or the size
  // of the screen change.
  refresh() {
    const {scale} = state.navigation;
    const {mapWidth, mapHeight} = state.theMap;
    const {x, y, width, height} = this.viewport_;
    const trackWidth = this.horizontal_.track.offsetWidth;
    const trackHeight = this.vertical_.track.offsetHeight;
    this.refreshScrollbar_(
        this.horizontal_, x, mapWidth * scale, width, trackWidth);
    this.refreshScrollbar_(
        this.vertical_, y, mapHeight * scale, height, trackHeight);
    this.horizontal_.thumb.style.width = `${this.horizontal_.thumbLength}px`;
    this.horizontal_.thumb.style.left = `${this.horizontal_.thumbStart}px`;
    this.vertical_.thumb.style.height = `${this.vertical_.thumbLength}px`;
    this.vertical_.thumb.style.top = `${this.vertical_.thumbStart}px`;
  }

  // Position is between 0 and range, like in MapViewport. An entire screen is
  // visible in addition to that range.
  refreshScrollbar_(scrollbar, position, range, screenLength, trackLength) {
    const minThumbLength = 30;
    scrollbar.range = range;
    scrollbar.thumbLength = Math.min(trackLength, Math.max(
        minThumbLength, trackLength * screenLength / (screenLength + range)));
    scrollbar.freeLength = trackLength - scrollbar.thumbLength;
    scrollbar.thumbStart =
        range > 0 ? scrollbar.freeLength * position / range : 0;
  }

  create_(parent, direction, pointerField, edge) {
    const track = createAndAppendDivWithClass(
        parent, `map-scrollbar map-scrollbar-${direction}`);
    const thumb = createAndAppendDivWithClass(track, 'map-scrollbar-thumb');
    const scrollbar =
        {track, thumb, range: 0, thumbLength: 0, freeLength: 0, thumbStart: 0};
    // Where the thumb is being held, in pixels from its start.
    let grabbedAt = null;
    // In mobile mode the entire app is scaled, so a pixel of the track isn't a
    // pixel of the screen.
    const getPointerPosition = event => {
      const rect = track.getBoundingClientRect();
      const appScale = rect.width / track.offsetWidth;
      return (event[pointerField] - rect[edge]) / appScale;
    };
    const drag = event => {
      if (scrollbar.freeLength <= 0) return;
      const position = (getPointerPosition(event) - grabbedAt) *
          scrollbar.range / scrollbar.freeLength;
      if (direction == 'horizontal') {
        this.viewport_.moveTo(position, this.viewport_.y);
      } else {
        this.viewport_.moveTo(this.viewport_.x, position);
      }
    };
    track.addEventListener('pointerdown', event => {
      if (event.button != 0 || grabbedAt != null) return;
      event.preventDefault();
      this.viewport_.stopGliding();
      track.setPointerCapture(event.pointerId);
      track.classList.add('map-scrollbar-dragged');
      grabbedAt = getPointerPosition(event) - scrollbar.thumbStart;
      if (grabbedAt < 0 || grabbedAt > scrollbar.thumbLength) {
        // Outside of the thumb, which jumps to there.
        grabbedAt = scrollbar.thumbLength / 2;
        drag(event);
      }
    });
    track.addEventListener('pointermove', event => {
      if (grabbedAt != null) drag(event);
    });
    // Also happens after lifting the button, no matter where.
    track.addEventListener('lostpointercapture', () => {
      grabbedAt = null;
      track.classList.remove('map-scrollbar-dragged');
    });
    track.addEventListener('wheel', handleWheelEvent);
    return scrollbar;
  }
}
