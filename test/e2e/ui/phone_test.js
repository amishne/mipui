// Tests of using tools with phones: what's in the middle of the screen is
// highlighted, and a button at the bottom applies the tool there. The tools
// themselves are the same, so there's only one of each kind.

const assert = require('assert');

const {PHONE, addToolTest, describeState, setUp} = require('./helpers');

describe('phone', () => {
  setUp();

  const context = PHONE;

  addToolTest('adds a wall', {context, tool: ['Walls', 'Wall (auto)']},
      async app => {
        await app.moveToCenter('0,3');
        await app.capture();
        await app.moveToCenter('1,1');
        await app.capture();
        await app.assertUnchanged();
        await app.holdApply('1,1');
        await app.capture();
        await app.assertMap({walls: `
          ...........
          ...........
          ..###......
          ..###......
          ..###......
          ...........
          ...........
          ...........
          ...........`});
      });

  addToolTest('moving while holding continues',
      {context, tool: ['Walls', 'Wall (manual)']}, async app => {
        await app.holdApply('1,1', '1,1.5', '1,2', '1.5,2', '2,2');
        await app.moveToCenter('3,4');
        await app.capture();
        await app.assertMap({walls: `
          ...........
          ...........
          ...........
          ...###.....
          .....#.....
          .....#.....
          ...........
          ...........
          ...........`});
      });

  addToolTest('moving while holding makes rooms larger',
      {context, tool: ['Walls', 'Rectangular Room']}, async app => {
        await app.holdApply('1,1', '1,2', '2,3');
        await app.moveToCenter('0,0');
        await app.capture();
        await app.assertMap({walls: `
          ...........
          ...........
          ..#######..
          ..#.....#..
          ..#.....#..
          ..#.....#..
          ..#######..
          ...........
          ...........`});
      });

  // Here it's the exact position that matters, and not only the cell.
  addToolTest('fills up to a line', {context, tool: ['Debug', 'Line']},
      async app => {
        await app.holdApply('-0.5,-0.5', '1.5,2.5', '3.5,4.5');
        await app.choose('Debug', 'New Paint Bucket');
        await app.moveToCenter('1,3');
        await app.capture();
        await app.holdApply('1,3');
        await app.moveToCenter('2,1');
        await app.capture();
      });

  addToolTest('draws a line between the closest corners',
      {context, tool: ['Debug', 'Line']}, async app => {
        // None of these are corners.
        await app.moveToCenter('0,0');
        await app.capture();
        await app.holdApply('0,0', '1.5,2', '3,3');
        await app.moveToCenter('2,1');
        await app.capture();
      });

  addToolTest('adds a door', {context, tool: ['Separators', 'Single door']},
      async app => {
        await app.moveToCenter('1,1.5');
        await app.capture();
        await app.holdApply('1,1.5');
        await app.moveToCenter('3,3');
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
          contents: {'1,1.5': {separators: 'door.single'}},
        });
      });

  addToolTest('adds a door after tapping a cell',
      {context, tool: ['Separators', 'Single door']}, async app => {
        await app.holdApply('1,1');
        await app.assertUnchanged();
        await app.moveToCenter('1,1.5');
        await app.capture();
        await app.holdApply('1,1.5');
        await app.moveToCenter('3,3');
        await app.capture();
        const {contents} = describeState(await app.state());
        assert.deepStrictEqual(
            contents, {'1,1.5': {separators: 'door.single'}});
      });

  addToolTest('adds a token', {context, tool: ['Tokens', 'Black', 'Upright']},
      async app => {
        await app.holdApply('1,1', '1,2', '2,2');
        await app.moveToCenter('3,4');
        await app.capture();
        const other = {images: 'image.black startCell=1,1'};
        await app.assertMap({contents: {
          '1,1': {images: 'image.black endCell=2,2 imageHash=-663071863'},
          '1,2': other, '2,1': other, '2,2': other,
        }});
      });
});
