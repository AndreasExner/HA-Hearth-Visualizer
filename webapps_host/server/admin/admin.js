const $ = id => document.getElementById(id);
const messages = {
  401: 'Anmeldung in Home Assistant erforderlich.',
  403: 'Nur Home-Assistant-Administratoren dürfen Zugänge verwalten.',
  503: 'Die Administratorprüfung ist gerade nicht möglich. App-Protokoll prüfen.',
};
let visuals = [];

function say(text, error = false) {
  $('status').textContent = text;
  $('status').dataset.error = String(error);
}

async function call(path, method = 'GET', body) {
  const response = await fetch(new URL(`../api/${path}`, location.href), {
    method, credentials: 'same-origin', cache: 'no-store',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? messages[response.status] ?? 'Anfrage fehlgeschlagen.');
  return data;
}

const when = value => value ? new Date(value).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }) : '—';

function render(tokens) {
  const body = $('tokens');
  body.replaceChildren();
  if (!tokens.length) {
    const row = body.insertRow(); const cell = row.insertCell();
    cell.colSpan = 5; cell.textContent = 'Noch keine Zugänge.';
    return;
  }
  for (const token of tokens) {
    const row = body.insertRow();
    row.insertCell().textContent = token.name;
    row.insertCell().textContent = token.visuals.length
      ? token.visuals.map(id => visuals.find(item => item.id === id)?.name ?? id).join(', ') : 'Alle';
    row.insertCell().textContent = when(token.createdAt);
    row.insertCell().textContent = when(token.lastUsedAt);
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'quiet'; button.textContent = 'Widerrufen';
    button.setAttribute('aria-label', `Zugang ${token.name} widerrufen`);
    button.addEventListener('click', async () => {
      if (!confirm(`Zugang „${token.name}“ widerrufen? Das Gerät verliert sofort den Zugriff.`)) return;
      try { await call(`access/${encodeURIComponent(token.id)}`, 'DELETE'); say('Zugang widerrufen.'); await load(); } catch (error) { say(error.message, true); }
    });
    row.insertCell().append(button);
  }
}

async function load() {
  const data = await call('access');
  visuals = data.visuals;
  const select = $('visual');
  const current = select.value;
  select.replaceChildren(...visuals.map(item => new Option(item.name, item.id)));
  if (visuals.some(item => item.id === current)) select.value = current;
  render(data.tokens);
}

$('base').value = `${location.protocol}//${location.hostname}:8100`;

$('create').addEventListener('submit', async event => {
  event.preventDefault();
  let base;
  try {
    base = new URL($('base').value.trim());
    if (base.protocol !== 'http:' && base.protocol !== 'https:') throw new Error();
  } catch { say('Die Adresse des LAN-Ports ist ungültig.', true); return; }
  const visual = $('visual').value;
  try {
    const created = await call('access', 'POST', { name: $('name').value, visuals: $('scope').checked ? [visual] : [] });
    const link = new URL(`apps/${encodeURIComponent(visual)}/`, base);
    link.searchParams.set('access', created.token);
    $('link').value = link.href;
    $('result-name').textContent = created.name;
    $('result').hidden = false;
    $('create').reset();
    $('base').value = `${base.origin}`;
    say('Zugang erstellt.');
    await load();
  } catch (error) { say(error.message, true); }
});

$('copy').addEventListener('click', async () => {
  const input = $('link');
  try { await navigator.clipboard.writeText(input.value); } catch { input.select(); document.execCommand('copy'); }
  say('Link kopiert.');
});

load().catch(error => say(error.message, true));
