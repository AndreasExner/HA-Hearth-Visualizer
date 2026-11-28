/** Shared browser transport helpers; no HA tokens, state mutations or proxy. */
export function hostUrls(entry = location.href): { base: URL; visualId: string; api: (path: string) => URL } {
  const base = new URL('../../../../', entry); // /apps/<visual>/r/<version>/index.html
  const visualId = new URL('../../', entry).pathname.split('/').filter(Boolean).at(-1) ?? '';
  if (!/^[a-z][a-z0-9-]{0,47}$/.test(visualId)) throw new Error('Ungültige Visual-URL');
  return { base, visualId, api: path => new URL(`api/${path}`, base) };
}

/** Freshness of received SSE messages must not compare different wall clocks. */
export function streamIsOld(receivedAt: number | null, now = performance.now()): boolean {
  return receivedAt !== null && now - receivedAt > 90_000;
}