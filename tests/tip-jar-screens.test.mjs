/**
 * The tip jar's screens, drawn by React itself on the server from the real
 * components and the real word files, in English and in Turkish.
 *
 * Held here, each in both languages:
 *  - the first page before the jar is set up: what the app is and the three
 *    facts it shows about Stellar, an example jar that is marked as one and
 *    needs no network, the set-up form for the owner only (with where a
 *    wallet comes from, in words and with no link), and "How it works";
 *  - the first page once the jar is set up: the jar's title and its wallet
 *    written out whole, the wallet card looking for the wallet, the tips not
 *    asked for yet with the jar's meter empty, and the owner's fold to change
 *    the jar, which holds no form while it is closed;
 *  - the jar's meter: filled by the example's tips and by the tips read so
 *    far, with its sum, its count and its scale, and empty before a reading;
 *  - the owner's form in every state: opened from the saved jar, saving,
 *    saved, refused with what was typed kept;
 *  - the jar's sign, with its Stellar Expert link only where one may be drawn;
 *  - every state of the wallet card: looking, inside Tellop's preview (a hint
 *    and no button at all), no wallet, not connected, connecting, another
 *    network, no test XLM (with the kit's "Get test XLM"), test XLM (the tip
 *    form), a first reading that failed, a later reading that failed with
 *    the amount and the tip form kept, and in each of them a tip that may
 *    still go through, and then how it ended;
 *  - the tip form: the amount said back as it was read, the note's room
 *    counted on its limit, the send button at rest until the tip can be sent,
 *    each step while it works, the owner's thank-you line after a tip, a
 *    refusal with what was typed kept and no link, and a tip that may still
 *    arrive never offered again as it is;
 *  - the list of tips for every answer of the public record, with Stellar
 *    Expert links only where they may be drawn, and a stranger's note always
 *    as plain text.
 *
 * Every drawing also holds that no message key reaches the page as it is, that
 * every control is the kit's own piece, and that nothing is asked of the
 * network or written to the console while a screen draws
 * (`tests/fixtures/tip-jar/draw.mjs`). The store is a throwaway one in the
 * system's temporary folder, removed afterwards.
 */

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { after, afterEach, test } from 'node:test';

// A tip's time is shown in the reader's own time zone: pinned here so the expected words are the same on every computer.
process.env.TZ = 'UTC';

const projectRoot = path.join(import.meta.dirname, '..');
const scratch = mkdtempSync(path.join(os.tmpdir(), 'tip-jar-screen-checks-'));
const startedIn = process.cwd();
process.chdir(projectRoot);
process.env.APP_DATA_FILE = path.join(scratch, 'app.db');

const { LANGUAGES, assertClean, buttons, draw, inLanguage, links, text, typed } = await import('./fixtures/tip-jar/draw.mjs');
const { ENDPOINTS, FRIEND, WALLET, installFakeNetwork } = await import('./fixtures/stellar/fake-network.mjs');
const { firstMoneyEntry, paymentEntry, paymentsPage, referenceOf } = await import('./fixtures/tip-jar/payments.mjs');

const { createElement } = await import('react');
const { default: Page } = await import('../app/page.tsx');
const { ExampleJar } = await import('../app/example-jar.tsx');
const { JarFormView } = await import('../app/jar-form.tsx');
const { JarSign } = await import('../app/jar-sign.tsx');
const { HeldChangeLine } = await import('../app/held-change.tsx');
const { TipFormView } = await import('../app/tip-form.tsx');
const { TipsListView } = await import('../app/tips-list.tsx');
const { WalletCardView } = await import('../app/wallet-card.tsx');
const { RESTING, SAVING, afterAnswer, afterTyping, draftOf } = await import('../app/jar-draft.ts');
const { afterTyping: afterTypingTip, outcomeOf } = await import('../app/tip-press.ts');
const { afterNewest, afterOlder, startNewest, startOlder } = await import('../app/tips-view.ts');
const { VARIAL_SITE, VARIAL_SITE_NAME } = await import('../app/varial.ts');
const { problemWords } = await import('../app/stellar-problems.ts');
const { closeStorage, findJarFor, saveJarFor, JAR_OWNER_ID, MAX_JAR_THANKS_LENGTH, MAX_JAR_TITLE_LENGTH } = await import('../lib/data/index.js');
const { BACK_TO_OWNER } = await import('../lib/data/person.js');
const { getLocale, t } = await import('../lib/i18n/index.js');
const { explorerAccountUrl, explorerTxUrl } = await import('../lib/stellar/network.ts');
const { NOTE_MAX_BYTES, loadTips, noteBytes } = await import('../lib/stellar/tip-jar.ts');

/** Where the host says who is using the app; with none, the app is on its owner's own computer. */
const PERSON = Symbol.for('tellop.person');

afterEach(() => {
  delete globalThis[PERSON];
});

after(async () => {
  await closeStorage();
  process.chdir(startedIn);
  rmSync(scratch, { recursive: true, force: true });
});

const VISITOR = WALLET.publicKey();
const JAR_WALLET = FRIEND.publicKey();
const JAR = Object.freeze({ walletAddress: JAR_WALLET, title: 'Çay & kahve <b>kasası</b>', thanks: 'Teşekkürler, yine bekleriz! <3' });
const SHORT_JAR_WALLET = `${JAR_WALLET.slice(0, 4)}…${JAR_WALLET.slice(-4)}`;
const SHORT_VISITOR = `${VISITOR.slice(0, 4)}…${VISITOR.slice(-4)}`;
const MEMBER = Object.freeze({ id: `p_${'m'.repeat(22)}`, name: null, role: 'member' });
const OWNER_AS_VIEWER = Object.freeze({ id: 'owner', name: 'Ayşe', role: 'viewer', preview: true });
const STELLAR_EXPERT = 'stellar.expert';
const NOTHING = () => {};

/** Draws the first page as `person` sees it (`null`: the owner on their own computer), in `locale`. */
async function drawPage(locale, person = null) {
  if (person !== null) globalThis[PERSON] = async () => person;
  try {
    return draw(await inLanguage(locale, () => Page()));
  } finally {
    delete globalThis[PERSON];
  }
}

/** Asserts that `html` shows each of these words, in this order. */
function assertInOrder(html, words) {
  const shown = text(html);
  let from = 0;
  for (const word of words) {
    const at = shown.indexOf(word, from);
    assert.ok(at >= 0, `"${word}" is not on the page after what comes before it`);
    from = at + word.length;
  }
}

function assertShows(html, words) {
  const shown = text(html);
  for (const word of words) assert.ok(shown.includes(word), `"${word}" is not on the page`);
}

function assertHides(html, words) {
  const shown = text(html);
  for (const word of words) assert.ok(!shown.includes(word), `"${word}" is on the page`);
}

/* ------------------------------------------------------------------------ */
/* The first page                                                           */
/* ------------------------------------------------------------------------ */

test('the pinned language is the one the page reads, whatever language.json holds', async () => {
  assert.equal(getLocale(), 'en');
  assert.equal(await inLanguage('tr', () => getLocale()), 'tr');
  assert.equal(getLocale(), 'en');
});

test('before the jar is set up, the owner sees what the app is, an example, the set-up form and how it works', async () => {
  assert.equal(await findJarFor(JAR_OWNER_ID), undefined);
  for (const locale of LANGUAGES) {
    const html = await drawPage(locale);
    assertClean(html);
    assert.match(html, /^<main\b[^>]*\sdata-tellop-app-marker="ok"/, 'the marker is not on the outermost element');
    assertInOrder(html, [
      t('stellar.testNetwork', locale),
      t('stellar.testMoneyApp', locale),
      t('app.title', locale),
      t('app.tagline', locale),
      // What the app shows about Stellar, as three facts: how fast, how cheap, and that the record is public.
      t('fact.speed', locale),
      t('fact.speedNote', locale),
      t('fact.cost', locale),
      t('fact.costNote', locale),
      t('fact.open', locale),
      t('fact.openNote', locale),
      // The example comes before the set-up step, so a phone's first screen shows the app in use.
      t('sample.badge', locale),
      t('sample.title', locale),
      t('sample.explain', locale),
      t('jar.setUpTitle', locale),
      t('jar.setUpIntro', locale),
      t('jar.walletFirstAsk', locale),
      t('jar.walletFirst', locale, { site: VARIAL_SITE_NAME }),
      t('jar.walletLabel', locale),
      t('jar.titleLabel', locale),
      t('jar.thanksLabel', locale),
      t('jar.save', locale),
      t('jar.saveRests', locale),
      t('how.title', locale),
      t('how.step1', locale),
      t('how.step2', locale),
      t('how.step3', locale),
      t('how.step4', locale),
    ]);
    // Where a wallet comes from is folded under its question, and the fold is on the page from the first draw.
    assert.match(html, /<details class="jar-fold"><summary>/, 'the words about a wallet are not in a fold');
    assert.doesNotMatch(html, /<details[^>]*\sopen/);
    assertHides(html, [t('jar.notSetUpTitle', locale), t('tip.cardTitle', locale), t('tips.intro', locale), t('jar.change', locale)]);
    // The form holds nothing yet, and its limits are the records' own.
    assert.deepEqual(typed(html), ['', '', '']);
    assert.ok(html.includes(`maxLength="${MAX_JAR_TITLE_LENGTH}"`), 'the title has no limit');
    assert.ok(html.includes(`maxLength="${MAX_JAR_THANKS_LENGTH}"`), 'the thank-you line has no limit');
    // With three empty boxes a press could only be refused, so the button rests.
    assert.deepEqual(buttons(html), [{ words: t('jar.save', locale), rests: true }]);
    // Where a wallet comes from is said in words the owner can type: inside Tellop's preview no link would open.
    assert.equal(VARIAL_SITE_NAME, 'varialwallet.com');
    assert.equal(VARIAL_SITE, `https://${VARIAL_SITE_NAME}/`);
    assertShows(html, [VARIAL_SITE_NAME, 'Varial', t('wallet.getTestMoney', locale)]);
    assertHides(html, ['{site}']);
    assert.deepEqual(links(html), [], 'the page before set-up links nowhere');
  }
  assert.equal(await findJarFor(JAR_OWNER_ID), undefined, 'drawing the page made a jar');
});

test('before the jar is set up, anyone else reads that it is not ready, with the example and no form', async () => {
  for (const locale of LANGUAGES) {
    for (const person of [MEMBER, OWNER_AS_VIEWER]) {
      const html = await drawPage(locale, person);
      assertClean(html);
      assertInOrder(html, [t('app.title', locale), t('sample.badge', locale), t('jar.notSetUpTitle', locale), t('jar.notSetUpBody', locale), t('how.title', locale)]);
      assertHides(html, [t('jar.setUpTitle', locale), t('jar.save', locale), t('jar.walletLabel', locale)]);
      assert.deepEqual(typed(html), []);
      assert.deepEqual(buttons(html), []);
      // The owner looking in a lower role gets the way back; a visitor gets no link at all.
      if (person.preview === true) {
        assert.deepEqual(links(html), [BACK_TO_OWNER]);
        assertShows(html, [t('jar.backToOwner', locale)]);
      } else {
        assert.deepEqual(links(html), []);
        assertHides(html, [t('jar.backToOwner', locale)]);
      }
    }
  }
});

test('the example jar is marked as an example, needs no network and shows no real wallet', async () => {
  for (const locale of LANGUAGES) {
    const html = draw(createElement(ExampleJar, { locale }));
    assertClean(html);
    assertInOrder(html, [
      t('sample.badge', locale),
      t('sample.title', locale),
      t('sample.explain', locale),
      t('sample.note1', locale),
      t('stellar.testMoney', locale, { amount: '5' }),
      t('sample.today', locale),
      t('sample.note2', locale),
      t('stellar.testMoney', locale, { amount: locale === 'tr' ? '2,5' : '2.5' }),
      t('sample.yesterday', locale),
      t('tips.noNote', locale),
      t('stellar.testMoney', locale, { amount: '1' }),
      t('sample.lastWeek', locale),
      t('sample.afterTip', locale),
      t('sample.thanks', locale),
    ]);
    assert.deepEqual(links(html), []);
    assert.deepEqual(buttons(html), []);
    assert.doesNotMatch(html, /\bG[A-Z2-7]{55}\b/, 'the example shows a whole wallet address');
    // The jar's meter is filled by the example's own three tips: 5 + 2.5 + 1 on a scale of 10, drawn before the tips.
    const sum = t('stellar.testMoney', locale, { amount: locale === 'tr' ? '8,5' : '8.5' });
    assertInOrder(html, [t('sample.explain', locale), sum, t('meter.exampleCount', locale, { count: '3' }), t('sample.note1', locale)]);
    assert.ok(html.includes(`aria-label="${t('meter.label', locale, { amount: sum, scale: t('stellar.testMoney', locale, { amount: '10' }) })}"`), 'the meter does not say what it shows');
    assertHides(html, [t('meter.notRead', locale), t('meter.count', locale, { count: '3' })]);
    // An example note is one a visitor could really send: it fits a note's room in this language too.
    for (const key of ['sample.note1', 'sample.note2']) {
      assert.ok(noteBytes(t(key, locale)) <= NOTE_MAX_BYTES, `${locale} ${key} is too long for a note`);
    }
  }
});

test('the meter’s spoken label names a sum of tips, never what the jar’s wallet holds', () => {
  // The meter adds up the tips it was handed: the example's, or the ones read so far. The jar's wallet can hold
  // more (free test XLM, older tips) or less (the owner paid some out), so the label never says "holds".
  const label = { en: t('meter.label', 'en', { amount: 'A', scale: 'S' }), tr: t('meter.label', 'tr', { amount: 'A', scale: 'S' }) };
  assert.match(label.en, /tips add up to A\b/);
  assert.doesNotMatch(label.en, /\bholds?\b/);
  assert.match(label.tr, /bahşişlerin toplamı A\b/);
  assert.doesNotMatch(label.tr, /içinde/);
  for (const words of Object.values(label)) assert.ok(words.includes('S'), 'the label does not name the scale');
});

test('once the jar is set up, a visitor sees the jar, the wallet card and the tips not asked for yet', async () => {
  await saveJarFor(JAR_OWNER_ID, JAR);
  for (const locale of LANGUAGES) {
    const html = await drawPage(locale, MEMBER);
    assertClean(html);
    assertInOrder(html, [
      t('stellar.testNetwork', locale),
      t('stellar.testMoneyApp', locale),
      t('app.title', locale),
      JAR.title,
      t('jar.walletShown', locale),
      JAR_WALLET,
      t('tip.cardTitle', locale),
      t('tip.cardIntro', locale),
      t('wallet.checking', locale),
      t('tips.title', locale),
      t('tips.intro', locale),
      // Nothing is read yet, so the jar's meter is empty and says so; the button comes next, with what a press does under it.
      t('meter.notRead', locale),
      t('tips.show', locale),
      t('meter.notReadHint', locale),
      t('how.title', locale),
    ]);
    // The first paint is the same on the server and in the browser: no wallet button yet, and no Stellar Expert link.
    assert.deepEqual(buttons(html), [{ words: t('tips.show', locale), rests: false }]);
    assert.deepEqual(links(html), []);
    assertHides(html, [t('sample.badge', locale), t('jar.setUpTitle', locale), t('jar.change', locale), t('jar.notSetUpTitle', locale), t('wallet.connect', locale)]);
    // The owner's own words are drawn as text, never as page code.
    assert.ok(html.includes('&lt;b&gt;kasası&lt;/b&gt;'), 'the title was not drawn as text');
    assert.ok(!html.includes('<b>kasası</b>'));
    assert.deepEqual(typed(html), []);
  }
});

test('once the jar is set up, the owner also gets a fold to change it, and the closed fold holds no form', async () => {
  for (const locale of LANGUAGES) {
    const html = await drawPage(locale);
    assertClean(html);
    assertInOrder(html, [JAR.title, t('tip.cardTitle', locale), t('tips.title', locale), t('jar.change', locale)]);
    assert.match(html, /<details class="jar-change">/, 'the form to change the jar is not folded');
    assert.doesNotMatch(html, /<details[^>]*\sopen/);
    // While the fold is closed its form is not on the page at all, so nothing typed can wait in it:
    // each opening draws the form anew from the saved jar (the next check).
    assert.deepEqual(typed(html), []);
    assertHides(html, [t('jar.changeIntro', locale), t('jar.save', locale), t('jar.walletLabel', locale)]);
    assertHides(html, [t('sample.badge', locale), t('jar.setUpTitle', locale)]);
    // The owner looking as a viewer sees what a visitor sees, with the way back.
    const lower = await drawPage(locale, OWNER_AS_VIEWER);
    assertHides(lower, [t('jar.change', locale), t('jar.save', locale)]);
    assert.deepEqual(links(lower), [BACK_TO_OWNER]);
  }
});

/* ------------------------------------------------------------------------ */
/* The owner's form                                                         */
/* ------------------------------------------------------------------------ */

const FORM_LIMITS = Object.freeze({ title: MAX_JAR_TITLE_LENGTH, thanks: MAX_JAR_THANKS_LENGTH });
const JAR_AS_TYPED = [JAR_WALLET, 'Çay &amp; kahve &lt;b&gt;kasası&lt;/b&gt;', 'Teşekkürler, yine bekleriz! &lt;3'];

/** Draws the owner's form holding `draft`, with its save standing at `save`. */
function drawJarForm(locale, draft, save = RESTING) {
  return draw(createElement(JarFormView, { locale, limits: FORM_LIMITS, draft, save, onType: NOTHING, onSubmit: NOTHING }));
}

test('the owner’s form says why its save rests while a box is empty, and stops saying it once all three hold something', () => {
  for (const locale of LANGUAGES) {
    const empty = drawJarForm(locale, draftOf(null));
    assertClean(empty);
    assert.deepEqual(buttons(empty), [{ words: t('jar.save', locale), rests: true }]);
    assertShows(empty, [t('jar.saveRests', locale)]);
    assert.doesNotMatch(empty, /role="alert"/, 'an empty form is not a problem');
    const oneLeft = drawJarForm(locale, { ...draftOf(JAR), thanks: '  ' });
    assert.deepEqual(buttons(oneLeft), [{ words: t('jar.save', locale), rests: true }]);
    assertShows(oneLeft, [t('jar.saveRests', locale)]);
    const whole = drawJarForm(locale, draftOf(JAR));
    assert.deepEqual(buttons(whole), [{ words: t('jar.save', locale), rests: false }]);
    assertHides(whole, [t('jar.saveRests', locale)]);
  }
});

test('the owner’s form opens holding the saved jar, with its save ready', () => {
  for (const locale of LANGUAGES) {
    const html = drawJarForm(locale, draftOf(JAR));
    assertClean(html);
    // The box is shorter than a wallet address, so the address is written out whole between the box and its hint.
    assertInOrder(html, [t('jar.walletLabel', locale), JAR_WALLET, t('jar.walletHint', locale), t('jar.titleLabel', locale), t('jar.thanksLabel', locale), t('jar.save', locale)]);
    assert.match(html, new RegExp(`<p class="jar-address jar-address-typed" id="([^"]+)">${JAR_WALLET}</p>`), 'the typed address is not written out whole');
    assert.match(html, /<input\b[^>]*aria-describedby="[^"]+-wallet-whole"/, 'the wallet box is not joined to the address written under it');
    assert.doesNotMatch(drawJarForm(locale, { ...draftOf(JAR), walletAddress: '  ' }), /jar-address-typed/, 'an empty wallet box writes nothing out');
    assert.deepEqual(typed(html), JAR_AS_TYPED);
    assert.deepEqual(buttons(html), [{ words: t('jar.save', locale), rests: false }]);
    assertHides(html, [t('jar.saved', locale), t('jar.saving', locale)]);
    assert.doesNotMatch(html, /role="(?:alert|status)"/);
    assert.doesNotMatch(html, /aria-invalid="true"/, 'no box is marked before a save was refused');
    // One box emptied: the button rests until it holds something again.
    const emptied = drawJarForm(locale, { ...draftOf(JAR), title: '  ' });
    assert.deepEqual(buttons(emptied), [{ words: t('jar.save', locale), rests: true }]);
  }
});

test('while the jar is saved the form says so and rests; "saved" shows only for a jar the app kept, and goes when a box changes', () => {
  for (const locale of LANGUAGES) {
    const saving = drawJarForm(locale, draftOf(JAR), SAVING);
    assertClean(saving);
    assert.deepEqual(buttons(saving), [{ words: t('jar.saving', locale), rests: true }]);
    assert.equal([...saving.matchAll(/<input\b[^>]*\sdisabled=""/g)].length, 3, 'a box can still be typed in');
    assertHides(saving, [t('jar.saved', locale)]);

    // The app answered with the jar it kept: the confirmation shows beside the button.
    const kept = afterAnswer(draftOf(JAR), true, { jar: JAR });
    const saved = drawJarForm(locale, draftOf(JAR), kept);
    assertClean(saved);
    assertInOrder(saved, [t('jar.save', locale), t('jar.saved', locale)]);
    assert.match(saved, /role="status"/);
    assert.doesNotMatch(saved, /role="alert"/);
    assert.deepEqual(buttons(saved), [{ words: t('jar.save', locale), rests: false }]);

    // The owner types again: what was confirmed is no longer what the boxes hold, so the line goes.
    const typedAgain = drawJarForm(locale, { ...draftOf(JAR), title: 'Çay kasası' }, afterTyping(kept));
    assertHides(typedAgain, [t('jar.saved', locale)]);
    assert.doesNotMatch(typedAgain, /role="status"/);
  }
});

test('a jar that was not saved says why above its save button, marks the wallet box only for a refused address, and keeps what the owner typed', () => {
  for (const locale of LANGUAGES) {
    const draft = { walletAddress: 'GABC', title: JAR.title, thanks: JAR.thanks };
    const refusals = [
      // The records refused the wallet address; the owner may not change the jar; the answer could not be read.
      afterAnswer(draft, false, { problem: 'error.stellarInvalidAddress' }),
      afterAnswer(draft, false, { problem: 'error.cannotChange' }),
      afterAnswer(draft, false, null),
      // A yes that names another wallet than the one typed confirms nothing.
      afterAnswer(draft, true, { jar: JAR }),
    ];
    assert.deepEqual(refusals.map((save) => save.problemKey), ['error.stellarInvalidAddress', 'error.cannotChange', 'error.saveUnconfirmed', 'error.saveUnconfirmed']);
    for (const save of refusals) {
      const html = drawJarForm(locale, draft, save);
      assertClean(html);
      assertInOrder(html, [t('jar.thanksLabel', locale), t(save.problemKey, locale), t('jar.save', locale)]);
      assert.match(html, /role="alert"/);
      // Only the refusal that is about the address marks the wallet box; no other box is ever marked.
      const marked = [...html.matchAll(/<input\b[^>]*>/g)].map((box) => /aria-invalid="true"/.test(box[0]));
      assert.deepEqual(marked, [save.problemKey === 'error.stellarInvalidAddress', false, false]);
      assertHides(html, [t('jar.saved', locale)]);
      assert.deepEqual(typed(html), ['GABC', JAR_AS_TYPED[1], JAR_AS_TYPED[2]]);
      assert.deepEqual(buttons(html), [{ words: t('jar.save', locale), rests: false }], 'the owner can try again');
      // The words stay while the owner fixes the box: they say what to fix.
      assertShows(drawJarForm(locale, { ...draft, walletAddress: 'GABCD' }, afterTyping(save)), [t(save.problemKey, locale)]);
    }
  }
});

/* ------------------------------------------------------------------------ */
/* The jar's sign                                                           */
/* ------------------------------------------------------------------------ */

test('the jar’s sign shows its title and its wallet whole, with a Stellar Expert link only where one may be drawn', () => {
  for (const locale of LANGUAGES) {
    const outside = draw(createElement(JarSign, { locale, jar: JAR, links: true }));
    assertClean(outside);
    assertInOrder(outside, [JAR.title, t('jar.walletShown', locale), JAR_WALLET, t('jar.seeWallet', locale)]);
    assert.deepEqual(links(outside), [explorerAccountUrl(JAR_WALLET)]);
    assert.ok(links(outside)[0].includes(STELLAR_EXPERT) && links(outside)[0].endsWith(JAR_WALLET));

    // Inside Tellop's preview, and on the first paint: the same sign with no link.
    const inPreview = draw(createElement(JarSign, { locale, jar: JAR, links: false }));
    assertInOrder(inPreview, [JAR.title, t('jar.walletShown', locale), JAR_WALLET]);
    assertHides(inPreview, [t('jar.seeWallet', locale)]);
    assert.deepEqual(links(inPreview), []);
  }
});

/* ------------------------------------------------------------------------ */
/* The wallet card                                                          */
/* ------------------------------------------------------------------------ */

const TIP_FORM_STANDS_HERE = 'the tip form stands here';

/** Draws the wallet card in one state. The caller's part is a plain line, so a check can see whether it was drawn. */
function drawWallet(locale, state) {
  return draw(
    createElement(
      WalletCardView,
      {
        locale,
        title: t('tip.cardTitle', locale),
        intro: t('tip.cardIntro', locale),
        wallet: { kind: 'checking' },
        balance: { kind: 'reading' },
        funding: { problem: null, added: null },
        connectWait: null,
        fundingWait: null,
        busy: false,
        links: true,
        onConnect: NOTHING,
        onGetTestMoney: NOTHING,
        onReadBalance: NOTHING,
        ...state,
      },
      createElement('p', null, TIP_FORM_STANDS_HERE),
    ),
  );
}

test('the wallet card says it is looking for the wallet, then that none can run inside the preview', () => {
  for (const locale of LANGUAGES) {
    const looking = drawWallet(locale, {});
    assertClean(looking);
    assertShows(looking, [t('tip.cardTitle', locale), t('tip.cardIntro', locale), t('wallet.checking', locale)]);
    assert.deepEqual(buttons(looking), []);

    // Inside Tellop's preview: one line that says to open the app in a browser, and nothing to press.
    const preview = drawWallet(locale, { wallet: { kind: 'preview' } });
    assertClean(preview);
    assertShows(preview, [problemWords('open-in-browser', locale)]);
    assertHides(preview, [t('wallet.connect', locale), t('wallet.getFreighter', locale), TIP_FORM_STANDS_HERE]);
    assert.deepEqual(buttons(preview), []);
    assert.deepEqual(links(preview), []);
  }
});

test('with no wallet in the browser, the card says so, rests its connect button and offers Varial', () => {
  for (const locale of LANGUAGES) {
    const html = drawWallet(locale, { wallet: { kind: 'missing' } });
    assertClean(html);
    assertShows(html, [problemWords('wallet-missing', locale), t('wallet.getFreighter', locale)]);
    assert.deepEqual(buttons(html), [{ words: t('wallet.connect', locale), rests: true }]);
    assert.equal(links(html).length, 1);
    assertHides(html, [TIP_FORM_STANDS_HERE]);
  }
});

test('a wallet that is here and not connected gets the connect button, with the reason a try failed', () => {
  for (const locale of LANGUAGES) {
    const ready = drawWallet(locale, { wallet: { kind: 'ready', problem: null } });
    assertClean(ready);
    assert.deepEqual(buttons(ready), [{ words: t('wallet.connect', locale), rests: false }]);
    assert.doesNotMatch(ready, /role="alert"/);

    // The person said no in Varial: an ordinary state, in words, and they can try again.
    const declined = drawWallet(locale, { wallet: { kind: 'ready', problem: 'declined' } });
    assertShows(declined, [problemWords('declined', locale)]);
    assert.deepEqual(buttons(declined), [{ words: t('wallet.connect', locale), rests: false }]);

    // Busy: the button rests and says what it waits for, and after a while where Varial's window is.
    const connecting = drawWallet(locale, { wallet: { kind: 'connecting' }, connectWait: { stage: 'connecting', slow: false } });
    assertClean(connecting);
    assert.deepEqual(buttons(connecting), [{ words: t('wallet.connecting', locale), rests: true }]);
    assertShows(connecting, [t('wallet.freighterOpening', locale)]);
    assertHides(connecting, [t('wallet.freighterWhere', locale)]);
    const slow = drawWallet(locale, { wallet: { kind: 'connecting' }, connectWait: { stage: 'connecting', slow: true } });
    assertShows(slow, [t('wallet.freighterOpening', locale), t('wallet.freighterWhere', locale)]);
  }
});

test('a wallet set to another network is asked to switch to the test network, and can check again', () => {
  for (const locale of LANGUAGES) {
    const html = drawWallet(locale, { wallet: { kind: 'wrong-network', address: VISITOR, busy: false } });
    assertClean(html);
    assertShows(html, [SHORT_VISITOR, t('wallet.wrongNetwork', locale)]);
    assert.deepEqual(buttons(html), [{ words: t('wallet.checkAgain', locale), rests: false }]);
    assertHides(html, [TIP_FORM_STANDS_HERE, t('wallet.getTestMoney', locale)]);
    const busy = drawWallet(locale, { wallet: { kind: 'wrong-network', address: VISITOR, busy: true }, connectWait: { stage: 'connecting', slow: false } });
    assert.deepEqual(buttons(busy), [{ words: t('wallet.connecting', locale), rests: true }]);
  }
});

test('a connected wallet with no test XLM is offered free test XLM, and the tip form waits', () => {
  for (const locale of LANGUAGES) {
    const connected = { kind: 'connected', address: VISITOR };
    const reading = drawWallet(locale, { wallet: connected });
    assertShows(reading, [SHORT_VISITOR, t('wallet.balanceReading', locale)]);
    assertHides(reading, [TIP_FORM_STANDS_HERE]);
    assert.deepEqual(buttons(reading), []);

    // A new wallet, or the test network was cleared: both are said, and the kit's own way to get test XLM is offered.
    const empty = drawWallet(locale, { wallet: connected, balance: { kind: 'not-funded' } });
    assertClean(empty);
    assertShows(empty, [t('stellar.testMoney', locale, { amount: '0' }), t('wallet.noTestMoney', locale)]);
    assert.deepEqual(buttons(empty), [{ words: t('wallet.getTestMoney', locale), rests: false }]);
    assertHides(empty, [TIP_FORM_STANDS_HERE]);
    assert.doesNotMatch(empty, /role="alert"/, 'no test XLM is an ordinary state, not an alarm');

    const asking = drawWallet(locale, { wallet: connected, balance: { kind: 'not-funded' }, busy: true, fundingWait: { stage: 'funding', slow: false } });
    assert.deepEqual(buttons(asking), [{ words: t('wallet.gettingTestMoney', locale), rests: true }]);

    const refused = drawWallet(locale, { wallet: connected, balance: { kind: 'not-funded' }, funding: { problem: 'busy', added: null } });
    assertShows(refused, [problemWords('busy', locale)]);
    assert.deepEqual(buttons(refused), [{ words: t('wallet.getTestMoney', locale), rests: false }]);
  }
});

test('a connected wallet with test XLM shows what it holds and the tip form', () => {
  for (const locale of LANGUAGES) {
    const connected = { kind: 'connected', address: VISITOR };
    const html = drawWallet(locale, { wallet: connected, balance: { kind: 'funded', testMoney: '9987.5000000', unread: null } });
    assertClean(html);
    assertShows(html, [SHORT_VISITOR, t('stellar.testMoney', locale, { amount: locale === 'tr' ? '9.987,5' : '9,987.5' }), TIP_FORM_STANDS_HERE]);
    assertHides(html, [t('wallet.getTestMoney', locale), t('wallet.noTestMoney', locale), t('wallet.balanceStale', locale)]);
    assert.deepEqual(buttons(html), []);

    // Free test XLM just arrived: said once, with its Stellar Expert link only where links may be drawn.
    const hash = referenceOf(77);
    const added = { wallet: connected, balance: { kind: 'funded', testMoney: '10000.0000000', unread: null }, funding: { problem: null, added: { hash } } };
    const withLink = drawWallet(locale, added);
    assertShows(withLink, [t('wallet.funded', locale), t('wallet.seeOnExplorer', locale)]);
    assert.deepEqual(links(withLink), [explorerTxUrl(hash)]);
    const withoutLink = drawWallet(locale, { ...added, links: false });
    assertShows(withoutLink, [t('wallet.funded', locale)]);
    assert.deepEqual(links(withoutLink), []);

    // The wallet's test XLM could not be read: the reason, and a way to try again.
    const unread = drawWallet(locale, { wallet: connected, balance: { kind: 'problem', reason: 'unreachable' } });
    assertShows(unread, [SHORT_VISITOR, problemWords('unreachable', locale)]);
    assert.deepEqual(buttons(unread), [{ words: t('wallet.tryAgain', locale), rests: false }]);
    // With no amount to show, the card names no amount at all.
    assertHides(unread, [TIP_FORM_STANDS_HERE, t('wallet.balance', locale), t('wallet.balanceReading', locale)]);
  }
});

test('when the test XLM cannot be read again after a tip, the amount and the tip form stay on the card', () => {
  for (const locale of LANGUAGES) {
    const connected = { kind: 'connected', address: VISITOR };
    // The amount from before the tip, marked as maybe out of date, with the reason and a way to read it again.
    const stale = drawWallet(locale, { wallet: connected, balance: { kind: 'funded', testMoney: '100.0000000', unread: 'busy' } });
    assertClean(stale);
    assertInOrder(stale, [
      t('stellar.testMoney', locale, { amount: '100' }),
      t('wallet.balanceStale', locale),
      problemWords('busy', locale),
      t('wallet.tryAgain', locale),
      TIP_FORM_STANDS_HERE,
    ]);
    assert.deepEqual(buttons(stale), [{ words: t('wallet.tryAgain', locale), rests: false }]);
    // Not an alarm: the tip went through, and only the amount is old.
    assert.doesNotMatch(stale, /role="alert"/);
    // While a tip is on its way, reading again waits.
    const busy = drawWallet(locale, { wallet: connected, balance: { kind: 'funded', testMoney: '100.0000000', unread: 'busy' }, busy: true });
    assert.deepEqual(buttons(busy), [{ words: t('wallet.tryAgain', locale), rests: true }]);
  }
});

test('a tip that may still go through is told on the wallet card whatever its test XLM, and then how it ended', () => {
  const hash = referenceOf(42);
  const line = (locale, held) => createElement(HeldChangeLine, { busy: false, held: { checking: false, check: NOTHING, hash: null, ended: null, ...held }, locale });
  const balances = [{ kind: 'reading' }, { kind: 'not-funded' }, { kind: 'problem', reason: 'busy' }, { kind: 'funded', testMoney: '100.0000000', unread: null }];
  for (const locale of LANGUAGES) {
    const connected = { kind: 'connected', address: VISITOR };
    for (const balance of balances) {
      const html = drawWallet(locale, { wallet: connected, balance, held: line(locale, { hash }) });
      assertClean(html);
      assertShows(html, [problemWords('still-pending', locale)]);
      assert.deepEqual(buttons(html).at(-1), { words: t('wallet.checkAgain', locale), rests: false }, balance.kind);
      assert.deepEqual(links(html), [explorerTxUrl(hash)]);
    }
    const ends = [['went-through', t('wallet.confirmed', locale)], ['rejected', problemWords('rejected', locale)], ['expired', problemWords('expired', locale)]];
    for (const [end, words] of ends) {
      const html = drawWallet(locale, { wallet: connected, balance: balances.at(-1), held: line(locale, { ended: { wallet: VISITOR, hash, end } }) });
      assertClean(html);
      assertInOrder(html, [TIP_FORM_STANDS_HERE, words]);
      assert.deepEqual(buttons(html), []);
      // One that ran out of time never reached the network: there is nothing to see there.
      assert.deepEqual(links(html), end === 'expired' ? [] : [explorerTxUrl(hash)]);
    }
  }
});

/* ------------------------------------------------------------------------ */
/* The tip form                                                             */
/* ------------------------------------------------------------------------ */

/** Draws the tip form holding what was typed, in one state. */
function drawTipForm(locale, { amount = '', note = '', ...state } = {}) {
  return draw(
    createElement(TipFormView, {
      locale,
      jar: JAR,
      amount,
      note,
      wait: null,
      busy: false,
      outcome: null,
      links: true,
      onAmount: NOTHING,
      onNote: NOTHING,
      onSubmit: NOTHING,
      ...state,
    }),
  );
}

const roomWords = (locale, used) => t('tip.noteRoom', locale, { used: String(used), most: String(NOTE_MAX_BYTES) });

test('the tip form names where the tip goes, and rests its button until there is a tip to send', () => {
  for (const locale of LANGUAGES) {
    const empty = drawTipForm(locale);
    assertClean(empty);
    assertInOrder(empty, [t('tip.goesTo', locale), JAR.title, SHORT_JAR_WALLET, t('tip.amount', locale), t('tip.note', locale), t('tip.noteHint', locale), roomWords(locale, 0), t('tip.send', locale)]);
    assert.deepEqual(buttons(empty), [{ words: t('tip.send', locale), rests: true }]);
    assert.doesNotMatch(empty, /role="alert"/, 'an empty form is not a problem');
    // Why the button rests is said in a quiet line while the amount box is empty, and never while a tip is on its way.
    assertInOrder(empty, [t('tip.send', locale), t('tip.sendRests', locale)]);
    assertShows(drawTipForm(locale, { amount: '   ' }), [t('tip.sendRests', locale)]);
    assertHides(drawTipForm(locale, { amount: '1' }), [t('tip.sendRests', locale)]);
    assertHides(drawTipForm(locale, { amount: 'abc' }), [t('tip.sendRests', locale)]);
    assertHides(drawTipForm(locale, { wait: { stage: 'preparing', slow: false }, busy: true }), [t('tip.sendRests', locale)]);

    const ready = drawTipForm(locale, { amount: locale === 'tr' ? '2,5' : '2.5', note: 'Şerefe!' });
    assertClean(ready);
    assert.deepEqual(buttons(ready), [{ words: t('tip.send', locale), rests: false }]);
    assertShows(ready, [roomWords(locale, 8)]);
    // The amount is said back as the form read it, before the wallet is asked anything.
    const sends = (amount) => t('tip.amountRead', locale, { amount: t('stellar.testMoney', locale, { amount }) });
    assertShows(ready, [sends(locale === 'tr' ? '2,5' : '2.5')]);
    assertShows(drawTipForm(locale, { amount: '007' }), [sends('7')]);
    // An empty box, and one that holds no amount, are said back as nothing.
    assert.match(ready, /-amount-read"/);
    assert.doesNotMatch(empty, /-amount-read"/);
    assert.doesNotMatch(drawTipForm(locale, { amount: 'abc' }), /-amount-read"/);
    // "1,000" is one in Turkish and could be a thousand in English: read the reader's own way, or not at all.
    const comma = drawTipForm(locale, { amount: '1,000' });
    assert.deepEqual(buttons(comma), [{ words: t('tip.send', locale), rests: locale !== 'tr' }]);
    assert.equal(text(comma).includes(sends('1')), locale === 'tr');

    // Anything else on the card underway: the button rests.
    const busyElsewhere = drawTipForm(locale, { amount: '1', busy: true });
    assert.deepEqual(buttons(busyElsewhere), [{ words: t('tip.send', locale), rests: true }]);

    const notAnAmount = drawTipForm(locale, { amount: 'abc' });
    assertShows(notAnAmount, [t('wallet.amountFormat', locale)]);
    assert.deepEqual(buttons(notAnAmount), [{ words: t('tip.send', locale), rests: true }]);
  }
});

test('the note’s room is counted on its limit, and a note that does not fit rests the button and says why', () => {
  for (const locale of LANGUAGES) {
    // Fourteen "ş" fill the note exactly; one more letter does not fit.
    const full = drawTipForm(locale, { amount: '1', note: 'ş'.repeat(14) });
    assertShows(full, [roomWords(locale, 28)]);
    assertHides(full, [problemWords('note-too-long', locale)]);
    assert.deepEqual(buttons(full), [{ words: t('tip.send', locale), rests: false }]);

    const over = drawTipForm(locale, { amount: '1', note: `${'ş'.repeat(14)}a` });
    assertClean(over);
    assertShows(over, [roomWords(locale, 29), problemWords('note-too-long', locale)]);
    assert.deepEqual(buttons(over), [{ words: t('tip.send', locale), rests: true }]);
    assert.deepEqual(typed(over), ['1', `${'ş'.repeat(14)}a`], 'a note that does not fit is kept as typed, never cut');
  }
});

test('while a tip is on its way, the button says each step and the boxes rest', () => {
  for (const locale of LANGUAGES) {
    const steps = [
      ['preparing', 'wallet.stepPreparing'],
      ['approving', 'wallet.stepApprove'],
      ['sending', 'wallet.stepSending'],
    ];
    for (const [stage, key] of steps) {
      const html = drawTipForm(locale, { amount: '1', note: 'hi', busy: true, wait: { stage, slow: false } });
      assertClean(html);
      assert.deepEqual(buttons(html), [{ words: t(key, locale), rests: true }]);
      assert.equal([...html.matchAll(/<input\b[^>]*\sdisabled=""/g)].length, 2, 'a box can still be typed in');
      // Only the approval waits on Varial's own window.
      const waitsOnVarial = text(html).includes(t('wallet.freighterOpening', locale));
      assert.equal(waitsOnVarial, stage === 'approving', stage);
    }
  }
});

test('after a tip went through, the owner’s thank-you line shows, with a Stellar Expert link only where one may be drawn', () => {
  for (const locale of LANGUAGES) {
    const hash = referenceOf(41);
    const outcome = { kind: 'sent', stroops: BigInt(25_000_000), hash };
    const html = drawTipForm(locale, { outcome });
    assertClean(html);
    const arrived = t('tip.sent', locale, { amount: t('stellar.testMoney', locale, { amount: locale === 'tr' ? '2,5' : '2.5' }) });
    // The receipt is the form's first line: the thank-you and the news stand above "Goes to" and the emptied boxes.
    assertInOrder(html, [JAR.thanks, arrived, t('tip.goesTo', locale), t('tip.amount', locale), t('tip.send', locale)]);
    assert.match(html, /role="status"/);
    // The button rests on the emptied boxes, and the quiet line does not ask for an amount over a fresh receipt.
    assert.deepEqual(buttons(html), [{ words: t('tip.send', locale), rests: true }]);
    assertHides(html, [t('tip.sendRests', locale)]);
    assert.deepEqual(links(html), [explorerTxUrl(hash)]);
    assert.ok(html.includes('yine bekleriz! &lt;3'), 'the thank-you line was not drawn as text');
    assert.doesNotMatch(html, /role="alert"/);
    assert.deepEqual(typed(html), ['', ''], 'the boxes are empty for the next tip');

    assert.deepEqual(links(drawTipForm(locale, { outcome, links: false })), []);
  }
});

test('a tip that did not go through says why, keeps what was typed, and links nowhere', () => {
  const sent = BigInt(30_000_000);
  for (const locale of LANGUAGES) {
    // Before the wallet signed there is no reference code. After it, the network hands one back with every "no":
    // the public record holds no such payment, so the form never links to it.
    const answers = [
      { ok: false, reason: 'declined', hash: null },
      { ok: false, reason: 'unreachable', hash: null },
      { ok: false, reason: 'destination-not-funded', hash: null },
      ...['destination-not-funded', 'not-enough-test-money', 'busy', 'out-of-date', 'expired', 'fee-too-low', 'rejected'].map((reason) => ({
        ok: false,
        reason,
        hash: referenceOf(43),
      })),
    ];
    for (const answer of answers) {
      const html = drawTipForm(locale, { amount: '3', note: 'afiyet olsun', outcome: outcomeOf(answer, sent) });
      assertClean(html);
      assertShows(html, [problemWords(answer.reason, locale)]);
      assert.deepEqual(typed(html), ['3', 'afiyet olsun']);
      assert.deepEqual(buttons(html), [{ words: t('tip.send', locale), rests: false }], 'the visitor can try again');
      assert.deepEqual(links(html), [], answer.reason);
      assertHides(html, [JAR.thanks, t('tip.pendingHint', locale), t('wallet.seeOnExplorer', locale)]);
    }
  }
});

test('a tip that may still arrive is never offered again as it is, and its warning outlasts typing', () => {
  for (const locale of LANGUAGES) {
    const hash = referenceOf(42);
    const outcome = outcomeOf({ ok: false, reason: 'still-pending', hash }, BigInt(30_000_000));
    const pending = { amount: '3', note: 'afiyet olsun', outcome };
    const html = drawTipForm(locale, pending);
    assertClean(html);
    assertShows(html, [problemWords('still-pending', locale), t('tip.pendingHint', locale)]);
    assert.deepEqual(buttons(html), [{ words: t('tip.send', locale), rests: true }]);
    assert.deepEqual(links(html), [explorerTxUrl(hash)]);
    assert.deepEqual(typed(html), ['3', 'afiyet olsun']);
    assert.deepEqual(links(drawTipForm(locale, { ...pending, links: false })), []);

    // The visitor changes a box: the button wakes for the tip they now mean, and the warning and the link
    // to the first tip are still there to tell them what became of it.
    const changed = drawTipForm(locale, { amount: '3', note: 'afiyet olsun!', outcome: afterTypingTip(outcome) });
    assertClean(changed);
    assertShows(changed, [problemWords('still-pending', locale), t('tip.pendingHint', locale)]);
    assert.deepEqual(links(changed), [explorerTxUrl(hash)]);
    assert.deepEqual(buttons(changed), [{ words: t('tip.send', locale), rests: false }]);
  }
});

/* ------------------------------------------------------------------------ */
/* The list of tips                                                         */
/* ------------------------------------------------------------------------ */

/** Draws the list of tips in one state. */
function drawTips(locale, state, linksDrawn = true) {
  return draw(createElement(TipsListView, { locale, state, links: linksDrawn, onNewest: NOTHING, onOlder: NOTHING }));
}

/** What the real call reads from a stood-in public record: one page of `entries`. */
async function reading(entries, older = null) {
  const network = installFakeNetwork();
  network.horizon(`accounts/${JAR_WALLET}/payments`, () => paymentsPage(entries));
  try {
    return await loadTips(JAR_WALLET, older, ENDPOINTS);
  } finally {
    network.restore();
  }
}

/** A stranger's note that tries to be page code and a link at once. */
const HOSTILE_NOTE = '<b>hi</b> https://x.invalid';

const NEWEST_PAGE = [
  paymentEntry('300', { from: VISITOR, to: JAR_WALLET, amount: '2.5000000', at: '2026-12-04T19:21:07Z', note: 'Şerefe!' }),
  // What the jar's wallet paid out is on its record too, and is never a tip.
  paymentEntry('250', { from: JAR_WALLET, to: VISITOR, amount: '9.0000000' }),
  paymentEntry('200', { from: VISITOR, to: JAR_WALLET, amount: '1.0000000', at: '2026-12-03T08:05:00Z', note: HOSTILE_NOTE }),
  paymentEntry('100', { from: VISITOR, to: JAR_WALLET, amount: '0.5000000', at: '2026-12-02T08:05:00Z' }),
];

test('before a press the list asks nothing and offers to show the tips; while it reads, it says so', () => {
  for (const locale of LANGUAGES) {
    const unasked = drawTips(locale, { kind: 'not-asked' });
    assertClean(unasked);
    assertShows(unasked, [t('tips.title', locale), t('tips.intro', locale)]);
    // The jar's meter is empty until a reading answered, and says so in words and to a screen reader.
    assertInOrder(unasked, [t('meter.notRead', locale), t('tips.show', locale), t('meter.notReadHint', locale)]);
    assert.ok(unasked.includes(`aria-label="${t('meter.emptyLabel', locale)}"`));
    assertHides(unasked, ['test XLM']);
    assert.deepEqual(buttons(unasked), [{ words: t('tips.show', locale), rests: false }]);

    const first = drawTips(locale, startNewest({ kind: 'not-asked' }));
    assertClean(first);
    assertShows(first, [t('tips.reading', locale), t('meter.notRead', locale)]);
    assert.deepEqual(buttons(first), []);
  }
});

test('the tips read from the public record are listed newest first, each with its note, amount, sender and time', async () => {
  const answer = await reading(NEWEST_PAGE);
  assert.equal(answer.ok, true);
  for (const locale of LANGUAGES) {
    const state = afterNewest(startNewest({ kind: 'not-asked' }), answer);
    const html = drawTips(locale, state);
    assertClean(html);
    const comma = locale === 'tr';
    assertInOrder(html, [
      t('tips.readAgain', locale),
      'Şerefe!',
      t('stellar.testMoney', locale, { amount: comma ? '2,5' : '2.5' }),
      t('tips.from', locale, { wallet: SHORT_VISITOR }),
      comma ? '4 Ara 2026' : 'Dec 4, 2026',
      HOSTILE_NOTE,
      t('stellar.testMoney', locale, { amount: '1' }),
      comma ? '3 Ara 2026' : 'Dec 3, 2026',
      t('tips.noNote', locale),
      t('stellar.testMoney', locale, { amount: comma ? '0,5' : '0.5' }),
      t('tips.notesPublic', locale),
      t('tips.end', locale),
    ]);
    assertShows(html, [comma ? '19:21' : '7:21']);
    assert.equal([...html.matchAll(/<li class="jar-ticket">/g)].length, 3, 'what the jar paid out was listed as a tip');
    // The jar's meter holds the three tips read, 2.5 + 1 + 0.5, and never what the jar paid out (9): a sum of 4 on a scale of 10.
    const sum = t('stellar.testMoney', locale, { amount: '4' });
    assertInOrder(html, [sum, t('meter.count', locale, { count: '3' }), t('tips.readAgain', locale)]);
    assert.ok(html.includes(`aria-label="${t('meter.label', locale, { amount: sum, scale: t('stellar.testMoney', locale, { amount: '10' }) })}"`), 'the meter does not say what it shows');
    assertHides(html, [t('meter.notRead', locale), t('meter.exampleCount', locale, { count: '3' })]);
    // A stranger's note is plain text: never page code, never a link.
    assert.ok(html.includes('&lt;b&gt;hi&lt;/b&gt; https://x.invalid'));
    assert.ok(!html.includes('<b>hi</b>'));
    assert.deepEqual(links(html), [explorerTxUrl(referenceOf('300')), explorerTxUrl(referenceOf('200')), explorerTxUrl(referenceOf('100'))]);
    assert.ok(links(html).every((href) => href.includes(STELLAR_EXPERT)));
    // The short page was the whole record: nothing older to ask for.
    assert.deepEqual(buttons(html), [{ words: t('tips.readAgain', locale), rests: false }]);

    // Inside Tellop's preview the same list draws no link at all.
    const inPreview = drawTips(locale, state, false);
    assertShows(inPreview, ['Şerefe!']);
    assert.deepEqual(links(inPreview), []);
  }
});

test('a jar with no tips says so; a part of the record with no tips keeps "Show older"', async () => {
  const nothing = await reading([]);
  // A full page of the wallet's other payments: no tip in it, and more of the record behind it.
  const fullOfOthers = await reading(Array.from({ length: 20 }, (_, index) => paymentEntry(String(500 - index), { from: JAR_WALLET, to: VISITOR })));
  assert.equal(fullOfOthers.older, '481');
  for (const locale of LANGUAGES) {
    const empty = drawTips(locale, afterNewest({ kind: 'reading' }, nothing));
    assertClean(empty);
    assertShows(empty, [t('tips.none', locale)]);
    // The record was read and holds no tip: the meter says nothing was summed, not that nothing was read.
    assertShows(empty, [t('stellar.testMoney', locale, { amount: '0' }), t('meter.count', locale, { count: '0' })]);
    assertHides(empty, [t('meter.notRead', locale)]);
    assertHides(empty, [t('tips.older', locale), t('tips.nonePart', locale), t('tips.end', locale)]);
    assert.deepEqual(buttons(empty), [{ words: t('tips.readAgain', locale), rests: false }]);

    const part = drawTips(locale, afterNewest({ kind: 'reading' }, fullOfOthers));
    assertClean(part);
    assertShows(part, [t('tips.nonePart', locale), t('tips.olderHint', locale)]);
    assertHides(part, [t('tips.none', locale)]);
    assert.deepEqual(buttons(part), [
      { words: t('tips.readAgain', locale), rests: false },
      { words: t('tips.older', locale), rests: false },
    ]);
  }
});

test('"Show older" adds the next page under the tips shown, rests while it reads, and keeps the tips when it fails', async () => {
  const full = await reading([
    paymentEntry('900', { from: VISITOR, to: JAR_WALLET, note: 'newest' }),
    ...Array.from({ length: 19 }, (_, index) => paymentEntry(String(880 - index), { from: JAR_WALLET, to: VISITOR })),
  ]);
  const older = await reading([paymentEntry('700', { from: VISITOR, to: JAR_WALLET, note: 'older one' }), firstMoneyEntry('600', { funder: VISITOR, account: JAR_WALLET })], full.older);
  for (const locale of LANGUAGES) {
    const first = afterNewest({ kind: 'reading' }, full);
    const asking = startOlder(first);
    const whileReading = drawTips(locale, asking);
    assertClean(whileReading);
    assertShows(whileReading, ['newest']);
    assert.deepEqual(buttons(whileReading), [
      { words: t('tips.readAgain', locale), rests: true },
      { words: t('tips.readingShort', locale), rests: true },
    ]);

    const added = drawTips(locale, afterOlder(asking, older));
    assertInOrder(added, ['newest', 'older one', t('tips.end', locale)]);
    assert.deepEqual(buttons(added), [{ words: t('tips.readAgain', locale), rests: false }]);

    const failed = drawTips(locale, afterOlder(asking, { ok: false, reason: 'unreachable' }));
    assertClean(failed);
    assertInOrder(failed, ['newest', problemWords('unreachable', locale), t('tips.older', locale)]);
    assert.deepEqual(buttons(failed), [
      { words: t('tips.readAgain', locale), rests: false },
      { words: t('tips.older', locale), rests: false },
    ]);

    // Reading the newest page again failed: the button keeps its place, the reason shows under it and above the tips, which stay.
    const again = drawTips(locale, afterNewest(startNewest(first), { ok: false, reason: 'busy' }));
    assertInOrder(again, [t('tips.readAgain', locale), problemWords('busy', locale), 'newest']);
  }
});

test('a jar’s wallet the test network does not know is an ordinary state, and a failed reading can be tried again', () => {
  for (const locale of LANGUAGES) {
    // No test XLM yet, or the test network was cleared: said in words, never as an alarm.
    const unknown = drawTips(locale, afterNewest({ kind: 'reading' }, { ok: true, state: 'not-funded' }));
    assertClean(unknown);
    assertShows(unknown, [t('tips.notKnown', locale), t('meter.notRead', locale)]);
    assert.doesNotMatch(unknown, /role="alert"/);
    assert.deepEqual(buttons(unknown), [{ words: t('wallet.checkAgain', locale), rests: false }]);

    // The list's one button keeps its place, first in the list's column, with the words about it under it.
    assertInOrder(unknown, [t('meter.notRead', locale), t('wallet.checkAgain', locale), t('tips.notKnown', locale)]);

    for (const reason of ['unreachable', 'busy', 'unexpected-answer']) {
      const failed = drawTips(locale, afterNewest({ kind: 'reading' }, { ok: false, reason }));
      assertClean(failed);
      assertInOrder(failed, [t('wallet.tryAgain', locale), problemWords(reason, locale)]);
      assert.deepEqual(buttons(failed), [{ words: t('wallet.tryAgain', locale), rests: false }]);
    }
  }
});
