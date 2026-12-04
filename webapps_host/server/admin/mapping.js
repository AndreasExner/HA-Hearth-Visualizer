const $ = id => document.getElementById(id);
const messages = {
  401: 'Anmeldung in Home Assistant erforderlich.',
  403: 'Nur Home-Assistant-Administratoren dürfen die Verwaltung nutzen.',
  503: 'Die Administratorprüfung ist gerade nicht möglich. App-Protokoll prüfen.',
};
const ENTITY = /^(?:sensor|input_number|binary_sensor|climate)\.[a-z0-9_]+$/;
const unitLabel = unit => ({ UV: 'Index', COP: 'COP', Kurve: 'Kennzahl', bool: 'Ein/Aus' })[unit] ?? unit;
let data = null, currentId = null, draft = {}, settings = {}, dirty = false;

function say(text, error = false) {
  $('status').textContent = text;
  $('status').dataset.error = String(error);
}

async function call(path, method = 'GET', body) {
  const response = await fetch(new URL(`../../api/${path}`, location.href), {
    method, credentials: 'same-origin', cache: 'no-store',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error ?? messages[response.status] ?? 'Anfrage fehlgeschlagen.');
  return result;
}

const dataset = () => data.datasets.find(item => item.id === currentId);
function markDirty(value = true) {
  dirty = value;
  $('save').disabled = $('discard').disabled = !value;
}

function startDraft() {
  draft = {}; settings = {};
  for (const metric of dataset().metrics) draft[metric.key] = { entities: structuredClone(metric.entities), stale: metric.staleAfterSeconds === null ? '' : String(Math.round(metric.staleAfterSeconds / 6) / 10) };
  for (const setting of dataset().settings) settings[setting.key] = setting.value;
  markDirty(false);
}

function chip(metric, entity) {
  const item = document.createElement('div');
  item.className = 'chip';
  const text = document.createElement('div'); text.className = 'text';
  const code = document.createElement('code'); code.textContent = entity.entityId;
  const info = document.createElement('small');
  let warn = '';
  if (entity.found === false) warn = 'In Home Assistant nicht gefunden.';
  else if (entity.compatible === false) warn = `Passt nicht zu diesem Messwert (${unitLabel(metric.unit)}${entity.unit ? `, Einheit „${entity.unit}“` : ''}).`;
  info.textContent = warn || [entity.name, entity.found ? `${entity.state} ${entity.unit}`.trim() : ''].filter(Boolean).join(' · ');
  info.className = warn ? 'warn' : '';
  item.dataset.warn = String(!!warn);
  text.append(code, info);
  const remove = document.createElement('button');
  remove.type = 'button'; remove.className = 'quiet'; remove.textContent = 'Entfernen';
  remove.setAttribute('aria-label', `${entity.entityId} entfernen`);
  remove.addEventListener('click', () => {
    draft[metric.key].entities = draft[metric.key].entities.filter(other => other.entityId !== entity.entityId);
    markDirty(); renderMetrics();
  });
  item.append(text, remove);
  return item;
}

function add(metric, entity) {
  const list = draft[metric.key].entities;
  if (list.some(other => other.entityId === entity.entityId)) return say('Dieser Sensor ist bereits zugeordnet.', true);
  if (metric.maxEntities === 1) list.splice(0, list.length); // a single-sensor value is replaced
  else if (list.length >= metric.maxEntities) return say(`Höchstens ${metric.maxEntities} Sensoren je Messwert.`, true);
  list.push(entity);
  say('');
  markDirty(); renderMetrics();
}

function adder(metric) {
  const box = document.createElement('div'); box.className = 'adder';
  const input = document.createElement('input');
  input.type = 'text'; input.placeholder = 'Sensor suchen oder sensor.… eingeben'; input.autocomplete = 'off';
  input.setAttribute('aria-label', `Sensor für ${metric.label} hinzufügen`);
  const results = document.createElement('ul'); results.className = 'results'; results.hidden = true;
  let timer = 0, request = 0;
  const hide = () => { results.hidden = true; };
  async function search() {
    const mine = ++request;
    try {
      const found = await call(`mapping/${currentId}/entities?metric=${encodeURIComponent(metric.key)}&q=${encodeURIComponent(input.value.trim())}`);
      if (mine !== request) return;
      results.replaceChildren(...found.map(entity => {
        const li = document.createElement('li'); li.dataset.ok = String(entity.compatible);
        const button = document.createElement('button'); button.type = 'button'; button.disabled = !entity.compatible;
        const code = document.createElement('code'); code.textContent = entity.entityId;
        const small = document.createElement('small');
        small.textContent = `${entity.name} · ${entity.state} ${entity.unit}`.trim() + (entity.compatible ? '' : ` · passt nicht zu ${unitLabel(metric.unit)}`);
        button.append(code, small);
        button.addEventListener('click', () => add(metric, { ...entity, found: true }));
        li.append(button);
        return li;
      }));
      if (!found.length) { const li = document.createElement('li'); li.textContent = 'Keine passenden Sensoren.'; results.replaceChildren(li); }
      results.hidden = false;
    } catch { hide(); }
  }
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(search, 250); });
  input.addEventListener('focus', search);
  input.addEventListener('keydown', event => {
    if (event.key === 'Escape') hide();
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const id = input.value.trim();
    if (!ENTITY.test(id)) return say('Eine Sensor-ID hat die Form sensor.name, input_number.name, binary_sensor.name oder climate.name.', true);
    add(metric, { entityId: id, name: '', unit: '', state: '', found: null, compatible: null });
  });
  document.addEventListener('click', event => { if (!box.contains(event.target)) hide(); });
  box.append(input, results);
  return box;
}

function renderMetrics() {
  const target = $('metrics');
  let lastGroup = null;
  target.replaceChildren(...dataset().metrics.flatMap(metric => {
    const section = document.createElement('section');
    const heading = document.createElement('h2');
    heading.append(metric.label);
    const unit = document.createElement('span'); unit.className = 'unit'; unit.textContent = unitLabel(metric.unit); heading.append(unit);
    if (metric.required) { const required = document.createElement('span'); required.className = 'req'; required.textContent = 'Pflicht'; heading.append(required); }
    const chips = document.createElement('div'); chips.className = 'chips';
    const entities = draft[metric.key].entities;
    if (entities.length) chips.append(...entities.map(entity => chip(metric, entity)));
    else { const none = document.createElement('p'); none.className = 'none'; none.textContent = metric.required ? 'Pflichtwert: bitte einen Sensor zuordnen.' : 'Nicht zugeordnet – die Karte wird ausgeblendet.'; chips.append(none); }
    const stale = document.createElement('div'); stale.className = 'row';
    const label = document.createElement('label'); label.textContent = 'Als veraltet gelten nach (Minuten, leer = 5)'; label.style.margin = '0';
    const input = document.createElement('input'); input.type = 'number'; input.min = '0.5'; input.max = '10080'; input.step = 'any'; input.value = draft[metric.key].stale;
    input.id = `stale-${metric.key}`; label.htmlFor = input.id;
    input.addEventListener('input', () => { draft[metric.key].stale = input.value; markDirty(); });
    stale.append(label, input);
    section.append(heading, chips, adder(metric), stale);
    if (metric.group && metric.group !== lastGroup) {
      lastGroup = metric.group;
      const title = document.createElement('h3'); title.className = 'group'; title.textContent = metric.group;
      return [title, section];
    }
    return [section];
  }));
  const box = $('settings');
  box.replaceChildren(...dataset().settings.map(setting => {
    const section = document.createElement('section');
    const label = document.createElement('label'); label.textContent = setting.label; label.style.margin = '0 0 6px';
    const select = document.createElement('select'); select.id = `setting-${setting.key}`; label.htmlFor = select.id;
    select.replaceChildren(...Object.entries(setting.options).map(([value, text]) => new Option(text, value)));
    select.value = settings[setting.key];
    select.addEventListener('change', () => { settings[setting.key] = select.value; markDirty(); });
    section.append(label, select);
    return section;
  }));
}

function renderTabs() {
  $('tabs').replaceChildren(...data.datasets.map(item => {
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = item.title; button.setAttribute('aria-pressed', String(item.id === currentId));
    button.addEventListener('click', async () => {
      if (dirty && !confirm('Nicht gespeicherte Änderungen verwerfen?')) return;
      currentId = item.id; startDraft(); renderTabs(); renderMetrics(); await loadHistory();
    });
    return button;
  }));
}

async function loadHistory() {
  const entries = await call(`mapping/${currentId}/history`).catch(() => []);
  $('history').replaceChildren(...entries.map(entry => new Option(new Date(entry.savedAt).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'medium' }), entry.name)));
  $('restore').disabled = !entries.length;
  $('history-note').textContent = entries.length ? 'Die letzten zehn Stände vor einer Änderung bleiben erhalten.' : 'Noch keine früheren Stände.';
}

async function load(keep = true) {
  data = await call('mapping');
  if (!keep || !data.datasets.some(item => item.id === currentId)) currentId = data.datasets[0].id;
  $('ha-warning').hidden = data.haAvailable;
  startDraft(); renderTabs(); renderMetrics(); await loadHistory();
}

$('save').addEventListener('click', async () => {
  const metrics = {};
  for (const metric of dataset().metrics) {
    const { entities, stale } = draft[metric.key];
    if (metric.required && !entities.length) return say(`„${metric.label}“ ist ein Pflichtwert.`, true);
    const minutes = stale === '' ? null : Number(stale);
    if (minutes !== null && !(minutes >= 0.5 && minutes <= 10080)) return say(`Ungültige Aktualitätsgrenze bei „${metric.label}“.`, true);
    metrics[metric.key] = { entityIds: entities.map(entity => entity.entityId), staleAfterSeconds: minutes === null ? null : Math.round(minutes * 60) };
  }
  $('save').disabled = true;
  try {
    const result = await call(`mapping/${currentId}`, 'PUT', { metrics, settings });
    await load();
    say(result.changed ? 'Gespeichert. Die Displays übernehmen die Zuordnung sofort.' : 'Keine Änderung.');
  } catch (error) { say(error.message, true); markDirty(true); }
});

$('discard').addEventListener('click', () => { startDraft(); renderMetrics(); say('Änderungen verworfen.'); });

$('restore').addEventListener('click', async () => {
  if (!$('history').value || !confirm('Diesen früheren Stand wiederherstellen? Der aktuelle Stand bleibt im Verlauf erhalten.')) return;
  try { await call(`mapping/${currentId}/restore`, 'POST', { name: $('history').value }); await load(); say('Früheren Stand wiederhergestellt.'); } catch (error) { say(error.message, true); }
});

window.addEventListener('beforeunload', event => { if (dirty) event.preventDefault(); });
load(false).catch(error => say(error.message, true));
