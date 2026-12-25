/**
 * When the jar's tips are read from the public record, and what each reading
 * asks for.
 *
 * Nothing is read as the page loads (AGENTS.md rule 3). {@link followTips}
 * makes the one reader the list of tips has, and the list (`tips-list.tsx`)
 * only hands it what happened on the page:
 *
 *  - `newest`: a press of "Show recent tips", "Read again", "Check again" or
 *    "Try again". It reads the newest page of the record.
 *  - `older`: a press of "Show older". It reads the page that starts where the
 *    last one ended, and only when there is one and nothing is being read.
 *  - `tipsSent`: how many tips went through on this page so far, or ended late.
 *    A count that went up reads the newest page again, once. The same count asks
 *    nothing, so drawing the list never reads by itself. There is no timer.
 *
 * Each reading takes a turn, and only the latest turn's answer is shown: an
 * answer that comes late never replaces a newer one. What the list shows for
 * each answer is decided in `tips-view.ts`.
 *
 * The record is read through `loadTips` (`lib/stellar/tip-jar.ts`). The checks
 * in `tests/` hand in a stand-in for it, and so reach no network.
 */

import { loadTips } from '../lib/stellar/tip-jar.ts';
import type { TipsReading } from '../lib/stellar/tip-jar.ts';

import { NOT_ASKED, afterNewest, afterOlder, startNewest, startOlder } from './tips-view.ts';
import type { TipsState } from './tips-view.ts';

/** Reads one page of a jar's tips: the newest when `older` is `null`, else the page that starts at that place. */
export type ReadTips = (jar: string, older: string | null) => Promise<TipsReading>;

export type TipsReader = {
  /** Reads the newest page of the record. */
  readonly newest: () => void;
  /** Reads the next, older page, when the list has one and nothing is being read. */
  readonly older: () => void;
  /** Says how many tips went through on this page so far, or ended late: a count that went up reads the newest page again, once. */
  readonly tipsSent: (count: number) => void;
};

const UNEXPECTED: TipsReading = Object.freeze({ ok: false, reason: 'unexpected-answer' });

/**
 * The reader for one jar's tips. `show` is handed the list's state each time
 * it changes; `sentSoFar` is the count of tips sent when the list was drawn.
 */
export function followTips(jar: string, sentSoFar: number, show: (state: TipsState) => void, read: ReadTips = loadTips): TipsReader {
  let state: TipsState = NOT_ASKED;
  let turn = 0;
  let seen = sentSoFar;

  const move = (next: TipsState) => {
    state = next;
    show(next);
  };

  /** Asks the record for one page, and shows its answer unless a newer reading began meanwhile. */
  const ask = (older: string | null, after: (before: TipsState, answer: TipsReading) => TipsState) => {
    turn += 1;
    const mine = turn;
    void read(jar, older)
      .catch(() => UNEXPECTED)
      .then((answer) => {
        if (mine === turn) move(after(state, answer));
      });
  };

  const newest = () => {
    move(startNewest(state));
    ask(null, afterNewest);
  };

  return Object.freeze({
    newest,
    older() {
      if (state.kind !== 'listed' || state.older === null || state.reading !== null) return;
      const place = state.older;
      move(startOlder(state));
      ask(place, afterOlder);
    },
    tipsSent(count: number) {
      if (count <= seen) return;
      seen = count;
      newest();
    },
  });
}
