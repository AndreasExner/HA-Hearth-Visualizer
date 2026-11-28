import WebSocket from 'ws';

/** Only this server uses the HA credential. No call_service or arbitrary proxy. */
export function connectHomeAssistant({ url, token, entityIds, onStates, onStatus }) {
  let socket, retry, heartbeat, watchdog, stopped = false, attempt = 0, commandId = 0;
  const allowed = new Set(entityIds);
  const states = {};
  function reconnect() {
    if (stopped) return;
    onStatus('disconnected');
    clearInterval(heartbeat); clearTimeout(watchdog);
    retry = setTimeout(start, Math.min(30000, 1000 * 2 ** Math.min(attempt++, 5)));
  }
  function start() {
    if (stopped) return;
    onStatus('connecting');
    socket = new WebSocket(url, { handshakeTimeout: 10000, maxPayload: 8 * 1024 * 1024 });
    let ready = false, subscribed = false;
    const buffered = new Map();
    watchdog = setTimeout(() => socket.terminate(), 15000);
    socket.on('message', bytes => {
      let message; try { message = JSON.parse(bytes.toString()); } catch { return; }
      if (message.type === 'auth_required') socket.send(JSON.stringify({ type: 'auth', access_token: token }));
      else if (message.type === 'auth_invalid') { stopped = true; clearTimeout(watchdog); onStatus('authentication_failed'); socket.close(); }
      else if (message.type === 'auth_ok') {
        socket.send(JSON.stringify({ id: ++commandId, type: 'subscribe_events', event_type: 'state_changed' }));
      } else if (message.type === 'result' && !ready) {
        if (!message.success) { stopped = true; clearTimeout(watchdog); onStatus('authentication_failed'); socket.close(); return; }
        if (!subscribed) { subscribed = true; socket.send(JSON.stringify({ id: ++commandId, type: 'get_states' })); }
        else {
          for (const key of Object.keys(states)) delete states[key];
          for (const entity of message.result ?? []) if (allowed.has(entity.entity_id)) states[entity.entity_id] = entity;
          for (const [id, entity] of buffered) {
            const current = states[id];
            if (!entity) delete states[id];
            else if (!current || Date.parse(entity.last_updated) >= Date.parse(current.last_updated)) states[id] = entity;
          }
          buffered.clear();
          ready = true; attempt = 0; clearTimeout(watchdog); onStatus('connected'); onStates({ ...states });
          heartbeat = setInterval(() => { if (socket.readyState === WebSocket.OPEN) { socket.ping(); clearTimeout(watchdog); watchdog = setTimeout(() => socket.terminate(), 10000); } }, 25000);
        }
      } else if (message.type === 'event') {
        const { entity_id: id, new_state: entity } = message.event?.data ?? {};
        if (allowed.has(id)) {
          if (!ready) buffered.set(id, entity);
          else { if (entity) states[id] = entity; else delete states[id]; onStates({ ...states }); }
        }
      }
    });
    socket.on('pong', () => clearTimeout(watchdog));
    socket.on('error', () => { /* No URLs, tokens or raw authentication errors in logs. */ });
    socket.on('close', reconnect);
  }
  start();
  return () => { stopped = true; clearTimeout(retry); clearTimeout(watchdog); clearInterval(heartbeat); socket?.terminate(); };
}