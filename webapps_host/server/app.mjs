import express from 'express';
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import path from 'node:path';
import { realpath } from 'node:fs/promises';
import { loadRegistry, SAFE_ID, SAFE_VERSION } from './releases.mjs';

function equal(a, b) { return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest()); }
function cookie(req) { return /(?:^|;\s*)ha_webapps_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie ?? '')?.[1]; }
export function createApplication({ dataDir, getSnapshot, subscribe, password = '', demo = false, ingress = false, ingressProxy = '172.30.32.2', allowedFrameOrigins = [], hostVersion = 'development' }) {
  if (!ingress && !demo && password.length < 16) throw new Error('LAN-Zugang benötigt ein Passwort mit mindestens 16 Zeichen');
  const app = express(), sessions = new Map(), attempts = new Map();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    if (ingress && req.socket.remoteAddress?.replace('::ffff:', '') !== ingressProxy) return res.sendStatus(403);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Webapps-Version', hostVersion);
    const origins = allowedFrameOrigins.filter(origin => /^https?:\/\/[a-zA-Z0-9.:-]+$/.test(origin));
    res.setHeader('Content-Security-Policy', `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self' ${origins.join(' ')}`);
    // Reject foreign write requests. Ingress Origin is HA, LAN origin is own host.
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.get('origin');
      if (!origin || (origin !== `${req.protocol}://${req.get('host')}` && !(ingress && origins.includes(origin)))) return res.sendStatus(403);
    }
    next();
  });
  app.use(express.json({ limit: '2kb', strict: true }));
  const auth = req => ingress || demo || (sessions.get(cookie(req)) ?? 0) > Date.now();
  app.get('/health', (_req, res) => res.json({ status: 'ok' }));
  app.get('/api/session', (req, res) => res.json({ authenticated: auth(req), mode: ingress ? 'ingress' : 'lan', demo }));
  app.post('/api/session', (req, res) => {
    if (ingress || demo) return res.json({ authenticated: true });
    const ip = req.socket.remoteAddress, now = Date.now();
    if (attempts.size > 1000) {
      for (const [address, entry] of attempts) if (entry.until < now) attempts.delete(address);
      if (attempts.size > 1000 && !attempts.has(ip)) return res.sendStatus(429);
    }
    const attempt = attempts.get(ip) ?? { count: 0, until: now + 60000 };
    if (attempt.until < now) { attempt.count = 0; attempt.until = now + 60000; }
    attempt.count++; attempts.set(ip, attempt);
    if (attempt.count > 6) return res.sendStatus(429);
    if (typeof req.body?.password !== 'string' || !equal(req.body.password, password)) return res.sendStatus(401);
    const token = randomBytes(32).toString('hex');
    if (sessions.size > 200) { for (const [id, expires] of sessions) if (expires < now) sessions.delete(id); }
    if (sessions.size >= 200) return res.sendStatus(503);
    sessions.set(token, now + 8 * 3600000);
    res.cookie('ha_webapps_session', token, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: 8 * 3600000, path: '/' });
    res.json({ authenticated: true });
  });
  app.post('/api/logout', (req, res) => { sessions.delete(cookie(req)); res.clearCookie('ha_webapps_session'); res.sendStatus(204); });
  app.use('/api', (req, res, next) => auth(req) ? next() : res.sendStatus(401));
  app.get('/api/apps', async (_req, res) => {
    const apps = await loadRegistry(dataDir);
    res.json(apps.map(({ id, name, version, dataSource }) => ({ id, name, version, dataSource: dataSource ?? (id === 'energy' ? 'energy' : null), url: `apps/${id}/` })));
  });
  app.get('/api/host', async (_req, res) => {
    const visuals = await loadRegistry(dataDir);
    res.json({ hostVersion, visuals: visuals.map(({ id, name, version }) => ({ id, name, version, url: `apps/${id}/` })) });
  });
  async function datasetFor(id) {
    if (!SAFE_ID.test(id)) return null;
    const visual = (await loadRegistry(dataDir)).find(app => app.id === id);
    if (!visual) return null;
    const dataSource = visual.dataSource ?? (id === 'energy' ? 'energy' : null);
    // Explicit server contract allowlist. Static visuals need no dataset.
    return dataSource === 'energy' ? dataSource : null;
  }
  app.get('/api/apps/:id/snapshot', async (req, res) => {
    const dataset = await datasetFor(req.params.id);
    return dataset ? res.json(getSnapshot(dataset)) : res.sendStatus(404);
  });
  app.get('/api/apps/:id/events', async (req, res) => {
    const dataset = await datasetFor(req.params.id);
    if (!dataset) return res.sendStatus(404);
    res.setHeader('Content-Type', 'text/event-stream'); res.setHeader('Connection', 'keep-alive'); res.setHeader('X-Accel-Buffering', 'no'); res.flushHeaders();
    function send() {
      if (!auth(req)) { res.write('event: access-denied\ndata: {}\n\n'); res.end(); return; }
      if (!res.writableEnded) res.write(`event: snapshot\ndata: ${JSON.stringify(getSnapshot(dataset))}\n\n`);
    }
    send(); const stop = subscribe(send); const timer = setInterval(send, 15000);
    req.on('close', () => { clearInterval(timer); stop(); });
  });
  app.get('/', async (_req, res) => {
    const apps = await loadRegistry(dataDir);
    if (!apps.length) return res.status(503).send('Keine Webapp installiert.');
    res.redirect(302, `apps/${apps[0].id}/`);
  });
  app.get('/apps/:id/', async (req, res) => {
    if (!SAFE_ID.test(req.params.id)) return res.sendStatus(404);
    const entry = (await loadRegistry(dataDir)).find(a => a.id === req.params.id);
    if (!entry) return res.sendStatus(404);
    // Keep the supported presentation option across the release redirect.
    const view = req.query.view === 'embedded' ? '?view=embedded' : '';
    res.setHeader('X-Visual-Version', entry.version);
    res.redirect(302, `r/${entry.version}/index.html${view}`);
  });
  // Serve versioned static assets only. JS bundles are trusted first-party code.
  app.use('/apps/:id/r/:version', async (req, res, next) => {
    const { id, version } = req.params;
    if (!SAFE_ID.test(id) || !SAFE_VERSION.test(version)) return res.sendStatus(404);
    const directory = path.join(dataDir, 'apps', id, 'releases', version);
    let decoded; try { decoded = decodeURIComponent(req.path); } catch { return res.sendStatus(400); }
    if (decoded.split(/[\\/]/).some(part => part.startsWith('.')) || decoded.includes('\0')) return res.sendStatus(404);
    // Browsers, Ingress and bookmarks can remember the final /r/<old>/ URL.
    // Follow the active selection for entry documents, never rewrite assets:
    // old JS may still be loading modules/CSS while an update happens.
    if (decoded === '/index.html') {
      const entry = (await loadRegistry(dataDir)).find(app => app.id === id);
      if (entry && entry.version !== version && req.query.pin !== '1') {
        const view = req.query.view === 'embedded' ? '?view=embedded' : '';
        res.setHeader('X-Visual-Version', entry.version);
        return res.redirect(302, `../${entry.version}/index.html${view}`);
      }
      res.setHeader('X-Visual-Version', version);
    }
    try {
      const root = await realpath(directory), asset = await realpath(path.join(root, decoded));
      if (!asset.startsWith(root + path.sep)) return res.sendStatus(403);
      const extension = path.extname(asset);
      if (!/^(?:\.html|\.js|\.css|\.json|\.png|\.jpe?g|\.webp|\.svg|\.ico|\.woff2?|\.ttf|\.glb|\.gltf|\.bin)$/i.test(extension)) return res.sendStatus(404);
      res.setHeader('Cache-Control', extension === '.html' ? 'no-store' : 'public, max-age=31536000, immutable');
      res.sendFile(asset);
    } catch (error) { if (error.code === 'ENOENT') res.sendStatus(404); else next(error); }
  });
  app.use((_req, res) => res.sendStatus(404));
  app.use((_error, _req, res, _next) => { if (!res.headersSent) res.status(500).json({ error: 'Anfrage nicht verfügbar; App-Konfiguration prüfen.' }); });
  return app;
}