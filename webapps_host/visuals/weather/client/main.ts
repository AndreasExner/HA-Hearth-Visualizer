import '../../../shared/client/base.css';
import './style.css';
import { hostUrls } from '../../../shared/client/host';
import { connectLive, loadApps } from '../../../shared/client/live';
import type { LiveState } from '../../../shared/client/live';
import { STATUS_LABELS, parseSnapshot } from '../../../shared/client/snapshot';
import type { Metric, Snapshot } from '../../../shared/client/snapshot';
import type { WeatherScene } from './scene';

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('Dashboard mount not found');
const { base: hostBase, visualId, api } = hostUrls();
const embedded = new URLSearchParams(location.search).get('view') === 'embedded' || window.self !== window.top;
document.documentElement.classList.toggle('embedded', embedded);

const METRICS = {
  temperature: { unit: '°C', note: 'Außentemperatur der Wetterstation.' },
  feelsLike: { unit: '°C', note: 'Von der Wetterstation berechnete gefühlte Temperatur.' },
  dewPoint: { unit: '°C', note: 'Von der Wetterstation berechneter Taupunkt.' },
  humidity: { unit: '%', note: 'Relative Luftfeuchte draußen.' },
  pressure: { unit: 'hPa', note: 'Auf Meereshöhe bezogener Luftdruck.' },
  windSpeed: { unit: 'km/h', note: 'Aktuelle Windgeschwindigkeit.' },
  windGust: { unit: 'km/h', note: 'Stärkste Windböe.' },
  windDirection: { unit: '°', note: 'Richtung, aus der der Wind weht (0° = Nord, 90° = Ost). Gleitender 10-Minuten-Mittelwert.' },
  rainRate: { unit: 'mm/h', note: 'Aktuelle Regenrate.' },
  rainDaily: { unit: 'mm', note: 'Niederschlagssumme seit Mitternacht.' },
  solarRadiation: { unit: 'W/m²', note: 'Globale Sonneneinstrahlung.' },
  solarLux: { unit: 'lx', note: 'Beleuchtungsstärke (Helligkeit).' },
  uvIndex: { unit: 'UV', note: 'UV-Index der Wetterstation.' },
  terraceTemperature: { unit: '°C', note: 'Temperatur am Zusatzsensor auf der Terrasse.' },
  terraceHumidity: { unit: '%', note: 'Luftfeuchte am Zusatzsensor auf der Terrasse.' },
} as const;
type Key = keyof typeof METRICS;
const keys = Object.keys(METRICS) as Key[];
const nonNegative = new Set<string>(['humidity', 'terraceHumidity', 'windSpeed', 'windGust', 'rainRate', 'rainDaily']);

type ChartKey = 'temperature';
const CHARTS: ChartKey[] = ['temperature'];
interface CardDef { cls: string; title: string; icon: string; rows: [Key, string][]; chart?: ChartKey; rose?: boolean; panel?: 'left' | 'right' }
// Panels sit inside the 3D card, left and right of the scene; the others form the grid below it.
const CARDS: CardDef[] = [
  { cls: 'scene-panel panel-left', title: 'Windrichtung', icon: 'compass', rows: [['windDirection', 'Wind aus']], rose: true, panel: 'left' },
  { cls: 'scene-panel panel-right', title: 'Wind', icon: 'wind', rows: [['windSpeed', 'Geschwindigkeit'], ['windGust', 'Böen']], panel: 'right' },
  { cls: 'card-temp', title: 'Temperatur', icon: 'thermo', rows: [['temperature', 'Außentemperatur'], ['feelsLike', 'Gefühlt'], ['dewPoint', 'Taupunkt']], chart: 'temperature' },
  { cls: 'card-air', title: 'Luft', icon: 'gauge', rows: [['pressure', 'Luftdruck'], ['humidity', 'Luftfeuchte']] },
  { cls: 'card-rain', title: 'Regen', icon: 'rain', rows: [['rainDaily', 'Heute'], ['rainRate', 'Aktuell']] },
  { cls: 'card-sun', title: 'Sonne', icon: 'sun', rows: [['solarRadiation', 'Einstrahlung'], ['uvIndex', 'UV-Index'], ['solarLux', 'Helligkeit']] },
  { cls: 'card-terrace', title: 'Terrasse', icon: 'home', rows: [['terraceTemperature', 'Temperatur'], ['terraceHumidity', 'Luftfeuchte']] },
];

const icons: Record<string, string> = {
  home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z"/><path d="M9 21v-8h6v8"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  thermo: '<path d="M14 14.8V4a2 2 0 0 0-4 0v10.8a4 4 0 1 0 4 0Z"/>',
  wind: '<path d="M3 8h11a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h8a2.5 2.5 0 1 1-2.5 2.5"/>',
  rain: '<path d="M7 15a5 5 0 1 1 1.5-9.8A6 6 0 0 1 20 9a3.5 3.5 0 0 1-1 6.9"/><path d="M8 18v3m4-4v4m4-3v2"/>',
  gauge: '<path d="M4 17a9 9 0 1 1 16 0"/><path d="m12 14 4-5"/><circle cx="12" cy="14" r="1.2"/>',
  cloud: '<path d="M7 18a4 4 0 0 1-.6-7.9 5.5 5.5 0 0 1 10.6 1.4A3.3 3.3 0 0 1 17 18Z"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5Z"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V6a4 4 0 0 1 8 0v4m-4 5v2"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v.1"/>',
  layers: '<path d="m12 3 10 5-10 5L2 8Zm-10 9 10 5 10-5M2 16l10 5 10-5"/>',
};
const icon = (name: string): string => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] ?? icons.info}</svg>`;

// Wind direction is where the wind comes from: the marker sits on the ring at that bearing and points inward.
function roseSvg(): string {
  const at = (radius: number, degrees: number): [string, string] => [(50 + radius * Math.sin(degrees * Math.PI / 180)).toFixed(1), (50 - radius * Math.cos(degrees * Math.PI / 180)).toFixed(1)];
  const ticks = Array.from({ length: 16 }, (_, index) => { const [x1, y1] = at(46, index * 22.5); const [x2, y2] = at(index % 4 === 0 ? 38 : 42, index * 22.5); return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`; }).join('');
  const labels = ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'].map((text, index) => { const [x, y] = at(29, index * 45); return `<text x="${x}" y="${y}"${index === 0 ? ' class="north"' : ''}>${text}</text>`; }).join('');
  return `<svg class="rose" viewBox="0 0 100 100" aria-hidden="true" data-compass><circle cx="50" cy="50" r="47"/>${ticks}${labels}<path class="star" d="M50 36 53 47 64 50 53 53 50 64 47 53 36 50 47 47Z"/><g class="needle" data-needle><path d="M43 2 57 2 50 16Z"/></g></svg>`;
}
const chart = (key: ChartKey): string => `<div class="chart chart-${key}" data-chart="${key}" role="img" hidden><svg viewBox="0 0 200 60" preserveAspectRatio="none" aria-hidden="true"><path class="area" d=""/><path class="line" d=""/></svg><div class="chart-axis"><span>vor 24 h</span><span class="chart-range"></span><span>jetzt</span></div></div>`;

const cardHtml = (card: CardDef): string => `<article class="card ${card.cls}" data-card>
        <header><span class="card-icon">${icon(card.icon)}</span><h2>${card.title}</h2></header>
        ${card.rows.map(([key, label]) => `<button type="button" class="row" data-metric="${key}">${card.rose ? roseSvg() : ''}<span class="row-label">${label}</span><span class="reading" data-reading="${key}">—</span><span class="metric-quality" data-quality="${key}" hidden></span></button>`).join('')}
        ${card.chart ? chart(card.chart) : ''}
      </article>`;

app.innerHTML = `
  <main class="dashboard" id="dashboard" aria-label="Wetter am Haus">
    <header class="page-header">
      <div class="brand-mark">${icon('cloud')}</div>
      <div class="heading"><div class="eyebrow">ZUHAUSE <span>/</span> WETTER</div><h1>Wetter am Haus</h1></div>
      <div class="header-meta">
        <div class="connection-row"><span class="mode-badge" id="mode-badge">Lädt</span><span class="connection-badge" id="connection-badge"><i></i><span>Verbindung wird hergestellt</span></span></div>
        <div class="header-subline"><span class="readonly">${icon('lock')}Nur Anzeige</span><time id="updated-at">Noch kein Snapshot</time></div>
      </div>
      <div class="app-switcher"><button class="icon-button" id="apps-button" type="button" aria-label="Lokale Apps anzeigen" aria-expanded="false" aria-controls="apps-menu">${icon('layers')}</button><div class="apps-menu" id="apps-menu" hidden><p>Lokale Apps</p><div id="apps-list">Wird geladen.</div></div></div>
    </header>
    <section class="cards" id="cards" aria-label="Messwerte">
      <section class="card scene-card" id="scene-card" aria-label="Carport mit Wetterstation und Windsack, Windrichtung und Windstärke">
        <div class="scene-stage" id="scene-stage"></div>
        ${CARDS.filter((card) => card.panel === 'left').map(cardHtml).join('')}
        ${CARDS.filter((card) => card.panel === 'right').map(cardHtml).join('')}
        <span class="scene-hint">Der Windsack zeigt die Windstärke</span>
        <button type="button" class="motion-button" id="motion-button" aria-pressed="true">Animation an</button>
      </section>
      ${CARDS.filter((card) => !card.panel).map(cardHtml).join('')}
      <p class="empty-note" id="empty-note" hidden>Dem Wetter-Datendienst sind keine Sensoren zugeordnet.</p>
    </section>
    <footer class="page-footer"><p id="data-note">Warte auf den ersten authentifizierten Snapshot. Fehlende Messwerte werden nicht durch Null ersetzt.</p></footer>
    <p class="sr-only" role="status" aria-live="polite" id="announcement"></p>
  </main>

  <dialog class="detail-dialog" id="detail-dialog" aria-labelledby="detail-title">
    <div class="detail-head"><div><span class="eyebrow">MESSWERT / QUELLEN</span><h2 id="detail-title">Messwert</h2></div><button type="button" class="icon-button" id="close-detail" aria-label="Messwertdetails schließen">${icon('close')}</button></div>
    <div class="detail-reading" id="detail-reading"></div><div class="detail-badges" id="detail-badges"></div>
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
const FRACTION: Record<string, [number, number]> = { '°C': [1, 1], '%': [0, 0], hPa: [1, 1], 'km/h': [0, 1], '°': [0, 0], 'mm/h': [0, 2], mm: [0, 2], 'W/m²': [0, 0], lx: [0, 0], klx: [0, 1], UV: [0, 1] };
const formatters = new Map<string, Intl.NumberFormat>();
const CARDINALS = ['N', 'NNO', 'NO', 'ONO', 'O', 'OSO', 'SO', 'SSO', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

let live: LiveState<Snapshot> = { snapshot: null, session: null, online: false, connecting: true, timedOut: false, invalid: false, needsAccess: false, accessMessage: '' };
let selected: Key | null = null;
let appsLoadedFor: unknown = null;
let scene: WeatherScene | null = null;
let destroyed = false;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let motionEnabled = !reducedMotion.matches;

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
  if (metric.value !== null && (metric.unit !== expected || (nonNegative.has(key) && metric.value < 0))) return { ...metric, status: 'invalid' };
  if (metric.status === 'ok' && !live.online) return { ...metric, status: 'stale' };
  return metric;
}

function readingText(key: Key, metric: Metric): { text: string; unit: string } {
  const shown = metric.value !== null && (metric.status === 'ok' || metric.status === 'stale');
  if (!shown || metric.value === null) return { text: '—', unit: '' };
  if (key === 'windDirection') return { text: `${CARDINALS[Math.round(metric.value / 22.5) % 16]} · ${number(metric.value, '°')}°`, unit: '' };
  if (key === 'uvIndex') return { text: number(metric.value, 'UV'), unit: '' };
  if (key === 'solarLux' && metric.value >= 1000) return { text: number(metric.value / 1000, 'klx'), unit: 'klx' };
  return { text: number(metric.value, metric.unit), unit: metric.unit };
}

function writeReading(target: HTMLElement, key: Key, metric: Metric): void {
  const { text, unit } = readingText(key, metric);
  const children: (string | Node)[] = [text];
  if (unit) { const small = document.createElement('small'); small.textContent = ` ${unit}`; children.push(small); }
  target.replaceChildren(...children);
  target.dataset.status = metric.status;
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

// A metric absent from the snapshot has no mapping: its row disappears, and a card with no rows left disappears too.
function paintCards(): void {
  const snapshot = live.snapshot;
  for (const card of document.querySelectorAll<HTMLElement>('[data-card]')) {
    const rows = Array.from(card.querySelectorAll<HTMLElement>('[data-metric]'));
    for (const row of rows) { row.hidden = !isMapped(row.dataset.metric ?? ''); row.classList.remove('primary'); }
    const visible = rows.filter((row) => !row.hidden);
    visible[0]?.classList.add('primary');
    card.hidden = visible.length === 0;
  }
  for (const key of keys) {
    const metric = metricOf(key);
    writeReading(element(`cards`).querySelector<HTMLElement>(`[data-reading="${key}"]`)!, key, metric);
    const quality = element('cards').querySelector<HTMLElement>(`[data-quality="${key}"]`)!;
    quality.hidden = !snapshot || metric.status === 'ok';
    quality.textContent = STATUS_LABELS[metric.status];
    quality.dataset.status = metric.status;
  }
  const direction = metricOf('windDirection');
  const rose = document.querySelector<SVGElement>('[data-compass]');
  if (rose) {
    const needle = rose.querySelector<SVGElement>('[data-needle]');
    const known = direction.value !== null && (direction.status === 'ok' || direction.status === 'stale');
    rose.dataset.status = known ? direction.status : 'missing';
    if (needle) needle.style.transform = `rotate(${known && direction.value !== null ? direction.value : 0}deg)`;
  }
  element('empty-note').hidden = !snapshot || Object.keys(snapshot.metrics).length > 0;
}

function paintNote(): void {
  const snapshot = live.snapshot;
  const unmapped = snapshot ? keys.filter((key) => key in snapshot.metrics && metricOf(key).status !== 'ok').length : 0;
  const note = element('data-note');
  if (live.invalid) note.textContent = 'Snapshot nicht lesbar. Letzte Werte sind veraltet; es werden keine Ersatzwerte erzeugt.';
  else if (!snapshot) note.textContent = 'Warte auf den ersten authentifizierten Snapshot. Fehlende Messwerte werden nicht durch Null ersetzt.';
  else if (snapshot.connection === 'authentication_failed') note.textContent = 'Der Host meldet einen Authentifizierungsfehler der Datenquelle. Host-Konfiguration prüfen.';
  else if (!live.online) note.textContent = 'Keine aktuellen Daten. Vorhandene Werte zeigen den letzten Snapshot.';
  else note.textContent = `${snapshot.mode === 'demo' ? 'Demonstration · keine realen Messwerte. ' : ''}${unmapped ? `${unmapped} Messwerte nicht aktuell. ` : ''}${snapshot.notes[0] ?? ''}`;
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

function renderDetail(key: Key): void {
  const metric = metricOf(key);
  const raw = live.snapshot?.metrics[key];
  element('detail-title').textContent = raw?.label ?? key;
  writeReading(element('detail-reading'), key, metric);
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

// 24 h curves come from the host's read-only history endpoint; they are drawn only when it delivered a usable series.
const histories: Partial<Record<ChartKey, [number, number][]>> = {};
let historyFor: unknown = null;
function paintCharts(): void {
  for (const target of document.querySelectorAll<HTMLElement>('[data-chart]')) {
    const key = target.dataset.chart as ChartKey;
    const points = histories[key];
    if (!points || points.length < 2 || !isMapped(key) || live.needsAccess) { target.hidden = true; continue; }
    target.hidden = false;
    const values = points.map((point) => point[1]);
    const low = Math.min(...values), high = Math.max(...values);
    const span = Math.max(high - low, 1), middle = (low + high) / 2;
    const min = middle - span * 0.55, max = middle + span * 0.55;
    const first = points[0]![0], last = points[points.length - 1]![0];
    const x = (time: number): number => (time - first) / (last - first || 1) * 200;
    const y = (value: number): number => 56 - (value - min) / (max - min) * 52;
    const line = points.map((point, index) => `${index ? 'L' : 'M'}${x(point[0]).toFixed(1)} ${y(point[1]).toFixed(1)}`).join(' ');
    target.querySelector('.line')!.setAttribute('d', line);
    target.querySelector('.area')!.setAttribute('d', `${line} L200 60 L0 60 Z`);
    const unit = METRICS[key].unit;
    const range = `${number(low, unit)} bis ${number(high, unit)} ${unit}`;
    target.querySelector('.chart-range')!.textContent = range;
    target.setAttribute('aria-label', `Verlauf der letzten 24 Stunden: ${range}`);
  }
}

async function loadHistory(): Promise<void> {
  if (!live.session || live.needsAccess || destroyed) return;
  for (const key of CHARTS) {
    if (!isMapped(key)) { delete histories[key]; continue; }
    try {
      const response = await fetch(api(`apps/${visualId}/history?metric=${key}`), { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) { delete histories[key]; continue; }
      const data = await response.json() as { points?: unknown };
      histories[key] = Array.isArray(data.points)
        ? data.points.filter((point): point is [number, number] => Array.isArray(point) && point.length === 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]))
        : [];
    } catch { /* keep the previous curve */ }
  }
  if (!destroyed) paintCharts();
}

function paintScene(): void {
  const speed = metricOf('windSpeed');
  scene?.update(live.online && speed.status === 'ok' ? speed.value : null);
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
    scene = new module.WeatherScene(element('scene-stage'), { onState: (state) => { element('scene-card').hidden = state === 'unsupported'; } });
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
  if (live.needsAccess) historyFor = null;
  else if (live.session && live.snapshot && historyFor !== live.session) { historyFor = live.session; void loadHistory(); }
  paintCharts();
  if (selected && detailDialog.open) renderDetail(selected);
  void paintApps();
}

const connection = connectLive<Snapshot>({
  api, visualId, parse: (input) => parseSnapshot(input, 'weather'),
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
const historyTimer = window.setInterval(() => { if (!document.hidden) void loadHistory(); }, 300_000);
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
