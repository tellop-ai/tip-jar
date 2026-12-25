/**
 * The address that saves the jar (`app/api/jar/route.js`).
 *
 * Held here: only the app's owner sets the jar up or changes it, as the host
 * names them and never as the request does; a member, a viewer, a helper and
 * the owner looking in a lower role are refused and nothing is saved; a body
 * sent as anything but JSON is refused before it is read; a refusal travels as
 * a message key that has words in both languages; no answer carries a header
 * that would share it with another website; and the owner's form reads these
 * same answers as "saved" or as a refusal with its words (`app/jar-draft.ts`).
 *
 * The store is a throwaway one in the system's temporary folder
 * (`APP_DATA_FILE`), removed afterwards, as in `tests/data.test.mjs`. Nothing
 * here reaches the network.
 */

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { after, afterEach, test } from 'node:test';

import { afterAnswer } from '../app/jar-draft.ts';
import { MESSAGES } from '../lib/i18n/index.js';
import { FRIEND, WALLET } from './fixtures/stellar/fake-network.mjs';

const projectRoot = path.join(import.meta.dirname, '..');
const scratch = mkdtempSync(path.join(os.tmpdir(), 'tip-jar-route-checks-'));
const startedIn = process.cwd();
process.chdir(projectRoot);
process.env.APP_DATA_FILE = path.join(scratch, 'app.db');

const { JAR_OWNER_ID, MAX_JAR_THANKS_LENGTH, MAX_JAR_TITLE_LENGTH, closeStorage, findJarFor } = await import('../lib/data/index.js');
const jarRoute = await import('../app/api/jar/route.js');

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

const ADDRESS = WALLET.publicKey();
const OTHER_ADDRESS = FRIEND.publicKey();
const JAR = Object.freeze({ walletAddress: ADDRESS, title: 'Coffee for the counter', thanks: 'Thank you, see you tomorrow!' });
const VISITOR_ID = `p_${'v'.repeat(22)}`;

/** Sends `body` to the address as JSON. */
function save(body) {
  return jarRoute.POST(localPageRequest('http://app.invalid/api/jar', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }));
}

/** Asserts a refusal: its status, its message key, words for that key in both languages, and no sharing header. */
async function assertRefused(answer, status, messageKey) {
  assert.equal(answer.status, status);
  assert.deepEqual(await answer.json(), { problem: messageKey });
  assert.equal(answer.headers.get('access-control-allow-origin'), null);
  for (const locale of ['en', 'tr']) {
    assert.equal(typeof MESSAGES[locale][messageKey], 'string', `${locale} has no words for ${messageKey}`);
  }
}

test('anyone but the owner is refused, and no jar is made', async () => {
  const others = [
    { id: VISITOR_ID, name: null, role: 'member' },
    { id: VISITOR_ID, name: 'Deniz', role: 'viewer' },
    { id: VISITOR_ID, name: 'Deniz', role: 'helper' },
    // The owner while they look at the app as a member or a viewer.
    { id: 'owner', name: 'Ayşe', role: 'member', preview: true },
    { id: 'owner', name: 'Ayşe', role: 'viewer', preview: true },
  ];
  for (const person of others) {
    globalThis[PERSON] = async () => person;
    await assertRefused(await save(JAR), 403, 'error.cannotChange');
    assert.equal(await findJarFor(JAR_OWNER_ID), undefined, person.role);
    assert.equal(await findJarFor(person.id), undefined, person.role);
  }
});

test('a body sent as anything but JSON is refused before it is read, and nothing is saved', async () => {
  // A page on another website can send plain text or a form here without asking first; never JSON.
  const send = (type) => jarRoute.POST(localPageRequest('http://app.invalid/api/jar', {
    method: 'POST',
    ...(type === null ? { body: new TextEncoder().encode(JSON.stringify(JAR)) } : { headers: { 'content-type': type }, body: JSON.stringify(JAR) }),
  }));
  for (const type of [null, 'text/plain', 'text/plain;charset=UTF-8', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'application/jsonx']) {
    await assertRefused(await send(type), 415, 'error.saveRefused');
  }
  assert.equal(await findJarFor(JAR_OWNER_ID), undefined);
  const broken = await jarRoute.POST(localPageRequest('http://app.invalid/api/jar', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{"walletAddress":',
  }));
  await assertRefused(broken, 400, 'error.saveRefused');
  assert.equal(await findJarFor(JAR_OWNER_ID), undefined);
});

test('a jar that cannot be saved is refused with its own words, and nothing is saved', async () => {
  const refusals = [
    [{ ...JAR, walletAddress: 'not an address' }, 'error.stellarInvalidAddress'],
    [{ ...JAR, walletAddress: undefined }, 'error.stellarInvalidAddress'],
    [{ ...JAR, title: '   ' }, 'error.jarTitleMissing'],
    [{ ...JAR, title: 'a'.repeat(MAX_JAR_TITLE_LENGTH + 1) }, 'error.jarTitleTooLong'],
    [{ ...JAR, thanks: '' }, 'error.jarThanksMissing'],
    [{ ...JAR, thanks: 'a'.repeat(MAX_JAR_THANKS_LENGTH + 1) }, 'error.jarThanksTooLong'],
  ];
  for (const [body, messageKey] of refusals) {
    await assertRefused(await save(body), 400, messageKey);
  }
  // A body that is JSON but not a jar at all.
  for (const body of [null, 'a jar', 7, []]) {
    await assertRefused(await save(body), 400, 'error.stellarInvalidAddress');
  }
  assert.equal(await findJarFor(JAR_OWNER_ID), undefined);
});

test('the owner sets the jar up, on their own computer and online, and a second save changes it', async () => {
  // On the owner's own computer no host answers: the one person is the owner.
  const first = await save({ walletAddress: ` ${ADDRESS} `, title: ' Coffee for the counter ', thanks: JAR.thanks });
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { jar: JAR });
  assert.equal(first.headers.get('access-control-allow-origin'), null);
  assert.equal(first.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await findJarFor(JAR_OWNER_ID), { ownerId: 'owner', ...JAR });

  // Online the host names the owner. A title and a thank-you line on their limits are kept whole.
  globalThis[PERSON] = async () => ({ id: 'owner', name: 'Ayşe Yılmaz', role: 'owner' });
  const changed = { walletAddress: OTHER_ADDRESS, title: 'ç'.repeat(MAX_JAR_TITLE_LENGTH), thanks: 'ş'.repeat(MAX_JAR_THANKS_LENGTH) };
  const second = await save(changed);
  assert.equal(second.status, 200);
  assert.deepEqual(await second.json(), { jar: changed });
  assert.deepEqual(await findJarFor(JAR_OWNER_ID), { ownerId: 'owner', ...changed });
});

test('the jar is saved for the owner the host names, never one the request names', async () => {
  const before = await findJarFor(JAR_OWNER_ID);
  assert.notEqual(before, undefined);
  const named = await save({ ...JAR, ownerId: VISITOR_ID, owner: VISITOR_ID });
  assert.equal(named.status, 200);
  assert.equal(await findJarFor(VISITOR_ID), undefined);
  assert.deepEqual(await findJarFor(JAR_OWNER_ID), { ownerId: 'owner', ...JAR });

  // A visitor who names the owner in the body is still a visitor.
  globalThis[PERSON] = async () => ({ id: VISITOR_ID, name: null, role: 'member' });
  await assertRefused(await save({ ...JAR, ownerId: 'owner', walletAddress: OTHER_ADDRESS }), 403, 'error.cannotChange');
  assert.deepEqual(await findJarFor(JAR_OWNER_ID), { ownerId: 'owner', ...JAR });
});

test('the owner’s form reads the address’s real answers: "saved" for the jar it kept, else the words it named', async () => {
  // The owner changes the wallet and the title. The form says "saved" because the answer shows the jar that was kept.
  const draft = { walletAddress: ` ${OTHER_ADDRESS} `, title: 'Tea for the counter', thanks: JAR.thanks };
  const kept = await save(draft);
  assert.deepEqual(afterAnswer(draft, kept.ok, await kept.json()), { kind: 'saved' });
  assert.deepEqual(await findJarFor(JAR_OWNER_ID), { ownerId: 'owner', walletAddress: OTHER_ADDRESS, title: 'Tea for the counter', thanks: JAR.thanks });

  // A wallet address that is none: refused with the records' own words, and the saved jar stays.
  const wrong = { ...draft, walletAddress: 'not an address' };
  const refused = await save(wrong);
  assert.deepEqual(afterAnswer(wrong, refused.ok, await refused.json()), { kind: 'refused', problemKey: 'error.stellarInvalidAddress' });

  // Someone who is not the owner: refused, whatever they typed.
  globalThis[PERSON] = async () => ({ id: VISITOR_ID, name: null, role: 'member' });
  const notTheirs = await save({ ...draft, walletAddress: ADDRESS });
  assert.deepEqual(afterAnswer({ ...draft, walletAddress: ADDRESS }, notTheirs.ok, await notTheirs.json()), { kind: 'refused', problemKey: 'error.cannotChange' });
  assert.equal((await findJarFor(JAR_OWNER_ID)).walletAddress, OTHER_ADDRESS);
});

test('the address answers a save only: no reading, and no question from another website', () => {
  assert.deepEqual(Object.keys(jarRoute).sort(), ['OPTIONS', 'POST', 'dynamic']);
  const asked = jarRoute.OPTIONS();
  assert.equal(asked.status, 405);
  assert.equal(asked.headers.get('access-control-allow-origin'), null);
  assert.equal(asked.headers.get('allow'), 'POST');
});

function localPageRequest(input, init) {
  const request = new Request(input, init);
  request.headers.set('host', 'localhost');
  return request;
}
