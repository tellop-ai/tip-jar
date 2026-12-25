import test from 'node:test';
import assert from 'node:assert/strict';
import { localRequest, readSmallObject } from '../lib/local/requests.js';

test('local app requests have their own host and origin', () => {
  const ask = (host, origin) => localRequest(new Request('http://localhost/', { headers: { host, origin } }));
  assert.ok(ask('localhost:3000', 'http://localhost:3000'));
  assert.ok(ask('abcdefghijklmnop.localhost:3300', 'http://abcdefghijklmnop.localhost:3300'));
  assert.ok(ask('a'.repeat(32) + '.invalid', 'app-window://' + 'a'.repeat(32) + '.invalid'));
  assert.equal(ask('example.com', 'http://example.com'), false);
  assert.equal(ask('localhost:3000', 'http://localhost:3001'), false);
});
test('size is measured in bytes even without a length header', async () => {
  const ask = n => readSmallObject(new Request('http://localhost/', { method: 'POST', body: '"'+ 'x'.repeat(n-2) + '"' }));
  for (const n of [8191,8192]) assert.equal((await ask(n)).length, n-2);
  await assert.rejects(ask(8193), RangeError);
});
