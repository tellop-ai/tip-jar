/**
 * A tip, while the network is slow: never twice. The page's real counter
 * (`app/jar-counter.tsx`) on the stand-in network of `tests/fixtures/press/`.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { JAR, answer, holds, read } from './fixtures/press/answers.mjs';
import { browser, leaveAll, standInNetwork } from './fixtures/press/page.mjs';
import { connected, goesThroughOnce, words } from './fixtures/press/twice.mjs';
import { WALLET } from './fixtures/stellar/fake-network.mjs';

const { createElement } = await import('react');
const { JarCounter } = await import('../app/jar-counter.tsx');

const element = () => createElement(JarCounter, { jar: JAR, locale: 'en' });
const ready = 'tip.send';
const send = words('tip.send');
const typed = (page) => page.fields(send).map(({ value }) => value);

/** Types a tip and presses Send, unless the form rests. */
function tips(page) {
  if (page.fields(send).some(({ disabled }) => disabled)) return false;
  page.type(send, '100', 'hello');
  return page.press(send);
}

goesThroughOnce({ what: 'a tip', call: 'payment', left: '9,900 test XLM', answer, holds, read, element, ready, start: tips });

/** Runs `check` on the page in one tab of a browser, on the stand-in network. */
async function onThePage(check) {
  const network = standInNetwork(answer, holds, read);
  try {
    const tabs = browser();
    await check({ network, tabs, page: await connected(tabs, element, ready) });
    assert.deepEqual(network.state.unanswered, []);
  } finally {
    leaveAll();
    network.restore();
  }
}

/** The same, with a tip sent from the page that the network has told nothing about yet. */
const sentSlowly = (check) =>
  onThePage(async (parts) => {
    parts.network.state.slow = true;
    tips(parts.page);
    await parts.page.until(() => parts.page.text().includes(words('error.stellarStillPending')), 'the page says it may still go through');
    await parts.page.settle();
    await check(parts);
  });

test('a tip that goes through at once shows its receipt, empties the boxes and is on the list', async () => {
  await onThePage(async ({ page }) => {
    tips(page);
    await page.until(() => page.text().includes(JAR.thanks), 'the thank-you line is there');
    await page.settle();
    assert.deepEqual(typed(page), ['', '']);
    assert.ok(page.text().includes(words('tips.readAgain')), 'the tips were read again');
    assert.ok(page.text().includes('hello'), 'and this one is among them');
    assert.ok(page.text().includes('9,900 test XLM'), 'the wallet too');
    assert.ok(!page.text().includes(words('wallet.confirmed')), 'its receipt alone tells of it');
  });
});

test('while a tip may still go through, the form rests: here, in another tab and after a reload', async () => {
  await sentSlowly(async ({ network, tabs, page }) => {
    const next = async (tab) => {
      await tab.settle();
      assert.deepEqual([...tab.fields(send), tab.button(send)].map(({ disabled }) => disabled), [true, true, true]);
      assert.ok(tab.text().includes(words('error.stellarStillPending')), 'and the page says why');
    };
    await next(page);
    await next(await connected(tabs, element, ready));
    page.leave();
    await next(await connected(tabs, element, ready));
    assert.equal(network.state.sent, 1);
  });
});

for (const [where, asked] of [['here', false], ['in another tab', true]]) {
  /** Presses "Check again", in this tab or in a second one, once `tell` made the network know how the tip ended. */
  const told = async ({ tabs, page }) => {
    const here = globalThis.window;
    const asks = asked ? await connected(tabs, element, ready) : page;
    asks.lineButton().onClick();
    await asks.until(() => asks.lineButton() === undefined, 'how it ended is known');
    if (asked) asks.leave();
    globalThis.window = here;
    await page.settle();
  };

  test(`a tip that is told late to have gone through, ${where}, shows its receipt, empties the boxes and is on the list`, async () => {
    await sentSlowly(async (parts) => {
      parts.network.land();
      await told(parts);
      const { page } = parts;
      assert.ok(page.text().includes(JAR.thanks));
      assert.deepEqual(typed(page), ['', '']);
      assert.ok(page.text().includes('hello'), 'the tips were read again');
      // Emptied once: what is typed after that is another tip.
      page.type(send, '7', 'more');
      await page.settle();
      assert.deepEqual(typed(page), ['7', 'more']);
      assert.equal(page.button(send).disabled, false);
    });
  });

  test(`a tip that did not go through, told late ${where}, stays in the boxes and can be sent again`, async () => {
    for (const [end, said] of [
      [({ hash }) => ({ answerAs: { hash, status: 'FAILED' } }), 'error.stellarRejected'],
      [({ lastMoment }) => ({ closeTime: lastMoment + 1, oldestCloseTime: lastMoment - 301 }), 'error.stellarExpired'],
    ]) {
      await sentSlowly(async (parts) => {
        const { network, page, tabs } = parts;
        Object.assign(network.state, end(JSON.parse([...tabs.kept.values()][0])));
        await told(parts);
        assert.ok(page.text().includes(words(said)), said);
        assert.ok(!page.text().includes(JAR.thanks));
        assert.deepEqual(typed(page), ['100', 'hello']);
        assert.equal(page.button(send).disabled, false);
      });
    }
  });

  test(`a tip that nobody can say any more how it ended, told ${where}, leaves empty boxes and no thank-you`, async () => {
    await sentSlowly(async (parts) => {
      const { network, page, tabs } = parts;
      const { hash, lastMoment } = JSON.parse([...tabs.kept.values()][0]);
      Object.assign(network.state, { answerAs: { hash, status: 'NOT_FOUND' }, closeTime: lastMoment + 1, oldestCloseTime: lastMoment });
      await told(parts);
      assert.ok(page.text().includes(words('error.stellarRecordGone')));
      assert.ok(!page.text().includes(JAR.thanks));
      assert.deepEqual(typed(page), ['', '']);
    });
  });
}

test('a tip held up by another tab sends nothing, and the end of that other one leaves the boxes alone', async () => {
  await onThePage(async ({ network, tabs, page }) => {
    const here = globalThis.window;
    const name = `tip-jar.testnet.held.v1.${WALLET.publicKey()}`;
    const other = tabs.openTab();
    const press = async () => {
      page.press(send);
      await page.until(() => page.text().includes(words('error.stellarAnotherChange')), 'the page says why');
      await page.settle();
      assert.deepEqual(typed(page), ['7', 'more']);
    };
    globalThis.window = here;
    page.type(send, '7', 'more');

    // The other tab waits for the wallet's approval.
    let approved;
    const waits = other.navigator.locks.request(name, { ifAvailable: true }, () => new Promise((done) => { approved = done; }));
    await press();
    approved();
    await waits;

    // It has just sent its tip, and this page was not told yet.
    const note = { hash: 'c'.repeat(64), lastMoment: Math.floor(Date.now() / 1000) + 300 };
    tabs.kept.set(name, JSON.stringify(note));
    await press();
    globalThis.window = other;
    other.localStorage.setItem(name, JSON.stringify({ ...note, end: 'went-through' }));
    other.localStorage.removeItem(name);
    globalThis.window = here;
    await page.settle();
    assert.ok(page.text().includes(words('wallet.confirmed')));
    assert.deepEqual(typed(page), ['7', 'more']);
    assert.ok(!page.text().includes(JAR.thanks));
    assert.deepEqual([network.state.approvals, network.state.sent], [0, 0]);
  });
});
