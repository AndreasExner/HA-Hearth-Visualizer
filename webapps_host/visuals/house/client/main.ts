import '../../../shared/client/base.css';
import './style.css';
import { hostUrls } from '../../../shared/client/host';
import { connectLive, loadApps } from '../../../shared/client/live';
import type { LiveState } from '../../../shared/client/live';
import { STATUS_LABELS, parseSnapshot } from '../../../shared/client/snapshot';
import type { Metric, Snapshot } from '../../../shared/client/snapshot';
import { chartHtml, createHistoryClient, drawChart } from '../../../shared/client/chart';
import { ROOM_IDS, FLOOR_NAMES, ROOM_SPACES, spaceOfRoom } from './plan';
import type { Floor, Space } from './plan';
import { hints, roomState } from './rules';
import type { RoomState } from './rules';
import { esc, floorDrawing, houseAnchor, houseDrawing, hintMarkup } from './drawing';
import type { LabelLine, SpaceView } from './drawing';
import { MODEL_ROOMS } from './model';
import type { HouseScene } from './scene';

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('Dashboard mount not found');
const { base: hostBase, visualId, api } = hostUrls();
const embedded = new URLSearchParams(location.search).get('view') === 'embedded' || window.self !== window.top;
document.documentElement.classList.toggle('embedded', embedded);

type View = 'start' | Floor;
const VIEWS: View[] = ['start', 'eg', 'dg'];

const icons: Record<string, string> = {
  home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z"/><path d="M9 21v-8h6v8"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V6a4 4 0 0 1 8 0v4m-4 5v2"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v.1"/>',
  layers: '<path d="m12 3 10 5-10 5L2 8Zm-10 9 10 5 10-5M2 16l10 5 10-5"/>',
};
const icon = (name: string): string => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] ?? icons.info}</svg>`;

app.innerHTML = `
  <main class="dashboard" id="dashboard" aria-label="Haus">
    <header class="page-header">
      <div class="brand-mark">${icon('home')}</div>
      <div class="heading"><div class="eyebrow">ZUHAUSE <span>/</span> RAUMKLIMA</div><h1 id="title">Haus</h1></div>
      <nav class="floor-nav" id="floor-nav" aria-label="Ansicht">
        <button type="button" data-view="start">Haus</button><button type="button" data-view="eg">EG</button><button type="button" data-view="dg">DG</button>
      </nav>
      <div class="header-meta">
        <div class="connection-row"><span class="mode-badge" id="mode-badge">Lädt</span><span class="connection-badge" id="connection-badge"><i></i><span>Verbindung wird hergestellt</span></span></div>
        <div class="header-subline"><span class="readonly">${icon('lock')}Nur Anzeige</span><time id="updated-at">Noch kein Snapshot</time></div>
      </div>
      <div class="app-switcher"><button class="icon-button" id="apps-button" type="button" aria-label="Lokale Apps anzeigen" aria-expanded="false" aria-controls="apps-menu">${icon('layers')}</button><div class="apps-menu" id="apps-menu" hidden><p>Lokale Apps</p><div id="apps-list">Wird geladen.</div></div></div>
    </header>
    <section class="stage" id="stage" aria-label="Haus mit Raumwerten">
      <div class="scene-host" id="scene-host"></div>
      <svg id="stage-svg" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid meet" role="group"></svg>
      <div class="overlay" id="overlay"></div>
      <button type="button" class="roof-toggle" id="roof-toggle" aria-pressed="false" hidden>Dach durchsichtig</button>
      <p class="all-clear" id="all-clear" hidden>Keine Auffälligkeiten</p>
      <p class="empty-note" id="empty-note" hidden>Dem Haus-Datendienst sind keine Sensoren zugeordnet.</p>
    </section>
    <footer class="page-footer"><p id="data-note">Warte auf den ersten authentifizierten Snapshot. Fehlende Messwerte werden nicht durch Null ersetzt.</p></footer>
    <p class="sr-only" role="status" aria-live="polite" id="announcement"></p>
  </main>

  <dialog class="detail-dialog" id="room-dialog" aria-labelledby="room-title">
    <div class="detail-head"><div><span class="eyebrow" id="room-eyebrow">RAUM</span><h2 id="room-title">Raum</h2></div><button type="button" class="icon-button" id="close-room" aria-label="Raumdetails schließen">${icon('close')}</button></div>
    <div class="detail-badges" id="room-badges"></div>
    <dl class="detail-summary" id="room-values"></dl>
    <section id="room-charts"><h3 class="sources-title">Temperatur, letzte 24 Stunden</h3>${chartHtml('id="chart-temp"')}<h3 class="sources-title">Luftfeuchte, letzte 24 Stunden</h3>${chartHtml('id="chart-humidity"')}</section>
    <h3 class="sources-title">Messquellen</h3><div class="detail-sources" id="room-sources"></div>
    <section class="detail-notes"><h3>Hinweise zur Datenqualität</h3><ul id="room-notes"></ul></section>
  </dialog>

  <dialog class="login-dialog" id="login-dialog" aria-labelledby="login-title" aria-describedby="login-description">
    <div class="login-symbol">${icon('home')}</div><span class="eyebrow">LOKAL. PRIVAT. ZUHAUSE.</span><h2 id="login-title">Kein Zugang für dieses Gerät</h2>
    <p id="login-description">Dieses Gerät braucht seinen eigenen Zugangs-Link. Ein Home-Assistant-Administrator erstellt ihn in der App <strong>Hearth Visualizer</strong> unter „Zugänge“.</p>
    <p class="lan-warning" id="lan-warning" hidden>${icon('info')}Der Link ist ein Geheimnis. Nur im vertrauenswürdigen LAN verwenden; HTTPS empfohlen.</p>
    <p class="login-error" id="login-error" role="alert"></p><button type="button" class="retry-button" id="retry-session">Zugang erneut prüfen</button>
  </dialog>`;

function element<T extends HTMLElement | SVGElement = HTMLElement>(id: string): T {
  const result = document.getElementById(id);
  if (!result) throw new Error(`Missing dashboard element: ${id}`);
  return result as unknown as T;
}

const dashboard = element('dashboard');
const roomDialog = element<HTMLDialogElement>('room-dialog');
const loginDialog = element<HTMLDialogElement>('login-dialog');
const svg = element<SVGSVGElement>('stage-svg');
const lifetime = new AbortController();
const timeFormatter = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const dateFormatter = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'medium' });
const oneDecimal = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const trimmed = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 0, maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });
const curves = createHistoryClient(api, visualId);

let live: LiveState<Snapshot> = { snapshot: null, session: null, online: false, connecting: true, timedOut: false, invalid: false, needsAccess: false, accessMessage: '' };
let view: View = viewFromUrl();
let selectedRoom: string | null = null;
let appsLoadedFor: unknown = null;
let drawnMarkup = '';
let destroyed = false;
// The 3D scene loads lazily; until it is ready (or when WebGL is missing) the SVG drawing is shown.
let scene: HouseScene | null = null;
let sceneView: View | null = null;
let points: Record<string, { x: number; y: number }> = {};
let roofGhost = false;
let overlayMarkupDrawn = '';

function viewFromUrl(): View {
  const floor = new URLSearchParams(location.search).get('floor');
  return floor === 'eg' || floor === 'dg' ? floor : 'start';
}

function go(next: View, push = true): void {
  if (next === view) return;
  view = next;
  if (push) {
    const url = new URL(location.href);
    if (next === 'start') url.searchParams.delete('floor'); else url.searchParams.set('floor', next);
    pushUrl(url);
  }
  render();
}
const pushUrl = (url: URL): void => { try { window.history.pushState(null, '', url); } catch { /* a sandboxed frame may refuse; the view still changes */ } };

const metrics = (): Record<string, Metric | undefined> => live.snapshot?.metrics ?? {};
const isMapped = (key: string): boolean => !!live.snapshot && key in live.snapshot.metrics;
const shown = (metric: Metric | undefined): metric is Metric & { value: number } => !!metric && metric.value !== null && (metric.status === 'ok' || metric.status === 'stale');
const degrees = (value: number): string => `${oneDecimal.format(value)}°`;
const percent = (value: number): string => `${whole.format(value)} %`;

const LEVEL_TEXT = { temperature: { low: 'zu kalt', high: 'zu warm' }, humidity: { low: 'zu trocken', high: 'zu feucht' } } as const;

function stateOf(state: RoomState): string {
  if (state.temperatureLevel) return state.temperatureLevel === 'low' ? 'cold' : 'hot';
  if (state.humidityLevel) return state.humidityLevel === 'low' ? 'dry' : 'damp';
  return state.hasThermometer ? 'ok' : 'unknown';
}

function spaceView(space: Space): SpaceView | null {
  if (!space.room) return null;
  const state = roomState(space.room, metrics());
  const lines: LabelLine[] = [{ text: space.name, tone: 'name' }];
  if (state.hasThermometer) {
    const text = `${state.temperature === null ? '—' : degrees(state.temperature)} · ${state.humidity === null ? '—' : percent(state.humidity)}`;
    lines.push({ text, tone: state.temperatureLevel || state.humidityLevel ? 'alert' : state.temperature === null ? 'muted' : 'value' });
  } else lines.push({ text: 'kein Thermometer', tone: 'muted' });
  if (state.setpoints.length) lines.push({ text: `Soll ${state.setpoints.map((value) => trimmed.format(value)).join(' / ')}`, tone: 'muted' });
  if (state.windowOpen) lines.push({ text: 'Fenster offen', tone: 'info' });
  if (state.batteries.length) lines.push({ text: state.batteries.length === 1 ? `Batterie ${state.batteries[0]!.device} ${state.batteries[0]!.text}` : `Batterie: ${state.batteries.length} Geräte`, tone: 'alert' });
  return { state: stateOf(state), lines };
}

function startMarkup(): { markup: string; viewBox: string } {
  const house = houseDrawing();
  const zone = (floor: Floor, points: string): string => `<polygon class="zone" data-floor="${floor}" points="${points}" role="button" tabindex="0" aria-label="${FLOOR_NAMES[floor]} anzeigen"/>`;
  const tag = (floor: Floor, text: string): string => `<g class="zone-tag" data-floor="${floor}" transform="translate(${Math.round(house.tags[floor].x)} ${Math.round(house.tags[floor].y)})"><rect x="-56" y="-14" width="112" height="28" rx="14"/><text y="5">${text}</text></g>`;
  const notes: string[] = [];
  const stacked = new Map<string, number>();
  for (const hint of hintList()) {
    const space = spaceOfRoom(hint.room);
    if (!space) continue;
    const count = stacked.get(hint.room) ?? 0;
    stacked.set(hint.room, count + 1);
    const anchor = houseAnchor(space);
    notes.push(hintMarkup(anchor.x, anchor.y - count * 30, hint.kind, hint.text, space.floor));
  }
  return { markup: `${house.markup}${zone('eg', house.zones.eg)}${zone('dg', house.zones.dg)}${tag('eg', 'Erdgeschoss')}${tag('dg', 'Dachgeschoss')}${notes.join('')}`, viewBox: house.viewBox };
}

function hintList(): { room: string; kind: 'window' | 'temperature' | 'humidity'; text: string }[] {
  const list: { room: string; kind: 'window' | 'temperature' | 'humidity'; text: string }[] = [];
  for (const hint of hints(ROOM_IDS, metrics())) {
    const space = spaceOfRoom(hint.room);
    if (!space) continue;
    const text = hint.kind === 'window' ? `${space.name} · Fenster offen`
      : hint.kind === 'temperature' ? `${space.name} · ${degrees(hint.value ?? 0)} ${LEVEL_TEXT.temperature[hint.level ?? 'low']}`
      : `${space.name} · ${percent(hint.value ?? 0)} ${LEVEL_TEXT.humidity[hint.level ?? 'low']}`;
    list.push({ room: hint.room, kind: hint.kind, text });
  }
  return list;
}

function overlayMarkup(): string {
  if (view === 'start') {
    const pills = hintList().map((hint) => `<button type="button" class="hint-pill" data-kind="${hint.kind}" data-room="${esc(hint.room)}" data-anchor="${esc(hint.room)}" data-avoid="1">${esc(hint.text)}</button>`);
    const tags = (['eg', 'dg'] as const).map((floor) => `<button type="button" class="floor-tag" data-floor="${floor}" data-anchor="hotspot:${floor}" data-avoid="1" aria-label="${FLOOR_NAMES[floor]} anzeigen">${FLOOR_NAMES[floor]}</button>`);
    return tags.join('') + pills.join('');
  }
  const chips: string[] = [];
  for (const [id, entry] of Object.entries(MODEL_ROOMS)) {
    if (entry.floor !== view) continue;
    const space = entry.room ? spaceOfRoom(entry.room) : null;
    const shownView = space ? spaceView(space) : null;
    if (entry.room && space && shownView) {
      const lines = shownView.lines.map((line) => `<span class="l l-${line.tone}">${esc(line.text)}</span>`).join('');
      chips.push(`<button type="button" class="chip" data-state="${shownView.state}" data-room="${esc(entry.room)}" data-anchor="${esc(entry.room)}">${lines}</button>`);
    } else chips.push(`<span class="chip neutral" data-anchor="neutral:${esc(id)}"><span class="l l-neutral">${esc(entry.label ?? '')}</span></span>`);
  }
  return chips.join('');
}

function positionOverlay(): void {
  // Floor tags and hint pills must not cover each other: later ones slide down until they find free room.
  const placed: { x: number; y: number; w: number; h: number }[] = [];
  for (const item of element('overlay').querySelectorAll<HTMLElement>('[data-anchor]')) {
    const point = points[item.dataset.anchor ?? ''];
    if (!point) { item.hidden = true; continue; }
    item.hidden = false;
    let y = point.y;
    if (item.dataset.avoid) {
      const w = item.offsetWidth, h = item.offsetHeight;
      for (let guard = 0; guard < 12 && placed.some((box) => Math.abs(box.x - point.x) < (box.w + w) / 2 && Math.abs(box.y - y) < (box.h + h) / 2 + 3); guard += 1) y += h + 3;
      placed.push({ x: point.x, y, w, h });
    }
    item.style.transform = `translate(${Math.round(point.x)}px, ${Math.round(y)}px) translate(-50%, -50%)`;
  }
}

function renderScene(active: HouseScene): void {
  if (sceneView !== view) { active.setView(view, sceneView !== null); sceneView = view; }
  const states: Record<string, string> = {};
  for (const room of ROOM_IDS) states[room] = stateOf(roomState(room, metrics()));
  active.setTints(states);
  const markup = overlayMarkup();
  if (markup !== overlayMarkupDrawn) { overlayMarkupDrawn = markup; element('overlay').innerHTML = markup; positionOverlay(); }
}

function renderStage(): void {
  element('stage').dataset.three = String(scene !== null);
  if (scene) renderScene(scene);
  else {
    const drawing = view === 'start' ? startMarkup() : floorDrawing(view, spaceView);
    svg.dataset.view = view;
    svg.setAttribute('viewBox', drawing.viewBox);
    if (drawing.markup + drawing.viewBox !== drawnMarkup) { drawnMarkup = drawing.markup + drawing.viewBox; svg.innerHTML = drawing.markup; }
  }
  const roofToggle = element('roof-toggle');
  roofToggle.hidden = !scene || view !== 'start';
  roofToggle.setAttribute('aria-pressed', String(roofGhost));
  const snapshot = live.snapshot;
  element('all-clear').hidden = view !== 'start' || !snapshot || !live.online || hints(ROOM_IDS, metrics()).length > 0;
  element('empty-note').hidden = !snapshot || Object.keys(snapshot.metrics).length > 0;
}

function renderNav(): void {
  for (const button of element('floor-nav').querySelectorAll<HTMLButtonElement>('[data-view]')) button.setAttribute('aria-pressed', String(button.dataset.view === view));
  element('title').textContent = view === 'start' ? 'Haus' : FLOOR_NAMES[view];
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

function paintNote(): void {
  const snapshot = live.snapshot;
  const note = element('data-note');
  if (live.invalid) note.textContent = 'Snapshot nicht lesbar. Letzte Werte sind veraltet; es werden keine Ersatzwerte erzeugt.';
  else if (!snapshot) note.textContent = 'Warte auf den ersten authentifizierten Snapshot. Fehlende Messwerte werden nicht durch Null ersetzt.';
  else if (snapshot.connection === 'authentication_failed') note.textContent = 'Der Host meldet einen Authentifizierungsfehler der Datenquelle. Host-Konfiguration prüfen.';
  else if (!live.online) note.textContent = 'Keine aktuellen Daten. Vorhandene Werte zeigen den letzten Snapshot.';
  else note.textContent = `${snapshot.mode === 'demo' ? 'Demonstration · keine realen Messwerte. ' : ''}Gut: 18 bis 28 °C und 40 bis 65 % Luftfeuchte. Schematische Darstellung nach den Bauplänen.`;
}

function paintAccess(): void {
  if (live.needsAccess) {
    roomDialog.close();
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

// --- Room dialog -------------------------------------------------------

const STATUS_NOTE = (metric: Metric | undefined): string => !metric ? '' : shown(metric) ? (metric.status === 'stale' ? ' · veraltet' : '') : ` · ${STATUS_LABELS[metric.status]}`;

function valueRow(label: string, text: string): string { return `<div><dt>${esc(label)}</dt><dd>${esc(text)}</dd></div>`; }

function paintRoomCharts(room: string): void {
  for (const [id, key, unit, format] of [['chart-temp', `${room}Temp`, '°C', (value: number) => `${oneDecimal.format(value)} °C`], ['chart-humidity', `${room}Humidity`, '%', (value: number) => `${whole.format(value)} %`]] as const) {
    const target = element(id);
    const heading = target.previousElementSibling as HTMLElement | null;
    if (!isMapped(key) || live.needsAccess) { target.hidden = true; if (heading) heading.hidden = true; continue; }
    if (heading) heading.hidden = false;
    const options = { format, unit };
    const cached = curves.peek(key);
    if (cached !== undefined) { drawChart(target, cached, options); continue; }
    target.hidden = true;
    void curves.get(key).then((points) => { if (selectedRoom === room && roomDialog.open && !destroyed) drawChart(target, points, options); });
  }
}

function renderRoom(room: string): void {
  const space = spaceOfRoom(room);
  if (!space) return;
  const m = metrics();
  const state = roomState(room, m);
  element('room-title').textContent = space.name;
  element('room-eyebrow').textContent = `${FLOOR_NAMES[space.floor].toUpperCase()}${space.plan && space.plan !== space.name ? ` / PLAN: ${space.plan.toUpperCase()}` : ''}`;
  const badges: string[] = [];
  if (state.windowOpen) badges.push('<span class="detail-badge info">Fenster offen</span>');
  if (state.temperatureLevel) badges.push(`<span class="detail-badge estimated">${LEVEL_TEXT.temperature[state.temperatureLevel]}</span>`);
  if (state.humidityLevel) badges.push(`<span class="detail-badge estimated">${LEVEL_TEXT.humidity[state.humidityLevel]}</span>`);
  if (!badges.length && live.snapshot) badges.push('<span class="detail-badge">Im guten Bereich</span>');
  if (live.snapshot?.mode === 'demo') badges.push('<span class="detail-badge estimated">Demodaten</span>');
  element('room-badges').innerHTML = badges.join('');

  const rows: string[] = [];
  const temperature = m[`${room}Temp`], humidity = m[`${room}Humidity`];
  if (temperature) rows.push(valueRow('Temperatur', `${shown(temperature) ? `${oneDecimal.format(temperature.value)} °C` : '—'}${STATUS_NOTE(temperature)}`));
  else rows.push(valueRow('Temperatur', 'Kein Thermometer zugeordnet'));
  if (humidity) rows.push(valueRow('Luftfeuchte', `${shown(humidity) ? `${whole.format(humidity.value)} %` : '—'}${STATUS_NOTE(humidity)}`));
  for (const [suffix, label] of [['Setpoint', 'Soll-Temperatur'], ['Setpoint2', 'Soll-Temperatur Ventil 2']] as const) {
    const metric = m[`${room}${suffix}`];
    if (metric) rows.push(valueRow(label, `${shown(metric) ? `${trimmed.format(metric.value)} °C` : '—'}${STATUS_NOTE(metric)}`));
  }
  const contact = m[`${room}Window`];
  if (contact) rows.push(valueRow('Fenster', `${shown(contact) ? (contact.value === 1 ? 'Geöffnet' : 'Geschlossen') : '—'}${STATUS_NOTE(contact)}`));
  for (const [suffix, label] of [['BatteryThermo', 'Batterie Thermometer'], ['BatteryValve', 'Batterie Ventil'], ['BatteryValve2', 'Batterie Ventil 2'], ['BatteryContact', 'Batterie Fensterkontakt']] as const) {
    const metric = m[`${room}${suffix}`];
    if (!metric) continue;
    const text = !shown(metric) ? '—' : metric.unit === 'bool' ? (metric.value === 1 ? 'Schwach' : 'In Ordnung') : `${whole.format(metric.value)} %`;
    rows.push(valueRow(label, `${text}${STATUS_NOTE(metric)}`));
  }
  element('room-values').innerHTML = rows.join('');

  const sources = element('room-sources');
  sources.replaceChildren();
  const roomMetrics = Object.values(m).filter((metric): metric is Metric => !!metric && metric.key.startsWith(room) && ROOM_METRIC.test(metric.key.slice(room.length)));
  for (const metric of roomMetrics) for (const source of metric.sources) {
    const item = document.createElement('article'); item.className = 'source-row';
    const name = document.createElement('h4'); name.textContent = metric.label;
    const entity = document.createElement('code'); entity.textContent = source.entityId;
    const details = document.createElement('p');
    const status = Object.prototype.hasOwnProperty.call(STATUS_LABELS, source.status) ? STATUS_LABELS[source.status as keyof typeof STATUS_LABELS] : source.status;
    details.textContent = `${source.unit === 'bool' ? (source.value === 1 ? 'Ein' : 'Aus') : `${source.value === null ? '—' : String(source.value).replace('.', ',')} ${source.unit}`} · ${status}${live.online ? '' : ' · Snapshot veraltet'}`;
    item.append(name, entity, details);
    const stamp = source.reportedAt ?? source.updatedAt;
    if (stamp) { const time = document.createElement('p'); time.className = 'source-timestamp'; time.textContent = `Letzte Meldung: ${dateFormatter.format(new Date(stamp))}`; item.append(time); }
    sources.append(item);
  }
  if (!roomMetrics.length) { const empty = document.createElement('p'); empty.className = 'source-row'; empty.textContent = 'Für diesen Raum ist keine Messquelle zugeordnet.'; sources.append(empty); }
  const notes = [...(live.snapshot?.notes ?? [])];
  if (!live.online) notes.unshift('Dieser Snapshot ist nicht aktuell.');
  if (live.snapshot?.mode === 'demo') notes.unshift('Dies sind ausdrücklich Demodaten, nicht der aktuelle Zustand am Haus.');
  element('room-notes').replaceChildren(...notes.map((text) => { const item = document.createElement('li'); item.textContent = text; return item; }));
  paintRoomCharts(room);
}
const ROOM_METRIC = /^(?:Temp|Humidity|Setpoint2?|Window|Battery(?:Thermo|Valve2?|Contact))$/;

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
  renderNav();
  renderStage();
  paintNote();
  paintAccess();
  if (live.needsAccess) curves.clear();
  if (selectedRoom && roomDialog.open) renderRoom(selectedRoom);
  void paintApps();
}

const connection = connectLive<Snapshot>({
  api, visualId, parse: (input) => parseSnapshot(input, 'house'),
  onChange: (state) => { live = state; render(); },
});

function openRoom(room: string): boolean {
  if (!ROOM_SPACES.some((space) => space.room === room) || loginDialog.open) return false;
  selectedRoom = room;
  renderRoom(room);
  if (!roomDialog.open) roomDialog.showModal();
  return true;
}

function activate(target: Element | null): boolean {
  const floor = target?.closest<HTMLElement | SVGElement>('[data-floor]')?.dataset.floor;
  if (floor === 'eg' || floor === 'dg') { go(floor); return true; }
  const room = target?.closest<HTMLElement | SVGElement>('[data-room]')?.dataset.room;
  return !!room && openRoom(room);
}

const pick = (event: Event): void => { activate(event.target instanceof Element ? event.target : null); };
svg.addEventListener('click', pick, { signal: lifetime.signal });
element('overlay').addEventListener('click', pick, { signal: lifetime.signal });
element('roof-toggle').addEventListener('click', () => { roofGhost = !roofGhost; scene?.setRoofGhost(roofGhost); renderStage(); }, { signal: lifetime.signal });
svg.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  if (activate(event.target instanceof Element ? event.target : null)) event.preventDefault();
}, { signal: lifetime.signal });
element('floor-nav').addEventListener('click', (event) => {
  const next = (event.target instanceof Element ? event.target.closest<HTMLElement>('[data-view]') : null)?.dataset.view as View | undefined;
  if (next && VIEWS.includes(next)) go(next);
}, { signal: lifetime.signal });
window.addEventListener('popstate', () => { view = viewFromUrl(); render(); }, { signal: lifetime.signal });
document.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target?.closest('.app-switcher')) { element('apps-menu').hidden = true; element('apps-button').setAttribute('aria-expanded', 'false'); }
}, { signal: lifetime.signal });
element('close-room').addEventListener('click', () => roomDialog.close(), { signal: lifetime.signal });
roomDialog.addEventListener('close', () => { selectedRoom = null; }, { signal: lifetime.signal });
roomDialog.addEventListener('click', (event) => {
  if (event.target !== roomDialog) return;
  const box = roomDialog.getBoundingClientRect();
  if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) roomDialog.close();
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
// A reopened dialog should show fresh curves.
const historyTimer = window.setInterval(() => curves.clear(), 300_000);
window.addEventListener('pagehide', () => {
  destroyed = true;
  lifetime.abort();
  window.clearInterval(historyTimer);
  scene?.dispose();
}, { once: true });

async function initializeScene(): Promise<void> {
  try {
    const { HouseScene: Scene } = await import('./scene');
    const created = await Scene.create(element('scene-host'), {
      onState: () => { /* a lost context is restored by the scene itself; the last frame stays visible meanwhile */ },
      onProject: (next) => { points = next; positionOverlay(); },
      onPick: (hit) => { if (hit.kind === 'floor') go(hit.floor); else openRoom(hit.room); },
      onHover: (over) => { element('scene-host').style.cursor = over ? 'pointer' : ''; },
    });
    if (destroyed) { created.dispose(); return; }
    scene = created;
    sceneView = null;
    created.setRoofGhost(roofGhost);
    render();
  } catch (error) {
    // No WebGL or a broken model: the drawing stays.
    console.warn('3D view unavailable, using the drawing.', error);
    scene = null;
  }
}

render();
void initializeScene();
