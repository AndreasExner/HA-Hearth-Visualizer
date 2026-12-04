import { readMetrics, validateMetrics } from '../sensors.mjs';

const metric = (unit, label) => ({ unit, label, required: false });

export const heatpump = {
  id: 'heatpump',
  title: 'Wärmepumpe',
  // Nothing is mandatory: a tag or card disappears when its value is not mapped.
  metrics: {
    power: metric('W', 'Elektrische Leistung'), efficiency: metric('COP', 'Effizienz Heizen'), heatingCurve: metric('Kurve', 'Heizkurve'),
    outdoorTemperature: metric('°C', 'Außentemperatur'),
    flowActual: metric('°C', 'Vorlauf Ist'), flowTarget: metric('°C', 'Vorlauf Soll'),
    bufferTop: metric('°C', 'Puffer oben'), bufferBottom: metric('°C', 'Puffer unten'),
    hotWaterActual: metric('°C', 'Warmwasser Ist'), hotWaterTarget: metric('°C', 'Warmwasser Soll'),
    brineFlow: metric('°C', 'Sole Vorlauf'), brineReturn: metric('°C', 'Sole Rücklauf'),
    electricHeating: metric('kWh', 'Strom · Heizen'), electricHotWater: metric('kWh', 'Strom · Warmwasser'),
    environmentHeating: metric('kWh', 'Umweltenergie · Heizen'), environmentHotWater: metric('kWh', 'Umweltenergie · Warmwasser'),
    heatHeating: metric('kWh', 'Wärme · Heizen'), heatHotWater: metric('kWh', 'Wärme · Warmwasser'),
  },
  settings: {},
  // Counters and slow ratios have no meaningful 24 h curve (amplitude only shapes the demo curve).
  history: {
    power: { amplitude: 700 }, outdoorTemperature: { amplitude: 2.5 },
    flowActual: { amplitude: 2.5 }, flowTarget: { amplitude: 1.2 },
    bufferTop: { amplitude: 3 }, bufferBottom: { amplitude: 3 },
    hotWaterActual: { amplitude: 4 }, hotWaterTarget: { amplitude: 0 },
    brineFlow: { amplitude: 1.2 }, brineReturn: { amplitude: 1.2 },
  },
  demo: {
    power: 1350, efficiency: 4.0, heatingCurve: 0.7, outdoorTemperature: 3.0,
    flowActual: 36.5, flowTarget: 39.4, bufferTop: 40.5, bufferBottom: 38.1, hotWaterActual: 49.5, hotWaterTarget: 50,
    brineFlow: 8.9, brineReturn: 4.8,
    electricHeating: 13, electricHotWater: 2, environmentHeating: 40, environmentHotWater: 3, heatHeating: 53, heatHotWater: 5,
  },

  validate: mapping => validateMetrics(mapping, heatpump),

  build(mapping, states, connection = 'connected', mode = 'live', now = Date.now()) {
    return {
      schemaVersion: 1, appId: 'heatpump', mode, connection, generatedAt: new Date(now).toISOString(),
      metrics: readMetrics(mapping, states, connection, now),
      notes: ['Messwerte der Erdwärmepumpe; Energiezähler sind Summen seit Inbetriebnahme.'],
    };
  },
};
