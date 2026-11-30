import WebSocket from 'ws';
import { UNITS } from './sensors.mjs';

const NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/;

// Compass bearings must be averaged on the circle: the mean of 350 and 10 degrees is 0, not 180.
function average(values, unit) {
  if (unit !== '°') return values.reduce((sum, item) => sum + item, 0) / values.length;
  const radians = values.map(item => item * Math.PI / 180);
  const mean = Math.atan2(radians.reduce((sum, item) => sum + Math.sin(item), 0), radians.reduce((sum, item) => sum + Math.cos(item), 0)) * 180 / Math.PI;
  return (mean + 360) % 360;
}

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
    const value = inside.length ? average(inside, unit) : last;
    if (value !== null) points.push([Math.min(to, endMs), Math.round(value * 100) / 100]);
  }
  return points;
}

/** Several evenly spaced series on one time grid into one: only timestamps present in all of them survive,
 * and `combine` may drop a point by returning null. */
export function combineSeries(list, combine) {
  if (!list.length || list.some(series => !series.length)) return [];
  const lookups = list.slice(1).map(series => new Map(series));
  return list[0].flatMap(([at, first]) => {
    const rest = lookups.map(lookup => lookup.get(at));
    if (rest.some(value => value === undefined)) return [];
    const value = combine([first, ...rest]);
    return value === null || !Number.isFinite(value) ? [] : [[at, Math.round(value * 100) / 100]];
  });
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
    const bucketMs = bucketMinutes * 60_000, nowMs = now();
    // Buckets sit on absolute multiples of the bucket size so series of different sensors line up.
    const endMs = Math.ceil(nowMs / bucketMs) * bucketMs, startMs = endMs - hours * 3_600_000;
    const value = buildSeries(await fetchHistory(entityId, startMs, nowMs), unit, startMs, endMs, bucketMs); // A failure is not cached.
    cache.set(key, { value, until: now() + ttlMs });
    return value;
  };
}

/** Plausible demo curve on the same time grid; the newest point is exactly the current demo value. */
export function demoSeries(value, amplitude, { hours = 24, bucketMinutes = 15, at = Date.now() } = {}) {
  const bucketMs = bucketMinutes * 60_000, wave = ms => Math.sin(2 * Math.PI * ms / 86_400_000 + 1.3);
  const end = Math.ceil(at / bucketMs) * bucketMs, points = [];
  for (let ms = end - hours * 3_600_000 + bucketMs; ms <= end; ms += bucketMs) points.push([ms, Math.round((value + amplitude * (wave(Math.min(ms, at)) - wave(at))) * 100) / 100]);
  return points;
}

/** Curve for one metric of a dataset: sums several sensors, applies the snapshot's sign convention and
 * derives values (e.g. the house total) from other metrics, so a curve always matches the number beside it. */
export function createHistoryService({ datasets, mappings, read = null, demo = false, now = () => Date.now() }) {
  async function series(dataset, mapping, key) {
    const definition = mapping.metrics[key];
    if (!definition?.entityIds.length) return [];
    const spec = datasets[dataset];
    const count = definition.entityIds.length;
    const parts = demo
      ? definition.entityIds.map(() => demoSeries(spec.demo[key] / count, spec.history[key].amplitude / count, { at: now() }))
      : await Promise.all(definition.entityIds.map(entityId => read(entityId, definition.unit)));
    const summed = count === 1 ? parts[0] : combineSeries(parts, values => values.reduce((sum, item) => sum + item, 0));
    const factor = spec.historyFactor?.(mapping, key) ?? 1;
    return factor === 1 ? summed : summed.map(([at, value]) => [at, value * factor]);
  }

  return async function history(dataset, metric) {
    const spec = datasets[dataset].history[metric], mapping = mappings.get(dataset);
    const unit = mapping.metrics[spec.from ? spec.from[0] : metric]?.unit ?? '';
    const points = spec.from
      ? combineSeries(await Promise.all(spec.from.map(key => series(dataset, mapping, key))), spec.derive)
      : await series(dataset, mapping, metric);
    return { metric, unit, points };
  };
}
