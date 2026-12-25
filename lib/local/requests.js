// The store app runs on this computer, either directly or through its private window.
export function localRequest(request) {
  const host = request.headers.get('host')?.toLowerCase();
  if (!host) return false;
  const windowHost = /^[a-f0-9]{32}\.invalid$/.test(host);
  if (!windowHost && !/^(?:localhost|127\.0\.0\.1|\[::1\]|[a-z][a-z2-7]{15}\.localhost)(?::[1-9][0-9]{0,4})?$/.test(host)) return false;
  const origin = request.headers.get('origin');
  if (origin === null) return true;
  if (!windowHost) return origin === 'http://' + host;
  // A private window has an opaque origin with its own per-session authority.
  try {
    const url = new URL(origin);
    return url.origin === 'null' && url.host === host && origin === url.protocol + '//' + host;
  } catch {
    return false;
  }
}

// Read at most 8 KiB, including bodies with no declared size.
export async function readSmallObject(request) {
  const limit = 8192;
  if (!request.body || Number(request.headers.get('content-length')) > limit) throw new RangeError();
  const reader = request.body.getReader();
  const bytes = new Uint8Array(limit);
  let used = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.length > limit - used) {
        void reader.cancel().catch(() => {});
        throw new RangeError();
      }
      bytes.set(value, used);
      used += value.length;
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, used)));
}
