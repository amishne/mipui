// Runs the test pages, which can also be opened directly in a browser.

const assert = require('assert');
const path = require('path');
const {pathToFileURL} = require('url');
const {chromium} = require('playwright');
const {ROOT, waitFor} = require('./helpers');

describe('test pages', () => {
  let browser;
  before(async () => { browser = await chromium.launch(); });
  after(() => browser.close());

  for (const name of ['harness_test', 'operation_center_test', 'auth_test']) {
    it(name, async () => {
      const page = await browser.newPage();
      await page.goto(
          pathToFileURL(path.join(ROOT, 'test', `${name}.html`)).href);
      const results = await waitFor('all tests are completed', () =>
        page.evaluate(() => {
          const results = suiteTests_.slice(1).map(test =>
            (test.element ? test.element.textContent : 'running'));
          return results.some(result => /running/.test(result)) ?
            null : results;
        }));
      assert(results.length > 0);
      assert.deepStrictEqual(
          results.filter(result => !/passed/.test(result)), []);
    });
  }
});
