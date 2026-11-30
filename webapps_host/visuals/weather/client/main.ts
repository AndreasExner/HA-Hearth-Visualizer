import '../../../shared/client/base.css';
import './style.css';
import { hostUrls } from '../../../shared/client/host';
import { connectLive, loadApps } from '../../../shared/client/live';
import type { LiveState } from '../../../shared/client/live';
import { STATUS_LABELS, parseSnapshot } from '../../../shared/client/snapshot';
import type { Metric, Snapshot } from '../../../shared/client/snapshot';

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

const CARDS: { title: string; icon: string; rows: [Key, string][] }[] = [
  { title: 'Temperatur', icon: 'thermo', rows: [['temperature', 'Außentemperatur'], ['feelsLike', 'Gefühlt'], ['dewPoint', 'Taupunkt']] },
  { title: 'Wind', icon: 'wind', rows: [['windSpeed', 'Geschwindigkeit'], ['windGust', 'Böen'], ['windDirection', 'Richtung']] },
  { title: 'Regen', icon: 'rain', rows: [['rainDaily', 'Heute'], ['rainRate', 'Aktuell']] },
  { title: 'Luft', icon: 'gauge', rows: [['humidity', 'Luftfeuchte'], ['pressure', 'Luftdruck']] },
  { title: 'Sonne', icon: 'sun', rows: [['solarRadiation', 'Einstrahlung'], ['uvIndex', 'UV-Index'], ['solarLux', 'Helligkeit']] },
  { title: 'Terrasse', icon: 'home', rows: [['terraceTemperature', 'Temperatur'], ['terraceHumidity', 'Luftfeuchte']] },
];

const icons: Record<string, string> = {
  home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z"/><path d="M9 21v-8h6v8"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  thermo: '<path d="M14 14.8V4a2 2 0 0 0-4 0v10.8a4 4 0 1 0 4 0Z"/>',
  wind: '<path d="M3 8h11a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h8a2.5 2.5 0 1 1-2.5 2.5"/>',
  rain: '<path d="M7 15a5 5 0 1 1 1.5-9.8A6 6 0 0 1 20 9a3.5 3.5 0 0 1-1 6.9"/><path d="M8 18v3m4-4v4m4-3v2"/>',
  gauge: '<path d="M4 17a9 9 0 1 1 16 0"/><path d="m12 14 4-5"/><circle cx="12" cy="14" r="1.2"/>',
  cloud: '<path d="M7 18a4 4 0 0 1-.6-7.9 5.5 5.5 0 0 1 10.6 1.4A3.3 3.3 0 0 1 17 18Z"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V6a4 4 0 0 1 8 0v4m-4 5v2"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v.1"/>',
  layers: '<path d="m12 3 10 5-10 5L2 8Zm-10 9 10 5 10-5M2 16l10 5 10-5"/>',
};
const icon = (name: string): string => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] ?? icons.info}</svg>`;

const compass = `<svg class="compass" viewBox="0 0 64 64" aria-hidden="true" data-compass><circle cx="32" cy="32" r="26"/><text x="32" y="13" class="north">N</text><text x="54" y="35">O</text><text x="32" y="58">S</text><text x="10" y="35">W</text><g class="needle" data-needle><path d="M32 4 38 17H26Z"/></g></svg>`;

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
      ${CARDS.map((card) => `<article class="card" data-card>
        <header><span class="card-icon">${icon(card.icon)}</span><h2>${card.title}</h2>${card.icon === 'wind' ? compass : ''}</header>
        ${card.rows.map(([key, label]) => `<button type="button" class="row" data-metric="${key}"><span class="row-label">${label}</span><span class="reading" data-reading="${key}">—</span><span class="metric-quality" data-quality="${key}" hidden></span></button>`).join('')}
      </article>`).join('')}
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
  const compassElement = document.querySelector<SVGElement>('[data-compass]');
  if (compassElement) {
    compassElement.style.display = isMapped('windDirection') ? '' : 'none';
    const needle = compassElement.querySelector<SVGElement>('[data-needle]');
    const known = direction.value !== null && (direction.status === 'ok' || direction.status === 'stale');
    compassElement.dataset.status = known ? direction.status : 'missing';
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

function render(): void {
  paintConnection();
  paintCards();
  paintNote();
  paintAccess();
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
window.addEventListener('pagehide', () => lifetime.abort(), { once: true });

render();
