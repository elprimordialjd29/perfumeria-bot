const test = require('node:test');
const assert = require('node:assert/strict');
const { metaDeHoy } = require('../metricas');

test('metaDeHoy: Chu usa la misma «meta de hoy» del panel (lo que faltaba al cierre de ayer ÷ días que quedan)', async () => {
  const estadisticas = { obtenerDatosRapido: async () => ({ datos: 'd' }), calcularMetricas: d => (d === 'd' ? { metaHoy: 708778, diasQuedan: 8 } : null) };
  assert.deepEqual(await metaDeHoy(estadisticas, { necesario: 732111, diasQuedan: 8 }), { necesario: 708778, diasQuedan: 8 });
});

test('metaDeHoy: si no hay datos del panel, queda la cuenta de respaldo', async () => {
  const estadisticas = { obtenerDatosRapido: async () => { throw new Error('caído'); } };
  assert.deepEqual(await metaDeHoy(estadisticas, { necesario: 732111, diasQuedan: 8 }), { necesario: 732111, diasQuedan: 8 });
});
