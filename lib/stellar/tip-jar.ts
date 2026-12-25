/**
 * This app's own Stellar calls: sending a tip, and reading a jar's tips.
 *
 * A tip is an ordinary payment of test money from a visitor's wallet to the
 * jar's wallet, with a short note that travels with it. Stellar keeps every
 * payment on a public record, so the jar's page lists its tips straight from
 * that record: who sent each one, how much, when, and its note. The app has no
 * contract and keeps no list of its own.
 *
 *  - {@link noteBytes}: how much of a note's room a text takes. The network
 *    counts a note in bytes, at most {@link NOTE_MAX_BYTES}, and a letter such
 *    as "ş" or "ğ" takes two of them.
 *  - {@link buildTip}: the tip, built for the test network and not yet signed.
 *    The kit's own `buildPayment` builds the payment; this adds the note, and
 *    asks first whether the jar's wallet can receive at all.
 *  - {@link sendTip}: built, signed in the visitor's wallet (`signWithWallet`)
 *    and sent (`submitSigned`), each step reported through `onStage`. A tip
 *    whose fate the network did not tell is `still-pending`, never "try again":
 *    the wallet sends no other one until its end is known (`held-change.ts`).
 *  - {@link loadTips}: one page of the jar's tips, newest first, and where the
 *    next, older page starts.
 *
 * Every answer is `{ ok: true, ... }` or `{ ok: false, reason }`, where `reason`
 * is one of `STELLAR_PROBLEMS`. A page asks for the tips only after a press
 * (AGENTS.md rule 3), and reads them again once after a tip went through.
 */

import { Memo, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';

import { signWithWallet } from './freighter.ts';
import { sendHeld } from './held-change.ts';
import { buildPayment, loadBalances, submitSigned } from './horizon.ts';
import { isRecord, joinUrl, requestJson } from './http.ts';
import {
  TESTNET_PASSPHRASE,
  balanceToStroops,
  formatTestMoney,
  isAccountAddress,
  isTransactionHash,
  resolveEndpoints,
} from './network.ts';
import type { Endpoints, StellarProblem } from './network.ts';

/* ------------------------------------------------------------------------ */
/* The note                                                                 */
/* ------------------------------------------------------------------------ */

/** The most a note holds, in bytes: the network's own limit for a text note on a payment. */
export const NOTE_MAX_BYTES = 28;

/**
 * The bytes `note` takes on the network. Count with this, never with the
 * note's length: "Teşekkürler" is 11 letters and 13 bytes, and one emoji is 4.
 */
export function noteBytes(note: string): number {
  return new TextEncoder().encode(note).length;
}

/* ------------------------------------------------------------------------ */
/* Sending a tip                                                            */
/* ------------------------------------------------------------------------ */

export type TipRequest = {
  /** The connected wallet, which pays and signs. */
  readonly from: string;
  /** The jar's wallet, which receives the tip. */
  readonly jar: string;
  /** The tip, counted in stroops: above zero. */
  readonly stroops: bigint;
  /** The note that travels with the tip, at most {@link NOTE_MAX_BYTES} bytes; `''` sends none. */
  readonly note: string;
};

export type BuiltTip =
  | { readonly ok: true; readonly xdr: string }
  | {
      readonly ok: false;
      readonly reason:
        | 'invalid-address'
        | 'invalid-amount'
        | 'note-too-long'
        | 'not-funded'
        | 'destination-not-funded'
        | 'unreachable'
        | 'busy'
        | 'unexpected-answer';
    };

/**
 * A tip, built for the test network and not yet signed: hand `xdr` to
 * `signWithWallet`, then the signed result to `submitSigned`.
 *
 * Checked before anything is asked of the network: both wallets are valid
 * `G...` addresses, the amount is above zero and the note fits. A note that is
 * too long is refused, never cut: the visitor's words go as they wrote them.
 *
 * Then two questions, both before the visitor's wallet opens: the visitor's
 * own wallet (the kit's `buildPayment`), and the jar's wallet. A wallet the
 * network has never seen cannot receive a payment (it has no test money yet,
 * or the test network was cleared), so such a tip is refused here as
 * `destination-not-funded` and nobody is asked to approve it.
 */
export async function buildTip(request: TipRequest, endpoints?: Endpoints): Promise<BuiltTip> {
  const { from, jar, stroops, note } = request;
  if (!isAccountAddress(from) || !isAccountAddress(jar)) return { ok: false, reason: 'invalid-address' };
  // Only the kind is checked here: the kit's `buildPayment` refuses zero, less, and more than a payment can carry.
  if (typeof stroops !== 'bigint') return { ok: false, reason: 'invalid-amount' };
  if (typeof note !== 'string' || noteBytes(note) > NOTE_MAX_BYTES) return { ok: false, reason: 'note-too-long' };
  const built = await buildPayment({ from, to: jar, amount: formatTestMoney(stroops) }, endpoints);
  if (!built.ok) return built;
  const receiver = await loadBalances(jar, endpoints);
  if (!receiver.ok) return { ok: false, reason: receiver.reason };
  if (receiver.state === 'not-funded') return { ok: false, reason: 'destination-not-funded' };
  if (note === '') return built;
  // The same payment with the note added: who pays, how much, the fee and the time to approve it stay the kit's.
  const payment = new Transaction(built.xdr, TESTNET_PASSPHRASE);
  const withNote = TransactionBuilder.cloneFrom(payment).addMemo(Memo.text(note)).build();
  return { ok: true, xdr: withNote.toXDR() };
}

/** The steps of sending a tip, in order. */
export type TipStage = 'preparing' | 'approving' | 'sending';

/**
 * How sending a tip ended. `hash` is the payment's reference code once it was
 * handed to the network. Show its Stellar Expert link (`explorerTxUrl`) only
 * when the tip went through, and when it is `still-pending` and may yet go
 * through: after any other refusal the public record holds no such payment.
 */
export type TipSent =
  | { readonly ok: true; readonly hash: string }
  | { readonly ok: false; readonly reason: StellarProblem; readonly hash: string | null };

const NO_STAGES = (): void => {};

/**
 * Answers to a tip already handed to the network that do not say what became
 * of it: the network stopped waiting, its service failed, or it answered
 * something this app does not know. Such a tip may still go through.
 */
const FATE_NOT_TOLD: readonly StellarProblem[] = ['still-pending', 'unreachable', 'unexpected-answer'];

/**
 * Sends a tip: built, signed in the visitor's wallet, then sent once. The
 * wallet is asked only after the tip is built, and nothing is sent unless the
 * wallet signed exactly that tip for the test network.
 *
 * Once the tip was handed to the network, only a clear "no" is a refusal to
 * try again after. When the network did not tell (it stopped waiting, failed
 * or answered oddly), the answer is `still-pending`: a second tip sent then
 * could make the visitor pay twice. So until the first one's end is known, a
 * tip from the same wallet, in any tab of this browser, is not even built:
 * the answer is `another-change`.
 */
export async function sendTip(
  request: TipRequest,
  onStage: (stage: TipStage) => void = NO_STAGES,
  endpoints?: Endpoints,
): Promise<TipSent> {
  return sendHeld<TipSent>(
    request.from,
    async () => {
      onStage('preparing');
      const built = await buildTip(request, endpoints);
      if (!built.ok) return { ok: false, reason: built.reason, hash: null };
      onStage('approving');
      const signed = await signWithWallet(built.xdr, request.from);
      return signed.ok ? signed : { ok: false, reason: signed.reason, hash: null };
    },
    async (signedXdr) => {
      onStage('sending');
      const sent = await submitSigned(signedXdr, endpoints);
      return sent.ok ? sent : { ok: false, reason: sent.reason, hash: sent.hash ?? null };
    },
    FATE_NOT_TOLD,
  );
}

/* ------------------------------------------------------------------------ */
/* Reading the jar's tips                                                   */
/* ------------------------------------------------------------------------ */

/**
 * How many of the wallet's payments one page of the record holds. Kept small:
 * each payment arrives with the whole change that carried it, a few kilobytes,
 * and `http.ts` reads at most a megabyte.
 */
export const TIPS_PAGE_SIZE = 20;

/** How long a question to the record may take. */
const READ_TIMEOUT_MS = 15_000;

/** One tip, as the public record holds it. */
export type Tip = {
  /** The tip's place in the record. No two tips share one. */
  readonly id: string;
  /** The wallet that sent it. */
  readonly from: string;
  /** How much, in stroops: show it with `formatTestMoney`. */
  readonly stroops: bigint;
  /** The note that came with it, `''` when there was none. A stranger wrote it: show it as plain text only. */
  readonly note: string;
  readonly noteUnavailable?: boolean;
  /** When the network took it, always written like "2026-12-04T19:21:07Z". */
  readonly sentAt: string;
  /** The payment's reference code, for `explorerTxUrl`. */
  readonly hash: string;
};

export type TipsReading =
  | {
      readonly ok: true;
      readonly state: 'listed';
      /**
       * This page's tips, newest first. It can hold fewer than a full page, or
       * none, while `older` is set: what the wallet itself paid out and its
       * first test money fill the record too, and are left out here.
       */
      readonly tips: readonly Tip[];
      /** Where the next, older page starts: hand it back to {@link loadTips}. `null` when nothing older is left. */
      readonly older: string | null;
    }
  /** The network has never seen the jar's wallet: it has no test money yet, or the test network was cleared. */
  | { readonly ok: true; readonly state: 'not-funded' }
  | { readonly ok: false; readonly reason: 'invalid-address' | 'unreachable' | 'busy' | 'unexpected-answer' };

const UNEXPECTED: TipsReading = Object.freeze({ ok: false, reason: 'unexpected-answer' });

/** A place in the record: digits only. */
const PLACE_SHAPE = /^[0-9]{1,20}$/;

/** A moment as the record writes it, to the second, in UTC. */
const MOMENT_SHAPE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$/;

/**
 * What a note never carries onto a page: control characters, the marks that
 * turn the direction text runs in, the separators that break a line, and
 * characters that take no room at all. Each becomes a space.
 *
 * Every one is written as an escape, never as the character itself: these
 * characters cannot be seen in a file, and one of them would turn the rest of
 * its line around in an editor.
 *
 *  - `\u0000-\u001F`, `\u007F-\u009F`: control characters, line breaks among them;
 *  - `\u061C`, `\u200E`, `\u200F`: single direction marks;
 *  - `\u2028-\u202E`: the line and paragraph separators, then the marks that turn a run of text;
 *  - `\u2066-\u2069`: the marks that set a run of text apart;
 *  - `\u200B`, `\uFEFF`: spaces of no width.
 */
const NOT_FOR_A_PAGE = /[\u0000-\u001F\u007F-\u009F\u061C\u200B\u200E\u200F\u2028-\u202E\u2066-\u2069\uFEFF]/g;

function isMoment(value: unknown): value is string {
  if (typeof value !== 'string' || !MOMENT_SHAPE.test(value)) return false;
  const time = Date.parse(value);
  // Read back, so a day that does not exist ("02-30") is refused rather than moved to another day.
  return Number.isFinite(time) && `${new Date(time).toISOString().slice(0, 19)}Z` === value;
}

/**
 * The text note of the change that carried a payment, cleaned for a page; `''`
 * when it has none. On the network a note is at most {@link NOTE_MAX_BYTES}
 * bytes, so never more characters than that: anything longer is cut.
 */
function readNote(carrier: Record<string, unknown>): string {
  if (carrier.memo_type !== 'text' || typeof carrier.memo !== 'string') return '';
  const clean = carrier.memo.replace(NOT_FOR_A_PAGE, ' ').trim();
  if (!/[\p{L}\p{N}\p{P}\p{S}]/u.test(clean.replace(/[\p{Default_Ignorable_Code_Point}\u2800]/gu, ''))) return '';
  return Array.from(clean).slice(0, NOTE_MAX_BYTES).join('');
}

/**
 * Whether one entry of the record is a tip: a plain payment of test money to
 * `jar` that went through.
 *
 * The record of a wallet holds other kinds of entry too, and none of them is a
 * tip: what the wallet paid out, its first test money, another kind of money,
 * a swap that ended in the wallet, another wallet emptied into it, and a call
 * to a contract. Those are left out before anything else about them is read,
 * so an entry of a kind this app does not know never stops the page.
 */
function isTipTo(jar: string, entry: Record<string, unknown>): boolean {
  return (
    entry.type === 'payment' &&
    entry.asset_type === 'native' &&
    entry.to === jar &&
    entry.transaction_successful !== false
  );
}

function readTip(entry: Record<string, unknown>, id: string): Tip | null {
  const stroops = balanceToStroops(entry.amount);
  const carrier = entry.transaction;
  if (!isAccountAddress(entry.from) || stroops === null || stroops <= BigInt(0)) return null;
  if (!isMoment(entry.created_at) || !isTransactionHash(entry.transaction_hash) || !isRecord(carrier)) return null;
  return {
    id,
    from: entry.from,
    stroops,
    note: readNote(carrier),
    sentAt: entry.created_at,
    hash: entry.transaction_hash,
  };
}

/**
 * One page of the tips paid to `jar`, newest first, read from the public
 * record: every payment of test money to that wallet, with its sender, its
 * amount, its time and its note.
 *
 * `older` is the place a page before answered with; leave it out for the
 * newest page. The address the next page is read from is built here, never
 * taken from the answer.
 */
export async function loadTips(jar: string, older: string | null = null, endpoints?: Endpoints): Promise<TipsReading> {
  if (!isAccountAddress(jar)) return { ok: false, reason: 'invalid-address' };
  if (older !== null && (typeof older !== 'string' || !PLACE_SHAPE.test(older))) return UNEXPECTED;
  // One large transaction can fill an entire page. Retry the same cursor
  // without joining transactions. A missing note must never hide older tips.
  const first = await readPage(jar, older, TIPS_PAGE_SIZE, endpoints);
  return !first.ok && first.reason === 'unreachable' ? readPage(jar, older, 2, endpoints, false) : first;
}

async function loadNote(horizonUrl: string, hash: string): Promise<string | null> {
  const answer = await requestJson(joinUrl(horizonUrl, `transactions/${hash}`), { method: 'GET', timeoutMs: READ_TIMEOUT_MS });
  if (answer.kind !== 'answer' || answer.status !== 200 || !isRecord(answer.body) || answer.body.hash !== hash) return null;
  return readNote(answer.body);
}

async function readPage(jar: string, older: string | null, limit: number, endpoints?: Endpoints, joined = true): Promise<TipsReading> {
  const query = new URLSearchParams({ order: 'desc', limit: String(limit) });
  if (joined) query.set('join', 'transactions');
  if (older !== null) query.set('cursor', older);
  const { horizonUrl } = resolveEndpoints(endpoints);
  const answer = await requestJson(`${joinUrl(horizonUrl, `accounts/${jar}/payments`)}?${query.toString()}`, {
    method: 'GET',
    timeoutMs: READ_TIMEOUT_MS,
  });
  if (answer.kind === 'unreachable') return { ok: false, reason: 'unreachable' };
  if (answer.status === 404) return { ok: true, state: 'not-funded' };
  if (answer.status === 429) return { ok: false, reason: 'busy' };
  if (answer.status >= 500) return { ok: false, reason: 'unreachable' };
  if (answer.status !== 200 || !isRecord(answer.body) || !isRecord(answer.body._embedded)) return UNEXPECTED;
  const entries = answer.body._embedded.records;
  if (!Array.isArray(entries) || entries.length > limit) return UNEXPECTED;
  const tips: Tip[] = [];
  let last: string | null = null;
  for (const entry of entries) {
    if (!isRecord(entry) || typeof entry.paging_token !== 'string' || !PLACE_SHAPE.test(entry.paging_token)) {
      return UNEXPECTED;
    }
    last = entry.paging_token;
    if (!isTipTo(jar, entry)) continue;
    const tip = readTip(joined ? entry : { ...entry, transaction: {} }, last);
    if (tip === null) return UNEXPECTED;
    tips.push(tip);
  }
  // A full page may have more behind it; a short one is the end of the record.
  const next = entries.length === limit ? last : null;
  if (joined) return { ok: true, state: 'listed', tips, older: next };
  // Only the two records on the small page can request notes. Each distinct
  // reference has already passed the hash check in readTip.
  const notes = new Map<string, Promise<string | null>>();
  const recovered = await Promise.all(tips.map(async (tip) => {
    const pending = notes.get(tip.hash) ?? loadNote(horizonUrl, tip.hash);
    notes.set(tip.hash, pending);
    const note = await pending;
    return note === null ? { ...tip, noteUnavailable: true } : { ...tip, note };
  }));
  return { ok: true, state: 'listed', tips: recovered, older: next };
}
