/**
 * A wallet that the person connected on an earlier visit stays connected as the
 * page loads (`app/wallet-at-load.ts`), and Varial is asked to connect only on a press.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { walletAtLoad } from '../app/wallet-at-load.ts';

const ME = 'GDQERENWDDSQZS7R7WKHZI3BSOYMV3FSWR7TFUYFTKQ447PIX6NREOJM';

test('a wallet connected before is connected as the page loads, on the test network or not', () => {
  assert.deepEqual(walletAtLoad({ available: false }), { kind: 'missing' });
  assert.deepEqual(walletAtLoad({ available: true, connected: false }), { kind: 'ready', problem: null });
  assert.deepEqual(walletAtLoad({ available: true, connected: true, address: ME, network: 'testnet' }), { kind: 'connected', address: ME });
  assert.deepEqual(walletAtLoad({ available: true, connected: true, address: ME, network: 'other' }), { kind: 'wrong-network', address: ME, busy: false });
});

for (const file of ['app/wallet-card.tsx']) {
  test(`${file} reads the wallet's answer with walletAtLoad() as the page loads`, () => {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.match(source, /walletAtLoad\(status\)/u);
    assert.doesNotMatch(source, /status\.available\s*\?/u, 'it still uses only whether Varial is here');
  });
}
