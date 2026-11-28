import WebSocket from 'ws';
import { reportingTemplate, parseReports, confirmState } from './reporting.mjs';

/** state_changed misses identical HA reports. Periodic get_states confirms the
 * current HA state, not a physical device measurement timestamp. Read-only. */
export function connectHomeAssistant({ url, token, entityIds, onStates, onStatus, refreshIntervalMs = 60_000 }) {
  let socket, retry, heartbeat, watchdog, refresh, requestTimer, stopped = false, attempt = 0, commandId = 0;
  const allowed = new Set(entityIds);
  const states = {};
  function clearTimers() { clearInterval(heartbeat); clearInterval(refresh); clearTimeout(watchdog); clearTimeout(requestTimer); }
  function reconnect() {
    clearTimers();
    if (stopped) return;
    onStatus('disconnected');
    retry = setTimeout(start, Math.min(30000, 1000 * 2 ** Math.min(attempt++, 5)));
  }
  function start() {
    if (stopped) return;
    onStatus('connecting');
    const ws = socket = new WebSocket(url, { handshakeTimeout: 10000, maxPayload: 8 * 1024 * 1024 });
    let ready = false, subscriptionId = null, statesId = null, reportingId = null;
    const buffered = new Map();
    let reports = new Map();
    const confirm = entity => confirmState(entity, reports);
    function requestStates() {
      if (statesId !== null || ws.readyState !== WebSocket.OPEN) return;
      buffered.clear(); statesId = ++commandId;
      ws.send(JSON.stringify({ id: statesId, type: 'get_states' }));
      requestTimer = setTimeout(() => ws.terminate(), 15000);
    }
    watchdog = setTimeout(() => ws.terminate(), 15000);
    ws.on('message', bytes => {
      let message; try { message = JSON.parse(bytes.toString()); } catch { return; }
      if (message.type === 'auth_required') ws.send(JSON.stringify({ type: 'auth', access_token: token }));
      else if (message.type === 'auth_invalid') { stopped = true; clearTimers(); onStatus('authentication_failed'); ws.close(); }
      else if (message.type === 'auth_ok') {
        subscriptionId = ++commandId;
        ws.send(JSON.stringify({ id: subscriptionId, type: 'subscribe_events', event_type: 'state_changed' }));
        reportingId = ++commandId;
        ws.send(JSON.stringify({ id: reportingId, type: 'render_template', template: reportingTemplate(entityIds) }));
      } else if (message.type === 'result' && message.id === reportingId) {
        // No device actions. An unavailable metadata subscription falls back
        // to explicitly confirmed HA state, never to a fabricated report time.
        if (!message.success) reportingId = null;
      } else if (message.type === 'event' && message.id === reportingId) {
        const parsed = parseReports(message.event?.result, allowed);
        if (!parsed) return;
        reports = parsed;
        for (const [id, entity] of Object.entries(states)) states[id] = confirm(entity);
        if (ready) onStates({ ...states });
      } else if (message.type === 'result' && message.id === subscriptionId) {
        subscriptionId = null;
        if (!message.success) { stopped = true; clearTimers(); onStatus('authentication_failed'); ws.close(); return; }
        requestStates();
      } else if (message.type === 'result' && message.id === statesId) {
          statesId = null; clearTimeout(requestTimer);
          if (!message.success || !Array.isArray(message.result)) { ws.terminate(); return; }
          for (const key of Object.keys(states)) delete states[key];
          for (const entity of message.result) if (allowed.has(entity.entity_id)) states[entity.entity_id] = confirm(entity);
          for (const [id, entity] of buffered) {
            const current = states[id];
            if (!entity) delete states[id];
            else if (!current || Date.parse(entity.last_updated) >= Date.parse(current.last_updated)) states[id] = confirm(entity);
          }
          buffered.clear();
          onStates({ ...states });
          if (!ready) {
            ready = true; attempt = 0; clearTimeout(watchdog); onStatus('connected');
            refresh = setInterval(requestStates, refreshIntervalMs);
            heartbeat = setInterval(() => { if (ws.readyState === WebSocket.OPEN) { ws.ping(); clearTimeout(watchdog); watchdog = setTimeout(() => ws.terminate(), 10000); } }, 25000);
          }
      } else if (message.type === 'event') {
        const { entity_id: id, new_state: raw } = message.event?.data ?? {};
        if (allowed.has(id)) {
          const entity = raw ? confirm(raw) : null;
          if (statesId !== null) buffered.set(id, entity);
          if (ready) { if (entity) states[id] = entity; else delete states[id]; onStates({ ...states }); }
        }
      }
    });
    ws.on('pong', () => clearTimeout(watchdog));
    ws.on('error', () => { /* No URLs, tokens or raw authentication errors in logs. */ });
    ws.on('close', reconnect);
  }
  start();
  return () => { stopped = true; clearTimeout(retry); clearTimers(); socket?.terminate(); };
}