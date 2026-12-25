/**
 * When the jar's tips are read from the public record, and what each reading
 * asks for (`app/tips-reading.ts`).
 *
 * Held here:
 *  - nothing is read until a press: making the reader asks nothing, and so
 *    does telling it the count of tips it already knows (AGENTS.md rule 3);
 *  - a press reads the newest page of this jar's own wallet;
 *  - "Show older" reads from the place the last page ended, only when there
 *    is one and nothing is being read;
 *  - a tip that went through reads the newest page again, once;
 *  - an answer that comes late never replaces a newer one;
 *  - a reading that fails is shown as a reason, never thrown.
 *
 * The record is a stand-in handed to the reader, so nothing reaches the
 * network. One check lets the reader use its own way to the record, against
 * the fake network, to hold that it is the app's `loadTips`.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { followTips } from '../app/tips-reading.ts';
import { TESTNET } from '../lib/stellar/network.ts';
import { FRIEND, WALLET, captureConsole, installFakeNetwork } from './fixtures/stellar/fake-network.mjs';
import { referenceOf } from './fixtures/tip-jar/payments.mjs';

const JAR = FRIEND.publicKey();

/** A tip as `loadTips` answers it, made from a small number. */
function tip(place) {
  return { id: String(place), from: WALLET.publicKey(), stroops: BigInt(10_000_000), note: `tip ${place}`, sentAt: '2026-12-04T19:21:07Z', hash: referenceOf(place) };
}

const listed = (tips, older = null) => ({ ok: true, state: 'listed', tips, older });

/** Lets every answer that was given reach the reader. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** A reader over a stand-in record: `asked` holds every question, and `answer(n, ...)` answers the n-th one. */
function reader(sentSoFar = 0) {
  const asked = [];
  const waiting = [];
  const shown = [];
  const read = (jar, older) => {
    asked.push({ jar, older });
    return new Promise((resolve, reject) => waiting.push({ resolve, reject }));
  };
  const tips = followTips(JAR, sentSoFar, (state) => shown.push(state), read);
  return {
    tips,
    asked,
    shown,
    last: () => shown.at(-1),
    async answer(question, reading) {
      waiting[question].resolve(reading);
      await settle();
    },
    async fail(question) {
      waiting[question].reject(new Error('the record broke'));
      await settle();
    },
  };
}

test('nothing is read until a press: making the reader, and a count it already knows, ask nothing', async () => {
  for (const sentSoFar of [0, 3]) {
    const list = reader(sentSoFar);
    // The card is drawn, and drawn again: each time it tells the reader the same count.
    list.tips.tipsSent(sentSoFar);
    list.tips.tipsSent(sentSoFar);
    list.tips.older();
    await settle();
    assert.deepEqual(list.asked, []);
    assert.deepEqual(list.shown, [], 'the list still shows "not asked yet"');
  }
});

test('a press reads the newest page of the jar’s own wallet, and shows its answer', async () => {
  const list = reader();
  list.tips.newest();
  assert.deepEqual(list.asked, [{ jar: JAR, older: null }]);
  assert.deepEqual(list.last(), { kind: 'reading' });
  await list.answer(0, listed([tip(9), tip(8)]));
  assert.deepEqual(list.last(), { kind: 'listed', tips: [tip(9), tip(8)], older: null, reading: null, problem: null });
  assert.equal(list.asked.length, 1, 'one press, one question');
});

test('"Show older" reads from the place the last page ended, once, and adds what it finds', async () => {
  const list = reader();
  list.tips.newest();
  await list.answer(0, listed([tip(9)], '481'));

  list.tips.older();
  assert.deepEqual(list.asked[1], { jar: JAR, older: '481' });
  assert.equal(list.last().reading, 'older');
  // A second press while the page is being read asks nothing more.
  list.tips.older();
  assert.equal(list.asked.length, 2);

  await list.answer(1, listed([tip(7)], '300'));
  assert.deepEqual(list.last().tips, [tip(9), tip(7)]);
  // The next press goes on from where that page ended, never from the start again.
  list.tips.older();
  assert.deepEqual(list.asked[2], { jar: JAR, older: '300' });
  await list.answer(2, listed([tip(5)], null));
  assert.deepEqual(list.last().tips, [tip(9), tip(7), tip(5)]);

  // The record has nothing older: a press asks nothing.
  list.tips.older();
  assert.equal(list.asked.length, 3);
});

test('"Show older" asks nothing before the list was read, and nothing while the newest page is read', async () => {
  const list = reader();
  list.tips.older();
  list.tips.newest();
  list.tips.older();
  assert.deepEqual(list.asked, [{ jar: JAR, older: null }]);
  await list.answer(0, { ok: true, state: 'not-funded' });
  list.tips.older();
  assert.equal(list.asked.length, 1);
  assert.deepEqual(list.last(), { kind: 'not-funded' });
});

test('a tip that went through reads the newest page again, once', async () => {
  const list = reader(0);
  list.tips.tipsSent(1);
  assert.deepEqual(list.asked, [{ jar: JAR, older: null }]);
  // The card is drawn again with the same count: no second reading.
  list.tips.tipsSent(1);
  list.tips.tipsSent(1);
  assert.equal(list.asked.length, 1);
  await list.answer(0, listed([tip(9)]));

  list.tips.tipsSent(2);
  assert.deepEqual(list.asked[1], { jar: JAR, older: null });
  // Tips already on the page stay while the newest page is read again.
  assert.deepEqual(list.last().tips, [tip(9)]);
  assert.equal(list.last().reading, 'newest');
  await list.answer(1, listed([tip(10), tip(9)]));
  assert.deepEqual(list.last().tips, [tip(10), tip(9)]);

  // A count that did not go up asks nothing.
  list.tips.tipsSent(2);
  list.tips.tipsSent(1);
  assert.equal(list.asked.length, 2);
});

test('an answer that comes late never replaces a newer one', async () => {
  const list = reader();
  list.tips.newest();
  list.tips.newest();
  assert.equal(list.asked.length, 2);
  // The second reading answers first; then the first one's answer arrives, and is dropped.
  await list.answer(1, listed([tip(10), tip(9)]));
  await list.answer(0, listed([tip(9)]));
  assert.deepEqual(list.last().tips, [tip(10), tip(9)]);

  // An older page is on its way when a tip goes through: the newest page wins, the late older page is dropped.
  const other = reader();
  other.tips.newest();
  await other.answer(0, listed([tip(9)], '481'));
  other.tips.older();
  other.tips.tipsSent(1);
  await other.answer(2, listed([tip(10), tip(9)], '481'));
  await other.answer(1, listed([tip(7)], null));
  assert.deepEqual(other.last(), { kind: 'listed', tips: [tip(10), tip(9)], older: '481', reading: null, problem: null });
});

test('a reading that fails is shown as its reason, and tips on the page stay', async () => {
  const list = reader();
  list.tips.newest();
  await list.answer(0, { ok: false, reason: 'busy' });
  assert.deepEqual(list.last(), { kind: 'problem', reason: 'busy' });

  // "Try again" reads the newest page once more.
  list.tips.newest();
  assert.deepEqual(list.asked[1], { jar: JAR, older: null });
  await list.answer(1, listed([tip(9)], '481'));

  // A reading that breaks outright is an answer the app did not expect, never an error thrown at the page.
  list.tips.older();
  await list.fail(2);
  assert.deepEqual(list.last(), { kind: 'listed', tips: [tip(9)], older: '481', reading: null, problem: { page: 'older', reason: 'unexpected-answer' } });
  // The older page can be asked for again, from the same place.
  list.tips.older();
  assert.deepEqual(list.asked[3], { jar: JAR, older: '481' });
});

test('left to itself, the reader reads the record through the app’s own call, from Stellar’s test network', async () => {
  const network = installFakeNetwork();
  const quiet = captureConsole();
  const shown = [];
  try {
    const tips = followTips(JAR, 0, (state) => shown.push(state));
    await settle();
    assert.deepEqual(network.requests, [], 'making the reader asked the network something');
    tips.newest();
    await settle();
  } finally {
    quiet.restore();
    network.restore();
  }
  assert.deepEqual(quiet.seen, []);
  assert.equal(network.requests.length, 2);
  const asked = new URL(network.requests[0].url);
  const smaller = new URL(network.requests[1].url);
  assert.equal(asked.searchParams.get('join'), 'transactions');
  assert.equal(smaller.origin + smaller.pathname, asked.origin + asked.pathname);
  assert.deepEqual([...smaller.searchParams], [['order', 'desc'], ['limit', '2']]);
  assert.equal(`${asked.origin}${asked.pathname}`, `${TESTNET.horizonUrl}/accounts/${JAR}/payments`);
  assert.equal(asked.searchParams.get('order'), 'desc');
  assert.equal(asked.searchParams.get('cursor'), null, 'the newest page starts from no place');
  // Nothing answers in a check, so the list shows the reason: the test network could not be reached.
  assert.deepEqual(shown.at(-1), { kind: 'problem', reason: 'unreachable' });
});
