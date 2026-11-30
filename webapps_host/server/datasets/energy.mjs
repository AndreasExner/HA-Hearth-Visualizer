import { readMetrics, validateMetrics } from '../sensors.mjs';

const metric = (unit, label, required = false) => ({ unit, label, required });

export const energy = {
  id: 'energy',
  title: 'Energie',
  // Only these three are needed for the house total; every other card disappears when unmapped.
  metrics: {
    pv: metric('W', 'PV · DC', true), inverter: metric('W', 'Wechselrichter · AC', true), grid: metric('W', 'Netz', true),
    batterySoc: metric('%', 'Speicher'), batteryPower: metric('W', 'Speicherleistung'), heatPump: metric('W', 'Wärmepumpe'),
    wallboxCarport: metric('W', 'Wallbox Carport'), wallboxAnbau: metric('W', 'Wallbox Anbau'), dailyYield: metric('kWh', 'Wechselrichter-Tagesertrag'), peak: metric('W', 'AC-Tagesspitze'),
  },
  settings: {
    batteryPositive: { label: 'Speicherleistung: positiver Wert bedeutet', options: { unknown: 'Unbekannt (keine Richtung anzeigen)', charge: 'Laden', discharge: 'Entladen' } },
    gridPositive: { label: 'Netzleistung: positiver Wert bedeutet', options: { export: 'Einspeisung', import: 'Netzbezug' } },
  },
  // Daily totals and peaks have no curve. The house total is derived like in the snapshot: inverter AC minus net export.
  history: {
    pv: { amplitude: 2200 }, inverter: { amplitude: 1500 }, grid: { amplitude: 600 }, batterySoc: { amplitude: 12 }, batteryPower: { amplitude: 900 },
    heatPump: { amplitude: 600 }, wallboxCarport: { amplitude: 500 }, wallboxAnbau: { amplitude: 0 },
    houseTotal: { amplitude: 0, from: ['inverter', 'grid'], derive: ([inverter, grid]) => { const total = inverter - grid; return total >= -100 ? Math.max(0, total) : null; } },
  },
  /** Same sign handling as the snapshot, so a curve and the number next to it agree. */
  historyFactor: (mapping, key) => (key === 'grid' && mapping.gridPositive === 'import') || (key === 'batteryPower' && mapping.batteryPositive === 'discharge') ? -1 : 1,
  demo: { pv: 5800, inverter: 3900, batterySoc: 64, batteryPower: 1700, grid: 250, heatPump: 1350, wallboxCarport: 1100, wallboxAnbau: 0, dailyYield: 18.7, peak: 6800 },

  validate(mapping) {
    validateMetrics(mapping, energy);
    if (!['unknown', 'charge', 'discharge'].includes(mapping.batteryPositive) || !['export', 'import'].includes(mapping.gridPositive)) throw new Error('Ungültige Vorzeichenkonfiguration');
    return mapping;
  },

  build(mapping, states, connection = 'connected', mode = 'live', now = Date.now()) {
    const metrics = readMetrics(mapping, states, connection, now);
    if (mapping.gridPositive === 'import' && metrics.grid.value !== null) metrics.grid.value *= -1;
    if (mapping.batteryPositive === 'discharge' && metrics.batteryPower?.value != null) metrics.batteryPower.value *= -1;
    const { inverter, grid } = metrics;
    const totalValid = inverter.status === 'ok' && grid.status === 'ok';
    const total = totalValid ? inverter.value - grid.value : null;
    const totalStatus = totalValid ? total >= -100 ? 'ok' : 'invalid' : [inverter, grid].find(m => m.status !== 'ok').status;
    const totalReason = totalValid ? total < -100 ? 'Widersprüchliche AC-/Netzbilanz.' : '' : `Berechnung wartet auf: ${[inverter, grid].filter(m => m.status !== 'ok').map(m => `${m.label} (${m.status})`).join(', ')}.`;
    metrics.houseTotal = { key: 'houseTotal', label: 'Haus · Gesamt', value: total !== null && total >= -100 ? Math.max(0, total) : null, unit: 'W', status: totalStatus, sources: [...inverter.sources, ...grid.sources], estimated: true, detail: `${totalReason} Bilanz aus Wechselrichter-AC minus Netzeinspeisung. Enthält Wärmepumpe und Wallboxen. Zeitversatz/weitere Erzeuger können die Bilanz verfälschen; PV-DC und Speicher nicht zusätzlich addiert.`.trim() };
    const consumers = [metrics.heatPump, metrics.wallboxCarport, metrics.wallboxAnbau].filter(Boolean);
    if (consumers.length) {
      const residualValid = metrics.houseTotal.status === 'ok' && consumers.every(m => m.status === 'ok');
      const residual = residualValid ? metrics.houseTotal.value - consumers.reduce((sum, m) => sum + m.value, 0) : null;
      const residualInputs = [metrics.houseTotal, ...consumers];
      const residualStatus = residualValid ? residual >= -100 ? 'ok' : 'invalid' : residualInputs.find(m => m.status !== 'ok').status;
      const residualReason = residualValid ? residual < -100 ? 'Teilwerte überschreiten den Gesamtverbrauch.' : '' : `Berechnung wartet auf: ${residualInputs.filter(m => m.status !== 'ok').map(m => `${m.label} (${m.status})`).join(', ')}.`;
      metrics.houseOther = { key: 'houseOther', label: 'Übriges Haus · Schätzung', value: residual !== null && residual >= -100 ? Math.max(0, residual) : null, unit: 'W', status: residualStatus, sources: [...metrics.houseTotal.sources, ...consumers.flatMap(m => m.sources)], estimated: true, detail: `${residualReason} Restwert nach Abzug WP/Wallboxen. Wegen Fahrzeug-Telemetrie und Zeitversatz nur Schätzung; bei fehlenden oder widersprüchlichen Daten keine Zahl.`.trim() };
    }
    return {
      schemaVersion: 1, appId: 'energy', mode, connection, generatedAt: new Date(now).toISOString(), batteryDirectionConfirmed: mapping.batteryPositive !== 'unknown', metrics,
      notes: [
        'PV ist DC; Haus-Gesamtverbrauch wird aus AC und Netzbilanz geschätzt.',
        'WP und Wallboxen sind Teil des Hausgesamtverbrauchs, keine zusätzlichen Summanden.',
        ...(metrics.wallboxAnbau ? ['EV9-Leistung stammt vom Fahrzeug und kann verzögert sein.'] : []),
        ...(mapping.batteryPositive === 'unknown' && metrics.batteryPower ? ['Batterie-Vorzeichen noch nicht bestätigt: keine Lade-/Entladerichtung.'] : []),
      ],
    };
  },
};
