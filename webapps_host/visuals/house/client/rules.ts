import type { Metric } from '../../../shared/client/snapshot';

/** Comfort ranges and the battery limit; a value outside them is a hint, everything else stays quiet. */
export const TEMPERATURE_RANGE = { min: 18, max: 28 };
export const HUMIDITY_RANGE = { min: 40, max: 65 };
export const BATTERY_NOTABLE_PERCENT = 20;

type Metrics = Record<string, Metric | undefined>;
export type Level = 'low' | 'high' | null;

const shown = (metric: Metric | undefined): metric is Metric & { value: number } => !!metric && metric.value !== null && (metric.status === 'ok' || metric.status === 'stale');
const valueOf = (metrics: Metrics, key: string): number | null => { const metric = metrics[key]; return shown(metric) ? metric.value : null; };

/** Only a fresh reading may raise a hint; a stale one is shown but never alarms. */
function levelOf(metric: Metric | undefined, range: { min: number; max: number }): Level {
  if (!metric || metric.status !== 'ok' || metric.value === null) return null;
  return metric.value < range.min ? 'low' : metric.value > range.max ? 'high' : null;
}

export interface BatteryNote { key: string; device: string; text: string }
export interface RoomState {
  id: string;
  temperature: number | null;
  humidity: number | null;
  temperatureLevel: Level;
  humidityLevel: Level;
  /** Target temperatures of the radiator valves; their own measured temperature is deliberately ignored. */
  setpoints: number[];
  /** true = open, null = no contact or no usable reading. */
  windowOpen: boolean | null;
  hasThermometer: boolean;
  /** Only batteries that are low or at most BATTERY_NOTABLE_PERCENT. */
  batteries: BatteryNote[];
  stale: boolean;
}

const BATTERIES: [string, string][] = [['BatteryThermo', 'Thermometer'], ['BatteryValve', 'Ventil'], ['BatteryValve2', 'Ventil 2'], ['BatteryContact', 'Fensterkontakt']];

export function roomState(id: string, metrics: Metrics): RoomState {
  const temperature = metrics[`${id}Temp`], humidity = metrics[`${id}Humidity`], contact = metrics[`${id}Window`];
  const batteries: BatteryNote[] = [];
  for (const [suffix, device] of BATTERIES) {
    const key = `${id}${suffix}`, metric = metrics[key];
    if (!shown(metric)) continue;
    // Percent sensors report 0-100, flag sensors 1 for "low".
    if (metric.unit === 'bool' ? metric.value === 1 : metric.value <= BATTERY_NOTABLE_PERCENT) batteries.push({ key, device, text: metric.unit === 'bool' ? 'schwach' : `${Math.round(metric.value)} %` });
  }
  const setpoints = ['Setpoint', 'Setpoint2'].flatMap((suffix) => { const value = valueOf(metrics, `${id}${suffix}`); return value === null ? [] : [value]; });
  return {
    id,
    temperature: valueOf(metrics, `${id}Temp`), humidity: valueOf(metrics, `${id}Humidity`),
    temperatureLevel: levelOf(temperature, TEMPERATURE_RANGE), humidityLevel: levelOf(humidity, HUMIDITY_RANGE),
    setpoints,
    windowOpen: shown(contact) ? contact.value === 1 : null,
    hasThermometer: !!temperature,
    batteries,
    stale: [temperature, humidity].some((metric) => !!metric && metric.status === 'stale'),
  };
}

export interface Hint { room: string; kind: 'window' | 'temperature' | 'humidity'; value: number | null; level: Level }

/** Everything worth a look on the start page: open windows and values outside the comfort range. */
export function hints(roomIds: string[], metrics: Metrics): Hint[] {
  const found: Hint[] = [];
  for (const id of roomIds) {
    const state = roomState(id, metrics);
    if (state.windowOpen) found.push({ room: id, kind: 'window', value: null, level: null });
    if (state.temperatureLevel) found.push({ room: id, kind: 'temperature', value: state.temperature, level: state.temperatureLevel });
    if (state.humidityLevel) found.push({ room: id, kind: 'humidity', value: state.humidity, level: state.humidityLevel });
  }
  return found;
}
