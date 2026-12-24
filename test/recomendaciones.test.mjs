import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { cargarWeb } = createRequire(import.meta.url)('../web-modulo.js');
const { recomendar, tipoDe, resultadoMes, ticketPromedio, pagosClaros, mismoCorteAnioPasado } = await cargarWeb('recomendaciones.js');

const p = (o) => ({ nombre: 'X', categoria: 'ESENCIAS M', saldo: 0, costoUnidad: 100, vendido: 0, vendidoReciente: 0, diasDesdeCompra: null, ...o });

test('tipoDe: categorías reales de VectorPOS', () => {
  assert.equal(tipoDe('ESENCIAS F'), 'esencia');
  assert.equal(tipoDe('ENVASES'), 'envase');
  assert.equal(tipoDe('ORIGINALES'), 'original');
  assert.equal(tipoDe('INSUMOS VARIOS'), 'otro');
});

test('comprar: una esencia que se vende y no alcanza para 2 meses, redondeada a 100 g', () => {
  // 333 g en 60 días = 5,55 g/día; 2 meses = 333 g; tiene 182 → faltan 151 → 200 g
  const r = recomendar([p({ nombre: 'CREED SILVER', saldo: 182, costoUnidad: 173.18, vendido: 333, vendidoReciente: 197 })], 60);
  assert.equal(r.comprar.length, 1);
  assert.equal(r.comprar[0].cantidad, 200);
  assert.equal(r.comprar[0].costo, 34636);
  assert.equal(r.totales.comprar, 34636);
});

test('ya no se llena cada esencia a 300 g: con poca venta se espera', () => {
  const r = recomendar([p({ saldo: 50, vendido: 20 })], 60);
  assert.equal(r.comprar.length, 0);
  assert.equal(r.esperar.length, 1);
});

test('un original con 1 unidad no se compra; agotado y vendido en 30 días sí, 1 unidad', () => {
  const r = recomendar([
    p({ nombre: 'UNO', categoria: 'ORIGINALES', saldo: 1, vendido: 2, vendidoReciente: 1 }),
    p({ nombre: 'CERO', categoria: 'ORIGINALES', saldo: 0, vendido: 1, vendidoReciente: 1, costoUnidad: 138333 }),
  ], 60);
  assert.deepEqual(r.comprar.map((x) => [x.nombre, x.cantidad, x.costo]), [['CERO', 1, 138333]]);
  assert.deepEqual(r.esperar.map((x) => x.nombre), ['UNO']);
});

test('promocionar: con existencias y sin ventas, primero lo que más plata tiene quieta', () => {
  const r = recomendar([
    p({ nombre: 'POCA', saldo: 10, costoUnidad: 100 }),
    p({ nombre: 'MUCHA', saldo: 500, costoUnidad: 200 }),
    p({ nombre: 'NUEVA', saldo: 300, diasDesdeCompra: 10 }),
  ], 60);
  assert.deepEqual(r.promocionar.map((x) => x.nombre), ['MUCHA', 'POCA']);
  assert.equal(r.totales.quieto, 101000);
  assert.deepEqual(r.esperar.map((x) => x.nombre), ['NUEVA']);
});

test('agotado sin venta suficiente: por revisar', () => {
  const r = recomendar([p({ nombre: 'A', saldo: 0, vendido: 5 })], 60);
  assert.deepEqual(r.agotados.map((x) => x.nombre), ['A']);
});

test('resultado del mes: ganancia bruta, neta y margen', () => {
  assert.deepEqual(resultadoMes({ ventas: 3621000, costoVendido: 1193180, gastos: 4344000 }), { bruta: 2427820, neta: -1916180, margen: 67 });
});

test('ticket promedio con la caja abierta usa solo lo cerrado', () => {
  assert.equal(Math.round(ticketPromedio({ ticketsMes: 119, ticketsHoy: 0, totalMes: 3621000, cerrado: 3411000 })), 28664);
  assert.equal(ticketPromedio({ ticketsMes: 120, ticketsHoy: 1, totalMes: 3600000, cerrado: 3500000 }), 30000);
  assert.equal(ticketPromedio({ ticketsMes: 0 }), 0);
});

test('medios de pago: la venta de hoy sin cerrar sale como «Hoy abierto», no «Otros»', () => {
  const pagos = pagosClaros({ ticketsHoy: 0, totalHoy: 210000, pagos: [{ nombre: 'Efectivo', valor: 1000000 }, { nombre: 'Otros', valor: 210000 }] });
  assert.deepEqual(pagos, [{ nombre: 'Efectivo', valor: 1000000 }, { nombre: 'Hoy abierto', valor: 210000 }]);
});

test('mismo corte del año pasado: suma ese mes hasta el mismo día', () => {
  const dias = [['2025-11-30', 9], ['2025-12-01', 100, 3], ['2025-12-23', 50, 2], ['2025-12-24', 70, 1]];
  assert.equal(mismoCorteAnioPasado(dias, '2026-12-23'), 150);
  assert.equal(mismoCorteAnioPasado([], '2026-12-23'), null);
});
