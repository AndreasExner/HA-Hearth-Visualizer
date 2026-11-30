import { parseSnapshot as parseEnvelope } from '../../../shared/client/snapshot';
import type { Metric, Snapshot } from '../../../shared/client/snapshot';

export { STATUS_LABELS } from '../../../shared/client/snapshot';
export type { Metric, MetricSource, MetricStatus } from '../../../shared/client/snapshot';

export type MetricKey = 'pv' | 'inverter' | 'batterySoc' | 'batteryPower' | 'grid'
  | 'heatPump' | 'wallboxCarport' | 'wallboxAnbau' | 'houseTotal' | 'houseOther'
  | 'dailyYield' | 'peak';

export interface EnergySnapshot extends Snapshot {
  batteryDirectionConfirmed: boolean;
}

export const METRIC_INFO: Record<MetricKey, { label: string; unit: string; note: string }> = {
  pv: { label: 'Photovoltaik', unit: 'W', note: 'DC-Leistung der Dachanlage. Nicht mit der AC-Leistung des Hybridwechselrichters gleichsetzen. Keine Zuordnung zu einzelnen Verbrauchern.' },
  inverter: { label: 'Hybridwechselrichter', unit: 'W', note: 'AC-Leistung des Hybridwechselrichters, einschließlich Batterieanteil. Der gemeinsame AC-Bus versorgt die Verbraucher.' },
  batterySoc: { label: 'Speicherfüllstand', unit: '%', note: 'Gemeldeter Ladezustand des Speichers. Ein fehlender Ladezustand ist kein leerer Speicher.' },
  batteryPower: { label: 'Speicherleistung', unit: 'W', note: 'Eine Richtung wird nur bei bestätigter Vorzeichenkonfiguration dargestellt: positiv = Laden, negativ = Entladen. Ohne Bestätigung bleibt die Richtung unbekannt.' },
  grid: { label: 'Stromnetz', unit: 'W', note: 'Nettoleistung am Netzanschluss: positiv = Einspeisung, negativ = Netzbezug. Bezug und Einspeisung werden nicht gleichzeitig behauptet.' },
  heatPump: { label: 'Wärmepumpe', unit: 'W', note: 'Summe der gemeldeten Leistungen L1, L2 und L3. Im Hausgesamtverbrauch bereits enthalten.' },
  wallboxCarport: { label: 'Wallbox Carport', unit: 'W', note: 'Tatsächlich gemessene AC-Ladeleistung. Im Hausgesamtverbrauch bereits enthalten.' },
  wallboxAnbau: { label: 'Wallbox Anbau', unit: 'W', note: 'Aus der EV9-Fahrzeugleistung in kW umgerechnete Schätzung. Fahrzeug- und AC-Netzleistung können wegen Ladeverlusten und Messgrenzen abweichen. Im Hausgesamtverbrauch enthalten.' },
  houseTotal: { label: 'Haus gesamt', unit: 'W', note: 'Gesamtlast = AC-Leistung des Hybridwechselrichters minus Netto-Netzeinspeisung. Wärmepumpe, beide Ladepunkte und übrige Verbraucher sind enthalten; Teilverbräuche nicht nochmals addieren.' },
  houseOther: { label: 'Übriges Haus', unit: 'W', note: 'Geschätzte Restlast nach Abzug der erfassten Teilverbräuche. Unterschiedliche Messzeitpunkte, Ladeverluste und Messgrenzen können eine verlässliche Restlast verhindern.' },
  dailyYield: { label: 'Wechselrichterertrag heute', unit: 'kWh', note: 'Gemeldeter Tagesertrag des Wechselrichters; ausdrücklich kein reiner PV-Tagesertrag.' },
  peak: { label: 'Gemeldete Spitzenleistung', unit: 'W', note: 'Spitzenwert der bereitgestellten Quelle. Zeitraum und Messgrenze ergeben sich aus den Quelldetails; kein selbst berechneter Browser-Tageshöchstwert.' },
};

/** Validate the envelope; a bad individual reading becomes invalid, never zero. */
export function parseSnapshot(input: unknown): EnergySnapshot | null {
  const envelope = parseEnvelope(input, 'energy');
  if (!envelope) return null;
  return { ...envelope, batteryDirectionConfirmed: (input as { batteryDirectionConfirmed?: unknown }).batteryDirectionConfirmed === true };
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
