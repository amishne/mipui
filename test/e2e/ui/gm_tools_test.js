// Tests of the tools in the "GM Tools" menu.

const assert = require('assert');

const {addToolTest, describeState, setUp} = require('./helpers');

const mask = {mask: 'hidden.black'};

const ROOMS = `
  ###############
  #.....#.......#
  #.....#.......#
  #.....#.......#
  #.............#
  #.............#
  #.....#.......#
  #.....#.......#
  #.....#.......#
  ###############
  #.............#
  #.............#
  #.............#
  #.............#
  ###############`;

// The cells that are hidden.
const getHidden = async app => {
  const {contents} = describeState(await app.state());
  return Object.keys(contents).filter(cell => contents[cell].mask);
};

describe('gm tools', () => {
  setUp();

  describe('sight', () => {
    const tool = ['GM Tools', 'Reveal cells in line of sight'];

    addToolTest('hides everything else', {tool, map: {walls: ROOMS}},
        async app => {
          await app.hover('1,0');
          await app.capture();
          await app.assertUnchanged();
          await app.click('1,0');
          await app.leave();
          await app.capture();
          const hidden = await getHidden(app);
          for (const cell of ['0,0', '1,1', '1,2', '2,2']) {
            assert(!hidden.includes(cell), `${cell} should be visible`);
          }
          for (const cell of ['5,0', '5,5']) {
            assert(hidden.includes(cell), `${cell} should be hidden`);
          }
        });

    addToolTest('dragging reveals more', {tool, map: {walls: ROOMS}},
        async app => {
          await app.click('1,0');
          await app.hover('2,2');
          await app.capture();
          await app.drag('2,2', '2,3', '1,4');
          await app.leave();
          await app.capture();
        });

    addToolTest('is limited by its range', {tool, map: {walls: ROOMS}},
        async app => {
          await app.page.evaluate(() => { state.currentSightRange = 2; });
          await app.hover('6,3');
          await app.capture();
          await app.click('6,3');
          await app.leave();
          await app.capture();
        });

    addToolTest('is blocked by doors but not by windows', {tool, map: {
      walls: `
        ...........
        ...........
        ..#######..
        ..#...#....
        ..#...#....
        ..#...#....
        ..#######..
        ...........
        ...........`,
      contents: {
        '1,0.5': {separators: 'door.single'},
        '1,2.5': {separators: 'window.generic'},
      },
    }}, async app => {
      await app.hover('1,1');
      await app.capture();
      await app.click('1,1');
      await app.leave();
      await app.capture();
    });
  });

  describe('hiding', () => {
    const tool = ['GM Tools', 'Hide / reveal single cell'];

    addToolTest('hides cells', {tool}, async app => {
      await app.hover('1,1');
      await app.capture();
      await app.assertUnchanged();
      await app.click('1,1');
      await app.drag('2,2', '2,2.5', '2,3');
      await app.leave();
      await app.capture();
      await app.assertMap(
          {contents: {'1,1': mask, '2,2': mask, '2,2.5': mask, '2,3': mask}});
    });

    addToolTest('reveals cells', {
      tool,
      map: {contents: {'1,1': mask, '1,1.5': mask, '1,2': mask, '2,3': mask}},
    }, async app => {
      await app.hover('2,3');
      await app.capture();
      await app.click('2,3');
      await app.drag('1,1', '1,1.5');
      await app.leave();
      await app.capture();
      await app.assertMap({contents: {'1,2': mask}});
    });

    addToolTest('hides and reveals everything', {tool}, async app => {
      await app.choose('GM Tools', 'Hide All');
      await app.capture();
      assert.equal((await getHidden(app)).length, 9 * 11);
      await app.choose('GM Tools', 'Reveal All');
      await app.capture();
      await app.assertUnchanged();
    });
  });

  describe('region', () => {
    const tool = ['GM Tools', 'Region'];

    addToolTest('marks and unmarks cells', {tool}, async app => {
      const region = {gmoverlay: 'shape.square'};
      await app.hover('1,1');
      await app.capture();
      await app.drag('1,1', '1,1.5', '1,2');
      await app.leave();
      await app.capture();
      await app.assertMap(
          {contents: {'1,1': region, '1,1.5': region, '1,2': region}});
      await app.hover('1,1');
      await app.capture();
      await app.click('1,1');
      await app.leave();
      await app.capture();
      await app.assertMap({contents: {'1,1.5': region, '1,2': region}});
    });
  });

  describe('hidden things', () => {
    addToolTest('adds a note', {tool: ['GM Tools', 'DM Note']}, async app => {
      await app.press('1,1');
      await app.hover('1,3');
      await app.capture();
      await app.release();
      await app.type('Trap');
      await app.capture();
      await app.pressKey('Enter');
      await app.leave();
      await app.capture();
      await app.assertMap({contents: {
        '1,1': {text: 'gmNote.standard endCell=1,3 text=Trap'},
        '1,2': {text: 'gmNote.standard startCell=1,1'},
        '1,3': {text: 'gmNote.standard startCell=1,1'},
      }});
    });

    addToolTest('adds a hidden door',
        {tool: ['GM Tools', 'Hidden Secret door']}, async app => {
          await app.hover('1,1.5');
          await app.capture();
          await app.click('1,1.5');
          await app.leave();
          await app.capture();
          await app.assertMap({
            walls: `
              ...........
              ...........
              ....#......
              ....#......
              ....#......
              ...........
              ...........
              ...........
              ...........`,
            contents: {'1,1.5': {separators: 'door.hiddenSecret'}},
          });
        });

    addToolTest('adds a hidden passage',
        {tool: ['GM Tools', 'Hidden Passage']}, async app => {
          await app.hover('1,1');
          await app.capture();
          await app.drag('1,1', '1,1.5', '1,2');
          await app.leave();
          await app.capture();
          await app.assertMap({contents: {
            '1,1': {elevation: 'passage.hidden connections=2'},
            '1,1.5': {elevation: 'passage.hidden connections=10'},
            '1,2': {elevation: 'passage.hidden connections=8'},
          }});
        });

    addToolTest('hides text and secret doors', {map: {contents: {
      '0,1.5': {separators: 'door.secret'},
      '2,1.5': {separators: 'door.single'},
      '1,1': {text: 'text.standard endCell=1,2 text=Trap'},
      '1,2': {text: 'text.standard startCell=1,1'},
    }}}, async app => {
      await app.capture();
      await app.choose('GM Tools', 'Hide text & secret doors');
      await app.leave();
      await app.capture();
      await app.assertMap({contents: {
        '0,1.5': {separators: 'door.hiddenSecret'},
        '2,1.5': {separators: 'door.single'},
        '1,1': {text: 'gmNote.standard endCell=1,2 text=Trap'},
        '1,2': {text: 'gmNote.standard startCell=1,1'},
      }});
    });
  });
});
