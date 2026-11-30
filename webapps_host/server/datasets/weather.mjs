import { readMetrics, validateMetrics } from '../sensors.mjs';

const metric = unit => ({ unit });

export const weather = {
  id: 'weather',
  // Nothing is mandatory: a card disappears when none of its values is mapped.
  metrics: {
    temperature: metric('°C'), feelsLike: metric('°C'), dewPoint: metric('°C'), humidity: metric('%'), pressure: metric('hPa'),
    windSpeed: metric('km/h'), windGust: metric('km/h'), windDirection: metric('°'),
    rainRate: metric('mm/h'), rainDaily: metric('mm'),
    solarRadiation: metric('W/m²'), solarLux: metric('lx'), uvIndex: metric('UV'),
    terraceTemperature: metric('°C'), terraceHumidity: metric('%'),
  },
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
