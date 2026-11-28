import './style.css';
import { hostUrls, streamIsOld } from '../../../shared/client/host';
import { METRIC_INFO, STATUS_LABELS, currentWatts, metricFor, parseSnapshot } from './types';
import type { EnergySnapshot, HostedApp, Metric, MetricKey, Session } from './types';
import type { AnchorKey, EnergyScene, SceneState } from './scene';

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('Dashboard mount not found');

// Four levels above /apps/energy/r/<version>/index.html, retaining Ingress.
const { base: hostBase, visualId, api } = hostUrls();
const keys = Object.keys(METRIC_INFO) as MetricKey[];
// iframe dimensions, not the iPad's physical display resolution, drive layout.
const embedded = new URLSearchParams(location.search).get('view') === 'embedded' || window.self !== window.top;
document.documentElement.classList.toggle('embedded', embedded);
const icons: Record<string, string> = {
  home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z"/><path d="M9 21v-8h6v8"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  battery: '<rect x="3" y="6" width="17" height="12" rx="2"/><path d="M23 10v4M7 10v4m4-4v4m4-4v4"/>',
  grid: '<path d="m12 2-7 20m7-20 7 20M8 12h8M6 17h12M9 7h6M4 7h16M3 12h18"/>',
  heat: '<path d="M8 3c3 3-3 4 0 7m4-7c3 3-3 4 0 7m4-7c3 3-3 4 0 7"/><rect x="3" y="13" width="18" height="8" rx="2"/><path d="M7 16v2m5-2v2m5-2v2"/>',
  car: '<path d="m5 7 2-4h10l2 4 2 3v8H3v-8Z"/><path d="M5 18v3m14-3v3M3 10h18M6 14h2m8 0h2"/>',
  bolt: '<path d="m13 2-9 12h7l-1 8 10-13h-7Z"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V6a4 4 0 0 1 8 0v4m-4 5v2"/>',
  reset: '<path d="M3 10a9 9 0 1 1 2 8M3 4v6h6"/>',
  motion: '<path d="M5 4v16l14-8Z"/>',
  pause: '<path d="M8 4v16M16 4v16"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v.1"/>',
  arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
  layers: '<path d="m12 3 10 5-10 5L2 8Zm-10 9 10 5 10-5M2 16l10 5 10-5"/>',
  chevron: '<path d="m8 10 4 4 4-4"/>',
};
function icon(name: string): string {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] ?? icons.info}</svg>`;
}
function reading(key: MetricKey, className = '', absolute = false): string {
  return `<span class="reading ${className}" data-reading="${key}"${absolute ? ' data-absolute="true"' : ''}>— <small>${METRIC_INFO[key].unit}</small></span>`;
}
function quality(key: MetricKey): string { return `<span class="metric-quality" data-quality="${key}">Warte auf Daten</span>`; }
function label(key: AnchorKey, name: string, glyph: string, className: string): string {
  return `<button type="button" class="scene-label ${className}" data-detail="${key}" data-anchor="${key}">
    <span class="node-icon">${icon(glyph)}</span><span class="node-content"><span class="node-name">${name}</span>
    ${reading(key, '', key === 'grid' || key === 'batteryPower')}
    <span class="node-caption" data-caption="${key}">Warte auf Daten</span></span></button>`;
}
function load(key: MetricKey, name: string, subtitle: string, glyph: string, estimated = false): string {
  return `<button type="button" class="load-card${estimated ? ' is-estimate' : ''}" data-detail="${key}">
    <span class="load-icon">${icon(glyph)}</span><span class="load-copy"><span class="load-name">${name}</span><span class="load-subtitle">${subtitle}</span>${quality(key)}</span>
    ${reading(key)}<span class="load-arrow">${icon('chevron')}</span></button>`;
}

// This template is static. Every value originating at the API uses textContent.
app.innerHTML = `
  <main class="dashboard" id="dashboard" aria-label="Energieübersicht Zuhause">
    <header class="page-header">
      <div class="brand-mark">${icon('home')}</div>
      <div class="heading"><div class="eyebrow">ZUHAUSE <span>/</span> ENERGIE</div><h1>Übersicht Energie und PV</h1></div>
      <div class="header-meta">
        <div class="connection-row"><span class="mode-badge" id="mode-badge">Lädt</span><span class="connection-badge" id="connection-badge"><i></i><span>Verbindung wird hergestellt</span></span></div>
        <div class="header-subline"><span class="readonly">${icon('lock')}Nur Anzeige</span><time id="updated-at">Noch kein Snapshot</time></div>
      </div>
      <div class="app-switcher"><button class="icon-button" id="apps-button" type="button" aria-label="Lokale Apps anzeigen" aria-expanded="false" aria-controls="apps-menu">${icon('layers')}</button><div class="apps-menu" id="apps-menu" hidden><p>Lokale Apps</p><div id="apps-list">Wird nach Anmeldung geladen.</div></div></div>
    </header>

    <section class="overview-strip" aria-label="Kennzahlen">
      <button class="summary-stat" type="button" data-detail="dailyYield"><span class="stat-icon gold">${icon('sun')}</span><span><span class="stat-name"><span class="stat-full-name">Wechselrichterertrag heute</span><span class="stat-short-name" aria-hidden="true">WR-Ertrag heute</span></span>${reading('dailyYield')}${quality('dailyYield')}</span></button>
      <button class="summary-stat" type="button" data-detail="peak"><span class="stat-icon">${icon('bolt')}</span><span><span class="stat-name"><span class="stat-full-name">Gemeldete Spitze</span><span class="stat-short-name" aria-hidden="true">AC-Tagesspitze</span></span>${reading('peak')}${quality('peak')}</span></button>
      <button class="summary-stat" type="button" data-detail="inverter"><span class="stat-icon">${icon('layers')}</span><span><span class="stat-name"><span class="stat-full-name">Hybridwechselrichter · AC</span><span class="stat-short-name" aria-hidden="true">Hybrid · AC</span></span>${reading('inverter')}${quality('inverter')}</span></button>
      <button class="summary-stat" type="button" data-detail="batterySoc"><span class="stat-icon green">${icon('battery')}</span><span><span class="stat-name"><span class="stat-full-name">Speicherfüllstand</span><span class="stat-short-name" aria-hidden="true">Speicher</span></span>${reading('batterySoc')}${quality('batterySoc')}</span></button>
    </section>

    <div class="workspace">
      <section class="scene-card" aria-label="3D-Energiesystem">
        <div class="scene-stage" id="scene-stage">
          <div class="scene-atmosphere" aria-hidden="true"></div>
          <svg class="leader-layer" id="leader-layer" aria-hidden="true">${(['pv', 'batteryPower', 'grid', 'heatPump', 'wallboxCarport', 'wallboxAnbau'] as AnchorKey[]).map((key) => `<path data-leader="${key}"/><circle data-dot="${key}" r="3"/>`).join('')}</svg>
          <div class="scene-labels" id="scene-labels">
            ${label('pv', 'Dachanlage', 'sun', 'label-pv')}
            ${label('batteryPower', 'Batteriespeicher', 'battery', 'label-battery')}
            ${label('grid', 'Stromnetz', 'grid', 'label-grid')}
            ${label('heatPump', 'Wärmepumpe', 'heat', 'label-heat')}
            ${label('wallboxCarport', 'Carport', 'car', 'label-carport')}
            ${label('wallboxAnbau', 'Anbau · EV9', 'car', 'label-anbau')}
          </div>
          <div class="scene-loading" id="scene-loading"><span class="loading-spinner" aria-hidden="true"></span>3D-Ansicht wird vorbereitet</div>
          <div class="numeric-fallback" id="numeric-fallback" hidden>
            <div class="fallback-heading">${icon('home')}<div><h3>Deine Energie. Alle Messwerte.</h3><p id="fallback-reason">3D ist hier nicht verfügbar. Die Live-Anzeige funktioniert weiterhin.</p></div></div>
            <div class="fallback-grid">${keys.map((key) => `<button type="button" data-detail="${key}"><span>${METRIC_INFO[key].label}</span>${reading(key, '', key === 'grid' || key === 'batteryPower')}${quality(key)}</button>`).join('')}</div>
          </div>
          <span class="scene-hint" id="scene-hint">Schematische Darstellung · zum Drehen ziehen</span>
        </div>
        <div class="scene-toolbar"><div class="legend" aria-label="Energiefarben"><span><i class="dot-pv"></i>PV · DC</span><span><i class="dot-battery"></i>Speicher</span><span><i class="dot-grid"></i>Netz</span><span><i class="dot-load"></i>AC-Bus</span></div>
          <div class="scene-controls" aria-label="Ansichtssteuerung">
            <button type="button" class="icon-button rotate-button" id="rotate-left" aria-label="Haus nach links drehen">${icon('chevron')}</button>
            <button type="button" class="icon-button rotate-button" id="rotate-right" aria-label="Haus nach rechts drehen">${icon('chevron')}</button>
            <button type="button" class="icon-button" id="reset-view" aria-label="3D-Ansicht zurücksetzen">${icon('reset')}</button>
            <button type="button" class="motion-button" id="motion-button" aria-pressed="true">${icon('pause')}<span>Flussanimation an</span></button>
          </div>
        </div>
      </section>

      <aside class="readings-panel" id="readings" tabindex="-1" aria-labelledby="readings-title">
        <button type="button" class="total-card" data-detail="houseTotal"><span class="total-heading"><span class="eyebrow" id="readings-title">HAUS GESAMT</span>${icon('home')}</span>${reading('houseTotal', 'total-value')}${quality('houseTotal')}<span class="total-explanation">Alle Verbraucher enthalten.<br>Die Teilverbräuche stehen darunter.</span><span class="total-bottom">Messgrenzen ansehen ${icon('arrow')}</span></button>
        <div class="loads-heading"><h2>Verbrauch im Detail</h2><span>In Gesamtlast enthalten</span></div>
        <div class="load-list">
          ${load('heatPump', 'Wärmepumpe', 'L1 + L2 + L3', 'heat')}
          ${load('wallboxCarport', 'Carport', 'Gemessene AC-Ladeleistung', 'car')}
          ${load('wallboxAnbau', 'Anbau · EV9', 'Fahrzeugwert · Schätzung', 'car', true)}
          ${load('houseOther', 'Übriges Haus', 'Restlast · Schätzung', 'home', true)}
        </div>
        <p class="measurement-note">${icon('info')}Teilwerte nicht zur Gesamtlast addieren. Restlast und EV9 sind Schätzungen.</p>
      </aside>
    </div>

    <section class="flow-strip" aria-label="Richtungen der Energieflüsse">
      <span class="flow-strip-title">ENERGIEWEGE</span>
      <span class="flow-semantic gold" id="flow-pv">PV → Hybrid · DC, keine aktuellen Daten</span>
      <span class="flow-semantic" id="flow-inverter">Hybrid ↔ AC-Bus · Richtung unbekannt</span>
      <span class="flow-semantic green" id="flow-battery">Speicher ↔ Hybrid · Richtung unbestätigt</span>
      <span class="flow-semantic blue" id="flow-grid">Netz ↔ AC-Bus · Richtung unbekannt</span>
      <span class="flow-consumers">AC-Bus → Verbraucher · keine direkte PV-Zuordnung</span>
    </section>
    <footer class="page-footer"><p id="data-note">Warte auf den ersten authentifizierten Snapshot. Fehlende Messwerte werden nicht durch Null ersetzt.</p><button type="button" data-detail="houseTotal">${icon('info')}Daten & Messgrenzen</button></footer>
    <p class="sr-only" role="status" aria-live="polite" id="announcement"></p>
  </main>

  <dialog class="detail-dialog" id="detail-dialog" aria-labelledby="detail-title">
    <div class="detail-head"><div><span class="eyebrow">MESSWERT / QUELLEN</span><h2 id="detail-title">Messwert</h2></div><button type="button" class="icon-button" id="close-detail" aria-label="Messwertdetails schließen">${icon('close')}</button></div>
    <div class="detail-reading" id="detail-reading"></div><div class="detail-badges" id="detail-badges"></div>
    <p class="detail-note" id="detail-note"></p><p class="detail-server-note" id="detail-server-note" hidden></p>
    <dl class="detail-summary"><div><dt>Normalisierter Messwert / Einheit</dt><dd id="detail-raw"></dd></div><div><dt>Snapshot erzeugt</dt><dd id="detail-time"></dd></div><div><dt>Verbindung / Modus</dt><dd id="detail-connection"></dd></div></dl>
    <h3 class="sources-title">Messquellen</h3><div class="detail-sources" id="detail-sources"></div>
    <button type="button" class="related-metric" id="related-metric" hidden>Speicherfüllstand ansehen ${icon('arrow')}</button>
    <section class="detail-notes"><h3>Hinweise zur Datenqualität</h3><ul id="detail-notes"></ul></section>
    <p class="detail-readonly">${icon('lock')}Nur lesender Zugriff. Keine Geräteaktionen und keine HA-Tokens im Browser.</p>
  </dialog>

  <dialog class="login-dialog" id="login-dialog" aria-labelledby="login-title" aria-describedby="login-description">
    <div class="login-symbol">${icon('home')}</div><span class="eyebrow">LOKAL. PRIVAT. ZUHAUSE.</span><h2 id="login-title">Deine Energieübersicht</h2>
    <p id="login-description">Mit der lokalen Host-Sitzung anmelden. Dieses Dashboard kann ausschließlich Messwerte lesen.</p>
    <form id="login-form"><label for="host-password">Host-Passwort</label><input id="host-password" name="password" type="password" autocomplete="current-password" required maxlength="1024" aria-describedby="lan-warning login-error"/><button class="primary-button" id="login-submit" type="submit">Übersicht öffnen ${icon('arrow')}</button></form>
    <p class="lan-warning" id="lan-warning" hidden>${icon('info')}Nur im vertrauenswürdigen LAN; HTTPS empfohlen.</p>
    <p class="login-error" id="login-error" role="alert"></p><button type="button" class="retry-button" id="retry-session">Sitzung erneut prüfen</button>
    <p class="login-privacy">Das Passwort wird nicht gespeichert. Die Anmeldung verwendet ein HTTP-only-Sitzungscookie.</p>
  </dialog>`;

function element<T extends HTMLElement = HTMLElement>(id: string): T {
  const result = document.getElementById(id);
  if (!result) throw new Error(`Missing dashboard element: ${id}`);
  return result as T;
}

let snapshot: EnergySnapshot | null = null;
let session: Session | null = null;
let source: EventSource | null = null;
let scene: EnergyScene | null = null;
let transportOnline = false;
let connecting = true;
let invalidPayload = false;
let timedOut = false;
let receivedAt: number | null = null;
let selected: MetricKey | null = null;
let destroyed = false;
let sessionPending = false;
let sessionRequest = 0;
let sceneState: SceneState | null = null;
const lifetime = new AbortController();
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let motionEnabled = !reducedMotion.matches;
const loginDialog = element<HTMLDialogElement>('login-dialog');
const detailDialog = element<HTMLDialogElement>('detail-dialog');
const dashboard = element('dashboard');
const sceneHost = element('scene-stage');
const readings = Array.from(document.querySelectorAll<HTMLElement>('[data-reading]'));
const qualities = Array.from(document.querySelectorAll<HTMLElement>('[data-quality]'));
const captions = Array.from(document.querySelectorAll<HTMLElement>('[data-caption]'));
const numberFormatter = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 });
const smallFormatter = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 3 });
const timeFormatter = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const dateFormatter = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'medium' });
const online = (): boolean => transportOnline && !timedOut && !invalidPayload && snapshot?.connection === 'connected';

function snapshotIsOld(): boolean {
  return !!snapshot && streamIsOld(receivedAt);
}

function originalValue(value: number | null): string {
  // Retain full numeric precision, including tiny nonzero readings and exponents.
  return value === null ? '—' : String(value).replace('.', ',');
}

async function requestApi(path: string, options: RequestInit = {}): Promise<Response> {
  const controller = new AbortController();
  const abort = (): void => controller.abort();
  lifetime.signal.addEventListener('abort', abort, { once: true });
  const timeout = window.setTimeout(abort, 10_000);
  try {
    return await fetch(api(path), {
      ...options, credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
    });
  } finally {
    window.clearTimeout(timeout);
    lifetime.signal.removeEventListener('abort', abort);
  }
}

function displayMetric(key: MetricKey): Metric {
  const metric = metricFor(snapshot, key);
  const wrongUnit = metric.value !== null && metric.unit !== METRIC_INFO[key].unit;
  const badSoc = key === 'batterySoc' && metric.value !== null && (metric.value < 0 || metric.value > 100);
  const negativeLoad = ['pv', 'heatPump', 'wallboxCarport', 'wallboxAnbau', 'houseTotal', 'houseOther', 'dailyYield', 'peak'].includes(key)
    && metric.value !== null && metric.value < 0;
  if (wrongUnit || badSoc || negativeLoad) return { ...metric, status: 'invalid' };
  if (metric.status === 'ok' && !online()) return { ...metric, status: 'stale' };
  return metric;
}

function formatValue(value: number | null, unit: string, status: string, absolute = false): { value: string; unit: string } {
  if (value === null || !Number.isFinite(value) || (status !== 'ok' && status !== 'stale')) return { value: '—', unit };
  const numeric = absolute ? Math.abs(value) : value;
  if (unit === 'W' && Math.abs(numeric) >= 1000) return { value: numberFormatter.format(numeric / 1000), unit: 'kW' };
  const formatter = Math.abs(numeric) < 1 && numeric !== 0 ? smallFormatter : numberFormatter;
  const formatted = formatter.format(numeric);
  if (numeric !== 0 && Number(formatted.replace(',', '.')) === 0) return { value: numeric > 0 ? '< 0,001' : '> −0,001', unit };
  return { value: formatted, unit };
}

function writeReading(target: HTMLElement, metric: Metric, absolute = false): void {
  const formatted = formatValue(metric.value, metric.unit, metric.status, absolute);
  const unit = document.createElement('small');
  unit.textContent = formatted.unit;
  target.replaceChildren(document.createTextNode(`${formatted.value} `), unit);
  target.dataset.status = metric.status;
}

function metricCaption(key: MetricKey): string {
  const metric = displayMetric(key);
  if (metric.status !== 'ok') return snapshot ? STATUS_LABELS[metric.status] : 'Warte auf Daten';
  const value = metric.value;
  if (key === 'grid') return value === 0 ? 'Netto ausgeglichen' : value !== null && value > 0 ? 'Einspeisung → Netz' : 'Netzbezug → AC-Bus';
  if (key === 'batteryPower') {
    if (!snapshot?.batteryDirectionConfirmed) return 'Richtung unbestätigt';
    return value === 0 ? 'Kein Nettofluss' : value !== null && value > 0 ? 'Laden · Hybrid → Speicher' : 'Entladen · Speicher → Hybrid';
  }
  if (key === 'pv') return 'DC · Dachanlage';
  if (key === 'wallboxAnbau') return 'Fahrzeugwert · Schätzung';
  if (key === 'heatPump') return 'AC · Summe der 3 Phasen';
  if (key === 'wallboxCarport') return 'Gemessene AC-Leistung';
  return metric.estimated ? 'Schätzung' : 'Aktuell';
}

function announcement(text: string): void {
  const target = element('announcement');
  if (target.textContent !== text) target.textContent = text;
}

function paintConnection(): void {
  const mode = snapshot?.mode ?? (session?.demo ? 'demo' : null);
  const modeBadge = element('mode-badge');
  modeBadge.textContent = mode === 'demo' ? 'DEMO' : mode === 'live' ? 'LIVE' : 'LÄDT';
  modeBadge.dataset.mode = mode ?? 'loading';
  const badge = element('connection-badge');
  const state = online() ? 'online' : connecting && !timedOut && !invalidPayload ? 'connecting' : 'offline';
  badge.dataset.state = state;
  const description = online() ? 'Verbunden' : invalidPayload ? 'Datenformat ungültig'
    : snapshot?.connection === 'authentication_failed' ? 'Datenzugriff verweigert'
    : timedOut ? 'Snapshot veraltet' : connecting ? 'Verbinde …' : 'Offline';
  badge.querySelector('span')!.textContent = description;
  const update = element<HTMLTimeElement>('updated-at');
  if (snapshot) {
    update.dateTime = snapshot.generatedAt;
    update.textContent = `Stand ${timeFormatter.format(new Date(snapshot.generatedAt))}${online() ? '' : ' · veraltet'}`;
  } else {
    update.removeAttribute('datetime');
    update.textContent = 'Noch kein Snapshot';
  }
  announcement(`${mode === 'demo' ? 'Demodaten. ' : ''}${description}. ${online() ? 'Nur lesende Anzeige.' : 'Keine fehlenden Werte durch Null ersetzt.'}`);
}

function paintFlows(): void {
  const watts = (key: MetricKey): number | null => online() && displayMetric(key).status === 'ok' ? currentWatts(snapshot, key) : null;
  const pv = watts('pv'), inverter = watts('inverter'), battery = watts('batteryPower'), grid = watts('grid');
  element('flow-pv').textContent = pv === null ? 'PV → Hybrid · DC, keine aktuellen Daten' : pv === 0 ? 'PV · kein gemeldeter DC-Fluss' : 'PV → Hybrid · DC';
  element('flow-inverter').textContent = inverter === null ? 'Hybrid ↔ AC-Bus · Richtung unbekannt' : inverter === 0 ? 'Hybrid · kein Nettofluss' : inverter > 0 ? 'Hybrid → AC-Bus · AC inkl. Speicher' : 'AC-Bus → Hybrid · AC';
  element('flow-grid').textContent = grid === null ? 'Netz ↔ AC-Bus · Richtung unbekannt' : grid === 0 ? 'Netz · netto ausgeglichen' : grid > 0 ? 'AC-Bus → Netz · Einspeisung' : 'Netz → AC-Bus · Bezug';
  element('flow-battery').textContent = !snapshot?.batteryDirectionConfirmed ? 'Speicher ↔ Hybrid · Richtung unbestätigt' : battery === null ? 'Speicher ↔ Hybrid · keine aktuellen Daten' : battery === 0 ? 'Speicher · kein Nettofluss' : battery > 0 ? 'Hybrid → Speicher · Laden' : 'Speicher → Hybrid · Entladen';
}

function render(): void {
  paintConnection();
  for (const target of readings) {
    const key = target.dataset.reading as MetricKey;
    writeReading(target, displayMetric(key), target.dataset.absolute === 'true');
  }
  for (const target of qualities) {
    const key = target.dataset.quality as MetricKey;
    const metric = displayMetric(key);
    target.textContent = !snapshot ? 'Warte auf Daten' : metric.status === 'ok' ? metric.estimated ? 'Aktuell · geschätzt' : 'Aktuell' : STATUS_LABELS[metric.status];
    target.dataset.status = metric.status;
  }
  captions.forEach((target) => { target.textContent = metricCaption(target.dataset.caption as MetricKey); });
  const missingCount = keys.filter((key) => displayMetric(key).status !== 'ok').length;
  const note = element('data-note');
  if (invalidPayload) note.textContent = 'Snapshot nicht lesbar. Letzte Werte sind veraltet; es werden keine Ersatzwerte erzeugt.';
  else if (!snapshot) note.textContent = 'Warte auf den ersten authentifizierten Snapshot. Fehlende Messwerte werden nicht durch Null ersetzt.';
  else if (snapshot.connection === 'authentication_failed') note.textContent = 'Der Host meldet einen Authentifizierungsfehler der Datenquelle. Host-Konfiguration prüfen; der Browser benötigt kein HA-Token.';
  else if (!online()) note.textContent = 'Keine aktuellen Daten. Vorhandene Werte zeigen den letzten Snapshot; kein automatischer Wechsel zu Demo.';
  else note.textContent = `${snapshot.mode === 'demo' ? 'Demonstration · keine realen Live-Messwerte. ' : ''}${missingCount ? `${missingCount} von ${keys.length} Messwerten nicht aktuell. ` : ''}${snapshot.notes[0] ?? 'Messwerte kommen vom lokalen Host. Energiewege zeigen die Topologie, keine exakte PV-Zuteilung.'}`;
  paintFlows();
  // Updates happen only for snapshots/status changes, never inside the animation loop.
  scene?.update(snapshot, online());
  if (selected && detailDialog.open) renderDetail(selected);
}

function badge(text: string, className = ''): HTMLElement {
  const item = document.createElement('span');
  item.className = `detail-badge ${className}`;
  item.textContent = text;
  return item;
}

function renderDetail(key: MetricKey): void {
  const metric = displayMetric(key);
  const raw = metricFor(snapshot, key);
  element('detail-title').textContent = METRIC_INFO[key].label;
  writeReading(element('detail-reading'), metric, key === 'grid' || key === 'batteryPower');
  const badges = [badge(snapshot ? STATUS_LABELS[metric.status] : 'Warte auf Daten', metric.status)];
  if (raw.estimated || key === 'wallboxAnbau' || key === 'houseOther') badges.push(badge('Schätzung', 'estimated'));
  if (snapshot?.mode === 'demo') badges.push(badge('Demodaten', 'estimated'));
  if (key === 'batteryPower') badges.push(badge(snapshot?.batteryDirectionConfirmed ? 'Vorzeichen bestätigt' : 'Richtung unbestätigt'));
  element('detail-badges').replaceChildren(...badges);
  element('detail-note').textContent = METRIC_INFO[key].note;
  const serverNote = element('detail-server-note');
  serverNote.textContent = raw.detail ?? '';
  serverNote.hidden = !raw.detail;
  element('detail-raw').textContent = `${raw.value === null ? 'Kein numerischer Wert' : originalValue(raw.value)} ${raw.unit || 'Einheit unbekannt'}${raw.unit !== METRIC_INFO[key].unit ? ` · Erwartet: ${METRIC_INFO[key].unit}` : ''}`;
  element('detail-time').textContent = snapshot ? dateFormatter.format(new Date(snapshot.generatedAt)) : 'Noch kein Snapshot';
  element('detail-connection').textContent = `${online() ? 'Verbunden' : 'Nicht aktuell'} / ${snapshot?.mode === 'demo' ? 'Demo' : snapshot?.mode === 'live' ? 'Live' : 'Noch unbekannt'}`;
  const sources = element('detail-sources');
  sources.replaceChildren();
  if (!raw.sources.length) {
    const empty = document.createElement('p');
    empty.className = 'source-empty';
    empty.textContent = 'Keine Messquelle im Snapshot angegeben. Ein fehlender Wert bedeutet nicht 0.';
    sources.append(empty);
  }
  for (const sourceMetric of raw.sources) {
    const item = document.createElement('article');
    item.className = 'source-row';
    const name = document.createElement('h4'); name.textContent = sourceMetric.label;
    const entity = document.createElement('code'); entity.textContent = sourceMetric.entityId;
    const details = document.createElement('p');
    const sourceStatus = Object.prototype.hasOwnProperty.call(STATUS_LABELS, sourceMetric.status)
      ? STATUS_LABELS[sourceMetric.status as keyof typeof STATUS_LABELS] : sourceMetric.status;
    // Source values are not unit-converted: original value and unit remain inspectable.
    details.textContent = `${originalValue(sourceMetric.value)} ${sourceMetric.unit} · ${sourceStatus}${!online() ? ' · Snapshot veraltet' : ''}`;
    item.append(name, entity, details);
    for (const [label, timestamp] of [
      ['In HA gemeldet', sourceMetric.reportedAt],
      ['HA-Zustand geprüft', sourceMetric.verifiedAt],
      ['Wert/Attribute geändert', sourceMetric.updatedAt],
      ['Meldezeit im API-Cache (nicht für Aktualität verwendet)', sourceMetric.cachedReportedAt],
    ]) {
      if (!timestamp) continue;
      const time = document.createElement('p'); time.className = 'source-timestamp';
      time.textContent = `${label}: ${dateFormatter.format(new Date(timestamp))}`;
      item.append(time);
    }
    if (sourceMetric.freshnessBasis === 'verified') {
      const info = document.createElement('p'); info.className = 'source-timestamp';
      info.textContent = 'Aktualität: bestätigter HA-Zustand. Eine verlässlich aktuelle HA-Meldezeit ist noch nicht verfügbar; der Gerätemesszeitpunkt ist unbekannt.';
      item.append(info);
    }
    sources.append(item);
  }
  const notes = element('detail-notes');
  notes.replaceChildren();
  const allNotes = [...(snapshot?.notes ?? [])];
  if (!online()) allNotes.unshift('Dieser Snapshot ist nicht aktuell. Fließende Animationen sind angehalten.');
  if (snapshot?.mode === 'demo') allNotes.unshift('Dies sind ausdrücklich Demodaten, nicht der aktuelle Zustand des Hauses.');
  if (metric.status === 'invalid' && raw.status !== 'invalid') allNotes.unshift('Wert oder Einheit widerspricht dem erwarteten Messvertrag. Der Messwert wird nicht als gültig dargestellt.');
  if (!allNotes.length) allNotes.push('Keine weiteren Hinweise vom Host. Die Messgrenzen des oben beschriebenen Werts gelten weiterhin.');
  for (const text of allNotes) { const item = document.createElement('li'); item.textContent = text; notes.append(item); }
  element('related-metric').hidden = key !== 'batteryPower';
}

function openDetail(key: MetricKey): void {
  if (loginDialog.open) return;
  selected = key;
  renderDetail(key);
  scene?.select(key);
  if (!detailDialog.open) detailDialog.showModal();
}

function stopStream(): void {
  source?.close();
  source = null;
  transportOnline = false;
}

function showLogin(message = ''): void {
  ++sessionRequest;
  stopStream();
  connecting = false;
  snapshot = null; // Do not expose cached authenticated data after access is revoked.
  session = null;
  receivedAt = null;
  invalidPayload = timedOut = false;
  detailDialog.close();
  for (const id of ['detail-reading', 'detail-badges', 'detail-note', 'detail-server-note', 'detail-raw', 'detail-time', 'detail-connection', 'detail-sources', 'detail-notes']) element(id).replaceChildren();
  element('apps-list').replaceChildren(document.createTextNode('Anmeldung erforderlich.'));
  element('apps-menu').hidden = true;
  element('apps-button').setAttribute('aria-expanded', 'false');
  element('login-error').textContent = message;
  element('lan-warning').hidden = location.protocol !== 'http:';
  render();
  if (!loginDialog.open) loginDialog.showModal();
  dashboard.inert = true;
}

function startStream(): void {
  stopStream();
  if (destroyed) return;
  connecting = true;
  invalidPayload = timedOut = false;
  render();
  const stream = new EventSource(api(`apps/${visualId}/events`), { withCredentials: true });
  source = stream;
  stream.addEventListener('open', () => {
    if (source !== stream) return;
    // An open socket is not proof of fresh data. Wait for a valid snapshot.
    connecting = true;
    render();
  }, { signal: lifetime.signal });
  stream.addEventListener('snapshot', (event) => {
    if (source !== stream || destroyed) return;
    let parsed: EnergySnapshot | null = null;
    try { parsed = parseSnapshot(JSON.parse((event as MessageEvent<string>).data) as unknown); } catch { /* Keep cached readings stale. */ }
    if (!parsed) {
      invalidPayload = true;
      transportOnline = false;
      connecting = false;
      render();
      return;
    }
    // A data-source auth error is not a failed host cookie session. Only the
    // session endpoint / access-denied event asks for local reauthentication.
    snapshot = parsed;
    receivedAt = performance.now();
    invalidPayload = false;
    timedOut = snapshotIsOld();
    transportOnline = true;
    connecting = parsed.connection === 'connecting';
    render();
  }, { signal: lifetime.signal });
  stream.addEventListener('error', () => {
    if (source !== stream || destroyed) return;
    transportOnline = false;
    connecting = false;
    render();
    // Native EventSource reconnect/backoff; reauthentication checked separately.
    void checkSession(false);
  }, { signal: lifetime.signal });
  stream.addEventListener('access-denied', () => {
    if (source === stream) showLogin('Zugriff verweigert. Bitte die lokale Host-Sitzung erneuern.');
  }, { signal: lifetime.signal });
}

function parseSession(input: unknown): Session | null {
  if (!input || typeof input !== 'object') return null;
  const value = input as Partial<Session>;
  return typeof value.authenticated === 'boolean' && (value.mode === 'ingress' || value.mode === 'lan') && typeof value.demo === 'boolean'
    ? value as Session : null;
}

async function checkSession(restart = true): Promise<void> {
  if (sessionPending || destroyed) return;
  sessionPending = true;
  const request = ++sessionRequest;
  const retry = element<HTMLButtonElement>('retry-session');
  retry.disabled = true;
  try {
    const response = await requestApi('session');
    if (destroyed || request !== sessionRequest) return;
    if (response.status === 401 || response.status === 403) { showLogin('Eine lokale Anmeldung ist erforderlich.'); return; }
    if (!response.ok) throw new Error('Session endpoint unavailable');
    const current = parseSession(await response.json() as unknown);
    if (destroyed || request !== sessionRequest) return;
    if (!current) throw new Error('Invalid session response');
    if (!current.authenticated) {
      showLogin(current.mode === 'ingress' ? 'Ingress-Zugang nicht authentifiziert. Die Home-Assistant-Sitzung prüfen oder lokal anmelden.' : '');
      return;
    }
    session = current;
    dashboard.inert = false;
    loginDialog.close();
    element<HTMLInputElement>('host-password').value = '';
    if (restart || !source) startStream();
    void loadApps();
  } catch {
    if (destroyed) return;
    if (restart) {
      connecting = false;
      transportOnline = false;
      showLogin('Der lokale Host ist nicht erreichbar. Verbindung prüfen und erneut versuchen.');
    }
  } finally {
    sessionPending = false;
    retry.disabled = false;
  }
}

async function login(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  if (sessionPending || destroyed) return;
  const input = element<HTMLInputElement>('host-password');
  if (!input.value) return;
  sessionPending = true;
  ++sessionRequest;
  const button = element<HTMLButtonElement>('login-submit');
  button.disabled = true;
  input.disabled = true;
  element('login-error').textContent = '';
  try {
    // Transient request body only. Never localStorage, URL, logging or a HA token.
    const request = requestApi('session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: input.value }),
    });
    input.value = '';
    const response = await request;
    if (destroyed) return;
    if (response.status === 401 || response.status === 403) {
      element('login-error').textContent = 'Anmeldung nicht erfolgreich. Host-Passwort prüfen.';
    } else if (response.status === 429) {
      element('login-error').textContent = 'Zu viele Anmeldeversuche. Bitte später erneut versuchen.';
    } else if (!response.ok) {
      element('login-error').textContent = 'Der Host konnte die Anmeldung nicht abschließen.';
    } else {
      sessionPending = false;
      await checkSession(); // The cookie, not the POST response, proves the session.
    }
  } catch {
    if (!destroyed) element('login-error').textContent = 'Host nicht erreichbar. Das Passwort wird nicht gespeichert.';
  } finally {
    sessionPending = false;
    input.value = '';
    input.disabled = false;
    button.disabled = false;
    if (loginDialog.open) input.focus();
  }
}

async function loadApps(): Promise<void> {
  try {
    const response = await requestApi('apps');
    if (response.status === 401 || response.status === 403) { showLogin('Die Sitzung ist abgelaufen.'); return; }
    if (!response.ok) throw new Error('Apps unavailable');
    const data: unknown = await response.json();
    if (destroyed || !session?.authenticated || !Array.isArray(data)) return;
    const list = element('apps-list');
    list.replaceChildren();
    for (const entry of data as Partial<HostedApp>[]) {
      if (!entry || typeof entry.id !== 'string' || typeof entry.name !== 'string' || typeof entry.url !== 'string') continue;
      // Host-local links only; a leading /apps/ still retains the Ingress prefix.
      const url = new URL(entry.url.startsWith('/apps/') ? entry.url.slice(1) : entry.url, hostBase);
      if (url.origin !== hostBase.origin || !url.pathname.startsWith(new URL('apps/', hostBase).pathname)) continue;
      const link = document.createElement('a');
      link.href = url.href;
      link.textContent = entry.name;
      const version = document.createElement('small'); version.textContent = typeof entry.version === 'string' ? entry.version : '';
      link.append(version);
      if (entry.id === visualId) { link.setAttribute('aria-current', 'page'); link.className = 'current-app'; }
      list.append(link);
    }
    if (!list.childElementCount) list.textContent = 'Keine weiteren Apps verfügbar.';
  } catch {
    if (!destroyed) element('apps-list').textContent = 'App-Liste derzeit nicht verfügbar.';
  }
}

function paintMotion(): void {
  const effective = motionEnabled && !reducedMotion.matches;
  scene?.setMotion(effective);
  const button = element<HTMLButtonElement>('motion-button');
  button.setAttribute('aria-pressed', String(effective));
  button.innerHTML = `${icon(effective ? 'pause' : 'motion')}<span>${reducedMotion.matches ? 'Bewegung reduziert' : effective ? 'Flussanimation an' : 'Flussanimation aus'}</span>`;
  button.disabled = reducedMotion.matches || sceneState !== 'ready';
  button.title = reducedMotion.matches ? 'Die Systemeinstellung für reduzierte Bewegung wird respektiert.' : 'Nur die Darstellung ändern; keine Geräteaktion.';
}

function sceneStatus(state: SceneState): void {
  sceneState = state;
  const fallback = state !== 'ready';
  element('numeric-fallback').hidden = !fallback;
  element('scene-labels').hidden = fallback;
  element('leader-layer').style.display = fallback ? 'none' : '';
  element('scene-loading').hidden = true;
  element('scene-hint').hidden = fallback;
  element('fallback-reason').textContent = state === 'lost'
    ? 'Die Grafikverbindung wurde unterbrochen. Messwerte bleiben verfügbar; 3D wird nach Wiederherstellung fortgesetzt.'
    : 'WebGL ist hier nicht verfügbar. Alle Messwerte und Details funktionieren auch ohne 3D.';
  for (const id of ['reset-view', 'rotate-left', 'rotate-right']) element<HTMLButtonElement>(id).disabled = fallback;
  paintMotion();
}

const labelElements = new Map<AnchorKey, { button: HTMLElement; line: SVGPathElement; dot: SVGCircleElement }>();
for (const button of document.querySelectorAll<HTMLElement>('[data-anchor]')) {
  const key = button.dataset.anchor as AnchorKey;
  const line = document.querySelector<SVGPathElement>(`[data-leader="${key}"]`);
  const dot = document.querySelector<SVGCircleElement>(`[data-dot="${key}"]`);
  if (line && dot) labelElements.set(key, { button, line, dot });
}

function project(anchors: Record<AnchorKey, { x: number; y: number }>): void {
  const bounds = sceneHost.getBoundingClientRect();
  for (const [key, { button, line, dot }] of labelElements) {
    const rect = button.getBoundingClientRect();
    // Embedded layout omits duplicate consumer labels, not their details/data.
    const visible = button.getClientRects().length > 0;
    line.style.display = dot.style.display = visible ? '' : 'none';
    if (!visible) continue;
    const point = anchors[key];
    const centerX = rect.left - bounds.left + rect.width / 2;
    const centerY = rect.top - bounds.top + rect.height / 2;
    const startX = Math.min(Math.max(point.x, rect.left - bounds.left + 7), rect.right - bounds.left - 7);
    const startY = Math.min(Math.max(point.y, rect.top - bounds.top + 7), rect.bottom - bounds.top - 7);
    const dx = point.x - centerX, dy = point.y - centerY;
    const edgeX = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? rect.right - bounds.left : rect.left - bounds.left) : startX;
    const edgeY = Math.abs(dx) > Math.abs(dy) ? startY : (dy > 0 ? rect.bottom - bounds.top : rect.top - bounds.top);
    line.setAttribute('d', `M ${edgeX} ${edgeY} L ${point.x} ${point.y}`);
    dot.setAttribute('cx', String(point.x));
    dot.setAttribute('cy', String(point.y));
  }
}

async function initializeScene(): Promise<void> {
  try {
    const module = await import('./scene');
    if (destroyed) return;
    scene = new module.EnergyScene(sceneHost, { onState: sceneStatus, onProject: project });
    paintMotion();
    scene.update(snapshot, online());
  } catch {
    if (!destroyed) sceneStatus('unsupported');
  }
}

document.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target : null;
  const detail = target?.closest<HTMLElement>('[data-detail]');
  const key = detail?.dataset.detail as MetricKey | undefined;
  if (key && keys.includes(key)) openDetail(key);
  if (!target?.closest('.app-switcher')) {
    element('apps-menu').hidden = true;
    element('apps-button').setAttribute('aria-expanded', 'false');
  }
}, { signal: lifetime.signal });
element('close-detail').addEventListener('click', () => detailDialog.close(), { signal: lifetime.signal });
detailDialog.addEventListener('close', () => { selected = null; scene?.select(null); }, { signal: lifetime.signal });
detailDialog.addEventListener('click', (event) => { if (event.target === detailDialog) { const box = detailDialog.getBoundingClientRect(); if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) detailDialog.close(); } }, { signal: lifetime.signal });
element('related-metric').addEventListener('click', () => openDetail('batterySoc'), { signal: lifetime.signal });
loginDialog.addEventListener('cancel', (event) => event.preventDefault(), { signal: lifetime.signal });
element('login-form').addEventListener('submit', (event) => { void login(event as SubmitEvent); }, { signal: lifetime.signal });
element('retry-session').addEventListener('click', () => { void checkSession(); }, { signal: lifetime.signal });
element('reset-view').addEventListener('click', () => scene?.reset(), { signal: lifetime.signal });
element('rotate-left').addEventListener('click', () => scene?.rotate(-0.15), { signal: lifetime.signal });
element('rotate-right').addEventListener('click', () => scene?.rotate(0.15), { signal: lifetime.signal });
element('motion-button').addEventListener('click', () => { motionEnabled = !motionEnabled; paintMotion(); }, { signal: lifetime.signal });
reducedMotion.addEventListener('change', paintMotion);
element('apps-button').addEventListener('click', () => {
  const menu = element('apps-menu');
  menu.hidden = !menu.hidden;
  element('apps-button').setAttribute('aria-expanded', String(!menu.hidden));
  if (!menu.hidden) menu.querySelector<HTMLAnchorElement>('a')?.focus();
}, { signal: lifetime.signal });
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !element('apps-menu').hidden) {
    element('apps-menu').hidden = true;
    element('apps-button').setAttribute('aria-expanded', 'false');
    element('apps-button').focus();
  }
}, { signal: lifetime.signal });

// Snapshot freshness is independent of rendering FPS; no polling of HA or values.
const freshnessTimer = window.setInterval(() => {
  if (receivedAt === null || !snapshot || document.hidden) return;
  const stale = snapshotIsOld();
  if (stale !== timedOut) { timedOut = stale; render(); }
}, 15_000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && snapshot && receivedAt !== null) {
    timedOut = snapshotIsOld();
    render();
  }
}, { signal: lifetime.signal });

function cleanup(): void {
  if (destroyed) return;
  destroyed = true;
  ++sessionRequest;
  lifetime.abort();
  stopStream();
  window.clearInterval(freshnessTimer);
  reducedMotion.removeEventListener('change', paintMotion);
  scene?.dispose();
  scene = null;
}
window.addEventListener('pagehide', cleanup, { once: true });
// A bfcache-restored document must recreate its disposed subscriptions/resources.
window.addEventListener('pageshow', (event) => { if (event.persisted && destroyed) location.reload(); });

paintMotion();
render();
void initializeScene();
void checkSession();