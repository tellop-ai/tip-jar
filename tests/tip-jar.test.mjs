/**
 * A tip and the jar's list of tips, against a stand-in for Stellar's test network.
 *
 * What is held here, in the order a visitor meets it:
 *
 *  - a note is counted in bytes, never in letters, and the limit is 28;
 *  - a tip is the kit's own payment with the note added: for the test network,
 *    to the jar, for the right amount, at the kit's own fee, unsigned, and
 *    refused before any request when a wallet, the amount or the note is wrong;
 *  - a jar whose wallet the network does not know cannot receive, so its tip
 *    is refused before the visitor's wallet is asked to approve anything;
 *  - without a wallet nothing is signed and nothing is sent;
 *  - the jar's tips are read from the public record, newest first: only a
 *    plain payment of test money to the jar counts (never a contract's call, a
 *    swap or a wallet emptied into the jar), each note is cleaned before a
 *    page shows it, and "older" is a place the library builds the next request
 *    from;
 *  - a wallet the network has never seen is an ordinary answer, and a service
 *    that is down, busy or answers nonsense is named, never thrown.
 *
 * The stand-in (`tests/fixtures/stellar/fake-network.mjs`) replaces `fetch` in
 * this process only; nothing reaches the network. The wallet's side of a tip is
 * in `tests/tip-jar-send.test.mjs`.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Asset } from '@stellar/stellar-sdk';

import { submitSigned } from '../lib/stellar/horizon.ts';
import { MAX_STROOPS, readSignedTransaction } from '../lib/stellar/network.ts';
import { NOTE_MAX_BYTES, TIPS_PAGE_SIZE, buildTip, loadTips, noteBytes, sendTip } from '../lib/stellar/tip-jar.ts';
import {
  BENEFICIARY,
  CONTRACT_ID,
  ENDPOINTS,
  FRIEND,
  HORIZON,
  PUBLIC_NAME,
  TESTNET_NAME,
  WALLET,
  captureConsole,
  horizonAccount,
  horizonNotFound,
  horizonTransaction,
  installFakeNetwork,
  readBack,
  signAs,
} from './fixtures/stellar/fake-network.mjs';
import {
  contractCallEntry,
  firstMoneyEntry,
  mergeEntry,
  otherMoneyEntry,
  paymentEntry,
  paymentsPage,
  referenceOf,
  swapEntry,
} from './fixtures/tip-jar/payments.mjs';

/** The visitor who tips, the jar that is tipped, and a third wallet. */
const VISITOR = WALLET.publicKey();
const JAR = FRIEND.publicKey();
const OTHER = BENEFICIARY.publicKey();

const ONE_UNIT = BigInt(10_000_000);
const TIPS_ADDRESS = `${HORIZON}/accounts/${JAR}/payments`;

/** The most a tip may cost its sender, in stroops: the kit's own offer for a payment, 0.001 test XLM. */
const KIT_FEE = '10000';

/** Both wallets are known to the network and hold test money: the visitor's, and the jar's. */
function bothWalletsKnown(network, visitor = {}) {
  network.horizon(`accounts/${VISITOR}`, () => horizonAccount(WALLET, visitor));
  network.horizon(`accounts/${JAR}`, () => horizonAccount(FRIEND));
}

/** Runs `check` against a fresh stand-in, then asserts the console stayed silent and every request was answered. */
async function withNetwork(check) {
  const network = installFakeNetwork();
  const quiet = captureConsole();
  try {
    await check(network);
  } finally {
    quiet.restore();
    network.restore();
  }
  assert.deepEqual(quiet.seen, [], 'nothing was written to the console');
  assert.deepEqual(network.unexpected, [], 'every request went to an address the stand-in answers');
}

/** The promises every request to the network keeps: no cookies, no redirects, no header of its own. */
function assertPlainRequest(request, method) {
  assert.equal(request.method, method);
  assert.equal(request.credentials, 'omit');
  assert.equal(request.redirect, 'error');
  assert.equal(request.referrerPolicy, 'no-referrer');
  const extra = Object.keys(request.headers).filter((name) => name !== 'content-type');
  assert.deepEqual(extra, [], 'no header of its own');
}

/** The note a built tip carries, as text; `null` when it carries none. */
function noteOf(tip) {
  return tip.memo.type === 'none' ? null : Buffer.from(tip.memo.value).toString('utf8');
}

/* ------------------------------------------------------------------------ */
/* The note                                                                 */
/* ------------------------------------------------------------------------ */

test('a note is counted in bytes: a Turkish letter takes two, an emoji four', () => {
  assert.equal(NOTE_MAX_BYTES, 28);
  assert.equal(noteBytes(''), 0);
  assert.equal(noteBytes('thanks'), 6);
  assert.equal('Teşekkürler'.length, 11);
  assert.equal(noteBytes('Teşekkürler'), 13);
  assert.equal(noteBytes('ş'), 2);
  assert.equal(noteBytes('☕'), 3);
  assert.equal(noteBytes('🎉'), 4);
});

/* ------------------------------------------------------------------------ */
/* Building a tip                                                           */
/* ------------------------------------------------------------------------ */

test('a tip is a payment to the jar on the test network, unsigned, with its note travelling along', async () => {
  await withNetwork(async (network) => {
    bothWalletsKnown(network, { sequence: '4294967296' });
    const note = 'Teşekkürler, çok güzel!';
    const before = Math.floor(Date.now() / 1000);
    const built = await buildTip({ from: VISITOR, jar: JAR, stroops: BigInt(25_000_000), note }, ENDPOINTS);
    assert.equal(built.ok, true);

    const tip = readBack(built.xdr);
    assert.equal(tip.networkPassphrase, TESTNET_NAME);
    assert.equal(tip.source, VISITOR);
    assert.equal(tip.sequence, '4294967297');
    assert.equal(tip.signatures.length, 0);
    assert.equal(tip.operations.length, 1);
    const [payment] = tip.operations;
    assert.equal(payment.type, 'payment');
    assert.equal(payment.destination, JAR);
    assert.equal(payment.amount, '2.5000000');
    assert.equal(payment.asset.equals(Asset.native()), true);
    assert.equal(tip.memo.type, 'text');
    assert.equal(noteOf(tip), note);
    // Adding the note changes nothing else: the most the tip may cost is still the kit's own offer.
    assert.equal(tip.fee, KIT_FEE);
    // The kit's own time to approve it: five minutes.
    const expires = Number(tip.timeBounds.maxTime);
    assert.ok(expires >= before + 299 && expires <= before + 301 + 5, `valid for five minutes, got ${expires - before}s`);

    // Signed for the test network it can be sent; the same tip signed for the main network cannot.
    assert.equal(readSignedTransaction(signAs(WALLET, built.xdr)).ok, true);
    assert.deepEqual(readSignedTransaction(signAs(WALLET, built.xdr, PUBLIC_NAME)), { ok: false, reason: 'not-signed-for-testnet' });

    // Two questions, both before any wallet is asked: the visitor's own wallet, then the jar's.
    assert.deepEqual(
      network.requests.map((request) => request.url),
      [`${HORIZON}/accounts/${VISITOR}`, `${HORIZON}/accounts/${JAR}`],
    );
    for (const request of network.requests) assertPlainRequest(request, 'GET');
  });
});

test('a tip without a note carries none', async () => {
  await withNetwork(async (network) => {
    bothWalletsKnown(network);
    const built = await buildTip({ from: VISITOR, jar: JAR, stroops: ONE_UNIT, note: '' }, ENDPOINTS);
    assert.equal(built.ok, true);
    const tip = readBack(built.xdr);
    assert.equal(noteOf(tip), null);
    assert.equal(tip.operations[0].amount, '1.0000000');
    assert.equal(tip.fee, KIT_FEE);
  });
});

test('a tip costs its sender the same with a note, without one, small or large', async () => {
  const tips = [
    { stroops: BigInt(1), note: '' },
    { stroops: BigInt(1), note: 'ş'.repeat(14) },
    { stroops: MAX_STROOPS, note: '' },
    { stroops: MAX_STROOPS, note: 'thanks' },
  ];
  for (const { stroops, note } of tips) {
    await withNetwork(async (network) => {
      bothWalletsKnown(network);
      const built = await buildTip({ from: VISITOR, jar: JAR, stroops, note }, ENDPOINTS);
      assert.equal(built.ok, true);
      const tip = readBack(built.xdr);
      assert.equal(tip.fee, KIT_FEE, `${stroops} with the note "${note}"`);
      assert.equal(tip.operations.length, 1, 'one payment, so one fee');
    });
  }
});

test('a note of exactly 28 bytes travels; one byte more is refused before the network is asked', async () => {
  const fits = ['a'.repeat(28), 'ş'.repeat(14), '🎉'.repeat(7)];
  const tooLong = ['a'.repeat(29), `${'ş'.repeat(14)}a`, 'ş'.repeat(15), '🎉'.repeat(8)];
  for (const note of fits) {
    assert.equal(noteBytes(note), 28, note);
    await withNetwork(async (network) => {
      bothWalletsKnown(network);
      const built = await buildTip({ from: VISITOR, jar: JAR, stroops: ONE_UNIT, note }, ENDPOINTS);
      assert.equal(built.ok, true, note);
      assert.equal(noteOf(readBack(built.xdr)), note);
    });
  }
  await withNetwork(async (network) => {
    for (const note of tooLong) {
      // Fifteen "ş" are fewer than 28 letters and still too long: bytes are what the network counts.
      assert.ok(noteBytes(note) > 28, note);
      assert.deepEqual(await buildTip({ from: VISITOR, jar: JAR, stroops: ONE_UNIT, note }, ENDPOINTS), {
        ok: false,
        reason: 'note-too-long',
      });
    }
    assert.equal(network.requests.length, 0);
  });
});

test('the smallest and the largest amount build; zero, less and more are refused', async () => {
  for (const stroops of [BigInt(1), MAX_STROOPS]) {
    await withNetwork(async (network) => {
      bothWalletsKnown(network);
      const built = await buildTip({ from: VISITOR, jar: JAR, stroops, note: '' }, ENDPOINTS);
      assert.equal(built.ok, true, String(stroops));
    });
  }
  await withNetwork(async (network) => {
    for (const stroops of [BigInt(0), BigInt(-1), MAX_STROOPS + BigInt(1), 5, '5', null]) {
      assert.deepEqual(
        await buildTip({ from: VISITOR, jar: JAR, stroops, note: '' }, ENDPOINTS),
        { ok: false, reason: 'invalid-amount' },
        String(stroops),
      );
    }
    assert.equal(network.requests.length, 0);
  });
});

test('a wallet that is not a valid G address is refused before the network is asked', async () => {
  await withNetwork(async (network) => {
    const cases = [
      { from: VISITOR, jar: JAR.toLowerCase() },
      { from: VISITOR, jar: `${JAR}A` },
      { from: VISITOR, jar: CONTRACT_ID },
      { from: VISITOR, jar: '' },
      { from: 'me', jar: JAR },
    ];
    for (const wallets of cases) {
      assert.deepEqual(
        await buildTip({ ...wallets, stroops: ONE_UNIT, note: 'hi' }, ENDPOINTS),
        { ok: false, reason: 'invalid-address' },
        JSON.stringify(wallets),
      );
    }
    assert.equal(network.requests.length, 0);
  });
});

test('a visitor whose wallet has no test money yet is "not funded": an answer, not an error', async () => {
  await withNetwork(async (network) => {
    network.horizon(`accounts/${VISITOR}`, () => horizonNotFound());
    assert.deepEqual(await buildTip({ from: VISITOR, jar: JAR, stroops: ONE_UNIT, note: 'hi' }, ENDPOINTS), {
      ok: false,
      reason: 'not-funded',
    });
    assert.equal(network.requests.length, 1, 'the jar is not asked about once the visitor cannot pay');
  });
});

test("a jar whose wallet the network does not know cannot receive: its tip is refused before any wallet is asked", async () => {
  // The jar's wallet has no test money yet, or the test network was cleared.
  await withNetwork(async (network) => {
    network.horizon(`accounts/${VISITOR}`, () => horizonAccount(WALLET));
    network.horizon(`accounts/${JAR}`, () => horizonNotFound());
    for (const note of ['', 'hi']) {
      assert.deepEqual(await buildTip({ from: VISITOR, jar: JAR, stroops: ONE_UNIT, note }, ENDPOINTS), {
        ok: false,
        reason: 'destination-not-funded',
      });
    }
    // Sending stops at the first step: the visitor is never asked to approve a tip that cannot arrive.
    const stages = [];
    const sent = await sendTip({ from: VISITOR, jar: JAR, stroops: ONE_UNIT, note: 'hi' }, (stage) => stages.push(stage), ENDPOINTS);
    assert.deepEqual(sent, { ok: false, reason: 'destination-not-funded', hash: null });
    assert.deepEqual(stages, ['preparing']);
    assert.ok(network.requests.every((request) => request.method === 'GET'), 'nothing was sent');
  });
});

test("when the jar's wallet cannot be asked about, the reason is named and no tip is built", async () => {
  const cases = [
    [() => Promise.reject(new TypeError('fetch failed')), 'unreachable'],
    [() => new Response('upstream down', { status: 503 }), 'unreachable'],
    [() => new Response('{"status":429}', { status: 429 }), 'busy'],
    [() => new Response('{"balances":"plenty"}', { status: 200 }), 'unexpected-answer'],
  ];
  for (const [answer, reason] of cases) {
    await withNetwork(async (network) => {
      network.horizon(`accounts/${VISITOR}`, () => horizonAccount(WALLET));
      network.horizon(`accounts/${JAR}`, answer);
      assert.deepEqual(await buildTip({ from: VISITOR, jar: JAR, stroops: ONE_UNIT, note: 'hi' }, ENDPOINTS), { ok: false, reason });
    });
  }
});

/* ------------------------------------------------------------------------ */
/* Sending a tip                                                            */
/* ------------------------------------------------------------------------ */

test('a tip waits for the wallet, and without one nothing is sent', async () => {
  // This check runs in Node, where no Varial can be: the wallet step answers that, and nothing goes out.
  await withNetwork(async (network) => {
    bothWalletsKnown(network);
    const stages = [];
    const sent = await sendTip({ from: VISITOR, jar: JAR, stroops: ONE_UNIT, note: 'hi' }, (stage) => stages.push(stage), ENDPOINTS);
    assert.deepEqual(sent, { ok: false, reason: 'wallet-missing', hash: null });
    assert.deepEqual(stages, ['preparing', 'approving']);
    assert.deepEqual(network.requests.map((request) => request.method), ['GET', 'GET'], 'nothing was sent');
  });
});

test('a tip that cannot be built never reaches the wallet', async () => {
  await withNetwork(async (network) => {
    const stages = [];
    const sent = await sendTip({ from: VISITOR, jar: JAR, stroops: ONE_UNIT, note: 'a'.repeat(29) }, (stage) => stages.push(stage), ENDPOINTS);
    assert.deepEqual(sent, { ok: false, reason: 'note-too-long', hash: null });
    assert.deepEqual(stages, ['preparing']);
    assert.equal(network.requests.length, 0);
  });
});

test("a signed tip is taken by the kit's own send, note and all, and its reference code comes back", async () => {
  const setup = installFakeNetwork();
  let signedXdr;
  try {
    bothWalletsKnown(setup);
    const built = await buildTip({ from: VISITOR, jar: JAR, stroops: ONE_UNIT, note: 'Afiyet olsun ☕' }, ENDPOINTS);
    assert.equal(built.ok, true);
    signedXdr = signAs(WALLET, built.xdr);
  } finally {
    setup.restore();
  }
  const hash = readBack(signedXdr).hash().toString('hex');
  await withNetwork(async (network) => {
    network.horizon('transactions', () => horizonTransaction(hash));
    assert.deepEqual(await submitSigned(signedXdr, ENDPOINTS), { ok: true, hash });
    const sent = new URLSearchParams(network.requests[0].body).get('tx');
    assert.equal(noteOf(readBack(sent)), 'Afiyet olsun ☕');
  });
});

/* ------------------------------------------------------------------------ */
/* Reading the jar's tips                                                   */
/* ------------------------------------------------------------------------ */

test("the jar's tips come from the public record, newest first, each with its sender, amount, time and note", async () => {
  await withNetwork(async (network) => {
    network.horizon(`accounts/${JAR}/payments`, () =>
      paymentsPage([
        paymentEntry('900', { from: VISITOR, to: JAR, amount: '2.5000000', at: '2026-12-04T19:21:07Z', note: 'Teşekkürler!' }),
        // What the jar's own wallet paid out is on its record too, and is not a tip.
        paymentEntry('800', { from: JAR, to: OTHER, note: 'rent' }),
        paymentEntry('700', { from: OTHER, to: JAR, amount: '0.0000001', at: '2026-12-03T08:00:00Z' }),
        // Neither is other money, a payment that failed, or the wallet's first test money.
        otherMoneyEntry('600', { from: VISITOR, to: JAR, issuer: OTHER }),
        paymentEntry('500', { from: VISITOR, to: JAR, over: { transaction_successful: false } }),
        firstMoneyEntry('400', { funder: OTHER, account: JAR }),
      ]),
    );
    assert.deepEqual(await loadTips(JAR, null, ENDPOINTS), {
      ok: true,
      state: 'listed',
      tips: [
        { id: '900', from: VISITOR, stroops: BigInt(25_000_000), note: 'Teşekkürler!', sentAt: '2026-12-04T19:21:07Z', hash: referenceOf('900') },
        { id: '700', from: OTHER, stroops: BigInt(1), note: '', sentAt: '2026-12-03T08:00:00Z', hash: referenceOf('700') },
      ],
      older: null,
    });
    assert.equal(network.requests.length, 1);
    assert.equal(network.requests[0].url, `${TIPS_ADDRESS}?order=desc&limit=${TIPS_PAGE_SIZE}&join=transactions`);
    assertPlainRequest(network.requests[0], 'GET');
    assert.equal(network.requests[0].body, undefined);
  });
});

/** A page of `count` entries with places counting down from `first`; every third one is not a tip. */
function pageOf(count, first) {
  return Array.from({ length: count }, (_, at) => {
    const place = String(first - at);
    return at % 3 === 2 ? paymentEntry(place, { from: JAR, to: OTHER }) : paymentEntry(place, { from: VISITOR, to: JAR, note: `tip ${place}` });
  });
}

test('a contract’s call, a swap and a wallet emptied into the jar are never tips, and never stop the page', async () => {
  // Each of these can bring test money to the jar's wallet. None is a plain payment, so none is listed,
  // and none is read any further: a contract's call names no sender, receiver or amount of its own.
  const others = [
    ['a contract’s call', contractCallEntry('800', { from: VISITOR, to: JAR, contract: CONTRACT_ID })],
    ['a swap that asks for an amount to send', swapEntry('700', { kind: 'path_payment_strict_send', from: VISITOR, to: JAR, issuer: OTHER })],
    ['a swap that asks for an amount to arrive', swapEntry('600', { kind: 'path_payment_strict_receive', from: VISITOR, to: JAR, issuer: OTHER })],
    ['a wallet emptied into the jar', mergeEntry('500', { account: OTHER, into: JAR })],
  ];
  const tip = { id: '900', from: VISITOR, stroops: BigInt(50_000_000), note: 'a real tip', sentAt: '2026-12-04T19:21:07Z', hash: referenceOf('900') };
  for (const [label, entry] of others) {
    await withNetwork(async (network) => {
      network.horizon(`accounts/${JAR}/payments`, () => paymentsPage([paymentEntry('900', { from: VISITOR, to: JAR, note: 'a real tip' }), entry]));
      assert.deepEqual(await loadTips(JAR, null, ENDPOINTS), { ok: true, state: 'listed', tips: [tip], older: null }, label);
    });
  }
  // All of them on one page, as a wallet that also uses other apps has them.
  await withNetwork(async (network) => {
    const entries = [paymentEntry('900', { from: VISITOR, to: JAR, note: 'a real tip' }), ...others.map(([, entry]) => entry)];
    network.horizon(`accounts/${JAR}/payments`, () => paymentsPage(entries));
    assert.deepEqual(await loadTips(JAR, null, ENDPOINTS), { ok: true, state: 'listed', tips: [tip], older: null });
  });
});

test('"older" is set by a full page only, and the next page is asked for from that place', async () => {
  assert.equal(TIPS_PAGE_SIZE, 20);
  await withNetwork(async (network) => {
    const pages = [pageOf(TIPS_PAGE_SIZE, 1000), pageOf(TIPS_PAGE_SIZE - 1, 980)];
    network.horizon(`accounts/${JAR}/payments`, () => paymentsPage(pages.shift()));

    const newest = await loadTips(JAR, null, ENDPOINTS);
    assert.equal(newest.ok, true);
    assert.equal(newest.tips.length, 14, 'the six payments the jar made itself are left out');
    assert.equal(newest.tips[0].id, '1000');
    // The last entry of the page is where the next one starts, tip or not.
    assert.equal(newest.older, '981');

    const older = await loadTips(JAR, newest.older, ENDPOINTS);
    assert.equal(older.ok, true);
    assert.equal(older.tips[0].id, '980');
    assert.equal(older.older, null, 'one entry short of a full page: nothing older is left');

    // Built here from the place alone: the "next page" link inside the answer is never followed.
    assert.deepEqual(
      network.requests.map((request) => request.url),
      [
        `${TIPS_ADDRESS}?order=desc&limit=${TIPS_PAGE_SIZE}&join=transactions`,
        `${TIPS_ADDRESS}?order=desc&limit=${TIPS_PAGE_SIZE}&join=transactions&cursor=981`,
      ],
    );
  });
});

test('a full page can hold no tip at all and still have older ones behind it', async () => {
  await withNetwork(async (network) => {
    const paidOut = Array.from({ length: TIPS_PAGE_SIZE }, (_, at) => paymentEntry(String(500 - at), { from: JAR, to: OTHER }));
    network.horizon(`accounts/${JAR}/payments`, () => paymentsPage(paidOut));
    assert.deepEqual(await loadTips(JAR, null, ENDPOINTS), { ok: true, state: 'listed', tips: [], older: '481' });
  });
});

test('a jar with no payments yet lists nothing, with nothing older', async () => {
  await withNetwork(async (network) => {
    network.horizon(`accounts/${JAR}/payments`, () => paymentsPage([]));
    assert.deepEqual(await loadTips(JAR, null, ENDPOINTS), { ok: true, state: 'listed', tips: [], older: null });
  });
});

/** One character by its number, so that no check file holds a character nobody can see. */
const mark = (number) => String.fromCharCode(number);

test('a note written by a stranger is cleaned before a page can show it', async () => {
  const lineBreak = mark(10);
  const turnAround = mark(0x202e);
  const cases = [
    ['  thank you  ', 'thank you'],
    [`two${lineBreak}lines`, 'two lines'],
    [`${turnAround}evil`, 'evil'],
    ['<b>bold</b>', '<b>bold</b>'],
    // The network holds 28 bytes at most, so never more than 28 characters: a longer answer is cut.
    ['x'.repeat(40), 'x'.repeat(28)],
    ['ş'.repeat(14), 'ş'.repeat(14)],
  ];
  await withNetwork(async (network) => {
    const entries = cases.map(([note], at) => paymentEntry(String(100 - at), { from: VISITOR, to: JAR, note }));
    // A note that is a number or a code, not text, shows as no note.
    entries.push(paymentEntry('50', { from: VISITOR, to: JAR, over: { transaction: { memo_type: 'id', memo: '12345' } } }));
    entries.push(paymentEntry('49', { from: VISITOR, to: JAR, over: { transaction: { memo_type: 'text', memo: 7 } } }));
    network.horizon(`accounts/${JAR}/payments`, () => paymentsPage(entries));
    const reading = await loadTips(JAR, null, ENDPOINTS);
    assert.equal(reading.ok, true);
    assert.deepEqual(
      reading.tips.map((tip) => tip.note),
      [...cases.map(([, shown]) => shown), '', ''],
    );
  });
});

test('every mark that turns text around, breaks a line or takes no room becomes a space in a note', async () => {
  // The first and the last character of each run the library cleans, and each single one, by its number.
  const cleaned = [
    0x0000, 0x0009, 0x000a, 0x000d, 0x001f, 0x007f, 0x0085, 0x009f, 0x061c, 0x200b, 0x200e, 0x200f,
    0x2028, 0x2029, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069, 0xfeff,
  ];
  // Their neighbours stay: a space, a letter, and the joiners some scripts and emoji are written with.
  const kept = [0x0020, 0x007e, 0x00a0, 0x00e9, 0x061b, 0x061d, 0x200c, 0x200d, 0x2027, 0x202f, 0x2065, 0x206a, 0xfefe];
  const code = (number) => `U+${number.toString(16).toUpperCase().padStart(4, '0')}`;
  /** The note "a?b" read back from the record, with each of these characters in turn between the two letters. */
  const readBackWith = async (numbers) => {
    const notes = [];
    // A page of the record takes twenty entries, so the notes are read page by page.
    for (let first = 0; first < numbers.length; first += TIPS_PAGE_SIZE) {
      await withNetwork(async (network) => {
        const page = numbers.slice(first, first + TIPS_PAGE_SIZE);
        const entries = page.map((number, at) => paymentEntry(String(900 - first - at), { from: VISITOR, to: JAR, note: `a${mark(number)}b` }));
        network.horizon(`accounts/${JAR}/payments`, () => paymentsPage(entries));
        const reading = await loadTips(JAR, null, ENDPOINTS);
        assert.equal(reading.ok, true);
        notes.push(...reading.tips.map((tip, at) => `${code(page[at])} ${JSON.stringify(tip.note)}`));
      });
    }
    return notes;
  };
  assert.deepEqual(
    await readBackWith(cleaned),
    cleaned.map((number) => `${code(number)} "a b"`),
  );
  assert.deepEqual(
    await readBackWith(kept),
    kept.map((number) => `${code(number)} ${JSON.stringify(`a${mark(number)}b`)}`),
  );
});

test('the pattern that cleans a note is written in escapes: its file holds no character nobody can see', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../lib/stellar/tip-jar.ts', import.meta.url), 'utf8');
  const unseen = [...source].filter((character) => {
    const number = character.codePointAt(0);
    const control = (number < 0x20 && number !== 0x0a) || (number >= 0x7f && number <= 0x9f);
    const turning = number === 0x061c || (number >= 0x200b && number <= 0x200f) || (number >= 0x2028 && number <= 0x202e);
    return control || turning || (number >= 0x2060 && number <= 0x2069) || number === 0xfeff;
  });
  assert.deepEqual(unseen.map((character) => character.codePointAt(0).toString(16)), []);
});

test("a jar whose wallet the network has never seen is \"not funded\": an answer, not an error", async () => {
  await withNetwork(async (network) => {
    network.horizon(`accounts/${JAR}/payments`, () => horizonNotFound());
    assert.deepEqual(await loadTips(JAR, null, ENDPOINTS), { ok: true, state: 'not-funded' });
  });
});

test('a service that cannot be reached, is busy or answers nonsense is named, never thrown', async () => {
  const cases = [
    [() => Promise.reject(new TypeError('fetch failed')), 'unreachable'],
    [() => new Response('upstream down', { status: 502 }), 'unreachable'],
    [() => new Response('{"status":429}', { status: 429 }), 'busy'],
    [() => new Response('{"status":400}', { status: 400 }), 'unexpected-answer'],
    [() => new Response('<html>hello</html>', { status: 200 }), 'unexpected-answer'],
    [() => new Response('{"records":[]}', { status: 200 }), 'unexpected-answer'],
    [() => new Response('{"_embedded":{"records":"many"}}', { status: 200 }), 'unexpected-answer'],
    // More entries than were asked for is not an answer to this question.
    [() => paymentsPage(pageOf(TIPS_PAGE_SIZE + 1, 1000)), 'unexpected-answer'],
  ];
  for (const [answer, reason] of cases) {
    await withNetwork(async (network) => {
      network.horizon(`accounts/${JAR}/payments`, answer);
      assert.deepEqual(await loadTips(JAR, null, ENDPOINTS), { ok: false, reason });
    });
  }
});

test('a tip the record writes wrongly is never half shown: the whole answer is refused', async () => {
  const good = { from: VISITOR, to: JAR };
  const cases = [
    ['a sender that is no wallet', paymentEntry('9', { ...good, over: { from: 'someone' } })],
    ['an amount that is no amount', paymentEntry('9', { ...good, amount: 'lots' })],
    ['an amount of zero', paymentEntry('9', { ...good, amount: '0.0000000' })],
    ['a time with no zone', paymentEntry('9', { ...good, at: '2026-12-04T19:21:07' })],
    ['a day that does not exist', paymentEntry('9', { ...good, at: '2026-02-30T10:00:00Z' })],
    ['a reference code that is none', paymentEntry('9', { ...good, hash: 'abc' })],
    ['no carrying change, so no note to read', paymentEntry('9', { ...good, over: { transaction: undefined } })],
    ['a place that is no place', paymentEntry('nine', good)],
    ['an entry that is not an entry', 'payment'],
  ];
  for (const [label, entry] of cases) {
    await withNetwork(async (network) => {
      network.horizon(`accounts/${JAR}/payments`, () => paymentsPage([paymentEntry('10', good), entry]));
      assert.deepEqual(await loadTips(JAR, null, ENDPOINTS), { ok: false, reason: 'unexpected-answer' }, label);
    });
  }
});

test('a wrong jar address or a wrong place is refused before the network is asked', async () => {
  await withNetwork(async (network) => {
    for (const jar of [JAR.toLowerCase(), `${JAR}A`, CONTRACT_ID, '']) {
      assert.deepEqual(await loadTips(jar, null, ENDPOINTS), { ok: false, reason: 'invalid-address' }, jar);
    }
    for (const older of ['', 'abc', '12&limit=200', '-5', '1'.repeat(21), 12]) {
      assert.deepEqual(await loadTips(JAR, older, ENDPOINTS), { ok: false, reason: 'unexpected-answer' }, String(older));
    }
    assert.equal(network.requests.length, 0);
  });
});

test('an unreadable full page retries from the same place with a smaller page', async () => {
  await withNetwork(async (network) => {
    let n = 0;
    network.horizon(`accounts/${JAR}/payments`, () => ++n === 1
      ? new Response(' '.repeat(1_100_000)) : paymentsPage(pageOf(2, 99)));
    network.horizon(`transactions/${referenceOf('99')}`, () =>
      Response.json({ hash: referenceOf('99'), memo_type: 'text', memo: 'one note' }));
    network.horizon(`transactions/${referenceOf('98')}`, () => new Response(' '.repeat(1_100_000)));
    const page = await loadTips(JAR, '100', ENDPOINTS);
    assert.equal(page.ok, true);
    assert.equal(page.older, '98');
    assert.equal(network.requests.length, 4);
    assert.match(network.requests[1].url, /limit=2&cursor=100$/);
    assert.equal(page.tips[0].note, 'one note');
    assert.equal(page.tips[1].noteUnavailable, true);
    assert.equal(page.tips[1].id, '98');
  });
});
