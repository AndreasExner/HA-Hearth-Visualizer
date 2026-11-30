import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { openAccessStore, AccessError } from '../server/access.mjs';
import { createAdminCheck } from '../server/admin.mjs';
import { createApplication } from '../server/app.mjs';

const temp = prefix => mkdtemp(path.join(tmpdir(), prefix));

test('tokens are stored only as hashes, survive restart, can be scoped, expire as cookies and revoke immediately', async () => {
  const dir = await temp('ha-access-store-');
  let clock = Date.parse('2026-11-30T10:00:00Z');
  try {
    let store = await openAccessStore(dir, () => clock);
    const first = await store.create({ name: 'Wandtablet Flur', visuals: ['energy', 'energy'] });
    const second = await store.create({ name: 'Küche' });
    assert.notEqual(first.token, second.token);
    assert.deepEqual(first.visuals, ['energy']);
    const secret = first.token.split('.')[1];
    const file = await readFile(path.join(dir, 'access.json'), 'utf8');
    assert.ok(!file.includes(secret) && !file.includes(first.token), 'plaintext token must not be persisted');
    assert.ok(!JSON.stringify(store.list()).includes(secret) && !JSON.stringify(store.list()).includes('hash'));

    assert.equal(store.redeem(`${first.id}.${'x'.repeat(43)}`), null);
    assert.equal(store.redeem(`${'0'.repeat(12)}.${secret}`), null);
    assert.equal(store.redeem(`${first.id}.${secret.slice(1)}`), null);
    assert.equal(store.redeem(undefined), null);
    const redeemed = store.redeem(first.token);
    assert.equal(redeemed.name, 'Wandtablet Flur');
    assert.ok(store.allows(redeemed, 'energy') && !store.allows(redeemed, 'weather'));
    assert.ok(store.allows(store.redeem(second.token), 'anything'));

    const cookie = store.issueCookie(redeemed);
    store = await openAccessStore(dir, () => clock); // restart keeps cookies and tokens valid
    assert.equal(store.fromCookie(cookie).id, first.id);
    const [id, exp, signature] = cookie.split('.');
    assert.equal(store.fromCookie(`${id}.${Number(exp) + 1}.${signature}`), null);
    assert.equal(store.fromCookie(`${id}.${exp}.${signature.startsWith('A') ? 'B' : 'A'}${signature.slice(1)}`), null);
    assert.equal(store.fromCookie('garbage'), null);
    clock += 399 * 24 * 3600_000; assert.equal(store.fromCookie(cookie)?.id, first.id);
    clock += 2 * 24 * 3600_000; assert.equal(store.fromCookie(cookie), null);
    clock = Date.parse('2026-11-30T10:00:00Z');

    assert.equal(await store.revoke(first.id), true);
    assert.equal(await store.revoke(first.id), false);
    assert.equal(store.fromCookie(cookie), null);
    assert.equal(store.redeem(first.token), null);
    assert.equal((await openAccessStore(dir)).list().length, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('token creation validates names, visuals and the number of devices', async () => {
  const dir = await temp('ha-access-validation-');
  try {
    const store = await openAccessStore(dir);
    for (const name of ['', '   ', 'x'.repeat(41), '<script>', undefined, 7]) await assert.rejects(store.create({ name }), AccessError);
    await assert.rejects(store.create({ name: 'ok', visuals: ['../x'] }), AccessError);
    await assert.rejects(store.create({ name: 'ok', visuals: ['missing'], known: new Set(['energy']) }), AccessError);
    await assert.rejects(store.create({ name: 'ok', visuals: 'energy' }), AccessError);
    for (let index = 0; index < 50; index++) await store.create({ name: `Gerät ${index}` });
    await assert.rejects(store.create({ name: 'zu viel' }), error => error instanceof AccessError && error.status === 409);
    await writeFile(path.join(dir, 'access.json'), '{"schemaVersion":2}');
    await assert.rejects(openAccessStore(dir));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

async function release(root, id, version) {
  const folder = path.join(root, 'apps', id, 'releases', version);
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, 'index.html'), `<html>${id}</html>`);
  await writeFile(path.join(folder, 'manifest.json'), JSON.stringify({ schemaVersion: 1, id, name: id, version, entry: 'index.html', dataSource: 'energy' }));
}

test('token management is Ingress-only, administrator-only, CSRF-checked and never returns stored secrets', async () => {
  const root = await temp('ha-access-api-');
  const admin = 'a'.repeat(32), regular = 'b'.repeat(32), broken = 'c'.repeat(32);
  let ingress, lan;
  try {
    await release(root, 'energy', 'v1');
    await writeFile(path.join(root, 'active.json'), JSON.stringify({ schemaVersion: 1, apps: { energy: 'v1' } }));
    const access = await openAccessStore(root);
    const isAdmin = async id => { if (id === broken) throw new Error('HA unavailable'); return id === admin; };
    const common = { dataDir: root, access, getSnapshot: () => ({}), subscribe: () => () => {} };
    ingress = createApplication({ ...common, ingress: true, ingressProxy: '127.0.0.1', isAdmin }).listen(0, '127.0.0.1');
    lan = createApplication(common).listen(0, '127.0.0.1');
    await Promise.all([ingress, lan].map(server => new Promise(resolve => server.once('listening', resolve))));
    const base = `http://127.0.0.1:${ingress.address().port}`;
    const as = (id, extra = {}) => ({ headers: { 'X-Remote-User-Id': id, ...extra } });

    assert.equal((await fetch(base + '/api/access')).status, 403);
    assert.equal((await fetch(base + '/api/access', as(regular))).status, 403);
    assert.equal((await fetch(base + '/api/access', as('../../etc'))).status, 403);
    assert.equal((await fetch(base + '/api/access', as(broken))).status, 503);
    assert.equal((await fetch(base + '/api/access', as(admin))).status, 200);
    assert.match((await fetch(base + '/admin/')).headers.get('content-type'), /html/);
    assert.match((await fetch(base + '/admin/admin.js')).headers.get('content-type'), /javascript/);
    assert.match((await fetch(base + '/admin/nav.js')).headers.get('content-type'), /javascript/);

    const body = JSON.stringify({ name: 'Wandtablet', visuals: ['energy'] });
    const post = extra => fetch(base + '/api/access', { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'X-Remote-User-Id': admin, ...extra } });
    assert.equal((await post({})).status, 403); // no Origin
    assert.equal((await post({ Origin: 'http://evil.example' })).status, 403);
    assert.equal((await post({ Origin: 'http://evil.example', 'X-Forwarded-Host': 'ha.local', 'X-Forwarded-Proto': 'http' })).status, 403);
    assert.equal((await post({ Origin: 'http://ha.local:8123', 'X-Remote-User-Id': regular, 'X-Forwarded-Host': 'ha.local:8123' })).status, 403);
    const created = await post({ Origin: 'http://ha.local:8123', 'X-Forwarded-Host': 'ha.local:8123', 'X-Forwarded-Proto': 'http' });
    assert.equal(created.status, 201);
    const made = await created.json();
    assert.match(made.token, /^[a-f0-9]{12}\.[A-Za-z0-9_-]{43}$/);
    const listed = JSON.stringify(await (await fetch(base + '/api/access', as(admin))).json());
    assert.ok(!listed.includes(made.token) && !listed.includes(made.token.split('.')[1]) && !listed.includes('hash'));
    assert.equal((await fetch(base + '/api/access', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Remote-User-Id': admin, Origin: 'http://ha.local:8123', 'X-Forwarded-Host': 'ha.local:8123' }, body: '{"name":"x","visuals":["missing"]}' })).status, 400);

    const remove = id => fetch(`${base}/api/access/${id}`, { method: 'DELETE', headers: { 'X-Remote-User-Id': admin, Origin: 'http://ha.local:8123', 'X-Forwarded-Host': 'ha.local:8123' } });
    assert.equal((await remove(made.id)).status, 204);
    assert.equal((await remove(made.id)).status, 404);

    const lanBase = `http://127.0.0.1:${lan.address().port}`;
    for (const route of ['/admin/', '/api/access']) assert.ok([401, 404].includes((await fetch(lanBase + route, as(admin))).status));
  } finally {
    for (const server of [ingress, lan]) if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    await rm(root, { recursive: true, force: true });
  }
});

test('administrator check reads the HA user list once, never sends other commands and fails closed', async () => {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise(resolve => server.once('listening', resolve));
  const commands = [];
  let connections = 0, healthy = true;
  const users = [
    { id: 'a'.repeat(32), is_active: true, group_ids: ['system-admin'] },
    { id: 'b'.repeat(32), is_active: true, group_ids: ['system-users'] },
    { id: 'c'.repeat(32), is_active: false, group_ids: ['system-admin'] },
    { id: 'd'.repeat(32), is_active: true, is_owner: true, group_ids: [] },
  ];
  server.on('connection', socket => {
    connections++;
    socket.send(JSON.stringify({ type: 'auth_required' }));
    socket.on('message', raw => {
      const message = JSON.parse(raw); commands.push(message.type);
      if (message.type === 'auth') socket.send(JSON.stringify({ type: 'auth_ok' }));
      else if (message.type === 'config/auth/list') socket.send(JSON.stringify(healthy ? { id: message.id, type: 'result', success: true, result: users } : { id: message.id, type: 'result', success: false, error: { code: 'unauthorized' } }));
    });
  });
  try {
    const check = createAdminCheck({ url: `ws://127.0.0.1:${server.address().port}`, token: 'fake-test-only', timeoutMs: 1500 });
    assert.equal(await check('a'.repeat(32)), true);
    assert.equal(await check('a'.repeat(32)), true);
    assert.equal(connections, 1, 'positive result is cached');
    assert.equal(await check('b'.repeat(32)), false);
    assert.equal(await check('c'.repeat(32)), false);
    assert.equal(await check('d'.repeat(32)), true);
    assert.equal(await check('e'.repeat(32)), false);
    const before = connections;
    assert.equal(await check('not-an-id'), false);
    assert.equal(connections, before, 'invalid ids never reach HA');
    assert.ok(commands.every(type => ['auth', 'config/auth/list'].includes(type)));
    healthy = false;
    await assert.rejects(createAdminCheck({ url: `ws://127.0.0.1:${server.address().port}`, token: 't', timeoutMs: 1500 })('f'.repeat(32)));
    await assert.rejects(createAdminCheck({ url: 'ws://127.0.0.1:1', token: 't', timeoutMs: 500 })('f'.repeat(32)));
  } finally { for (const client of server.clients) client.terminate(); await new Promise(resolve => server.close(resolve)); }
});
