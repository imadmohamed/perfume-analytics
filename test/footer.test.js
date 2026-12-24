'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
test('the footer states the same delivery price the bag charges, and links to guides that exist', () => {
  const js = read('public/store/store.js'), [, over, fee] = read('server/services/commerce.js').match(/FREE_DELIVERY_OVER = (\d+), DELIVERY_FEE = (\d+)/);
  assert.ok(js.includes(`Free delivery over LKR ${(+over).toLocaleString('en-US')}`) && js.includes(`LKR ${fee} for smaller orders`));
  const posts = fs.readdirSync(path.join(__dirname, '../server/content/blog')).map((x) => x.replace(/^\d+-|\.md$/g, ''));
  for (const [, slug] of js.matchAll(/li\('\/blog\/([^']+)'/g)) assert.ok(posts.includes(slug), slug);
});
