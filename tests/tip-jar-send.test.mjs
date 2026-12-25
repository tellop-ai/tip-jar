/**
 * Sending a tip from start to finish, with the page, the wallet and the
 * network all stood in for.
 *
 * `sendTip` goes through three steps: it builds the tip, asks the visitor's
 * Varial wallet to sign it, then sends it. Held here: what the visitor typed
 * in the form's boxes is what the wallet is asked to sign; the wallet is handed
 * exactly the tip that was built, note included, for the test network; what
 * is sent is what the wallet signed; a "no" in the wallet sends nothing; when
 * the network says a clear no after the visitor approved, the reason is
 * named; and when the network does not tell what became of the tip, the
 * answer is "it may still arrive", never "try again", and the wallet is asked
 * for no other tip until its end is known.
 * (Inside Tellop's preview no wallet is asked at all: the kit's own check,
 * `tests/stellar-freighter-browser.test.mjs`, holds `signWithWallet` to that.)
 *
 * The wallet's library talks to the extension by `window.postMessage` and
 * decides once, as it loads, whether it is in a browser. So the stand-in
 * `window` is set first, and the library is imported after it, as
 * `tests/stellar-freighter-browser.test.mjs` does for the kit's own wallet
 * checks. Nothing here reaches the network.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { TransactionBuilder } from '@stellar/stellar-sdk';

import {
  ENDPOINTS,
  FRIEND,
  HORIZON,
  TESTNET_NAME,
  WALLET,
  captureConsole,
  horizonAccount,
  horizonTransaction,
  horizonTransactionFailed,
  installFakeNetwork,
  readBack,
} from './fixtures/stellar/fake-network.mjs';

const VISITOR = WALLET.publicKey();
const JAR = FRIEND.publicKey();
const ONE_UNIT = BigInt(10_000_000);

/** The names the wallet's library and its extension call each other by. */
const ASKED_BY_PAGE = 'FREIGHTER_EXTERNAL_MSG_REQUEST';
const ANSWERED_BY_WALLET = 'FREIGHTER_EXTERNAL_MSG_RESPONSE';

const OWN_BROWSER = Object.freeze({ protocol: 'http:', origin: 'http://tip-jar.localhost:3000' });

const listeners = new Set();
const asked = [];
/** What the page keeps in the browser. */
const kept = new Map();
let approves = true;

/** A wallet that is installed, set to the test network, and signs as the visitor unless told to say no. */
function walletAnswer(message) {
  switch (message.type) {
    case 'REQUEST_CONNECTION_STATUS':
      return { isConnected: true };
    case 'REQUEST_NETWORK_DETAILS':
      return { networkDetails: { network: 'TESTNET', networkPassphrase: TESTNET_NAME, networkUrl: 'https://horizon-testnet.stellar.org' } };
    case 'SUBMIT_TRANSACTION': {
      if (!approves) return { apiError: { code: -4, message: 'The user rejected this request.' } };
      const signing = TransactionBuilder.fromXDR(message.transactionXdr, message.networkPassphrase);
      signing.sign(WALLET);
      return { signedTransaction: signing.toXDR(), signerAddress: VISITOR };
    }
    default:
      return {};
  }
}

const page = {
  location: OWN_BROWSER,
  localStorage: {
    getItem: (name) => kept.get(name) ?? null,
    setItem: (name, value) => kept.set(name, value),
    removeItem: (name) => kept.delete(name),
  },
  postMessage(message) {
    if (message?.source !== ASKED_BY_PAGE) return;
    asked.push(message);
    const reply = walletAnswer(message);
    setImmediate(() => {
      for (const listener of [...listeners]) {
        listener({ source: page, data: { source: ANSWERED_BY_WALLET, messagedId: message.messageId, ...reply } });
      }
    });
  },
  addEventListener(type, listener) {
    if (type === 'message') listeners.add(listener);
  },
  removeEventListener(type, listener) {
    listeners.delete(listener);
  },
};
globalThis.window = page;

const { sendTip } = await import('../lib/stellar/tip-jar.ts');
const { tipToSend } = await import('../app/tip-press.ts');

/** Sends one tip from the page, and answers how it went: its stages, the network's requests, the result. */
async function tipIn({ approve = true, note = 'Afiyet olsun ☕', tip = { from: VISITOR, jar: JAR, stroops: ONE_UNIT, note } }, answerSend) {
  approves = approve;
  asked.length = 0;
  const network = installFakeNetwork();
  const quiet = captureConsole();
  const stages = [];
  let sent;
  try {
    network.horizon(`accounts/${VISITOR}`, () => horizonAccount(WALLET));
    network.horizon(`accounts/${JAR}`, () => horizonAccount(FRIEND));
    if (answerSend !== undefined) network.horizon('transactions', answerSend);
    sent = await sendTip(tip, (stage) => stages.push(stage), ENDPOINTS);
  } finally {
    quiet.restore();
    network.restore();
  }
  assert.deepEqual(quiet.seen, [], 'nothing was written to the console');
  assert.deepEqual(network.unexpected, [], 'every request went to an address the stand-in answers');
  return { sent, stages, requests: network.requests };
}

const signRequest = () => asked.find((message) => message.type === 'SUBMIT_TRANSACTION');

test('a tip is built, signed in the wallet and sent: the note the visitor wrote is what goes out', async () => {
  let hash;
  const { sent, stages, requests } = await tipIn({}, (request) => {
    hash = readBack(new URLSearchParams(request.body).get('tx')).hash().toString('hex');
    return horizonTransaction(hash);
  });
  assert.deepEqual(sent, { ok: true, hash });
  assert.deepEqual(stages, ['preparing', 'approving', 'sending']);

  // The wallet was handed the tip itself, for the test network, to sign as the visitor.
  const handed = signRequest();
  assert.equal(handed.networkPassphrase, TESTNET_NAME);
  assert.equal(handed.accountToSign, VISITOR);
  const tip = readBack(handed.transactionXdr);
  assert.equal(tip.operations[0].destination, JAR);
  assert.equal(tip.operations[0].amount, '1.0000000');
  assert.equal(Buffer.from(tip.memo.value).toString('utf8'), 'Afiyet olsun ☕');

  // Two questions (the visitor's wallet, the jar's), then one send, and what was sent is what the wallet signed.
  assert.deepEqual(requests.map((request) => `${request.method} ${request.url}`), [
    `GET ${HORIZON}/accounts/${VISITOR}`,
    `GET ${HORIZON}/accounts/${JAR}`,
    `POST ${HORIZON}/transactions`,
  ]);
  const sentTip = readBack(new URLSearchParams(requests[2].body).get('tx'));
  assert.equal(sentTip.signatures.length, 1);
  assert.equal(sentTip.hash().toString('hex'), tip.hash().toString('hex'));
});

test('what the visitor typed is what the wallet is asked to sign: from the form’s boxes to the payment', async () => {
  // Typed by a reader of Turkish: two and a half test XLM, and a note with spaces around it.
  const typed = { locale: 'tr', amount: '2,5', note: '  Şerefe, eline sağlık!  ' };
  const tip = tipToSend({ ...typed, from: VISITOR, busy: false, jar: { walletAddress: JAR, title: 'Kahve kasası', thanks: 'Sağ ol!' }, outcome: null });
  let hash;
  const { sent } = await tipIn({ tip }, (request) => {
    hash = readBack(new URLSearchParams(request.body).get('tx')).hash().toString('hex');
    return horizonTransaction(hash);
  });
  assert.deepEqual(sent, { ok: true, hash });

  const handed = readBack(signRequest().transactionXdr);
  assert.equal(handed.source, VISITOR, 'the visitor pays');
  assert.equal(handed.operations.length, 1);
  assert.equal(handed.operations[0].type, 'payment');
  assert.equal(handed.operations[0].destination, JAR, 'the jar receives');
  assert.equal(handed.operations[0].amount, '2.5000000');
  assert.equal(Buffer.from(handed.memo.value).toString('utf8'), 'Şerefe, eline sağlık!');
  assert.equal(handed.fee, '10000', 'at the kit’s own fee, 0.001 test XLM at most');
});

test('a "no" in the wallet sends nothing', async () => {
  const { sent, stages, requests } = await tipIn({ approve: false });
  assert.deepEqual(sent, { ok: false, reason: 'declined', hash: null });
  assert.deepEqual(stages, ['preparing', 'approving']);
  assert.deepEqual(requests.map((request) => request.method), ['GET', 'GET']);
});

test('when the network says no after the visitor approved, the reason is named and the reference code kept', async () => {
  // The jar's own wallet has no test money yet, so it cannot receive a payment.
  const refused = await tipIn({}, () => horizonTransactionFailed({ transaction: 'tx_failed', operations: ['op_no_destination'] }));
  assert.equal(refused.sent.ok, false);
  assert.equal(refused.sent.reason, 'destination-not-funded');
  assert.equal(refused.sent.hash, readBack(signRequest().transactionXdr).hash().toString('hex'));
  assert.deepEqual(refused.stages, ['preparing', 'approving', 'sending']);

});

test('when the network does not tell what became of a sent tip, it may still arrive: never "try again"', async () => {
  // The visitor approved and the tip was handed over. Each of these answers leaves its fate unknown,
  // and a second tip sent now could make the visitor pay twice.
  const untold = [
    ['the network stopped waiting', () => new Response('{"status":504}', { status: 504 })],
    ['the connection broke after the tip left', () => Promise.reject(new TypeError('fetch failed'))],
    ['the network’s service failed', () => new Response('{"status":500}', { status: 500 })],
    ['a gateway failed with a page of its own', () => new Response('<html>Bad Gateway</html>', { status: 502 })],
    ['the network’s service was not there', () => new Response('{"status":503}', { status: 503 })],
    ['an answer this app does not know', () => new Response('{"status":400}', { status: 400 })],
    ['another answer this app does not know', () => new Response('{}', { status: 404 })],
  ];
  for (const [label, answer] of untold) {
    const { sent, stages, requests } = await tipIn({}, answer);
    assert.deepEqual(sent, { ok: false, reason: 'still-pending', hash: readBack(signRequest().transactionXdr).hash().toString('hex') }, label);
    assert.deepEqual(stages, ['preparing', 'approving', 'sending'], label);
    assert.equal(requests.filter((request) => request.method === 'POST').length, 1, `${label}: sent once, never again by itself`);

    // Another tip, as long as nobody knows how this one ended: nothing is asked of the wallet or the network.
    const second = await tipIn({}, answer);
    assert.deepEqual(second.sent, { ok: false, reason: 'another-change', hash: sent.hash }, label);
    assert.deepEqual([second.stages, second.requests, asked], [[], [], []], label);
    kept.clear();
  }
});

test('a clear "no" from the network after the visitor approved is not "it may still arrive"', async () => {
  const clear = [
    [() => new Response('{"status":429}', { status: 429 }), 'busy'],
    [() => horizonTransactionFailed({ transaction: 'tx_bad_seq', operations: [] }), 'out-of-date'],
    [() => horizonTransactionFailed({ transaction: 'tx_too_late', operations: [] }), 'expired'],
    [() => horizonTransactionFailed({ transaction: 'tx_insufficient_fee', operations: [] }), 'fee-too-low'],
    [() => horizonTransactionFailed({ transaction: 'tx_failed', operations: ['op_underfunded'] }), 'not-enough-test-money'],
    [() => horizonTransactionFailed({ transaction: 'tx_failed', operations: ['op_something_new'] }), 'rejected'],
  ];
  for (const [answer, reason] of clear) {
    const { sent } = await tipIn({}, answer);
    assert.equal(sent.ok, false);
    assert.equal(sent.reason, reason);
  }
});
