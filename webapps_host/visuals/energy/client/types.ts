export type MetricStatus = 'ok' | 'missing' | 'unavailable' | 'unknown' | 'invalid' | 'stale';

export interface MetricSource {
  entityId: string;
  label: string;
  value: number | null;
  unit: string;
  status: string;
  reportedAt: string | null;
  cachedReportedAt?: string | null;
  verifiedAt?: string | null;
  updatedAt?: string | null;
  freshnessBasis?: 'reported' | 'verified' | 'updated';
}

export interface Metric {
  key: string;
  label: string;
  value: number | null;
  unit: string;
  status: MetricStatus;
  sources: MetricSource[];
  estimated?: boolean;
  detail?: string;
}

export type MetricKey = 'pv' | 'inverter' | 'batterySoc' | 'batteryPower' | 'grid'
  | 'heatPump' | 'wallboxCarport' | 'wallboxAnbau' | 'houseTotal' | 'houseOther'
  | 'dailyYield' | 'peak';

export interface EnergySnapshot {
  schemaVersion: 1;
  appId: 'energy';
  mode: 'demo' | 'live';
  connection: 'connected' | 'connecting' | 'disconnected' | 'authentication_failed';
  generatedAt: string;
  metrics: Record<string, Metric>;
  notes: string[];
  batteryDirectionConfirmed?: boolean;
}

export interface Session {
  authenticated: boolean;
  mode: 'ingress' | 'lan';
  demo: boolean;
}

export interface HostedApp {
  id: string;
  name: string;
  version: string;
  url: string;
}

export const STATUS_LABELS: Record<MetricStatus, string> = {
  ok: 'Aktuell', missing: 'Keine Daten', unavailable: 'Nicht verfügbar',
  unknown: 'Unbekannt', invalid: 'Ungültiger Messwert', stale: 'Veraltet',
};

export const METRIC_INFO: Record<MetricKey, { label: string; unit: string; note: string }> = {
  pv: { label: 'Photovoltaik', unit: 'W', note: 'DC-Leistung der Dachanlage. Nicht mit der AC-Leistung des Hybridwechselrichters gleichsetzen. Keine Zuordnung zu einzelnen Verbrauchern.' },
  inverter: { label: 'Hybridwechselrichter', unit: 'W', note: 'AC-Leistung des Hybridwechselrichters, einschließlich Batterieanteil. Der gemeinsame AC-Bus versorgt die Verbraucher.' },
  batterySoc: { label: 'Speicherfüllstand', unit: '%', note: 'Gemeldeter Ladezustand des Speichers. Ein fehlender Ladezustand ist kein leerer Speicher.' },
  batteryPower: { label: 'Speicherleistung', unit: 'W', note: 'Eine Richtung wird nur bei bestätigter Vorzeichenkonfiguration dargestellt: positiv = Laden, negativ = Entladen. Ohne Bestätigung bleibt die Richtung unbekannt.' },
  grid: { label: 'Stromnetz', unit: 'W', note: 'Nettoleistung am Netzanschluss: positiv = Einspeisung, negativ = Netzbezug. Bezug und Einspeisung werden nicht gleichzeitig behauptet.' },
  heatPump: { label: 'Wärmepumpe', unit: 'W', note: 'Summe der gemeldeten Leistungen L1, L2 und L3. Im Hausgesamtverbrauch bereits enthalten.' },
  wallboxCarport: { label: 'Ladepunkt Carport', unit: 'W', note: 'Tatsächlich gemessene AC-Ladeleistung. Im Hausgesamtverbrauch bereits enthalten.' },
  wallboxAnbau: { label: 'Ladepunkt Anbau', unit: 'W', note: 'Aus der EV9-Fahrzeugleistung in kW umgerechnete Schätzung. Fahrzeug- und AC-Netzleistung können wegen Ladeverlusten und Messgrenzen abweichen. Im Hausgesamtverbrauch enthalten.' },
  houseTotal: { label: 'Haus gesamt', unit: 'W', note: 'Gesamtlast = AC-Leistung des Hybridwechselrichters minus Netto-Netzeinspeisung. Wärmepumpe, beide Ladepunkte und übrige Verbraucher sind enthalten; Teilverbräuche nicht nochmals addieren.' },
  houseOther: { label: 'Übriges Haus', unit: 'W', note: 'Geschätzte Restlast nach Abzug der erfassten Teilverbräuche. Unterschiedliche Messzeitpunkte, Ladeverluste und Messgrenzen können eine verlässliche Restlast verhindern.' },
  dailyYield: { label: 'Wechselrichterertrag heute', unit: 'kWh', note: 'Gemeldeter Tagesertrag des Wechselrichters; ausdrücklich kein reiner PV-Tagesertrag.' },
  peak: { label: 'Gemeldete Spitzenleistung', unit: 'W', note: 'Spitzenwert der bereitgestellten Quelle. Zeitraum und Messgrenze ergeben sich aus den Quelldetails; kein selbst berechneter Browser-Tageshöchstwert.' },
};

const statuses = new Set(Object.keys(STATUS_LABELS));
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const finiteOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/** Validate the envelope; a bad individual reading becomes invalid, never zero. */
export function parseSnapshot(input: unknown): EnergySnapshot | null {
  if (!isRecord(input) || input.schemaVersion !== 1 || input.appId !== 'energy'
    || (input.mode !== 'demo' && input.mode !== 'live')
    || !['connected', 'connecting', 'disconnected', 'authentication_failed'].includes(String(input.connection))
    || typeof input.generatedAt !== 'string' || !Number.isFinite(Date.parse(input.generatedAt))
    || !isRecord(input.metrics) || !Array.isArray(input.notes)) return null;

  const metrics: Record<string, Metric> = Object.create(null) as Record<string, Metric>;
  for (const [key, raw] of Object.entries(input.metrics)) {
    if (!isRecord(raw)) continue;
    const value = finiteOrNull(raw.value);
    let status: MetricStatus = statuses.has(String(raw.status)) ? raw.status as MetricStatus : 'invalid';
    if ((raw.value !== null && value === null) || (status === 'ok' && value === null)) status = 'invalid';
    const sources: MetricSource[] = Array.isArray(raw.sources) ? raw.sources.flatMap((source: unknown) => {
      if (!isRecord(source) || typeof source.entityId !== 'string') return [];
      const sourceValue = finiteOrNull(source.value);
      return [{
        entityId: source.entityId,
        label: typeof source.label === 'string' ? source.label : source.entityId,
        value: sourceValue,
        unit: typeof source.unit === 'string' ? source.unit : '',
        status: source.value !== null && sourceValue === null ? 'invalid' : typeof source.status === 'string' ? source.status : 'unknown',
        reportedAt: typeof source.reportedAt === 'string' && Number.isFinite(Date.parse(source.reportedAt)) ? source.reportedAt : null,
        cachedReportedAt: typeof source.cachedReportedAt === 'string' && Number.isFinite(Date.parse(source.cachedReportedAt)) ? source.cachedReportedAt : null,
        verifiedAt: typeof source.verifiedAt === 'string' && Number.isFinite(Date.parse(source.verifiedAt)) ? source.verifiedAt : null,
        updatedAt: typeof source.updatedAt === 'string' && Number.isFinite(Date.parse(source.updatedAt)) ? source.updatedAt : null,
        ...(source.freshnessBasis === 'reported' || source.freshnessBasis === 'verified' || source.freshnessBasis === 'updated' ? { freshnessBasis: source.freshnessBasis } : {}),
      }];
    }) : [];
    metrics[key] = {
      key, label: typeof raw.label === 'string' ? raw.label : key,
      value, unit: typeof raw.unit === 'string' ? raw.unit : '', status, sources,
      estimated: raw.estimated === true,
      ...(typeof raw.detail === 'string' ? { detail: raw.detail } : {}),
    };
  }
  return {
    schemaVersion: 1, appId: 'energy', mode: input.mode,
    connection: input.connection as EnergySnapshot['connection'],
    generatedAt: input.generatedAt, metrics,
    notes: input.notes.filter((note): note is string => typeof note === 'string'),
    batteryDirectionConfirmed: input.batteryDirectionConfirmed === true,
  };
}

export function metricFor(snapshot: EnergySnapshot | null, key: MetricKey): Metric {
  return snapshot?.metrics[key] ?? {
    key, label: METRIC_INFO[key].label, unit: METRIC_INFO[key].unit,
    value: null, status: 'missing', sources: [],
  };
}

/** A cached stale value may be displayed, but must not drive an active flow. */
export function currentWatts(snapshot: EnergySnapshot | null, key: MetricKey): number | null {
  if (snapshot?.connection !== 'connected') return null;
  const metric = metricFor(snapshot, key);
  return metric.status === 'ok' && metric.unit === 'W' && metric.value !== null && Number.isFinite(metric.value)
    ? metric.value : null;
}