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
| `phone_test.js` | Using tools with a phone |
| `canvas_test.js` | What's on the screen, only redrawing what changed, and exporting |

## Screenshots

The expected images are in `screenshots`. Tools have a single image for each
test, showing the map at several points of time from left to right. They're
created by the code that exports maps as images, plus widgets and highlights; see
`takeScreenshotInPage` in `helpers.js`.

When an image is different, the expected image, the actual one and the
differences between them are written to `output`.

If the change is intentional, or after adding tests, update the screenshots.
This only writes images that are different, so **look at each of them** before
committing:

```bash
npm run update-screenshots
```

Most of the screenshots were created when the map was still made of DOM elements,
by Chromium on Linux. Browsers draw smoothed edges and shrunk pictures a bit
differently in a canvas, and that's also the case for other platforms, so small
differences are allowed; see `SCREENSHOT_TOLERANCE` in `helpers.js`.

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
