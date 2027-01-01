# Rendering and tool tests

These open the web app in a browser without Firebase, use it with an actual
mouse, keyboard and touch events, and check both the content of the map and how
it looks. They're meant to find what breaks when changing how maps are rendered.

```bash
cd test/e2e
npm install
npx playwright install chromium
npm run test:ui
```

To only run some of them, for example those of the ellipse tool:

```bash
npx mocha --exit --timeout 20000 ui/wall_tools_test.js -g ellipse
```

| File | What it checks |
| --- | --- |
| `rendering_test.js` | A map with a bit of everything, in every theme and several zoom levels |
| `interaction_test.js` | Scrolling, panning, zooming and pinching |
| `*_tools_test.js` | Each of the tools: hovering, clicking and dragging |
| `wall_combinations_test.js` | Walls that are drawn on top of other walls |
| `game_icons_test.js` | The collection of token images, and that it still has everything that existing maps use |
| `phone_test.js` | Using tools with a phone |
| `comparison_test.js` | Every kind of content looks the same with and without a canvas |
| `canvas_test.js` | The rest of what's different with a canvas: zooming, scrolling, sizes of screens and touch |

## Screenshots

The expected images are in `screenshots`. Tools have a single image for each
test, showing the map at several points of time from left to right. They're
created by the code that exports maps as images (see `takeScreenshotInPage` in
`helpers.js`), with tiling disabled.

When an image is different, the expected image, the actual one and the
differences between them are written to `output/dom`, or to `output/canvas` when
rendering to a canvas.

If the change is intentional, or after adding tests, update the screenshots.
This only writes images that are different, so **look at each of them** before
committing:

```bash
npm run update-screenshots
```

The screenshots were created by Chromium on Linux. Other platforms might draw
edges a bit differently; `TOLERANCE` in `helpers.js` is for that.

## Rendering to a canvas

The app is moving from DOM elements to a canvas. It's already the default
everywhere, and adding `canvas=no` to the URL goes back to DOM elements. Tests
use the canvas unless asked otherwise, and it's also what the screenshots are
of. Users shouldn't notice any difference, so all tests can also run without it,
using the same screenshots:

```bash
npm run test:ui:dom
```

Run both, as long as DOM elements can still be used. `comparison_test.js` and
`canvas_test.js` always run with both, and compare what's on the screen.

### Comparing to DOM elements

The stored screenshots are of the canvas, so they can't tell whether it was
right to begin with. `comparison_test.js` takes screenshots of the page with and
without a canvas, and DOM elements are always what's right. Nothing is stored,
so there's nothing to update.

Its maps are created by `comparison_maps.js` from the definitions in
`content.js`, so new kinds of content are tested automatically. They have all of
them in different sizes and directions, in every theme, and also while they're
highlighted or changed. Some maps are random, but always the same. When finding
something that looks different, add it to one of these maps.

What's allowed to be different is in `AREA_TOLERANCE` in `helpers.js`. It's for
each small area rather than for the entire image, since otherwise a letter in
the wrong place is too small to matter. Don't increase it for a failing test.

If DOM elements are ever removed, store the screenshots of DOM elements first.

Browsers draw smoothed edges and shrunk pictures a bit differently in a canvas,
so comparing it to DOM elements allows slightly larger differences, mainly when
zoomed out; see `CANVAS_TOLERANCE` in `helpers.js`. Nothing else uses it.

## Tool tests

Each of these also checks that everything can be undone and redone, and that the
map looks the same as it would to someone who opens it now.

## Known bugs

Tests of existing bugs have a description of the bug as their last argument.
They're expected to fail and are reported as pending. After fixing the bug the
test fails until the description is removed. To see why they fail:

```bash
SHOW_KNOWN_BUGS=1 npm run test:ui
```
