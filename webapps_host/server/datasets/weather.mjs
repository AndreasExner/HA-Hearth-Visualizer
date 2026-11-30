import { readMetrics, validateMetrics } from '../sensors.mjs';

const metric = (unit, label) => ({ unit, label, required: false });

export const weather = {
  id: 'weather',
  title: 'Wetter',
  // Nothing is mandatory: a card disappears when none of its values is mapped.
  metrics: {
    temperature: metric('°C', 'Außentemperatur'), feelsLike: metric('°C', 'Gefühlte Temperatur'), dewPoint: metric('°C', 'Taupunkt'), humidity: metric('%', 'Luftfeuchte'), pressure: metric('hPa', 'Luftdruck'),
    windSpeed: metric('km/h', 'Windgeschwindigkeit'), windGust: metric('km/h', 'Windböen'), windDirection: metric('°', 'Windrichtung'),
    rainRate: metric('mm/h', 'Regenrate'), rainDaily: metric('mm', 'Regen heute'),
    solarRadiation: metric('W/m²', 'Sonneneinstrahlung'), solarLux: metric('lx', 'Beleuchtungsstärke'), uvIndex: metric('UV', 'UV-Index'),
    terraceTemperature: metric('°C', 'Terrasse · Temperatur'), terraceHumidity: metric('%', 'Terrasse · Luftfeuchte'),
  },
  settings: {},
  // Metrics that offer a 24 h curve; the host reads them from HA history, read-only.
  history: { temperature: 1.6, pressure: 1.4 },
  demo: {
    temperature: 14.2, feelsLike: 12.8, dewPoint: 9.1, humidity: 72, pressure: 1016.4,
    windSpeed: 14, windGust: 27, windDirection: 225, rainRate: 0.4, rainDaily: 2.8,
    solarRadiation: 310, solarLux: 34000, uvIndex: 2.4, terraceTemperature: 16.1, terraceHumidity: 65,
  },

  validate: mapping => validateMetrics(mapping, weather),

  build(mapping, states, connection = 'connected', mode = 'live', now = Date.now()) {
    return {
      schemaVersion: 1, appId: 'weather', mode, connection, generatedAt: new Date(now).toISOString(),
      metrics: readMetrics(mapping, states, connection, now),
      notes: ['Stationswerte der Wetterstation; es gibt keine Vorhersage.'],
    };
  },
};
