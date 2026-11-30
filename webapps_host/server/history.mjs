import WebSocket from 'ws';
import { UNITS } from './sensors.mjs';

const NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/;

/** Raw HA history for one entity into evenly spaced points, converted to the metric's unit.
 * A state stays valid until the next change, so empty buckets carry the last known value. */
export function buildSeries(states, unit, startMs, endMs, bucketMs) {
  const factor = UNITS[unit]?.[String(states.find(item => item.a?.unit_of_measurement !== undefined)?.a.unit_of_measurement ?? '')];
  if (factor === undefined) return [];
  const samples = states.flatMap(item => {
    const seconds = item.lu ?? item.lc;
    if (typeof seconds !== 'number' || !NUMBER.test(String(item.s ?? '').trim())) return [];
    const value = Number(item.s) * factor;
    return Number.isFinite(value) ? [{ at: Math.max(startMs, seconds * 1000), value }] : [];
  }).sort((a, b) => a.at - b.at);
  const points = [];
  let index = 0, last = null;
  for (let from = startMs; from < endMs; from += bucketMs) {
    const to = from + bucketMs, inside = [];
    while (index < samples.length && samples[index].at < to) { inside.push(samples[index].value); last = samples[index].value; index++; }
    const value = inside.length ? inside.reduce((sum, item) => sum + item, 0) / inside.length : last;
    if (value !== null) points.push([Math.min(to, endMs), Math.round(value * 100) / 100]);
  }
  return points;
}

/** Read-only history for the mapped sensors of a dataset: one short WebSocket session per refresh,
 * only `auth` and `history/history_during_period`, cached for a few minutes. */
export function createHistoryReader({ url, token, ttlMs = 300_000, timeoutMs = 20_000, now = () => Date.now() }) {
  const cache = new Map();

  function fetchHistory(entityId, startMs, endMs) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url, { handshakeTimeout: timeoutMs, maxPayload: 32 * 1024 * 1024 });
      const finish = (settle, value) => { clearTimeout(timer); ws.terminate(); settle(value); };
      const timer = setTimeout(() => finish(reject, new Error('Zeit\u00fcberschreitung')), timeoutMs);
      ws.on('message', bytes => {
        let message; try { message = JSON.parse(bytes.toString()); } catch { return; }
        if (message.type === 'auth_required') ws.send(JSON.stringify({ type: 'auth', access_token: token }));
        else if (message.type === 'auth_ok') {
          ws.send(JSON.stringify({
            id: 1, type: 'history/history_during_period', start_time: new Date(startMs).toISOString(), end_time: new Date(endMs).toISOString(),
            entity_ids: [entityId], include_start_time_state: true, significant_changes_only: false, minimal_response: true, no_attributes: false,
          }));
        } else if (message.type === 'auth_invalid') finish(reject, new Error('Authentifizierung'));
        else if (message.type === 'result' && message.id === 1) {
          if (!message.success || typeof message.result !== 'object' || message.result === null) return finish(reject, new Error('Verlauf'));
          finish(resolve, Array.isArray(message.result[entityId]) ? message.result[entityId] : []);
        }
      });
      ws.on('error', () => finish(reject, new Error('Verbindung')));
      ws.on('close', () => finish(reject, new Error('Verbindung geschlossen')));
    });
  }

  return async function read(entityId, unit, { hours = 24, bucketMinutes = 15 } = {}) {
    if (!/^sensor\.[a-z0-9_]+$/.test(entityId)) return [];
    const key = `${entityId}|${unit}|${hours}`;
    const hit = cache.get(key);
    if (hit && hit.until > now()) return hit.value;
    const endMs = now(), startMs = endMs - hours * 3_600_000;
    const value = buildSeries(await fetchHistory(entityId, startMs, endMs), unit, startMs, endMs, bucketMinutes * 60_000); // A failure is not cached.
    cache.set(key, { value, until: now() + ttlMs });
    return value;
  };
}

/** Plausible demo curve that ends exactly at the current demo value. */
export function demoSeries(value, amplitude, { hours = 24, bucketMinutes = 15, at = Date.now() } = {}) {
  const wave = ms => Math.sin(2 * Math.PI * ms / 86_400_000 + 1.3);
  const points = [];
  for (let ms = at - hours * 3_600_000 + bucketMinutes * 60_000; ms <= at; ms += bucketMinutes * 60_000) points.push([ms, Math.round((value + amplitude * (wave(ms) - wave(at))) * 100) / 100]);
  return points;
}
