import { streamIsOld } from './host';

export interface Session { authenticated: boolean; mode: 'ingress' | 'lan'; demo: boolean }

export interface LiveState<S> {
  snapshot: S | null;
  session: Session | null;
  /** Fresh data over a working connection; anything else must be shown as outdated. */
  online: boolean;
  connecting: boolean;
  timedOut: boolean;
  invalid: boolean;
  /** No valid device access: the visual shows the no-access dialog and no cached data. */
  needsAccess: boolean;
  accessMessage: string;
}

interface LiveOptions<S> {
  api: (path: string) => URL;
  visualId: string;
  parse: (input: unknown) => S | null;
  onChange: (state: LiveState<S>) => void;
}

/** Session check plus SSE stream for one visual: reconnects natively, never polls HA or fabricates values. */
export function connectLive<S extends { connection: string }>({ api, visualId, parse, onChange }: LiveOptions<S>): { retry: () => void; stop: () => void } {
  const state: LiveState<S> = { snapshot: null, session: null, online: false, connecting: true, timedOut: false, invalid: false, needsAccess: false, accessMessage: '' };
  const lifetime = new AbortController();
  let source: EventSource | null = null, receivedAt: number | null = null, transport = false, stopped = false, pending = false, request = 0;

  const emit = (): void => {
    state.online = transport && !state.timedOut && !state.invalid && state.snapshot?.connection === 'connected';
    onChange({ ...state });
  };
  const closeStream = (): void => { source?.close(); source = null; transport = false; };

  async function fetchApi(path: string): Promise<Response> {
    const controller = new AbortController();
    const abort = (): void => controller.abort();
    lifetime.signal.addEventListener('abort', abort, { once: true });
    const timeout = window.setTimeout(abort, 10_000);
    try { return await fetch(api(path), { credentials: 'same-origin', cache: 'no-store', signal: controller.signal }); }
    finally { window.clearTimeout(timeout); lifetime.signal.removeEventListener('abort', abort); }
  }

  function denyAccess(message = ''): void {
    ++request;
    closeStream();
    Object.assign(state, { snapshot: null, session: null, connecting: false, timedOut: false, invalid: false, needsAccess: true, accessMessage: message });
    receivedAt = null;
    emit();
  }

  function startStream(): void {
    closeStream();
    if (stopped) return;
    Object.assign(state, { connecting: true, invalid: false, timedOut: false });
    emit();
    const stream = source = new EventSource(api(`apps/${visualId}/events`), { withCredentials: true });
    stream.addEventListener('snapshot', (event) => {
      if (source !== stream || stopped) return;
      let parsed: S | null = null;
      try { parsed = parse(JSON.parse((event as MessageEvent<string>).data) as unknown); } catch { /* keep cached readings stale */ }
      if (!parsed) { Object.assign(state, { invalid: true, connecting: false }); transport = false; emit(); return; }
      state.snapshot = parsed; receivedAt = performance.now(); transport = true;
      Object.assign(state, { invalid: false, timedOut: false, connecting: parsed.connection === 'connecting' });
      emit();
    }, { signal: lifetime.signal });
    stream.addEventListener('error', () => {
      if (source !== stream || stopped) return;
      transport = false; state.connecting = false; emit();
      void checkSession(false);
    }, { signal: lifetime.signal });
    stream.addEventListener('access-denied', () => { if (stream === source) denyAccess('Zugriff verweigert. Der Zugang wurde widerrufen oder ist ungültig.'); }, { signal: lifetime.signal });
  }

  async function checkSession(restart = true): Promise<void> {
    if (pending || stopped) return;
    pending = true;
    const current = ++request;
    try {
      const response = await fetchApi('session');
      if (stopped || current !== request) return;
      if (response.status === 401 || response.status === 403) return denyAccess();
      if (!response.ok) throw new Error('Session endpoint unavailable');
      const session = await response.json() as Partial<Session>;
      if (stopped || current !== request) return;
      if (typeof session.authenticated !== 'boolean' || (session.mode !== 'ingress' && session.mode !== 'lan') || typeof session.demo !== 'boolean') throw new Error('Invalid session response');
      if (!session.authenticated) return denyAccess(session.mode === 'ingress' ? 'Ingress-Zugang nicht authentifiziert. Die Home-Assistant-Sitzung prüfen.' : '');
      state.session = session as Session;
      state.needsAccess = false;
      if (restart || !source) startStream(); else emit();
    } catch {
      if (stopped) return;
      if (restart) return denyAccess('Der lokale Host ist nicht erreichbar. Verbindung prüfen und erneut versuchen.');
      transport = false; state.connecting = false;
      emit();
    } finally { pending = false; }
  }

  const timer = window.setInterval(() => {
    if (receivedAt === null || !state.snapshot || document.hidden) return;
    const old = streamIsOld(receivedAt);
    if (old !== state.timedOut) { state.timedOut = old; emit(); }
  }, 15_000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.snapshot && receivedAt !== null) { state.timedOut = streamIsOld(receivedAt); emit(); }
  }, { signal: lifetime.signal });

  const stop = (): void => {
    if (stopped) return;
    stopped = true; ++request; lifetime.abort(); closeStream(); window.clearInterval(timer);
  };
  window.addEventListener('pagehide', stop, { once: true });
  // A bfcache-restored document must recreate its disposed subscriptions.
  window.addEventListener('pageshow', (event) => { if (event.persisted && stopped) location.reload(); });
  void checkSession();
  return { retry: () => { void checkSession(); }, stop };
}

export interface HostedApp { name: string; href: string; version: string; current: boolean }

/** Host-local app links only; `manage` points at the Ingress-only device access page. */
export async function loadApps(api: (path: string) => URL, base: URL, visualId: string, session: Session | null): Promise<{ apps: HostedApp[]; manage: string | null }> {
  const response = await fetch(api('apps'), { credentials: 'same-origin', cache: 'no-store' });
  if (!response.ok) throw new Error('App list unavailable');
  const data = await response.json() as unknown;
  const apps: HostedApp[] = [];
  if (Array.isArray(data)) {
    for (const entry of data as { id?: unknown; name?: unknown; url?: unknown; version?: unknown }[]) {
      if (!entry || typeof entry.id !== 'string' || typeof entry.name !== 'string' || typeof entry.url !== 'string') continue;
      const url = new URL(entry.url.startsWith('/apps/') ? entry.url.slice(1) : entry.url, base);
      if (url.origin !== base.origin || !url.pathname.startsWith(new URL('apps/', base).pathname)) continue;
      apps.push({ name: entry.name, href: url.href, version: typeof entry.version === 'string' ? entry.version : '', current: entry.id === visualId });
    }
  }
  return { apps, manage: session && (session.mode === 'ingress' || session.demo) ? new URL('admin/', base).href : null };
}
