/** Self-contained snapshot contract shared by data-driven visuals; no imports so tests can load it alone. */
export type MetricStatus = 'ok' | 'missing' | 'unavailable' | 'unknown' | 'invalid' | 'stale';

export interface MetricSource {
  entityId: string;
  label: string;
  value: number | null;
  unit: string;
  status: string;
  reportedAt: string | null;
  cachedReportedAt: string | null;
  verifiedAt: string | null;
  updatedAt: string | null;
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

export type Connection = 'connected' | 'connecting' | 'disconnected' | 'authentication_failed';

export interface Snapshot {
  schemaVersion: 1;
  appId: string;
  mode: 'demo' | 'live';
  connection: Connection;
  generatedAt: string;
  /** Only mapped metrics are present; an absent key means "not configured", never zero. */
  metrics: Record<string, Metric>;
  notes: string[];
}

export const STATUS_LABELS: Record<MetricStatus, string> = {
  ok: 'Aktuell', missing: 'Keine Daten', unavailable: 'Nicht verfügbar',
  unknown: 'Unbekannt', invalid: 'Ungültiger Messwert', stale: 'Veraltet',
};

const statuses = new Set(Object.keys(STATUS_LABELS));
const connections = ['connected', 'connecting', 'disconnected', 'authentication_failed'];
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const finiteOrNull = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;
const validTime = (value: unknown): string | null => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;

/** Validate the envelope; a bad individual reading becomes invalid, never zero. */
export function parseSnapshot(input: unknown, appId: string): Snapshot | null {
  if (!isRecord(input) || input.schemaVersion !== 1 || input.appId !== appId
    || (input.mode !== 'demo' && input.mode !== 'live') || !connections.includes(String(input.connection))
    || !validTime(input.generatedAt) || !isRecord(input.metrics) || !Array.isArray(input.notes)) return null;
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
        reportedAt: validTime(source.reportedAt), cachedReportedAt: validTime(source.cachedReportedAt),
        verifiedAt: validTime(source.verifiedAt), updatedAt: validTime(source.updatedAt),
        ...(source.freshnessBasis === 'reported' || source.freshnessBasis === 'verified' || source.freshnessBasis === 'updated' ? { freshnessBasis: source.freshnessBasis } : {}),
      }];
    }) : [];
    metrics[key] = {
      key, label: typeof raw.label === 'string' ? raw.label : key, value, unit: typeof raw.unit === 'string' ? raw.unit : '', status, sources,
      estimated: raw.estimated === true,
      ...(typeof raw.detail === 'string' && raw.detail ? { detail: raw.detail } : {}),
    };
  }
  return {
    schemaVersion: 1, appId, mode: input.mode, connection: input.connection as Connection,
    generatedAt: input.generatedAt as string, metrics,
    notes: input.notes.filter((note): note is string => typeof note === 'string'),
  };
}
