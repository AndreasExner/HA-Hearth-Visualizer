import WebSocket from 'ws';
import { ENTITY_ID } from './sensors.mjs';

/** Read-only list of HA sensors for the mapping editor: one short WebSocket session
 * that only sends `auth` and `get_states`; the result is cached briefly. */
export function createEntityLister({ url, token, ttlMs = 30_000, timeoutMs = 10_000 }) {
  let cache = null;

  function fetchStates() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url, { handshakeTimeout: timeoutMs, maxPayload: 64 * 1024 * 1024 });
      const finish = (settle, value) => { clearTimeout(timer); ws.terminate(); settle(value); };
      const timer = setTimeout(() => finish(reject, new Error('Zeit\u00fcberschreitung')), timeoutMs);
      ws.on('message', bytes => {
        let message; try { message = JSON.parse(bytes.toString()); } catch { return; }
        if (message.type === 'auth_required') ws.send(JSON.stringify({ type: 'auth', access_token: token }));
        else if (message.type === 'auth_ok') ws.send(JSON.stringify({ id: 1, type: 'get_states' }));
        else if (message.type === 'auth_invalid') finish(reject, new Error('Authentifizierung'));
        else if (message.type === 'result' && message.id === 1) {
          if (!message.success || !Array.isArray(message.result)) return finish(reject, new Error('Zustandsliste'));
          finish(resolve, message.result.filter(state => ENTITY_ID.test(state?.entity_id)).map(state => ({
            entityId: state.entity_id,
            name: String(state.attributes?.friendly_name ?? ''),
            unit: String(state.attributes?.unit_of_measurement ?? ''),
            // A thermostat's useful value is its target temperature, which lives in an attribute.
            state: state.entity_id.startsWith('climate.') ? String(state.attributes?.temperature ?? '') : String(state.state ?? ''),
          })));
        }
      });
      ws.on('error', () => finish(reject, new Error('Verbindung')));
      ws.on('close', () => finish(reject, new Error('Verbindung geschlossen')));
    });
  }

  return async function listEntities() {
    if (cache && cache.until > Date.now()) return cache.value;
    const value = await fetchStates(); // A failure is not cached.
    cache = { value, until: Date.now() + ttlMs };
    return value;
  };
}
