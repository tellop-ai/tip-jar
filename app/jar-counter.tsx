'use client';

import { useState } from 'react';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';

import type { Jar } from './jar-shape.ts';
import { JarSign } from './jar-sign.tsx';
import { useOutsidePreview } from './outside-preview.ts';
import { TipForm } from './tip-form.tsx';
import { TipsList } from './tips-list.tsx';
import { WalletCard } from './wallet-card.tsx';

/**
 * The counter: the working part of the page once the jar is set up.
 *
 * It draws two parts of the first page's two columns (`.jar-stage` in
 * `globals.css`). On the left, under the page's opening: the jar's sign
 * (`jar-sign.tsx`) and the wallet card with the tip form in it. On the right:
 * the jar's meter and its tips, read from the public record. On a phone they
 * follow each other in that order. It joins the two with one count: each tip
 * that goes through raises it, and so does the late end of one that the page
 * waited for. The list then reads the record again, once.
 */
export function JarCounter({ locale, jar }: { readonly locale: Locale; readonly jar: Jar }) {
  const links = useOutsidePreview();
  const [tipsSent, setTipsSent] = useState(0);
  const tipEnded = () => setTipsSent((count) => count + 1);

  return (
    <>
      <section aria-labelledby="jar-title" className="jar-action">
        <JarSign jar={jar} links={links} locale={locale} />
        <WalletCard intro={t('tip.cardIntro', locale)} links={links} locale={locale} onLateEnd={tipEnded} title={t('tip.cardTitle', locale)}>
          {(wallet) => <TipForm jar={jar} links={links} locale={locale} onSent={tipEnded} wallet={wallet} />}
        </WalletCard>
      </section>
      <div className="jar-side">
        {/* Keyed by the wallet: when the owner changes it, the tips of the old wallet leave the page. */}
        <TipsList jar={jar.walletAddress} key={jar.walletAddress} links={links} locale={locale} readAgain={tipsSent} />
      </div>
    </>
  );
}
