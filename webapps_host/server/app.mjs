import express from 'express';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import { realpath, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { loadRegistry, SAFE_ID, SAFE_VERSION } from './releases.mjs';
import { ACCESS_COOKIE, COOKIE_SECONDS, AccessError } from './access.mjs';
import { hasDataset, DATASETS } from './datasets/index.mjs';
import { MappingError } from './mappings.mjs';
import { UNITS, maxEntities, domainOf, domainsOf } from './sensors.mjs';

function cookie(req) { return new RegExp(`(?:^|;\\s*)${ACCESS_COOKIE}=([A-Za-z0-9_.-]{1,120})(?:;|$)`).exec(req.headers.cookie ?? '')?.[1]; }
// Only entry documents may redeem a token, so a redirect can never leave the host.
const ENTRY = /^\/(?:apps\/([a-z][a-z0-9-]{0,47})\/(?:r\/[A-Za-z0-9][A-Za-z0-9._-]{0,63}\/index\.html)?)?$/;

// Entry redirects keep only these presentation options; anything else is dropped.
function carried(query, pin = false) {
  const keep = new URLSearchParams();
  if (query.view === 'embedded') keep.set('view', 'embedded');
  if (pin && query.pin === '1') keep.set('pin', '1');
  if (query.floor === 'eg' || query.floor === 'dg') keep.set('floor', query.floor);
  return keep.size ? `?${keep}` : '';
}

/** LAN access needs a per-device token; Ingress relies on the Home Assistant login. */
export function createApplication({ dataDir, getSnapshot, subscribe, getHistory = null, access = null, mappings = null, listEntities = async () => [], isAdmin = async () => false, demo = false, ingress = false, ingressProxy = '172.30.32.2', allowedFrameOrigins = [], hostVersion = 'development' }) {
  const app = express(), failures = new Map();
  app.disable('x-powered-by');
  // Generous for page loads, SSE reconnects and polling; behind Ingress all clients share the Supervisor address.
  app.use(rateLimit({ windowMs: 60_000, limit: 1500, standardHeaders: 'draft-7', legacyHeaders: false, validate: { xForwardedForHeader: false }, skip: req => req.path === '/health' }));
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
      // Ingress: the Supervisor chain forwards the host the browser used.
      const forwardedHost = ingress ? req.get('x-forwarded-host') : null;
      const forwarded = forwardedHost ? `${(req.get('x-forwarded-proto') ?? req.protocol).split(',')[0].trim()}://${forwardedHost}` : null;
      if (!origin || (origin !== `${req.protocol}://${req.get('host')}` && origin !== forwarded && !(ingress && origins.includes(origin)))) return res.sendStatus(403);
    }
    next();
  });
  app.use(express.json({ limit: '32kb', strict: true }));
  const identify = req => {
    if (ingress || demo) return { ok: true };
    const record = access?.fromCookie(cookie(req));
    return record ? { ok: true, record } : { ok: false };
  };
  const auth = req => identify(req).ok;
  const mayView = (req, id) => { const { ok, record } = identify(req); return ok && (!record || access.allows(record, id)); };

  // A device link `?access=<token>` becomes a long-lived cookie, then the token leaves the URL.
  app.use((req, res, next) => {
    if (req.method !== 'GET' || typeof req.query.access !== 'string' || ingress || demo) return next();
    const match = ENTRY.exec(req.path);
    if (!match) return next();
    const ip = req.socket.remoteAddress, now = Date.now();
    if (failures.size > 1000) for (const [address, entry] of failures) if (entry.until < now) failures.delete(address);
    const failed = failures.get(ip) ?? { count: 0, until: now + 60000 };
    if (failed.until < now) { failed.count = 0; failed.until = now + 60000; }
    if (failed.count >= 20) return res.sendStatus(429);
    const record = access?.redeem(req.query.access) ?? null;
    if (!record) { failed.count++; failures.set(ip, failed); }
    else if (match[1] && !access.allows(record, match[1])) return res.sendStatus(403);
    else res.cookie(ACCESS_COOKIE, access.issueCookie(record), { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: COOKIE_SECONDS * 1000, path: '/' });
    res.redirect(302, `${req.path}${carried(req.query, true)}`);
  });

  app.get('/health', (_req, res) => res.json({ status: 'ok' }));
  app.get('/api/session', (req, res) => res.json({ authenticated: auth(req), mode: ingress ? 'ingress' : 'lan', demo }));
  app.use('/api', (req, res, next) => auth(req) ? next() : res.sendStatus(401));

  if ((access || mappings) && (ingress || demo)) {
    const adminDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'admin');
    const requireAdmin = async (req, res, next) => {
      if (demo) return next();
      const userId = req.get('x-remote-user-id');
      try { if (userId && await isAdmin(userId)) return next(); } catch { return res.status(503).json({ error: 'Die Administratorprüfung ist nicht möglich.' }); }
      res.status(403).json({ error: 'Nur Home-Assistant-Administratoren dürfen die Verwaltung nutzen.' });
    };
    app.get('/admin/', (_req, res) => res.sendFile(path.join(adminDir, 'index.html')));
    app.get('/admin/admin.js', (_req, res) => res.sendFile(path.join(adminDir, 'admin.js')));
    app.get('/admin/nav.js', (_req, res) => res.sendFile(path.join(adminDir, 'nav.js')));
    if (access) {
      app.get('/api/access', requireAdmin, async (_req, res) => {
        res.json({ tokens: access.list(), visuals: (await loadRegistry(dataDir)).map(({ id, name }) => ({ id, name })) });
      });
      app.post('/api/access', requireAdmin, async (req, res) => {
        const known = new Set((await loadRegistry(dataDir)).map(visual => visual.id));
        try { res.status(201).json(await access.create({ name: req.body?.name, visuals: req.body?.visuals ?? [], known })); }
        catch (error) { if (error instanceof AccessError) return res.status(error.status).json({ error: error.message }); throw error; }
      });
      app.delete('/api/access/:id', requireAdmin, async (req, res) => res.sendStatus(await access.revoke(req.params.id) ? 204 : 404));
    }
    if (mappings) {
      // Number values must match the unit; on/off values and attribute metrics only need the right entity type.
      const compatible = (metric, entity) => domainsOf(metric).includes(domainOf(entity.entityId)) && (!!metric.attribute || metric.unit === 'bool' || Object.hasOwn(UNITS[metric.unit], entity.unit));
      const refuse = (res, error) => {
        if (error instanceof MappingError) return res.status(error.status).json({ error: error.message });
        throw error;
      };
      app.get('/admin/mapping/', (_req, res) => res.sendFile(path.join(adminDir, 'mapping.html')));
      app.get('/admin/mapping.js', (_req, res) => res.sendFile(path.join(adminDir, 'mapping.js')));
      app.get('/api/mapping', requireAdmin, async (_req, res) => {
        let known = null;
        try { known = new Map((await listEntities()).map(entity => [entity.entityId, entity])); } catch { /* the editor still works without Home Assistant */ }
        res.json({
          haAvailable: known !== null,
          datasets: Object.entries(DATASETS).map(([id, spec]) => {
            const mapping = mappings.get(id);
            return {
              id, title: spec.title,
              settings: Object.entries(spec.settings ?? {}).map(([key, setting]) => ({ key, label: setting.label, options: setting.options, value: mapping[key] })),
              metrics: Object.entries(spec.metrics).map(([key, metric]) => {
                const definition = mapping.metrics[key];
                return {
                  key, label: metric.label, group: metric.group ?? null, unit: metric.unit, required: metric.required, maxEntities: maxEntities(metric.unit), staleAfterSeconds: definition?.staleAfterSeconds ?? null,
                  entities: (definition?.entityIds ?? []).map(entityId => {
                    const entity = known?.get(entityId);
                    return { entityId, found: known ? !!entity : null, name: entity?.name ?? '', unit: entity?.unit ?? '', state: entity?.state ?? '', compatible: entity ? compatible(metric, entity) : null };
                  }),
                };
              }),
            };
          }),
        });
      });
      app.get('/api/mapping/:id/entities', requireAdmin, async (req, res) => {
        const metric = Object.hasOwn(DATASETS, req.params.id) ? DATASETS[req.params.id].metrics[String(req.query.metric)] : null;
        if (!metric) return res.status(404).json({ error: 'Unbekannter Messwert.' });
        const query = String(req.query.q ?? '').toLowerCase().slice(0, 80);
        let list;
        try { list = await listEntities(); } catch { return res.status(503).json({ error: 'Home Assistant ist nicht erreichbar.' }); }
        res.json(list
          .filter(entity => !query || entity.entityId.includes(query) || entity.name.toLowerCase().includes(query))
          .map(entity => ({ ...entity, compatible: compatible(metric, entity) }))
          .sort((a, b) => Number(b.compatible) - Number(a.compatible) || a.entityId.localeCompare(b.entityId))
          .slice(0, 40));
      });
      app.put('/api/mapping/:id', requireAdmin, async (req, res) => {
        try { res.json({ changed: await mappings.edit(req.params.id, req.body, req.get('x-remote-user-name')) }); } catch (error) { refuse(res, error); }
      });
      app.get('/api/mapping/:id/history', requireAdmin, async (req, res) => {
        try { res.json(await mappings.history(req.params.id)); } catch (error) { refuse(res, error); }
      });
      app.post('/api/mapping/:id/restore', requireAdmin, async (req, res) => {
        try { res.json({ changed: await mappings.restore(req.params.id, req.body?.name, req.get('x-remote-user-name')) }); } catch (error) { refuse(res, error); }
      });
    }
  }

  app.get('/api/apps', async (req, res) => {
    const apps = (await loadRegistry(dataDir)).filter(({ id }) => mayView(req, id));
    res.json(apps.map(({ id, name, version, dataSource }) => ({ id, name, version, dataSource: dataSource ?? (id === 'energy' ? 'energy' : null), url: `apps/${id}/` })));
  });
  app.get('/api/host', async (req, res) => {
    const visuals = (await loadRegistry(dataDir)).filter(({ id }) => mayView(req, id));
    res.json({ hostVersion, visuals: visuals.map(({ id, name, version }) => ({ id, name, version, url: `apps/${id}/` })) });
  });
  async function datasetFor(req, id) {
    if (!SAFE_ID.test(id)) return null;
    const visual = (await loadRegistry(dataDir)).find(app => app.id === id);
    if (!visual) return null;
    if (!mayView(req, id)) return 'forbidden';
    const dataSource = visual.dataSource ?? (id === 'energy' ? 'energy' : null);
    // Explicit server contract allowlist. Static visuals need no dataset.
    return dataSource && hasDataset(dataSource) ? dataSource : null;
  }
  app.get('/api/apps/:id/snapshot', async (req, res) => {
    const dataset = await datasetFor(req, req.params.id);
    if (dataset === 'forbidden') return res.sendStatus(403);
    return dataset ? res.json(getSnapshot(dataset)) : res.sendStatus(404);
  });
  app.get('/api/apps/:id/history', async (req, res) => {
    const dataset = await datasetFor(req, req.params.id);
    if (dataset === 'forbidden') return res.sendStatus(403);
    const metric = String(req.query.metric ?? '');
    if (!dataset || !getHistory || !Object.hasOwn(DATASETS[dataset].history ?? {}, metric)) return res.sendStatus(404);
    try { res.json(await getHistory(dataset, metric)); } catch { res.status(503).json({ error: 'Der Verlauf ist gerade nicht verfügbar.' }); }
  });
  app.get('/api/apps/:id/events', async (req, res) => {
    const dataset = await datasetFor(req, req.params.id);
    if (dataset === 'forbidden') return res.sendStatus(403);
    if (!dataset) return res.sendStatus(404);
    res.setHeader('Content-Type', 'text/event-stream'); res.setHeader('Connection', 'keep-alive'); res.setHeader('X-Accel-Buffering', 'no'); res.flushHeaders();
    function send() {
      if (!mayView(req, req.params.id)) { res.write('event: access-denied\ndata: {}\n\n'); res.end(); return; }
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
    const view = carried(req.query);
    res.setHeader('X-Visual-Version', entry.version);
    res.redirect(302, `r/${entry.version}/index.html${view}`);
  });
  // Serve versioned static assets only. JS bundles are trusted first-party code.
  const statics = new Map();
  const staticFor = root => {
    if (!statics.has(root)) statics.set(root, express.static(root, { index: false, redirect: false, dotfiles: 'ignore', setHeaders: (res, file) => res.setHeader('Cache-Control', file.endsWith('.html') ? 'no-store' : 'public, max-age=31536000, immutable') }));
    return statics.get(root);
  };
  app.use('/apps/:id/r/:version', async (req, res, next) => {
    const { id, version } = req.params;
    if (!SAFE_ID.test(id) || !SAFE_VERSION.test(version)) return res.sendStatus(404);
    let decoded; try { decoded = decodeURIComponent(req.path); } catch { return res.sendStatus(400); }
    if (decoded.split(/[\\/]/).some(part => part.startsWith('.')) || decoded.includes('\0')) return res.sendStatus(404);
    // Browsers, Ingress and bookmarks can remember the final /r/<old>/ URL.
    // Follow the active selection for entry documents, never rewrite assets:
    // old JS may still be loading modules/CSS while an update happens.
    if (decoded === '/index.html') {
      const entry = (await loadRegistry(dataDir)).find(app => app.id === id);
      if (entry && entry.version !== version && req.query.pin !== '1') {
        const view = carried(req.query);
        res.setHeader('X-Visual-Version', entry.version);
        return res.redirect(302, `../${entry.version}/index.html${view}`);
      }
      res.setHeader('X-Visual-Version', version);
    }
    try {
      // The directory comes from the folders that exist, never from the URL text itself.
      const apps = path.join(dataDir, 'apps');
      const knownId = (await readdir(apps)).find(name => name === id);
      const knownVersion = knownId && (await readdir(path.join(apps, knownId, 'releases'))).find(name => name === version);
      if (!knownVersion) return res.sendStatus(404);
      const root = await realpath(path.join(apps, knownId, 'releases', knownVersion));
      const candidate = path.resolve(root, `.${decoded}`);
      if (!candidate.startsWith(root + path.sep)) return res.sendStatus(403);
      const asset = await realpath(candidate);
      const relative = path.relative(root, asset);
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return res.sendStatus(403);
      const extension = path.extname(relative);
      if (!/^(?:\.html|\.js|\.css|\.json|\.png|\.jpe?g|\.webp|\.svg|\.ico|\.woff2?|\.ttf|\.glb|\.gltf|\.bin)$/i.test(extension)) return res.sendStatus(404);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return staticFor(root)(req, res, next);
    } catch (error) { if (error.code === 'ENOENT') res.sendStatus(404); else next(error); }
  });
  app.use((_req, res) => res.sendStatus(404));
  app.use((_error, _req, res, _next) => { if (!res.headersSent) res.status(500).json({ error: 'Anfrage nicht verfügbar; App-Konfiguration prüfen.' }); });
  return app;
}