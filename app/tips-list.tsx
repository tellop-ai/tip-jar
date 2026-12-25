'use client';

import { Inbox, Info, ReceiptText, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { explorerTxUrl } from '../lib/stellar/network.ts';
import type { Tip } from '../lib/stellar/tip-jar.ts';

import { jarLevel } from './jar-level.ts';
import { JarMeter } from './jar-meter.tsx';
import { JarNote } from './jar-note.tsx';
import { problemWords } from './stellar-problems.ts';
import { sentAtWords, shortAddress, testMoneyWords } from './tip-text.ts';
import { TipTicket } from './tip-ticket.tsx';
import { followTips } from './tips-reading.ts';
import { NOT_ASKED } from './tips-view.ts';
import type { TipsState } from './tips-view.ts';

/**
 * The jar's tips, read from Stellar's public record of payments.
 *
 * The app keeps no list of tips: every tip on this card comes from the
 * record, newest first. Nothing is read as the page loads (AGENTS.md rule 3).
 * The record is read on a press of "Show recent tips", "Read again" or "Show
 * older", and once more each time `readAgain` goes up, which is after a tip
 * went through on this page, or one's end was told late. Never on a timer.
 *
 * When the record is read and what is asked of it is decided in
 * `tips-reading.ts`; what the card shows for each answer, in `tips-view.ts`.
 * A jar's wallet that the network does not know (no test XLM yet, or the test
 * network was cleared) is an ordinary state with its own words.
 *
 * Beside the list stands the jar's meter (`jar-meter.tsx`): it fills with the
 * tips read so far, and is empty until a reading answered.
 *
 * The list's main button has one place in every state, the top of the list's
 * column, so it does not move under the pointer from one press to the next:
 * "Show recent tips", then "Read again", or "Check again" and "Try again"
 * with their reason under them.
 *
 * {@link TipsListView} only draws; {@link TipsList} joins it to the reader.
 */

/** This card's buttons are the kit's outline Button in the tip jar's own shape (`.jar-press` in `globals.css`). */
const PRESS = 'jar-press jar-press-quiet';

function Working({ shown }: { readonly shown: boolean }) {
  if (!shown) return null;
  return (
    <Spinner aria-hidden="true" aria-label={undefined} className="motion-reduce:animate-none" data-icon="inline-start" role={undefined} />
  );
}

function TipRow({ tip, locale, links }: { readonly tip: Tip; readonly locale: Locale; readonly links: boolean }) {
  const link = links ? explorerTxUrl(tip.hash) : null;
  return (
    <TipTicket
      amount={testMoneyWords(tip.stroops, locale)}
      from={t('tips.from', locale, { wallet: shortAddress(tip.from) })}
      fromTitle={tip.from}
      noNoteWords={t(tip.noteUnavailable ? 'tips.noteUnavailable' : 'tips.noNote', locale)}
      note={tip.note}
      when={sentAtWords(tip.sentAt, locale)}
    >
      {link === null ? null : (
        <a className="jar-link" href={link} rel="noopener noreferrer" target="_blank">
          {t('wallet.seeOnExplorer', locale)}
        </a>
      )}
    </TipTicket>
  );
}

/** The card, drawn from the list's state. It reads nothing. */
export function TipsListView(props: {
  readonly locale: Locale;
  readonly state: TipsState;
  /** Whether Stellar Expert links may be drawn: never inside Tellop's preview. */
  readonly links: boolean;
  readonly onNewest: () => void;
  readonly onOlder: () => void;
}) {
  const { locale, state } = props;
  // The jar's meter shows the tips read so far; before a reading answered with tips, it is empty.
  const level = state.kind === 'listed' ? jarLevel(state.tips.map((tip) => tip.stroops)) : null;
  return (
    <Card className="jar-shelf">
      <CardHeader className="jar-shelf-head">
        <CardTitle aria-level={2} className="jar-shelf-title flex items-center gap-2" role="heading">
          <ReceiptText aria-hidden="true" className="size-5" />
          {t('tips.title', locale)}
        </CardTitle>
        <CardDescription className="jar-shelf-intro">{t('tips.intro', locale)}</CardDescription>
      </CardHeader>
      <CardContent className="jar-shelf-body">
        <JarMeter caption={level === null ? null : t('meter.count', locale, { count: String(level.count) })} level={level} locale={locale} />
        <div className="jar-shelf-list">
          {state.kind === 'not-asked' ? (
            <>
              <Button className={PRESS} onClick={props.onNewest} size="lg" variant="outline">
                {t('tips.show', locale)}
              </Button>
              <p className="jar-small">{t('meter.notReadHint', locale)}</p>
            </>
          ) : null}

          {state.kind === 'reading' ? (
            <p className="jar-waiting" role="status">
              <Working shown />
              {t('tips.reading', locale)}
            </p>
          ) : null}

          {state.kind === 'not-funded' ? (
            <>
              <Button className={PRESS} onClick={props.onNewest} size="lg" variant="outline">
                {t('wallet.checkAgain', locale)}
              </Button>
              <JarNote mark={<Info />} tone="quiet">
                <p className="m-0">{t('tips.notKnown', locale)}</p>
              </JarNote>
            </>
          ) : null}

          {state.kind === 'problem' ? (
            <>
              <Button className={PRESS} onClick={props.onNewest} size="lg" variant="outline">
                {t('wallet.tryAgain', locale)}
              </Button>
              <JarNote mark={<TriangleAlert />} tone="problem">
                <p className="m-0" role="alert">
                  {problemWords(state.reason, locale)}
                </p>
              </JarNote>
            </>
          ) : null}

          {state.kind === 'listed' ? (
            <>
              <Button className={PRESS} disabled={state.reading !== null} onClick={props.onNewest} size="lg" variant="outline">
                <Working shown={state.reading === 'newest'} />
                {state.reading === 'newest' ? t('tips.readingShort', locale) : t('tips.readAgain', locale)}
              </Button>
              {state.problem !== null && state.problem.page === 'newest' ? (
                <JarNote mark={<TriangleAlert />} tone="problem">
                  <p className="m-0" role="alert">
                    {problemWords(state.problem.reason, locale)}
                  </p>
                </JarNote>
              ) : null}

              {state.tips.length === 0 ? (
                <JarNote mark={<Inbox />} tone="quiet">
                  <p className="m-0">{state.older === null ? t('tips.none', locale) : t('tips.nonePart', locale)}</p>
                </JarNote>
              ) : (
                <>
                  <ul className="jar-rail">
                    {state.tips.map((tip) => (
                      <TipRow key={tip.id} links={props.links} locale={locale} tip={tip} />
                    ))}
                  </ul>
                  <p className="jar-small">{t('tips.notesPublic', locale)}</p>
                </>
              )}

              {state.problem !== null && state.problem.page === 'older' ? (
                <JarNote mark={<TriangleAlert />} tone="problem">
                  <p className="m-0" role="alert">
                    {problemWords(state.problem.reason, locale)}
                  </p>
                </JarNote>
              ) : null}
              {state.older === null ? (
                state.tips.length === 0 ? null : <p className="jar-small">{t('tips.end', locale)}</p>
              ) : (
                <>
                  <Button className={PRESS} disabled={state.reading !== null} onClick={props.onOlder} size="lg" variant="outline">
                    <Working shown={state.reading === 'older'} />
                    {state.reading === 'older' ? t('tips.readingShort', locale) : t('tips.older', locale)}
                  </Button>
                  <p className="jar-small">{t('tips.olderHint', locale)}</p>
                </>
              )}
            </>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}

export function TipsList(props: {
  readonly locale: Locale;
  /** The jar's wallet address: the record of payments to it is what is read. */
  readonly jar: string;
  readonly links: boolean;
  /** Goes up by one each time a tip went through on this page, or its end was told late: the newest page is then read again, once. */
  readonly readAgain: number;
}) {
  const { jar, readAgain } = props;
  const [state, setState] = useState<TipsState>(NOT_ASKED);
  // One reader for this jar, made as the card is drawn. Making it asks nothing of the network.
  const [reader] = useState(() => followTips(jar, readAgain, setState));

  // Only a count that went up since the card was drawn reads again: the reader decides.
  useEffect(() => reader.tipsSent(readAgain), [reader, readAgain]);

  return <TipsListView links={props.links} locale={props.locale} onNewest={reader.newest} onOlder={reader.older} state={state} />;
}
