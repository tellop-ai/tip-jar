'use client';

import { Heart, TriangleAlert } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import type { FormEvent } from 'react';

import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { explorerTxUrl } from '../lib/stellar/network.ts';
import { NOTE_MAX_BYTES, sendTip } from '../lib/stellar/tip-jar.ts';
import type { TipSent } from '../lib/stellar/tip-jar.ts';

import { amountProblemWords } from './amount-text.ts';
import { JarNote } from './jar-note.tsx';
import type { Jar } from './jar-shape.ts';
import { problemWords } from './stellar-problems.ts';
import { checkTip } from './tip-check.ts';
import { afterLateEnd, afterTyping, outcomeOf, referenceToShow, sendRests, tipToSend, walletToReadAgain } from './tip-press.ts';
import type { TipOutcome } from './tip-press.ts';
import { shortAddress, testMoneyWords } from './tip-text.ts';
import { WaitButton, useWait } from './wallet-card.tsx';
import type { ConnectedWallet } from './wallet-card.tsx';
import type { ChangeWait } from './wallet-wait.ts';

/**
 * The tip form: an amount of test XLM, a short note, and Send.
 *
 * It is drawn inside the wallet card (`wallet-card.tsx`), only for a connected
 * wallet that holds test XLM. One press builds the tip, asks Varial to approve
 * it and sends it once (`sendTip` in `lib/stellar/tip-jar.ts`); the button
 * shows each step while it works.
 *
 *  - The note's room is counted as the visitor types (`tip-check.ts`), and the
 *    send button rests while the note does not fit or the amount is not one.
 *    Under the amount box the form says the amount back as it read it, and
 *    under the resting button a quiet line asks for an amount while the box
 *    is empty.
 *  - When the tip went through, the form opens with its receipt: the jar's
 *    own thank-you line and the amount, above the emptied boxes. The quiet
 *    line under the button stays away while the receipt is there.
 *  - When it did not, the reason shows in words and what the visitor typed is
 *    kept.
 *  - When the network did not tell, the tip may still arrive: the wallet card
 *    says so under the form, with "Check again" (`held-change.tsx`), and the
 *    form rests until its end is known. Then the form does what it does at
 *    once for any other tip: the receipt and emptied boxes, or, when it did not
 *    go through, what was typed is ready to be sent again. When nobody can say
 *    any more how it ended, the boxes are emptied too: the visitor looks in
 *    their wallet before they type that tip again.
 *
 * What a press sends and what its answer becomes is decided in `tip-press.ts`.
 * {@link TipFormView} only draws; {@link TipForm} holds what was typed.
 */

const UNEXPECTED: TipSent = Object.freeze({ ok: false, reason: 'unexpected-answer', hash: null });

function OutcomeLines(props: { readonly locale: Locale; readonly outcome: TipOutcome; readonly thanks: string; readonly links: boolean }) {
  const { locale, outcome } = props;
  const reference = props.links ? referenceToShow(outcome) : null;
  const link = reference === null ? null : explorerTxUrl(reference);
  const seeIt =
    link === null ? null : (
      <a className="jar-link" href={link} rel="noopener noreferrer" target="_blank">
        {t('wallet.seeOnExplorer', locale)}
      </a>
    );
  if (outcome.kind === 'sent') {
    const amount = testMoneyWords(outcome.stroops, locale);
    return (
      <div className="jar-thanks jar-thanks-sent" role="status">
        <div className="jar-slip">
          <div className="jar-slip-head">
            <Heart aria-hidden="true" className="jar-thanks-mark" />
            <p className="jar-thanks-line">{props.thanks}</p>
            {/* The figure is for the eye: the sentence under it says the same amount in words. */}
            <span aria-hidden="true" className="jar-slip-amount">
              {amount}
            </span>
          </div>
          <div className="jar-slip-foot">
            <p className="m-0">{t('tip.sent', locale, { amount })}</p>
            {seeIt}
          </div>
        </div>
      </div>
    );
  }
  return (
    <JarNote mark={<TriangleAlert />} tone="problem">
      <p className="m-0" role="alert">
        {problemWords(outcome.kind === 'pending' ? 'still-pending' : outcome.reason, locale)}
      </p>
      {outcome.kind === 'pending' ? <p className="m-0">{t('tip.pendingHint', locale)}</p> : null}
      {seeIt}
    </JarNote>
  );
}

/** The form, drawn from what was typed and how the last press ended. It sends nothing. */
export function TipFormView(props: {
  readonly locale: Locale;
  readonly jar: Jar;
  readonly amount: string;
  readonly note: string;
  /** The step underway, while the button works. */
  readonly wait: ChangeWait | null;
  /** Whether anything on the wallet card is underway, or a tip may still go through: the boxes and the button rest. */
  readonly busy: boolean;
  readonly outcome: TipOutcome | null;
  /** Whether Stellar Expert links may be drawn: never inside Tellop's preview. */
  readonly links: boolean;
  readonly onAmount: (typed: string) => void;
  readonly onNote: (typed: string) => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const { locale, jar } = props;
  const ids = useId();
  const check = checkTip(props.amount, props.note, locale);
  const sent = props.outcome !== null && props.outcome.kind === 'sent';
  return (
    <form className="jar-tip-form" noValidate onSubmit={props.onSubmit}>
      {/* A tip that went through is the form's first line: its receipt, above the boxes it emptied. */}
      {props.outcome !== null && sent ? (
        <OutcomeLines links={props.links} locale={locale} outcome={props.outcome} thanks={jar.thanks} />
      ) : null}
      <dl className="jar-goes-to">
        <dt>{t('tip.goesTo', locale)}</dt>
        <dd title={jar.walletAddress}>
          {jar.title} · {shortAddress(jar.walletAddress)}
        </dd>
      </dl>
      <Field data-invalid={check.amountProblem !== null}>
        <FieldLabel htmlFor={`${ids}-amount`}>{t('tip.amount', locale)}</FieldLabel>
        <Input
          aria-describedby={check.stroops === null ? undefined : `${ids}-amount-read`}
          aria-invalid={check.amountProblem !== null}
          autoComplete="off"
          className="jar-amount"
          disabled={props.busy}
          id={`${ids}-amount`}
          inputMode="decimal"
          onChange={(event) => props.onAmount(event.target.value)}
          value={props.amount}
        />
        {check.stroops === null ? null : (
          <FieldDescription id={`${ids}-amount-read`}>
            {t('tip.amountRead', locale, { amount: testMoneyWords(check.stroops, locale) })}
          </FieldDescription>
        )}
        {check.amountProblem === null ? null : <FieldError>{amountProblemWords(check.amountProblem, locale)}</FieldError>}
      </Field>
      <Field data-invalid={!check.noteFits}>
        <FieldLabel htmlFor={`${ids}-note`}>{t('tip.note', locale)}</FieldLabel>
        <Input
          aria-describedby={`${ids}-note-hint ${ids}-note-room`}
          aria-invalid={!check.noteFits}
          autoComplete="off"
          disabled={props.busy}
          id={`${ids}-note`}
          onChange={(event) => props.onNote(event.target.value)}
          value={props.note}
        />
        <FieldDescription id={`${ids}-note-hint`}>{t('tip.noteHint', locale)}</FieldDescription>
        {/* The note's room as a bar, for the eye only: the line under it says the same in words. */}
        <Progress
          aria-hidden="true"
          className="jar-room-bar"
          data-full={check.noteFits ? undefined : ''}
          max={NOTE_MAX_BYTES}
          value={Math.min(check.noteUsed, NOTE_MAX_BYTES)}
        />
        <p className="jar-note-room" data-full={check.noteFits ? undefined : ''} id={`${ids}-note-room`}>
          {t('tip.noteRoom', locale, { used: String(check.noteUsed), most: String(NOTE_MAX_BYTES) })}
        </p>
        {check.noteFits ? null : <FieldError>{problemWords('note-too-long', locale)}</FieldError>}
      </Field>
      <div className="flex flex-col items-start gap-2">
        <WaitButton busy={sendRests(props.busy, check, props.outcome)} locale={locale} type="submit" wait={props.wait}>
          {t('tip.send', locale)}
        </WaitButton>
        {/* Why the button rests while the amount box is empty: a quiet line, never an alarm, and not over a fresh receipt. */}
        {props.wait === null && props.amount.trim() === '' && !sent ? <p className="jar-small">{t('tip.sendRests', locale)}</p> : null}
      </div>
      {/* A refusal, or a tip that may still arrive, shows under the button, next to the press it answers. */}
      {props.outcome === null || sent ? null : (
        <OutcomeLines links={props.links} locale={locale} outcome={props.outcome} thanks={jar.thanks} />
      )}
    </form>
  );
}

export function TipForm(props: {
  readonly locale: Locale;
  readonly jar: Jar;
  /** The connected wallet that pays, from the wallet card. */
  readonly wallet: ConnectedWallet;
  readonly links: boolean;
  /** Called once each time a tip went through, so the list of tips can be read again. */
  readonly onSent: () => void;
}) {
  const { locale, jar, wallet } = props;
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [outcome, setOutcome] = useState<TipOutcome | null>(null);
  const { wait, run } = useWait();

  const busy = wallet.busy || wallet.held.hash !== null;

  /** Boxes that still held a tip that went through would send it once more. */
  const empty = () => {
    setAmount('');
    setNote('');
  };

  // The end can also be told late, here or in another tab.
  const late = afterLateEnd(outcome, wallet.held.ended);
  useEffect(() => {
    if (late === outcome) return;
    setOutcome(late);
    if (outcome?.kind === 'pending' && wallet.held.mayHaveGoneThrough(outcome.hash)) empty();
  });

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const tip = tipToSend({ locale, from: wallet.address, busy, jar, amount, note, outcome });
    if (tip === null) return;
    setOutcome(null);
    const answer = await run((onStage) => sendTip(tip, onStage).catch(() => UNEXPECTED), wallet.onBusy);
    const next = outcomeOf(answer, tip.stroops);
    setOutcome(next);
    if (walletToReadAgain(next)) wallet.onChanged();
    if (next.kind !== 'sent') return;
    empty();
    props.onSent();
  };

  // The wallet card's own line speaks of a tip that may still arrive.
  const shown = outcome?.kind === 'pending' && wallet.held.holds(outcome.hash) ? null : outcome;
  return (
    <TipFormView
      amount={amount}
      busy={busy}
      jar={jar}
      links={props.links}
      locale={locale}
      note={note}
      onAmount={(typed) => {
        setAmount(typed);
        setOutcome(afterTyping);
      }}
      onNote={(typed) => {
        setNote(typed);
        setOutcome(afterTyping);
      }}
      onSubmit={(event) => void submit(event)}
      outcome={shown}
      wait={wait}
    />
  );
}
