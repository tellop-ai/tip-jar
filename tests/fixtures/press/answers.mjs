/** What the stand-in network answers to the tip jar: the public record of payments to the jar's wallet, and the wallet's test XLM. */

import { FRIEND, horizonAccount } from '../stellar/fake-network.mjs';

export const JAR = { walletAddress: FRIEND.publicKey(), title: 'Coffee jar', thanks: 'Thank you!' };

/** The jar has no contract to ask. */
export function answer(call) {
  throw new Error(`no answer written for ${call.name}`);
}

const paid = (state) => state.changes.map((change) => ({ change, step: change.operations[0] }));

export const holds = (state) => 10_000 - paid(state).reduce((sum, { step }) => sum + Number(step.amount), 0);

/** The record, newest first, in Horizon's own shape. */
export function read(url, state) {
  if (url.pathname.endsWith(`/accounts/${JAR.walletAddress}`)) return horizonAccount(FRIEND);
  if (!url.pathname.endsWith('/payments')) return undefined;
  const records = paid(state).map(({ change, step }, at) => {
    const hash = change.hash().toString('hex');
    return {
      id: String(at + 1), paging_token: String(at + 1), transaction_successful: true, source_account: change.source, type: 'payment',
      created_at: '2026-12-04T19:21:07Z', transaction_hash: hash, asset_type: 'native', from: change.source, to: step.destination, amount: step.amount,
      transaction: { id: hash, successful: true, hash, created_at: '2026-12-04T19:21:07Z', fee_charged: '100', operation_count: 1, memo_type: 'text', memo: Buffer.from(change.memo.value).toString('utf8') },
    };
  });
  return { _embedded: { records: records.reverse() } };
}
