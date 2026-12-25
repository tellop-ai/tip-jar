'use client';

import { Globe, HandCoins, MonitorUp, TriangleAlert, Wallet } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { connectWallet, freighterStatus, insideTellopPreview } from '../lib/stellar/freighter.ts';
import type { ConnectResult } from '../lib/stellar/freighter.ts';
import { fundWithTestMoney } from '../lib/stellar/friendbot.ts';
import { loadBalances } from '../lib/stellar/horizon.ts';
import { balanceToStroops, explorerTxUrl } from '../lib/stellar/network.ts';
import type { StellarProblem } from '../lib/stellar/network.ts';

import { HeldChangeLine, useHeldChange } from './held-change.tsx';
import type { HeldChangeView } from './held-change.tsx';
import { JarNote } from './jar-note.tsx';
import { problemWords } from './stellar-problems.ts';
import { balanceAfter, staysWhileRead } from './tip-balance.ts';
import type { BalanceState } from './tip-balance.ts';
import { shortAddress, testMoneyWords } from './tip-text.ts';
import { VARIAL_SITE } from './varial.ts';
import { walletAtLoad } from './wallet-at-load.ts';
import { waitView, watchChanges } from './wallet-wait.ts';
import type { ChangeWait } from './wallet-wait.ts';

/**
 * The wallet card: the one place on the page where a visitor's Varial wallet
 * (once called Freighter) is found, connected and given free test XLM.
 *
 * It is the kit's own wallet card with one change: where the kit's card had a
 * form that sends test XLM to any address, this one draws whatever its caller
 * hands it for a connected wallet that holds test XLM. Here that is the tip
 * form (`tip-form.tsx`). The app has no other wallet flow.
 *
 * The states it shows, each in words and never as an error (AGENTS.md rule 3):
 *  - looking for the wallet (the first paint, on the server and in the browser);
 *  - inside Tellop's preview, where no wallet can run: one line that says to
 *    open the app in a browser, and no connect button;
 *  - no Varial in this browser: words, a resting connect button, "Get Varial";
 *  - Varial is here and not connected: the connect button;
 *  - connected, but Varial is set to another network: "Check again";
 *  - connected with no test XLM (a new wallet, or the test network was
 *    cleared): "Get test XLM";
 *  - connected with test XLM: the caller's part. It stays when a later
 *    reading of the test XLM fails: the amount is then marked as maybe out of
 *    date, with "Try again" beside it (`tip-balance.ts`);
 *  - whatever its test XLM: a tip of the connected wallet that may still go
 *    through, with "Check again", and then how it ended (`held-change.tsx`).
 *    It is there after a reload too, and in every tab.
 *
 * As the page loads, Varial is asked once and opens no window
 * (`freighterStatus()`): a wallet connected before stays connected. A wallet's
 * test XLM is read once it is connected, and again once after a change.
 *
 * {@link WalletCardView} only draws; {@link WalletCard} finds things out.
 */

/**
 * The page's buttons are the kit's Button in the tip jar's own shape (`.jar-press` in `globals.css`): a pill tall
 * enough for a finger. The piece keeps its own focus, disabled and busy looks.
 */
const PRESS = 'jar-press';
/** The same shape for the kit's outline Button, with an edge that shows on paper. */
const QUIET_PRESS = 'jar-press jar-press-quiet';

/** The spinner beside a line that says what is awaited. The words carry the meaning; the mark is decoration. */
function Waiting() {
  return <Spinner aria-hidden="true" aria-label={undefined} className="motion-reduce:animate-none" role={undefined} />;
}

/** The visitor's wallet, as far as the page has found out. */
export type WalletState =
  | { readonly kind: 'checking' }
  | { readonly kind: 'preview' }
  | { readonly kind: 'missing' }
  | { readonly kind: 'ready'; readonly problem: StellarProblem | null }
  | { readonly kind: 'connecting' }
  | { readonly kind: 'wrong-network'; readonly address: string; readonly busy: boolean }
  | { readonly kind: 'connected'; readonly address: string };

/** How asking for free test XLM went on this visit. */
export type FundingState = {
  /** Why the last try failed; `null` when it did not. */
  readonly problem: StellarProblem | null;
  /** Set once free test XLM was added: the reference code of that payment, when the network gave one. */
  readonly added: { readonly hash: string | null } | null;
};

/** What the caller's part gets to work with: a connected wallet that holds test XLM. */
export type ConnectedWallet = {
  readonly address: string;
  /** Whether anything on the card is underway. A form rests its button meanwhile. */
  readonly busy: boolean;
  /** A form says here when its own work starts and ends, so the rest of the card rests too. */
  readonly onBusy: (busy: boolean) => void;
  /** The wallet's test XLM changed (a payment went through): read it again, once. */
  readonly onChanged: () => void;
  /** The wallet's payment that may still go through: while there is one, a form sends no other. */
  readonly held: HeldChangeView;
};

function afterConnect(answer: ConnectResult): WalletState {
  if (answer.ok) return { kind: 'connected', address: answer.address };
  if (answer.reason === 'wrong-network') return { kind: 'wrong-network', address: answer.address, busy: false };
  if (answer.reason === 'wallet-missing') return { kind: 'missing' };
  if (answer.reason === 'open-in-browser') return { kind: 'preview' };
  return { kind: 'ready', problem: answer.reason };
}

/** A balance as the network writes it ("12.5000000"), in words; shown as it came if it does not read as an amount. */
function balanceWords(testMoney: string, locale: Locale): string {
  const stroops = balanceToStroops(testMoney);
  return stroops === null ? t('stellar.testMoney', locale, { amount: testMoney }) : testMoneyWords(stroops, locale);
}

/** One button's wait (`wallet-wait.ts`): followed while the button is on the page, ended however its work ends. */
export function useWait() {
  const [wait, setWait] = useState<ChangeWait | null>(null);
  const [watch] = useState(() => watchChanges(setWait));
  useEffect(() => {
    watch.start();
    return watch.stop;
  }, [watch]);
  return { wait, run: watch.run };
}

/**
 * A wallet button: its own words at rest; while it works, a working mark and
 * the step's words instead, and under it the lines about Varial's window.
 */
export function WaitButton(props: {
  readonly wait: ChangeWait | null;
  readonly locale: Locale;
  /** Whether the button rests, as it does while anything on the card is underway. */
  readonly busy: boolean;
  readonly variant?: 'outline';
  readonly onClick?: () => void;
  readonly type?: 'submit';
  readonly children: ReactNode;
}) {
  const view = waitView(props.wait, props.locale);
  return (
    <div className="flex flex-col items-start">
      <Button
        className={props.variant === 'outline' ? QUIET_PRESS : PRESS}
        disabled={props.busy}
        onClick={props.onClick}
        size="lg"
        type={props.type}
        variant={props.variant}
      >
        {view.working ? (
          <Spinner
            aria-hidden="true"
            aria-label={undefined}
            className="motion-reduce:animate-none"
            data-icon="inline-start"
            role={undefined}
          />
        ) : null}
        {view.step ?? props.children}
      </Button>
      <div aria-atomic="false" className="jar-wait-lines" role="status">
        {view.lines.map((line) => (
          <p className="jar-small" key={line}>
            {line}
          </p>
        ))}
      </div>
    </div>
  );
}

/** The card, drawn from what is known. It asks nothing and keeps nothing. */
export function WalletCardView(props: {
  readonly locale: Locale;
  readonly title: string;
  readonly intro: string;
  readonly wallet: WalletState;
  readonly balance: BalanceState;
  readonly funding: FundingState;
  readonly connectWait: ChangeWait | null;
  readonly fundingWait: ChangeWait | null;
  /** Whether a change is underway anywhere on the card. */
  readonly busy: boolean;
  /** Whether Stellar Expert links may be drawn: never inside Tellop's preview. */
  readonly links: boolean;
  readonly onConnect: () => void;
  readonly onGetTestMoney: () => void;
  readonly onReadBalance: () => void;
  /** Drawn only for a connected wallet that holds test XLM. */
  readonly children: ReactNode;
  /** The line about a payment that may still go through, for a connected wallet. */
  readonly held?: ReactNode;
}) {
  const { locale, wallet, balance, funding } = props;
  const fundedLink = props.links && funding.added !== null && funding.added.hash !== null ? explorerTxUrl(funding.added.hash) : null;
  return (
    <Card className="jar-till" data-stellar-wallet-panel="">
      <CardHeader>
        <CardTitle aria-level={2} className="jar-till-title" role="heading">
          <span aria-hidden="true" className="jar-till-mark">
            <HandCoins />
          </span>
          {props.title}
        </CardTitle>
        {/* Once a wallet is connected the opening line is done with: it stays, in small words, so the wallet and the form lead. */}
        <CardDescription data-done={wallet.kind === 'connected' ? '' : undefined}>{props.intro}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {wallet.kind === 'checking' ? (
          <p className="jar-waiting" role="status">
            <Waiting />
            {t('wallet.checking', locale)}
          </p>
        ) : null}

        {wallet.kind === 'preview' ? (
          <JarNote mark={<MonitorUp />} tone="quiet">
            <p className="m-0">{problemWords('open-in-browser', locale)}</p>
          </JarNote>
        ) : null}

        {wallet.kind === 'missing' ? (
          <div className="flex flex-col items-start gap-4">
            <JarNote mark={<Wallet />} tone="quiet">
              <p className="m-0">{problemWords('wallet-missing', locale)}</p>
            </JarNote>
            <div className="flex flex-wrap items-center gap-4">
              <Button className={PRESS} disabled size="lg">
                {t('wallet.connect', locale)}
              </Button>
              <a className="jar-link" href={VARIAL_SITE} rel="noopener noreferrer" target="_blank">
                {t('wallet.getFreighter', locale)}
              </a>
            </div>
          </div>
        ) : null}

        {wallet.kind === 'ready' || wallet.kind === 'connecting' ? (
          <div className="flex flex-col items-start gap-4">
            {wallet.kind === 'ready' && wallet.problem !== null ? (
              <JarNote mark={<TriangleAlert />} tone="problem">
                <p className="m-0" role="alert">
                  {problemWords(wallet.problem, locale)}
                </p>
              </JarNote>
            ) : null}
            <WaitButton busy={wallet.kind === 'connecting'} locale={locale} onClick={props.onConnect} wait={props.connectWait}>
              {t('wallet.connect', locale)}
            </WaitButton>
          </div>
        ) : null}

        {wallet.kind === 'wrong-network' ? (
          <div className="flex flex-col items-start gap-4">
            <dl className="jar-wallet">
              <div>
                <dt>{t('wallet.address', locale)}</dt>
                <dd title={wallet.address}>{shortAddress(wallet.address)}</dd>
              </div>
            </dl>
            <JarNote mark={<Globe />} tone="warm">
              <p className="m-0" role="alert">
                {t('wallet.wrongNetwork', locale)}
              </p>
            </JarNote>
            <WaitButton busy={wallet.busy} locale={locale} onClick={props.onConnect} variant="outline" wait={props.connectWait}>
              {t('wallet.checkAgain', locale)}
            </WaitButton>
          </div>
        ) : null}

        {wallet.kind === 'connected' ? (
          <>
            <dl className="jar-wallet">
              <div>
                <dt>{t('wallet.address', locale)}</dt>
                <dd title={wallet.address}>{shortAddress(wallet.address)}</dd>
              </div>
              {/* With no amount to show (the reading failed), the tile is left out: the note under it says why. */}
              {balance.kind === 'problem' ? null : (
                <div>
                  <dt>{t('wallet.balance', locale)}</dt>
                  <dd>
                    {balance.kind === 'funded' ? balanceWords(balance.testMoney, locale) : null}
                    {balance.kind === 'not-funded' ? balanceWords('0', locale) : null}
                    {balance.kind === 'reading' ? (
                      <span className="jar-wallet-reading" role="status">
                        {t('wallet.balanceReading', locale)}
                      </span>
                    ) : null}
                  </dd>
                </div>
              )}
            </dl>

            {funding.added === null ? null : (
              <JarNote mark={<HandCoins />} tone="warm">
                <p className="m-0" role="status">
                  {t('wallet.funded', locale)}
                </p>
                {fundedLink === null ? null : (
                  <a className="jar-link" href={fundedLink} rel="noopener noreferrer" target="_blank">
                    {t('wallet.seeOnExplorer', locale)}
                  </a>
                )}
              </JarNote>
            )}

            {balance.kind === 'not-funded' ? (
              <div className="flex flex-col items-start gap-4">
                <JarNote mark={<Wallet />} tone="quiet">
                  <p className="m-0">{t('wallet.noTestMoney', locale)}</p>
                </JarNote>
                {funding.problem === null ? null : (
                  <JarNote mark={<TriangleAlert />} tone="problem">
                    <p className="m-0" role="alert">
                      {problemWords(funding.problem, locale)}
                    </p>
                  </JarNote>
                )}
                <WaitButton busy={props.busy} locale={locale} onClick={props.onGetTestMoney} wait={props.fundingWait}>
                  {t('wallet.getTestMoney', locale)}
                </WaitButton>
              </div>
            ) : null}

            {balance.kind === 'funded' && balance.unread !== null ? (
              <div className="flex flex-col items-start gap-3">
                <p className="jar-small" role="status">
                  {t('wallet.balanceStale', locale)} {problemWords(balance.unread, locale)}
                </p>
                <Button className={QUIET_PRESS} disabled={props.busy} onClick={props.onReadBalance} size="lg" variant="outline">
                  {t('wallet.tryAgain', locale)}
                </Button>
              </div>
            ) : null}

            {balance.kind === 'problem' ? (
              <div className="flex flex-col items-start gap-4">
                <JarNote mark={<TriangleAlert />} tone="problem">
                  <p className="m-0" role="alert">
                    {problemWords(balance.reason, locale)}
                  </p>
                </JarNote>
                <Button className={QUIET_PRESS} onClick={props.onReadBalance} size="lg" variant="outline">
                  {t('wallet.tryAgain', locale)}
                </Button>
              </div>
            ) : null}

            {balance.kind === 'funded' ? props.children : null}
            {props.held}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}

const NOTHING_ADDED: FundingState = Object.freeze({ problem: null, added: null });

export function WalletCard(props: {
  readonly locale: Locale;
  readonly title: string;
  readonly intro: string;
  /** Whether Stellar Expert links may be drawn (`outside-preview.ts`). */
  readonly links: boolean;
  /** The caller's part, for a connected wallet that holds test XLM. */
  readonly children: (wallet: ConnectedWallet) => ReactNode;
  /** Called once each time a held payment of the wallet has ended, told by "Check again" here or by another tab. */
  readonly onLateEnd: () => void;
}) {
  const [wallet, setWallet] = useState<WalletState>({ kind: 'checking' });
  const [balance, setBalance] = useState<BalanceState>({ kind: 'reading' });
  const [funding, setFunding] = useState<FundingState>(NOTHING_ADDED);
  const [busy, setBusy] = useState(false);
  const connectWait = useWait();
  const fundingWait = useWait();
  const balanceTurn = useRef(0);

  // `keep` leaves on the card what it shows while the answer is awaited; what the answer becomes is `balanceAfter`.
  const readBalance = useCallback((address: string, keep: boolean) => {
    balanceTurn.current += 1;
    const turn = balanceTurn.current;
    if (!keep) setBalance({ kind: 'reading' });
    void loadBalances(address).then((answer) => {
      if (turn === balanceTurn.current) setBalance((before) => balanceAfter(before, answer));
    });
  }, []);

  // As the page loads: a wallet that the person connected before stays connected. Varial opens no window for this.
  useEffect(() => {
    if (insideTellopPreview()) {
      setWallet({ kind: 'preview' });
      return undefined;
    }
    let wanted = true;
    void freighterStatus().then((status) => {
      if (!wanted) return;
      const next = walletAtLoad(status);
      setWallet(next);
      if (next.kind === 'connected') readBalance(next.address, false);
    });
    return () => {
      wanted = false;
    };
  }, [readBalance]);

  const connect = async () => {
    setWallet(wallet.kind === 'wrong-network' ? { ...wallet, busy: true } : { kind: 'connecting' });
    const answer = await connectWait.run((onStage) => {
      onStage('connecting');
      return connectWallet();
    });
    const next = afterConnect(answer);
    setWallet(next);
    if (next.kind === 'connected') readBalance(next.address, false);
  };

  const getTestMoney = async (address: string) => {
    setFunding((before) => ({ ...before, problem: null }));
    const answer = await fundingWait.run((onStage) => {
      onStage('funding');
      return fundWithTestMoney(address);
    }, setBusy);
    if (!answer.ok) {
      setFunding((before) => ({ ...before, problem: answer.reason }));
      return;
    }
    if (answer.state === 'funded') setFunding({ problem: null, added: { hash: answer.hash } });
    readBalance(address, true);
  };

  const address = wallet.kind === 'connected' ? wallet.address : null;
  const held = useHeldChange(address, () => {
    if (address !== null) readBalance(address, true);
    props.onLateEnd();
  });
  return (
    <WalletCardView
      balance={balance}
      busy={busy}
      connectWait={connectWait.wait}
      funding={funding}
      fundingWait={fundingWait.wait}
      held={<HeldChangeLine busy={busy} held={held} locale={props.locale} />}
      intro={props.intro}
      links={props.links}
      locale={props.locale}
      onConnect={() => void connect()}
      onGetTestMoney={() => (address === null ? undefined : void getTestMoney(address))}
      onReadBalance={() => (address === null ? undefined : readBalance(address, staysWhileRead(balance)))}
      title={props.title}
      wallet={wallet}
    >
      {address === null ? null : props.children({ address, busy, onBusy: setBusy, onChanged: () => readBalance(address, true), held })}
    </WalletCardView>
  );
}
