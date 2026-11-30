import { randomBytes, createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { readFile, writeFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { SAFE_ID } from './releases.mjs';

export const ACCESS_COOKIE = 'ha_webapps_access';
export const COOKIE_SECONDS = 400 * 24 * 3600;
const TOKEN = /^([a-f0-9]{12})\.([A-Za-z0-9_-]{43})$/;
const COOKIE = /^([a-f0-9]{12})\.(\d{1,12})\.([A-Za-z0-9_-]{43})$/;
const MAX_TOKENS = 50;

export class AccessError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const sha = value => createHash('sha256').update(value).digest();
const same = (a, b) => a.length === b.length && timingSafeEqual(a, b);
const view = record => ({ id: record.id, name: record.name, visuals: [...record.visuals] });

/** Per-device read-only access tokens. Only hashes are stored, so a token is shown once. */
export async function openAccessStore(dataDir, now = () => Date.now()) {
  const file = path.join(dataDir, 'access.json');
  let state = null;
  try { state = JSON.parse(await readFile(file, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (state && (state.schemaVersion !== 1 || typeof state.cookieSecret !== 'string' || !Array.isArray(state.tokens))) throw new Error('Ungültige Zugangsdatei');
  state ??= { schemaVersion: 1, cookieSecret: randomBytes(32).toString('base64url'), tokens: [] };

  let queue = Promise.resolve();
  const persist = () => (queue = queue.catch(() => {}).then(async () => {
    const temp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
    try { await writeFile(temp, JSON.stringify(state, null, 2), { mode: 0o600 }); await rename(temp, file); } finally { await rm(temp, { force: true }); }
  }));
  await persist();

  function touch(record) {
    const stamp = now();
    if (record.lastUsedAt && stamp - Date.parse(record.lastUsedAt) < 3600_000) return;
    record.lastUsedAt = new Date(stamp).toISOString();
    persist().catch(() => {});
  }

  return {
    list: () => state.tokens.map(({ id, name, visuals, createdAt, lastUsedAt }) => ({ id, name, visuals: [...visuals], createdAt, lastUsedAt })),

    async create({ name, visuals = [], known }) {
      const label = typeof name === 'string' ? name.trim() : '';
      if (!/^[\p{L}\p{N} ._-]{1,40}$/u.test(label)) throw new AccessError('Der Gerätename braucht 1 bis 40 Buchstaben, Ziffern oder . _ -');
      if (!Array.isArray(visuals) || visuals.length > 20 || visuals.some(id => typeof id !== 'string' || !SAFE_ID.test(id) || (known && !known.has(id)))) throw new AccessError('Ungültiges Visual.');
      if (state.tokens.length >= MAX_TOKENS) throw new AccessError('Zu viele Zugänge. Nicht mehr benötigte Zugänge widerrufen.', 409);
      const id = randomBytes(6).toString('hex'), secret = randomBytes(32).toString('base64url');
      const record = { id, name: label, visuals: [...new Set(visuals)], hash: sha(secret).toString('hex'), createdAt: new Date(now()).toISOString(), lastUsedAt: null };
      state.tokens.push(record);
      try { await persist(); } catch (error) { state.tokens.pop(); throw error; }
      return { ...view(record), token: `${id}.${secret}` };
    },

    async revoke(id) {
      const index = state.tokens.findIndex(record => record.id === id);
      if (index < 0) return false;
      const [removed] = state.tokens.splice(index, 1);
      try { await persist(); } catch (error) { state.tokens.splice(index, 0, removed); throw error; }
      return true;
    },

    redeem(token) {
      const match = typeof token === 'string' ? TOKEN.exec(token) : null;
      const record = match && state.tokens.find(item => item.id === match[1]);
      if (!record || !same(Buffer.from(record.hash, 'hex'), sha(match[2]))) return null;
      touch(record);
      return view(record);
    },

    issueCookie(record) {
      const exp = Math.floor(now() / 1000) + COOKIE_SECONDS;
      return `${record.id}.${exp}.${createHmac('sha256', state.cookieSecret).update(`${record.id}.${exp}`).digest('base64url')}`;
    },

    // Revocation applies at once because the token list is checked on every request.
    fromCookie(value) {
      const match = COOKIE.exec(value ?? '');
      if (!match || Number(match[2]) * 1000 <= now()) return null;
      const expected = createHmac('sha256', state.cookieSecret).update(`${match[1]}.${match[2]}`).digest();
      if (!same(Buffer.from(match[3], 'base64url'), expected)) return null;
      const record = state.tokens.find(item => item.id === match[1]);
      if (!record) return null;
      touch(record);
      return view(record);
    },

    allows: (record, visualId) => !record.visuals.length || record.visuals.includes(visualId),
  };
}
