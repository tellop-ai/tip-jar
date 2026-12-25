/**
 * One press of "Send the tip" (`app/tip-press.ts`), and the wallet's test XLM
 * after it (`app/tip-balance.ts`).
 *
 * Held here:
 *  - what a press sends: from the connected wallet, to the jar's wallet and
 *    never anywhere else, the amount exactly as typed and read the reader's
 *    own way, with the note as it travels;
 *  - when a press sends nothing, which is exactly when the send button rests:
 *    while anything on the card is underway, while what is typed is not a tip,
 *    and while a tip may still arrive that the visitor has not changed since;
 *  - what each answer of `sendTip` becomes: a thank-you for the amount that
 *    was sent, "it may still arrive" with its link, or a refusal with no link;
 *  - what typing does to that: a refusal goes, a thank-you stays, and the
 *    warning about a tip that may still arrive stays until the next press;
 *  - what a tip that may still arrive becomes once its end is told late;
 *  - the wallet's test XLM: a reading that fails after a tip keeps the amount
 *    on the card, so the tip form and its thank-you line stay on the page.
 *
 * Everything here is pure: nothing reaches the network, and no wallet is asked.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { balanceAfter, staysWhileRead } from '../app/tip-balance.ts';
import { checkTip } from '../app/tip-check.ts';
import { afterLateEnd, afterTyping, outcomeOf, referenceToShow, sendRests, tipToSend, walletToReadAgain } from '../app/tip-press.ts';
import { STELLAR_PROBLEMS } from '../lib/stellar/network.ts';
import { BENEFICIARY, FRIEND, WALLET } from './fixtures/stellar/fake-network.mjs';
import { referenceOf } from './fixtures/tip-jar/payments.mjs';

const VISITOR = WALLET.publicKey();
const JAR_WALLET = FRIEND.publicKey();
const JAR = Object.freeze({ walletAddress: JAR_WALLET, title: 'Coffee for the counter', thanks: 'Thank you!' });
const UNIT = BigInt(10_000_000);
const HASH = referenceOf(41);

/** A press by the visitor with nothing else underway; `over` replaces any part of it. */
function press(over = {}) {
  return { locale: 'en', from: VISITOR, busy: false, jar: JAR, amount: '2.5', note: '', outcome: null, ...over };
}

const SENT = Object.freeze({ kind: 'sent', stroops: UNIT, hash: HASH });
const PENDING = Object.freeze({ kind: 'pending', stroops: UNIT, hash: HASH, edited: false });
const REFUSED = Object.freeze({ kind: 'refused', reason: 'declined' });

/* ------------------------------------------------------------------------ */
/* What a press sends                                                       */
/* ------------------------------------------------------------------------ */

test('a press sends from the connected wallet to the jar’s wallet, the amount as typed, with the note', () => {
  assert.deepEqual(tipToSend(press({ amount: '2.5', note: 'Best flat white in town' })), {
    from: VISITOR,
    jar: JAR_WALLET,
    stroops: BigInt(25_000_000),
    note: 'Best flat white in town',
  });
  // The visitor's own wallet is never where the tip goes, and the jar never pays.
  const tip = tipToSend(press());
  assert.equal(tip.from, VISITOR);
  assert.equal(tip.jar, JAR_WALLET);
  assert.notEqual(tip.jar, tip.from);
  // Another visitor, another jar: each press takes them from what it was handed.
  const other = BENEFICIARY.publicKey();
  assert.deepEqual(tipToSend(press({ from: other, jar: { ...JAR, walletAddress: VISITOR }, amount: '1' })), {
    from: other,
    jar: VISITOR,
    stroops: UNIT,
    note: '',
  });
});

test('the amount goes out exactly as typed: never rounded, never a different size', () => {
  const amounts = [
    ['1', UNIT],
    ['0.0000001', BigInt(1)],
    ['2.5', BigInt(25_000_000)],
    ['007', BigInt(70_000_000)],
    ['12345.6789012', BigInt('123456789012')],
    ['922337203685.4775807', BigInt('9223372036854775807')],
  ];
  for (const [amount, stroops] of amounts) {
    assert.equal(tipToSend(press({ amount })).stroops, stroops, amount);
  }
});

test('the amount is read the reader’s own way, in Turkish and in English', () => {
  // "1,000" is one in Turkish, where the comma starts the decimals, and is refused in English, where it could be a thousand.
  assert.equal(tipToSend(press({ locale: 'tr', amount: '1,000' })).stroops, UNIT);
  assert.equal(tipToSend(press({ locale: 'en', amount: '1,000' })), null);
  // "1.000" is the other way round.
  assert.equal(tipToSend(press({ locale: 'en', amount: '1.000' })).stroops, UNIT);
  assert.equal(tipToSend(press({ locale: 'tr', amount: '1.000' })), null);
  assert.equal(tipToSend(press({ locale: 'tr', amount: '2,5' })).stroops, BigInt(25_000_000));
});

test('the note travels as typed, without the spaces around it, and a note that does not fit sends nothing', () => {
  assert.equal(tipToSend(press({ note: '  Şerefe!  ' })).note, 'Şerefe!');
  assert.equal(tipToSend(press({ note: 'ş'.repeat(14) })).note, 'ş'.repeat(14));
  // One letter more than the 28 bytes a note holds: the tip is not sent with a shorter note, it is not sent.
  assert.equal(tipToSend(press({ note: `${'ş'.repeat(14)}a` })), null);
});

/* ------------------------------------------------------------------------ */
/* When a press sends nothing                                               */
/* ------------------------------------------------------------------------ */

test('a press sends nothing while the card is busy, while there is no tip, and while a tip may still arrive', () => {
  assert.notEqual(tipToSend(press()), null);
  const nothingSent = [
    ['a tip is on its way, or the card does other work', { busy: true }],
    ['the amount box is empty', { amount: '' }],
    ['the amount is no amount', { amount: 'abc' }],
    ['the amount is zero', { amount: '0' }],
    ['the amount is below zero', { amount: '-1' }],
    ['the amount is more than a payment can carry', { amount: '922337203685.4775808' }],
    ['the note does not fit', { note: 'a'.repeat(29) }],
    ['the last tip may still arrive and nothing was changed', { outcome: PENDING }],
  ];
  for (const [label, over] of nothingSent) {
    assert.equal(tipToSend(press(over)), null, label);
  }
});

test('after a thank-you, after a refusal, and after a changed box, a press sends again', () => {
  assert.notEqual(tipToSend(press({ outcome: SENT })), null);
  assert.notEqual(tipToSend(press({ outcome: REFUSED })), null);
  assert.notEqual(tipToSend(press({ outcome: { ...PENDING, edited: true } })), null);
  // Busy still wins over all of them.
  assert.equal(tipToSend(press({ outcome: { ...PENDING, edited: true }, busy: true })), null);
});

test('the send button rests exactly when a press would send nothing', () => {
  const typings = [{}, { amount: '' }, { amount: 'abc' }, { amount: '0' }, { note: 'a'.repeat(28) }, { note: 'a'.repeat(29) }, { locale: 'tr', amount: '1.000' }];
  const outcomes = [null, SENT, REFUSED, PENDING, { ...PENDING, edited: true }];
  for (const typed of typings) {
    for (const outcome of outcomes) {
      for (const busy of [false, true]) {
        const one = press({ ...typed, outcome, busy });
        const rests = sendRests(busy, checkTip(one.amount, one.note, one.locale), outcome);
        assert.equal(rests, tipToSend(one) === null, JSON.stringify({ ...typed, busy, outcome: outcome?.kind ?? null, edited: outcome?.edited }));
      }
    }
  }
});

/* ------------------------------------------------------------------------ */
/* What an answer becomes                                                   */
/* ------------------------------------------------------------------------ */

test('a tip that went through becomes a thank-you for the amount that was sent', () => {
  const sent = BigInt(25_000_000);
  assert.deepEqual(outcomeOf({ ok: true, hash: HASH }, sent), { kind: 'sent', stroops: sent, hash: HASH });
  assert.equal(referenceToShow(outcomeOf({ ok: true, hash: HASH }, sent)), HASH);
});

test('a tip whose fate the network did not tell may still arrive: it keeps its link and is not yet changed', () => {
  const outcome = outcomeOf({ ok: false, reason: 'still-pending', hash: HASH }, UNIT);
  assert.deepEqual(outcome, { kind: 'pending', stroops: UNIT, hash: HASH, edited: false });
  assert.equal(referenceToShow(outcome), HASH);
});

test('every other answer is a refusal with its reason, and never has a link', () => {
  for (const reason of STELLAR_PROBLEMS) {
    if (reason === 'still-pending') continue;
    // With a reference code the network handed back, and without one: the public record holds no such payment.
    for (const hash of [HASH, null]) {
      const outcome = outcomeOf({ ok: false, reason, hash }, UNIT);
      assert.deepEqual(outcome, { kind: 'refused', reason }, reason);
      assert.equal(referenceToShow(outcome), null, reason);
    }
  }
  // "It may still arrive" with no reference code to follow is only a refusal with those words.
  assert.deepEqual(outcomeOf({ ok: false, reason: 'still-pending', hash: null }, UNIT), { kind: 'refused', reason: 'still-pending' });
});

test('the wallet’s test XLM is read again after a tip went through, and when the wallet turned out to hold none', () => {
  assert.equal(walletToReadAgain(SENT), true);
  assert.equal(walletToReadAgain({ kind: 'refused', reason: 'not-funded' }), true);
  assert.equal(walletToReadAgain(REFUSED), false);
  assert.equal(walletToReadAgain({ kind: 'refused', reason: 'destination-not-funded' }), false);
  assert.equal(walletToReadAgain(PENDING), false);
});

/* ------------------------------------------------------------------------ */
/* What typing does                                                         */
/* ------------------------------------------------------------------------ */

test('typing takes a refusal away, keeps a thank-you, and keeps the warning about a tip that may still arrive', () => {
  assert.equal(afterTyping(null), null);
  assert.equal(afterTyping(REFUSED), null);
  assert.equal(afterTyping(SENT), SENT);
  // The warning and its link stay; the tip is only marked as changed, which wakes the button.
  const typedOnce = afterTyping(PENDING);
  assert.deepEqual(typedOnce, { ...PENDING, edited: true });
  assert.equal(referenceToShow(typedOnce), HASH);
  assert.deepEqual(afterTyping(afterTyping(typedOnce)), typedOnce, 'however much is typed');
});

test('a tip that may still arrive, step by step: the button rests, typing wakes it, the warning stays', () => {
  const typed = { amount: '3', note: 'afiyet olsun' };
  let outcome = outcomeOf({ ok: false, reason: 'still-pending', hash: HASH }, BigInt(30_000_000));
  assert.equal(tipToSend(press({ ...typed, outcome })), null, 'the same tip is not offered again');
  // The visitor changes the note: they mean a tip now, and the first one's link is still on the page.
  outcome = afterTyping(outcome);
  assert.equal(referenceToShow(outcome), HASH);
  assert.deepEqual(tipToSend(press({ ...typed, note: 'afiyet olsun!', outcome })), {
    from: VISITOR,
    jar: JAR_WALLET,
    stroops: BigInt(30_000_000),
    note: 'afiyet olsun!',
  });
});

/* ------------------------------------------------------------------------ */
/* What an end that is told late does                                       */
/* ------------------------------------------------------------------------ */

test('a tip told late to have gone through is a thank-you, and any other end of it is told by the wallet card alone', () => {
  for (const pending of [PENDING, { ...PENDING, edited: true }]) {
    assert.deepEqual(afterLateEnd(pending, { hash: HASH, end: 'went-through' }), { kind: 'sent', stroops: PENDING.stroops, hash: HASH });
    for (const end of ['rejected', 'expired', 'record-gone']) assert.equal(afterLateEnd(pending, { hash: HASH, end }), null, end);
    assert.equal(afterLateEnd(pending, { hash: null, end: 'unreadable' }), null);
    // Nothing was told, or it was about another tip.
    for (const ended of [null, { hash: referenceOf(42), end: 'went-through' }]) assert.equal(afterLateEnd(pending, ended), pending);
  }
  for (const outcome of [null, SENT, REFUSED]) assert.equal(afterLateEnd(outcome, { hash: HASH, end: 'went-through' }), outcome);
});

/* ------------------------------------------------------------------------ */
/* The wallet's test XLM after a reading                                    */
/* ------------------------------------------------------------------------ */

const funded = (testMoney) => ({ ok: true, state: 'funded', address: VISITOR, testMoney, others: [] });
const READING = Object.freeze({ kind: 'reading' });

test('a first reading shows the amount, an empty wallet or the reason', () => {
  assert.deepEqual(balanceAfter(READING, funded('100')), { kind: 'funded', testMoney: '100', unread: null });
  assert.deepEqual(balanceAfter(READING, { ok: true, state: 'not-funded', address: VISITOR }), { kind: 'not-funded' });
  for (const reason of ['unreachable', 'busy', 'unexpected-answer']) {
    assert.deepEqual(balanceAfter(READING, { ok: false, reason }), { kind: 'problem', reason });
  }
});

test('a reading that fails after a tip keeps the amount on the card, marked as maybe out of date', () => {
  const before = balanceAfter(READING, funded('100'));
  for (const reason of ['unreachable', 'busy', 'unexpected-answer']) {
    const after = balanceAfter(before, { ok: false, reason });
    // Still an amount: the card goes on drawing the tip form, and the thank-you line with it.
    assert.deepEqual(after, { kind: 'funded', testMoney: '100', unread: reason });
    // A second failure changes nothing more; a reading that works makes it fresh again.
    assert.deepEqual(balanceAfter(after, { ok: false, reason: 'busy' }), { kind: 'funded', testMoney: '100', unread: 'busy' });
    assert.deepEqual(balanceAfter(after, funded('97.4999900')), { kind: 'funded', testMoney: '97.4999900', unread: null });
  }
});

test('with no amount on the card, a failed reading has nothing to keep', () => {
  // Free test XLM was asked for and the reading after it failed: the reason, and "Try again".
  assert.deepEqual(balanceAfter({ kind: 'not-funded' }, { ok: false, reason: 'busy' }), { kind: 'problem', reason: 'busy' });
  assert.deepEqual(balanceAfter({ kind: 'problem', reason: 'busy' }, { ok: false, reason: 'unreachable' }), { kind: 'problem', reason: 'unreachable' });
});

test('an amount stays on the card while it is read again; anything else gives way to "reading"', () => {
  assert.equal(staysWhileRead({ kind: 'funded', testMoney: '100', unread: 'busy' }), true);
  assert.equal(staysWhileRead({ kind: 'funded', testMoney: '100', unread: null }), true);
  assert.equal(staysWhileRead({ kind: 'problem', reason: 'busy' }), false);
  assert.equal(staysWhileRead({ kind: 'not-funded' }), false);
  assert.equal(staysWhileRead(READING), false);
});
