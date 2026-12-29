// Unit tests, these don't require anything to be running.

const {assert} = require('chai');
const {getLastModified, isValidMid} = require('../utils');

describe('getLastModified', () => {
  it('uses the stamp of the full map', () => {
    assert.equal(getLastModified({payload: {fullMap: {props: {m: 5}}}}), 5);
  });

  it('uses the stamp of operations newer than the full map', () => {
    assert.equal(getLastModified({
      payload: {
        fullMap: {props: {m: 5}},
        latestOperation: {i: {n: 1}, p: {m: {o: 0, n: 7}}},
      },
    }), 7);
  });

  it('uses the creation time of maps with no stamps', () => {
    assert.equal(getLastModified({metadata: {created: 3}}), 3);
  });

  it('handles missing and malformed stamps', () => {
    assert.equal(getLastModified({}), 0);
    assert.equal(getLastModified({payload: {fullMap: {ver: '1.0'}}}), 0);
    assert.equal(
        getLastModified({payload: {latestOperation: {i: {n: 1}}}}), 0);
    assert.equal(getLastModified({payload: {fullMap: {props: {m: 'x'}}}}), 0);
  });
});

describe('isValidMid', () => {
  it('accepts map IDs', () => {
    assert.isTrue(isValidMid('m9rgi9fv8rf'));
  });

  it('rejects anything that could lead to another path', () => {
    ['', null, undefined, {}, 5, 'a/b', '../a', 'a.b', 'a#', 'a$', 'a[0]', 'a\n',
      'a'.repeat(201)].forEach(mid => assert.isFalse(isValidMid(mid), mid));
  });
});
