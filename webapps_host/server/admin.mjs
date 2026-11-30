import WebSocket from 'ws';

/** Ingress proves a HA login, not administrator rights. Ask HA once per user, read-only. */
export function createAdminCheck({ url, token, ttlMs = 300_000, timeoutMs = 8000 }) {
  const cache = new Map();

  function lookup(userId) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url, { handshakeTimeout: timeoutMs });
      const finish = (settle, value) => { clearTimeout(timer); ws.terminate(); settle(value); };
      const timer = setTimeout(() => finish(reject, new Error('Zeitüberschreitung')), timeoutMs);
      ws.on('message', bytes => {
        let message; try { message = JSON.parse(bytes.toString()); } catch { return; }
        if (message.type === 'auth_required') ws.send(JSON.stringify({ type: 'auth', access_token: token }));
        else if (message.type === 'auth_ok') ws.send(JSON.stringify({ id: 1, type: 'config/auth/list' }));
        else if (message.type === 'auth_invalid') finish(reject, new Error('Authentifizierung'));
        else if (message.type === 'result' && message.id === 1) {
          if (!message.success || !Array.isArray(message.result)) return finish(reject, new Error('Benutzerliste'));
          const user = message.result.find(item => item.id === userId);
          finish(resolve, !!user && user.is_active !== false && (user.is_owner === true || (Array.isArray(user.group_ids) && user.group_ids.includes('system-admin'))));
        }
      });
      ws.on('error', () => finish(reject, new Error('Verbindung')));
      ws.on('close', () => finish(reject, new Error('Verbindung geschlossen')));
    });
  }

  return async function isAdmin(userId) {
    if (!/^[a-f0-9]{32}$/.test(userId)) return false;
    const hit = cache.get(userId);
    if (hit && hit.until > Date.now()) return hit.value;
    const value = await lookup(userId); // A failed check is not cached and fails closed.
    cache.set(userId, { value, until: Date.now() + ttlMs });
    return value;
  };
}
