import { readMetrics, validateMetrics } from '../sensors.mjs';

/** Rooms with devices. Plan names differ from the real ones; `label` is the real name, `plan` the name on the drawing.
 * Valve temperature is deliberately not a metric: it is measured at the radiator, so only the target is read. */
export const ROOMS = [
  { id: 'buero', label: 'Büro Ela', plan: 'Gäste', floor: 'eg', thermo: 'pct', valves: 2, contact: true },
  { id: 'esszimmer', label: 'Esszimmer', plan: 'Küche', floor: 'eg', thermo: null, valves: 1, contact: false },
  { id: 'gaestewc', label: 'Gäste WC', plan: 'Dusche', floor: 'eg', thermo: 'pct', valves: 1, contact: true },
  { id: 'wintergarten', label: 'Wintergarten', plan: 'Wintergarten', floor: 'eg', thermo: 'pct', valves: 1, contact: false },
  { id: 'wohnzimmer', label: 'Wohnzimmer', plan: 'Wohnen', floor: 'eg', thermo: 'pct', valves: 2, contact: false },
  { id: 'werkstatt', label: 'Werkstatt', plan: 'Gast', floor: 'dg', thermo: 'low', valves: 0, contact: false },
  { id: 'abstellraum', label: 'Abstellraum', plan: 'Abst.', floor: 'dg', thermo: 'low', valves: 0, contact: false },
  { id: 'bad', label: 'Bad', plan: 'Bad', floor: 'dg', thermo: 'pct', valves: 1, contact: true },
  { id: 'empore', label: 'Empore', plan: 'Eltern', floor: 'dg', thermo: 'pct', valves: 1, contact: false },
  { id: 'andy', label: 'Schlafzimmer Andy', plan: 'Kind I', floor: 'dg', thermo: 'pct', valves: 1, contact: true },
  { id: 'ela', label: 'Schlafzimmer Ela', plan: 'Kind II', floor: 'dg', thermo: 'pct', valves: 1, contact: true },
];

// Demo values show the interesting cases: a cold room, a damp room, an open window and three low batteries.
const DEMO = {
  buero: { Temp: 20.6, Humidity: 49 }, gaestewc: { Temp: 19.8, Humidity: 52, Window: 1 }, wintergarten: { Temp: 20.8, Humidity: 53, BatteryThermo: 5 },
  wohnzimmer: { Temp: 20.6, Humidity: 50 }, werkstatt: { Temp: 16.8, Humidity: 51 }, abstellraum: { Temp: 18.2, Humidity: 44, BatteryThermo: 1 },
  bad: { Temp: 21, Humidity: 68 }, empore: { Temp: 22.8, Humidity: 43, BatteryValve: 20 }, andy: { Temp: 18.9, Humidity: 54 }, ela: { Temp: 18.9, Humidity: 54 },
};
const SETPOINTS = { buero: [18, 18], esszimmer: [22], gaestewc: [20], wintergarten: [22], wohnzimmer: [20, 20], bad: [20], empore: [22], andy: [18], ela: [19] };

const metrics = {}, history = {}, demo = {};
for (const room of ROOMS) {
  const group = `${room.floor === 'eg' ? 'EG' : 'DG'} · ${room.label}`;
  const add = (suffix, label, spec, value, curve) => {
    const key = room.id + suffix;
    metrics[key] = { ...spec, label: `${room.label} · ${label}`, group, required: false };
    demo[key] = value;
    if (curve) history[key] = curve;
  };
  const demoValue = (suffix, fallback) => DEMO[room.id]?.[suffix] ?? fallback;
  if (room.thermo) {
    add('Temp', 'Temperatur', { unit: '°C' }, demoValue('Temp', 20), { amplitude: 1.2 });
    add('Humidity', 'Luftfeuchte', { unit: '%' }, demoValue('Humidity', 50), { amplitude: 5 });
    if (room.thermo === 'pct') add('BatteryThermo', 'Batterie Thermometer', { unit: '%' }, demoValue('BatteryThermo', 100));
    else add('BatteryThermo', 'Batterie Thermometer schwach', { unit: 'bool', domains: ['binary_sensor'] }, demoValue('BatteryThermo', 0));
  }
  for (let valve = 1; valve <= room.valves; valve++) {
    const suffix = valve === 1 ? '' : String(valve);
    add(`Setpoint${suffix}`, valve === 1 ? 'Soll-Temperatur' : `Soll-Temperatur ${valve}`, { unit: '°C', domains: ['climate'], attribute: 'temperature' }, SETPOINTS[room.id][valve - 1]);
    add(`BatteryValve${suffix}`, valve === 1 ? 'Batterie Ventil' : `Batterie Ventil ${valve}`, { unit: '%' }, valve === 1 ? demoValue('BatteryValve', 100) : 100);
  }
  if (room.contact) {
    add('Window', 'Fenster geöffnet', { unit: 'bool', domains: ['binary_sensor'] }, demoValue('Window', 0));
    add('BatteryContact', 'Batterie Fensterkontakt schwach', { unit: 'bool', domains: ['binary_sensor'] }, 0);
  }
}

export const house = {
  id: 'house',
  title: 'Haus',
  // Nothing is mandatory: a room without a device simply shows no value.
  metrics,
  settings: {},
  // Only temperature and humidity have a curve.
  history,
  demo,

  validate: mapping => validateMetrics(mapping, house),

  build(mapping, states, connection = 'connected', mode = 'live', now = Date.now()) {
    return {
      schemaVersion: 1, appId: 'house', mode, connection, generatedAt: new Date(now).toISOString(),
      metrics: readMetrics(mapping, states, connection, now),
      notes: ['Raumwerte der Thermometer; die Temperatur der Heizkörperventile wird bewusst nicht verwendet.'],
    };
  },
};
