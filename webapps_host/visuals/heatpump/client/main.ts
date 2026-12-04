import '../../../shared/client/base.css';
import './style.css';
import { hostUrls } from '../../../shared/client/host';
import { connectLive, loadApps } from '../../../shared/client/live';
import type { LiveState } from '../../../shared/client/live';
import { STATUS_LABELS, parseSnapshot } from '../../../shared/client/snapshot';
import type { Metric, Snapshot } from '../../../shared/client/snapshot';
import { chartHtml, createHistoryClient, drawChart } from '../../../shared/client/chart';
import type { AnchorKey, HeatpumpScene } from './scene';

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('Dashboard mount not found');
const { base: hostBase, visualId, api } = hostUrls();
const embedded = new URLSearchParams(location.search).get('view') === 'embedded' || window.self !== window.top;
document.documentElement.classList.toggle('embedded', embedded);

const METRICS = {
  power: { unit: 'W', note: 'Elektrische Leistung der Wärmepumpe, Summe der drei Phasen.' },
  efficiency: { unit: 'COP', note: 'Energieeffizienz im Heizbetrieb, wie von der Wärmepumpe gemeldet.' },
  heatingCurve: { unit: 'Kurve', note: 'Eingestellte Heizkurve des Heizkreises.' },
  outdoorTemperature: { unit: '°C', note: 'Außentemperatur am Fühler der Wärmepumpe.' },
  flowActual: { unit: '°C', note: 'Aktuelle Vorlauftemperatur des Heizkreises.' },
  flowTarget: { unit: '°C', note: 'Soll-Vorlauftemperatur, aus der Heizkurve berechnet.' },
  bufferTop: { unit: '°C', note: 'Temperatur im oberen Teil des Pufferspeichers.' },
  bufferBottom: { unit: '°C', note: 'Temperatur im unteren Teil des Pufferspeichers.' },
  hotWaterActual: { unit: '°C', note: 'Temperatur im Warmwasserspeicher.' },
  hotWaterTarget: { unit: '°C', note: 'Eingestellte Warmwasser-Solltemperatur.' },
  brineFlow: { unit: '°C', note: 'Soletemperatur von der Erdsonde zur Wärmepumpe.' },
  brineReturn: { unit: '°C', note: 'Soletemperatur von der Wärmepumpe zurück zur Erdsonde.' },
  electricHeating: { unit: 'kWh', note: 'Aufgenommene elektrische Energie fürs Heizen, Tageswert.' },
  electricHotWater: { unit: 'kWh', note: 'Aufgenommene elektrische Energie fürs Warmwasser, Tageswert.' },
  environmentHeating: { unit: 'kWh', note: 'Aus dem Erdreich gewonnene Energie fürs Heizen, Tageswert.' },
  environmentHotWater: { unit: 'kWh', note: 'Aus dem Erdreich gewonnene Energie fürs Warmwasser, Tageswert.' },
  heatHeating: { unit: 'kWh', note: 'Erzeugte Wärme fürs Heizen, Tageswert.' },
  heatHotWater: { unit: 'kWh', note: 'Erzeugte Wärme fürs Warmwasser, Tageswert.' },
} as const;
type Key = keyof typeof METRICS;
const keys = Object.keys(METRICS) as Key[];
// Counters and slow settings have no meaningful 24 h curve.
const HISTORY_KEYS = new Set<Key>(['power', 'outdoorTemperature', 'flowActual', 'flowTarget', 'bufferTop', 'bufferBottom', 'hotWaterActual', 'hotWaterTarget', 'brineFlow', 'brineReturn']);
// Above this electrical power the compressor counts as running; the unit reports no separate state.
const RUNNING_WATTS = 100;

interface TagDef { anchor: AnchorKey; title: string; place: 'above' | 'below'; rows: [Key, string][] }
const TAGS: TagDef[] = [
  { anchor: 'heatpump', title: 'Heizung', place: 'below', rows: [['flowActual', 'Vorlauf Ist'], ['flowTarget', 'Vorlauf Soll']] },
  { anchor: 'tank', title: 'Warmwasser', place: 'above', rows: [['hotWaterActual', 'Ist'], ['hotWaterTarget', 'Soll']] },
  { anchor: 'buffer', title: 'Puffer', place: 'below', rows: [['bufferTop', 'oben'], ['bufferBottom', 'unten']] },
  { anchor: 'brine', title: 'Sole', place: 'above', rows: [['brineFlow', 'Vorlauf'], ['brineReturn', 'Rücklauf']] },
];
interface PanelDef { cls: string; title: string; icon: string; rows: [Key, string][] }
const PANELS: PanelDef[] = [
  { cls: 'panel-left', title: 'Umgebung', icon: 'thermo', rows: [['outdoorTemperature', 'Außentemperatur'], ['heatingCurve', 'Heizkurve']] },
  { cls: 'panel-right', title: 'Betrieb', icon: 'flame', rows: [['power', 'Leistung'], ['efficiency', 'Effizienz']] },
];
const ENERGY_COLUMNS = ['Strom', 'Umweltenergie', 'Wärme'];
const ENERGY_ROWS: [string, Key[]][] = [
  ['Heizen', ['electricHeating', 'environmentHeating', 'heatHeating']],
  ['Warmwasser', ['electricHotWater', 'environmentHotWater', 'heatHotWater']],
];

const icons: Record<string, string> = {
  home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z"/><path d="M9 21v-8h6v8"/>',
  flame: '<path d="M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2 1-3.2 2-4.2.3 1.2.9 1.8 1.6 2C10.4 8.2 10.8 5.6 12 3Z"/>',
  thermo: '<path d="M14 14.8V4a2 2 0 0 0-4 0v10.8a4 4 0 1 0 4 0Z"/>',
  bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7Z"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V6a4 4 0 0 1 8 0v4m-4 5v2"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v.1"/>',
  layers: '<path d="m12 3 10 5-10 5L2 8Zm-10 9 10 5 10-5M2 16l10 5 10-5"/>',
};
const icon = (name: string): string => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] ?? icons.info}</svg>`;

const rowHtml = (key: Key, label: string): string => `<button type="button" class="row" data-metric="${key}"><span class="row-label">${label}</span><span class="reading" data-reading="${key}">—</span><span class="metric-quality" data-quality="${key}" hidden></span></button>`;
const tagHtml = (tag: TagDef): string => `<div class="tag ${tag.place}" data-group data-tag="${tag.anchor}" hidden><h3>${tag.title}</h3>${tag.rows.map(([key, label]) => `<button type="button" class="tag-row" data-metric="${key}"><span>${label}</span><span class="reading" data-reading="${key}">—</span><span class="metric-quality" data-quality="${key}" hidden></span></button>`).join('')}</div>`;
const panelHtml = (panel: PanelDef): string => `<article class="card scene-panel ${panel.cls}" data-group><header><span class="card-icon">${icon(panel.icon)}</span><h2>${panel.title}</h2></header>${panel.rows.map(([key, label]) => rowHtml(key, label)).join('')}${panel.cls === 'panel-right' ? '<p class="run-state" id="run-state" hidden></p>' : ''}</article>`;
const energyHtml = (): string => `<article class="card card-energy" data-group>
        <header><span class="card-icon">${icon('bolt')}</span><h2>Energie</h2><span class="card-hint">Verbrauch und Ertrag heute</span></header>
        <div class="energy-grid" role="group" aria-label="Energiezähler">
          <span></span>${ENERGY_COLUMNS.map((column) => `<span class="energy-column">${column}</span>`).join('')}
          ${ENERGY_ROWS.map(([name, rowKeys]) => `<span class="energy-row">${name}</span>${rowKeys.map((key) => `<button type="button" class="energy-cell" data-metric="${key}"><span class="reading" data-reading="${key}">—</span><span class="metric-quality" data-quality="${key}" hidden></span></button>`).join('')}`).join('')}
        </div>
      </article>`;

app.innerHTML = `
  <main class="dashboard" id="dashboard" aria-label="Erdwärmepumpe">
    <header class="page-header">
      <div class="brand-mark">${icon('flame')}</div>
      <div class="heading"><div class="eyebrow">ZUHAUSE <span>/</span> HEIZUNG</div><h1>Erdwärmepumpe</h1></div>
      <div class="header-meta">
        <div class="connection-row"><span class="mode-badge" id="mode-badge">Lädt</span><span class="connection-badge" id="connection-badge"><i></i><span>Verbindung wird hergestellt</span></span></div>
        <div class="header-subline"><span class="readonly">${icon('lock')}Nur Anzeige</span><time id="updated-at">Noch kein Snapshot</time></div>
      </div>
      <div class="app-switcher"><button class="icon-button" id="apps-button" type="button" aria-label="Lokale Apps anzeigen" aria-expanded="false" aria-controls="apps-menu">${icon('layers')}</button><div class="apps-menu" id="apps-menu" hidden><p>Lokale Apps</p><div id="apps-list">Wird geladen.</div></div></div>
    </header>
    <section class="cards" id="cards" aria-label="Messwerte">
      <section class="card scene-card" id="scene-card" aria-label="Heizraum mit Wärmepumpe, Pufferspeicher, Warmwasserspeicher und Erdsonde">
        <div class="scene-stage" id="scene-stage"></div>
        <div class="tags" id="tags">${TAGS.map(tagHtml).join('')}</div>
        ${PANELS.map(panelHtml).join('')}
        <span class="scene-hint">Punkte zeigen den Umlauf, solange die Wärmepumpe läuft</span>
        <button type="button" class="motion-button" id="motion-button" aria-pressed="true">Animation an</button>
      </section>
      ${energyHtml()}
      <p class="empty-note" id="empty-note" hidden>Dem Wärmepumpen-Datendienst sind keine Sensoren zugeordnet.</p>
    </section>
    <footer class="page-footer"><p id="data-note">Warte auf den ersten authentifizierten Snapshot. Fehlende Messwerte werden nicht durch Null ersetzt.</p></footer>
    <p class="sr-only" role="status" aria-live="polite" id="announcement"></p>
  </main>

  <dialog class="detail-dialog" id="detail-dialog" aria-labelledby="detail-title">
    <div class="detail-head"><div><span class="eyebrow">MESSWERT / QUELLEN</span><h2 id="detail-title">Messwert</h2></div><button type="button" class="icon-button" id="close-detail" aria-label="Messwertdetails schließen">${icon('close')}</button></div>
    <div class="detail-reading" id="detail-reading"></div><div class="detail-badges" id="detail-badges"></div>
    ${chartHtml('id="detail-chart"')}
    <p class="detail-server-note" id="detail-server-note"></p>
    <dl class="detail-summary"><div><dt>Normalisierter Messwert / Einheit</dt><dd id="detail-raw"></dd></div><div><dt>Snapshot erzeugt</dt><dd id="detail-time"></dd></div><div><dt>Verbindung / Modus</dt><dd id="detail-connection"></dd></div></dl>
    <h3 class="sources-title">Messquellen</h3><div class="detail-sources" id="detail-sources"></div>
    <section class="detail-notes"><h3>Hinweise zur Datenqualität</h3><ul id="detail-notes"></ul></section>
  </dialog>

  <dialog class="login-dialog" id="login-dialog" aria-labelledby="login-title" aria-describedby="login-description">
    <div class="login-symbol">${icon('home')}</div><span class="eyebrow">LOKAL. PRIVAT. ZUHAUSE.</span><h2 id="login-title">Kein Zugang für dieses Gerät</h2>
    <p id="login-description">Dieses Gerät braucht seinen eigenen Zugangs-Link. Ein Home-Assistant-Administrator erstellt ihn in der App <strong>Hearth Visualizer</strong> unter „Zugänge“.</p>
    <p class="lan-warning" id="lan-warning" hidden>${icon('info')}Der Link ist ein Geheimnis. Nur im vertrauenswürdigen LAN verwenden; HTTPS empfohlen.</p>
    <p class="login-error" id="login-error" role="alert"></p><button type="button" class="retry-button" id="retry-session">Zugang erneut prüfen</button>
  </dialog>`;

function element<T extends HTMLElement = HTMLElement>(id: string): T {
  const result = document.getElementById(id);
  if (!result) throw new Error(`Missing dashboard element: ${id}`);
  return result as T;
}

const dashboard = element('dashboard');
const detailDialog = element<HTMLDialogElement>('detail-dialog');
const loginDialog = element<HTMLDialogElement>('login-dialog');
const lifetime = new AbortController();
const timeFormatter = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const dateFormatter = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'medium' });
const FRACTION: Record<string, [number, number]> = { '°C': [1, 1], W: [0, 0], kW: [0, 2], kWh: [0, 0], COP: [1, 1], Kurve: [1, 2] };
const formatters = new Map<string, Intl.NumberFormat>();

let live: LiveState<Snapshot> = { snapshot: null, session: null, online: false, connecting: true, timedOut: false, invalid: false, needsAccess: false, accessMessage: '' };
let selected: Key | null = null;
let appsLoadedFor: unknown = null;
let scene: HeatpumpScene | null = null;
let projected: Record<AnchorKey, { x: number; y: number }> | null = null;
let destroyed = false;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let motionEnabled = !reducedMotion.matches;
const history = createHistoryClient(api, visualId);

function number(value: number, unit: string): string {
  const [min, max] = FRACTION[unit] ?? [0, 2];
  const id = `${min}-${max}`;
  let formatter = formatters.get(id);
  if (!formatter) { formatter = new Intl.NumberFormat('de-DE', { minimumFractionDigits: min, maximumFractionDigits: max }); formatters.set(id, formatter); }
  return formatter.format(value);
}

const isMapped = (key: string): boolean => !live.snapshot || key in live.snapshot.metrics;

function metricOf(key: Key): Metric {
  const metric = live.snapshot?.metrics[key];
  const expected = METRICS[key].unit;
  if (!metric) return { key, label: key, value: null, unit: expected, status: 'missing', sources: [] };
  if (metric.value !== null && (metric.unit !== expected || ((key === 'power' || expected === 'kWh') && metric.value < 0))) return { ...metric, status: 'invalid' };
  if (metric.status === 'ok' && !live.online) return { ...metric, status: 'stale' };
  return metric;
}

const shown = (metric: Metric): boolean => metric.value !== null && (metric.status === 'ok' || metric.status === 'stale');

function readingText(metric: Metric): { text: string; unit: string } {
  if (!shown(metric) || metric.value === null) return { text: '—', unit: '' };
  if (metric.unit === 'W' && Math.abs(metric.value) >= 1000) return { text: number(metric.value / 1000, 'kW'), unit: 'kW' };
  const unit = metric.unit === 'COP' || metric.unit === 'Kurve' ? '' : metric.unit;
  return { text: number(metric.value, metric.unit), unit };
}

function writeReading(target: HTMLElement, metric: Metric): void {
  const { text, unit } = readingText(metric);
  const children: (string | Node)[] = [text];
  if (unit) { const small = document.createElement('small'); small.textContent = ` ${unit}`; children.push(small); }
  target.replaceChildren(...children);
  target.dataset.status = metric.status;
}

function chartText(key: Key, value: number): string {
  const unit = METRICS[key].unit;
  return unit === 'W' && Math.abs(value) >= 1000 ? `${number(value / 1000, 'kW')} kW` : `${number(value, unit)} ${unit}`;
}

function paintConnection(): void {
  const mode = live.snapshot?.mode ?? (live.session?.demo ? 'demo' : null);
  const modeBadge = element('mode-badge');
  modeBadge.textContent = mode === 'demo' ? 'DEMO' : mode === 'live' ? 'LIVE' : 'LÄDT';
  modeBadge.dataset.mode = mode ?? 'loading';
  const badge = element('connection-badge');
  badge.dataset.state = live.online ? 'online' : live.connecting && !live.timedOut && !live.invalid ? 'connecting' : 'offline';
  const description = live.online ? 'Verbunden' : live.invalid ? 'Datenformat ungültig'
    : live.snapshot?.connection === 'authentication_failed' ? 'Datenzugriff verweigert'
    : live.timedOut ? 'Snapshot veraltet' : live.connecting ? 'Verbinde …' : 'Offline';
  badge.querySelector('span')!.textContent = description;
  const update = element<HTMLTimeElement>('updated-at');
  if (live.snapshot) {
    update.dateTime = live.snapshot.generatedAt;
    update.textContent = `Stand ${timeFormatter.format(new Date(live.snapshot.generatedAt))}${live.online ? '' : ' · veraltet'}`;
  } else { update.removeAttribute('datetime'); update.textContent = 'Noch kein Snapshot'; }
  const announcement = `${mode === 'demo' ? 'Demodaten. ' : ''}${description}.`;
  if (element('announcement').textContent !== announcement) element('announcement').textContent = announcement;
}

// A metric absent from the snapshot has no mapping: its row disappears, and a tag or card with no rows left disappears too.
function paintCards(): void {
  const snapshot = live.snapshot;
  for (const group of document.querySelectorAll<HTMLElement>('[data-group]')) {
    const rows = Array.from(group.querySelectorAll<HTMLElement>('[data-metric]'));
    for (const row of rows) row.hidden = !isMapped(row.dataset.metric ?? '');
    group.hidden = rows.every((row) => row.hidden);
  }
  for (const key of keys) {
    const metric = metricOf(key);
    for (const target of document.querySelectorAll<HTMLElement>(`[data-reading="${key}"]`)) writeReading(target, metric);
    for (const quality of document.querySelectorAll<HTMLElement>(`[data-quality="${key}"]`)) {
      quality.hidden = !snapshot || metric.status === 'ok';
      quality.textContent = STATUS_LABELS[metric.status];
      quality.dataset.status = metric.status;
    }
  }
  element('empty-note').hidden = !snapshot || Object.keys(snapshot.metrics).length > 0;
  paintRunState();
  positionTags();
}

function isRunning(): boolean {
  const power = metricOf('power');
  return live.online && power.status === 'ok' && power.value !== null && power.value >= RUNNING_WATTS;
}

// Standby shows no circulation, so say why nothing moves.
function paintRunState(): void {
  const state = element('run-state');
  const power = metricOf('power');
  state.hidden = !isMapped('power') || !shown(power);
  const running = isRunning();
  state.textContent = running ? 'Läuft' : 'Standby';
  state.dataset.running = String(running);
}

function positionTags(): void {
  if (!projected) return;
  const card = element('scene-card');
  const width = card.clientWidth;
  for (const tag of document.querySelectorAll<HTMLElement>('[data-tag]')) {
    const point = projected[tag.dataset.tag as AnchorKey];
    const half = tag.offsetWidth / 2;
    tag.style.left = `${Math.min(Math.max(point.x, half + 6), Math.max(half + 6, width - half - 6))}px`;
    tag.style.top = `${point.y}px`;
  }
}

const valueOf = (key: Key): number | null => { const metric = metricOf(key); return shown(metric) ? metric.value : null; };

function paintScene(): void {
  if (!scene) return;
  scene.setTemperatures({
    bufferTop: valueOf('bufferTop'), bufferBottom: valueOf('bufferBottom'), hotWater: valueOf('hotWaterActual'), flow: valueOf('flowActual'),
    heatingReturn: valueOf('bufferBottom'), brineFlow: valueOf('brineFlow'), brineReturn: valueOf('brineReturn'),
  });
  scene.setRunning(isRunning());
}

function paintNote(): void {
  const snapshot = live.snapshot;
  const stale = snapshot ? keys.filter((key) => key in snapshot.metrics && metricOf(key).status !== 'ok').length : 0;
  const note = element('data-note');
  if (live.invalid) note.textContent = 'Snapshot nicht lesbar. Letzte Werte sind veraltet; es werden keine Ersatzwerte erzeugt.';
  else if (!snapshot) note.textContent = 'Warte auf den ersten authentifizierten Snapshot. Fehlende Messwerte werden nicht durch Null ersetzt.';
  else if (snapshot.connection === 'authentication_failed') note.textContent = 'Der Host meldet einen Authentifizierungsfehler der Datenquelle. Host-Konfiguration prüfen.';
  else if (!live.online) note.textContent = 'Keine aktuellen Daten. Vorhandene Werte zeigen den letzten Snapshot.';
  else note.textContent = `${snapshot.mode === 'demo' ? 'Demonstration · keine realen Messwerte. ' : ''}${stale ? `${stale} Messwerte nicht aktuell. ` : ''}${snapshot.notes[0] ?? ''} „Läuft“ gilt ab ${RUNNING_WATTS} W Leistungsaufnahme.`;
}

function paintAccess(): void {
  if (live.needsAccess) {
    detailDialog.close();
    element('login-error').textContent = live.accessMessage;
    element('lan-warning').hidden = location.protocol !== 'http:';
    element('apps-menu').hidden = true;
    appsLoadedFor = null;
    if (!loginDialog.open) loginDialog.showModal();
    dashboard.inert = true;
  } else {
    dashboard.inert = false;
    if (loginDialog.open) loginDialog.close();
  }
}

function paintSources(metric: Metric): void {
  const sources = element('detail-sources');
  sources.replaceChildren();
  if (!metric.sources.length) {
    const empty = document.createElement('p'); empty.className = 'source-row'; empty.textContent = 'Keine Messquelle im Snapshot angegeben. Ein fehlender Wert bedeutet nicht 0.';
    sources.append(empty);
  }
  for (const source of metric.sources) {
    const item = document.createElement('article'); item.className = 'source-row';
    const name = document.createElement('h4'); name.textContent = source.label;
    const entity = document.createElement('code'); entity.textContent = source.entityId;
    const details = document.createElement('p');
    const status = Object.prototype.hasOwnProperty.call(STATUS_LABELS, source.status) ? STATUS_LABELS[source.status as keyof typeof STATUS_LABELS] : source.status;
    details.textContent = `${source.value === null ? '—' : String(source.value).replace('.', ',')} ${source.unit} · ${status}${live.online ? '' : ' · Snapshot veraltet'}`;
    item.append(name, entity, details);
    for (const [label, timestamp] of [['In HA gemeldet', source.reportedAt], ['HA-Zustand geprüft', source.verifiedAt], ['Wert/Attribute geändert', source.updatedAt]] as const) {
      if (!timestamp) continue;
      const time = document.createElement('p'); time.className = 'source-timestamp'; time.textContent = `${label}: ${dateFormatter.format(new Date(timestamp))}`;
      item.append(time);
    }
    sources.append(item);
  }
}

function paintDetailChart(key: Key): void {
  const target = element('detail-chart');
  if (!HISTORY_KEYS.has(key) || !isMapped(key) || live.needsAccess) { target.hidden = true; return; }
  const options = { format: (value: number) => chartText(key, value), unit: METRICS[key].unit };
  const cached = history.peek(key);
  if (cached !== undefined) { drawChart(target, cached, options); return; }
  target.hidden = true;
  void history.get(key).then((points) => { if (selected === key && detailDialog.open && !destroyed) drawChart(target, points, options); });
}

function renderDetail(key: Key): void {
  const metric = metricOf(key);
  const raw = live.snapshot?.metrics[key];
  element('detail-title').textContent = raw?.label ?? key;
  writeReading(element('detail-reading'), metric);
  const badges = [document.createElement('span')];
  badges[0].className = `detail-badge ${metric.status}`; badges[0].textContent = live.snapshot ? STATUS_LABELS[metric.status] : 'Warte auf Daten';
  if (live.snapshot?.mode === 'demo') { const demo = document.createElement('span'); demo.className = 'detail-badge estimated'; demo.textContent = 'Demodaten'; badges.push(demo); }
  element('detail-badges').replaceChildren(...badges);
  element('detail-server-note').textContent = [METRICS[key].note, raw?.detail].filter(Boolean).join(' ');
  element('detail-raw').textContent = `${raw?.value == null ? 'Kein numerischer Wert' : String(raw.value).replace('.', ',')} ${raw?.unit ?? ''}`;
  element('detail-time').textContent = live.snapshot ? dateFormatter.format(new Date(live.snapshot.generatedAt)) : 'Noch kein Snapshot';
  element('detail-connection').textContent = `${live.online ? 'Verbunden' : 'Nicht aktuell'} / ${live.snapshot?.mode === 'demo' ? 'Demo' : live.snapshot?.mode === 'live' ? 'Live' : 'Noch unbekannt'}`;
  paintSources(raw ?? metric);
  const notes = element('detail-notes');
  const texts = [...(live.snapshot?.notes ?? [])];
  if (!live.online) texts.unshift('Dieser Snapshot ist nicht aktuell.');
  if (live.snapshot?.mode === 'demo') texts.unshift('Dies sind ausdrücklich Demodaten, nicht der aktuelle Zustand am Haus.');
  notes.replaceChildren(...texts.map((text) => { const item = document.createElement('li'); item.textContent = text; return item; }));
  paintDetailChart(key);
}

async function paintApps(): Promise<void> {
  const session = live.session;
  if (!session || appsLoadedFor === session) return;
  appsLoadedFor = session;
  const list = element('apps-list');
  try {
    const { apps, manage } = await loadApps(api, hostBase, visualId, session);
    const links = apps.map((entry) => {
      const link = document.createElement('a'); link.href = entry.href; link.textContent = entry.name;
      const version = document.createElement('small'); version.textContent = entry.version; link.append(version);
      if (entry.current) { link.setAttribute('aria-current', 'page'); link.className = 'current-app'; }
      return link;
    });
    if (manage) { const link = document.createElement('a'); link.href = manage; link.textContent = 'Zugänge & Zuordnung'; links.push(link); }
    if (links.length) list.replaceChildren(...links); else list.textContent = 'Keine weiteren Apps verfügbar.';
  } catch { list.textContent = 'App-Liste derzeit nicht verfügbar.'; }
}

function paintMotion(): void {
  const effective = motionEnabled && !reducedMotion.matches;
  scene?.setMotion(effective);
  const button = element<HTMLButtonElement>('motion-button');
  button.setAttribute('aria-pressed', String(effective));
  button.textContent = reducedMotion.matches ? 'Bewegung reduziert' : effective ? 'Animation an' : 'Animation aus';
  button.disabled = reducedMotion.matches;
}

async function initializeScene(): Promise<void> {
  try {
    const module = await import('./scene');
    if (destroyed) return;
    scene = new module.HeatpumpScene(element('scene-stage'), {
      onState: (state) => { element('scene-card').hidden = state === 'unsupported'; },
      onProject: (anchors) => { projected = { ...anchors }; positionTags(); },
    });
    paintMotion();
    paintScene();
  } catch { if (!destroyed) element('scene-card').hidden = true; }
}

function render(): void {
  paintConnection();
  paintCards();
  paintNote();
  paintAccess();
  paintScene();
  if (live.needsAccess) history.clear();
  if (selected && detailDialog.open) renderDetail(selected);
  void paintApps();
}

const connection = connectLive<Snapshot>({
  api, visualId, parse: (input) => parseSnapshot(input, 'heatpump'),
  onChange: (state) => { live = state; render(); },
});

document.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target : null;
  const key = target?.closest<HTMLElement>('[data-metric]')?.dataset.metric as Key | undefined;
  if (key && keys.includes(key) && !loginDialog.open) { selected = key; renderDetail(key); if (!detailDialog.open) detailDialog.showModal(); }
  if (!target?.closest('.app-switcher')) { element('apps-menu').hidden = true; element('apps-button').setAttribute('aria-expanded', 'false'); }
}, { signal: lifetime.signal });
element('close-detail').addEventListener('click', () => detailDialog.close(), { signal: lifetime.signal });
detailDialog.addEventListener('close', () => { selected = null; }, { signal: lifetime.signal });
detailDialog.addEventListener('click', (event) => {
  if (event.target !== detailDialog) return;
  const box = detailDialog.getBoundingClientRect();
  if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) detailDialog.close();
}, { signal: lifetime.signal });
loginDialog.addEventListener('cancel', (event) => event.preventDefault(), { signal: lifetime.signal });
element('retry-session').addEventListener('click', () => connection.retry(), { signal: lifetime.signal });
element('apps-button').addEventListener('click', () => {
  const menu = element('apps-menu');
  menu.hidden = !menu.hidden;
  element('apps-button').setAttribute('aria-expanded', String(!menu.hidden));
  if (!menu.hidden) menu.querySelector<HTMLAnchorElement>('a')?.focus();
}, { signal: lifetime.signal });
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !element('apps-menu').hidden) { element('apps-menu').hidden = true; element('apps-button').setAttribute('aria-expanded', 'false'); element('apps-button').focus(); }
}, { signal: lifetime.signal });
element('motion-button').addEventListener('click', () => { motionEnabled = !motionEnabled; paintMotion(); }, { signal: lifetime.signal });
reducedMotion.addEventListener('change', paintMotion);
// Curves are fetched when a detail dialog opens; the cache is dropped regularly so a reopened dialog shows fresh data.
const historyTimer = window.setInterval(() => history.clear(), 300_000);
window.addEventListener('pagehide', () => {
  destroyed = true;
  lifetime.abort();
  window.clearInterval(historyTimer);
  reducedMotion.removeEventListener('change', paintMotion);
  scene?.dispose();
  scene = null;
}, { once: true });

paintMotion();
render();
void initializeScene();
