const test = require('node:test');
const assert = require('node:assert/strict');
const { metaDeHoy } = require('../metricas');

test('metaDeHoy: Chu usa la misma «meta de hoy» del panel (lo que faltaba al cierre de ayer ÷ días que quedan)', async () => {
  const estadisticas = { obtenerDatosRapido: async () => ({ datos: 'd' }), calcularMetricas: d => (d === 'd' ? { metaHoy: 708778, necesarioPorDia: 650000, diasQuedan: 8 } : null) };
  // porDia: lo que falta del mes ÷ días que quedan (para «necesario por día»), aparte de la meta de hoy acumulada
  assert.deepEqual(await metaDeHoy(estadisticas, { necesario: 732111, diasQuedan: 8 }), { necesario: 708778, porDia: 650000, diasQuedan: 8 });
});

test('metaDeHoy: si no hay datos del panel, queda la cuenta de respaldo', async () => {
  const estadisticas = { obtenerDatosRapido: async () => { throw new Error('caído'); } };
  assert.deepEqual(await metaDeHoy(estadisticas, { necesario: 732111, diasQuedan: 8 }), { necesario: 732111, porDia: 732111, diasQuedan: 8 });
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

test('meta del día acumulativa: lo que no se vendió se suma completo al día siguiente', () => {
  const { calcularMetricas } = require('../metricas');
  const d = (fecha, totalVentas) => ({ fecha, totalVentas, tickets: 1, efectivo: 0, bancolombia: 0, nequi: 0 });
  const m = (serie, hoy) => calcularMetricas({ hoy, serie, cajeros: [], horas: [], metaMensual: 3000000, generado: new Date() });
  // Meta por día $100.000 (junio, 30 días). Día 1 vendió 60.000 (faltaron 40.000), día 2 vendió 70.000 (faltaron 30.000)
  assert.strictEqual(m([d('2026-06-01', 60000), d('2026-06-02', 70000)], '2026-06-03').metaHoy, 170000);
  // Las ventas de hoy no la cambian durante el día
  assert.strictEqual(m([d('2026-06-01', 60000), d('2026-06-02', 70000), d('2026-06-03', 90000)], '2026-06-03').metaHoy, 170000);
  // Si un día se vende de más, lo que sobra se descuenta del siguiente
  assert.strictEqual(m([d('2026-06-01', 150000)], '2026-06-02').metaHoy, 50000);
  // Si ya se pasó de lo acumulado, la meta de hoy es 0 (no negativa)
  assert.strictEqual(m([d('2026-06-01', 400000)], '2026-06-02').metaHoy, 0);
});
