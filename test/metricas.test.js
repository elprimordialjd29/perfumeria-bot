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

test('ponerHoyEnVivo: la tarjeta «Hoy» toma la lectura más reciente del informe de hoy', () => {
  const { ponerHoyEnVivo } = require('../metricas');
  const datos = { hoy: '2026-12-24', serie: [{ fecha: '2026-12-23', totalVentas: 500000, tickets: 9 }, { fecha: '2026-12-24', totalVentas: 360000, tickets: 0, enVivo: true }] };
  assert.equal(ponerHoyEnVivo(datos, 380000, '2026-12-24'), true);
  assert.equal(datos.serie[1].totalVentas, 380000);
  assert.equal(datos.serie[0].totalVentas, 500000);
  // Otro día, o un día ya cerrado en VectorPOS: no se toca
  assert.equal(ponerHoyEnVivo(datos, 1, '2026-12-25'), false);
  const cerrado = { hoy: '2026-12-24', serie: [{ fecha: '2026-12-24', totalVentas: 700000, tickets: 20 }] };
  assert.equal(ponerHoyEnVivo(cerrado, 1, '2026-12-24'), false);
  assert.equal(cerrado.serie[0].totalVentas, 700000);
  // Primera venta del día: aparece la fila de hoy
  const vacio = { hoy: '2026-12-24', serie: [] };
  assert.equal(ponerHoyEnVivo(vacio, 45000, '2026-12-24'), true);
  assert.deepEqual(vacio.serie[0], { fecha: '2026-12-24', totalVentas: 45000, tickets: 0, efectivo: 0, bancolombia: 0, nequi: 0, enVivo: true });
});
