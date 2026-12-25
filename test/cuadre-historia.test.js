const test = require('node:test');
const assert = require('node:assert/strict');
const { armarHistoria, textoHistoria } = require('../cuadre');

// Movimientos: Codigo|Nombre|Cantidad|Concepto|Detalle|Usuario|Fecha|Hora|costo|idSyA
const m = (cod, nom, cant, conc, fecha, hora, costo) => [cod, nom, String(cant), conc, '', 'Admin', fecha, hora, costo, 'PRINCIPAL'];
const MOV = [
  // Antes de la primera venta: carga del stock anterior (no son pérdidas)
  m('E1', 'CREED SILVER', 100, 'Registro Inventario', '2025-10-03', '10:00:00', '17.300'),
  m('E1', 'CREED SILVER', 100, 'Sobrante', '2025-10-03', '10:00:00', '17.300'),
  m('V1', 'TAPA PLANA 10 ML', 20, 'Registro Inventario', '2025-10-03', '10:00:00', '62.000'),
  // Desde la primera venta
  m('E1', 'CREED SILVER', -50, 'Producto Vendido', '2025-11-05', '12:00:00', '8.650'),
  m('E1', 'CREED SILVER', 300, 'Compra', '2025-11-06', '12:00:00', '173'),
  m('E1', 'CREED SILVER', 40, 'Faltante', '2025-12-01', '09:00:00', '6.920'),
  m('E1', 'CREED SILVER', 310, 'Registro Inventario', '2025-12-01', '09:00:00', '53.630'),
  m('E1', 'CREED SILVER', -10, 'Producto Vendido', '2025-12-05', '12:00:00', '1.730'),
  m('V1', 'TAPA PLANA 10 ML', -5, 'Producto Vendido', '2025-11-07', '12:00:00', '15.500'),
  m('V1', 'TAPA PLANA 10 ML', 3, 'Sobrante', '2025-12-01', '09:00:00', '9.300'),
  m('V1', 'TAPA PLANA 10 ML', 18, 'Registro Inventario', '2025-12-01', '09:00:00', '55.800'),
  // Esencia que se volvió frasco original: el faltante quedó valorado al precio del frasco
  m('O1', 'HONOR AND GLORY ORIGINAL', 200, 'Registro Inventario', '2025-10-03', '10:00:00', '50.000'),
  m('O1', 'HONOR AND GLORY ORIGINAL', 1, 'Compra', '2026-07-03', '10:00:00', '111.491'),
  m('O1', 'HONOR AND GLORY ORIGINAL', 200, 'Faltante', '2026-07-28', '10:00:00', '22.298.200'),
  m('O1', 'HONOR AND GLORY ORIGINAL', 1, 'Registro Inventario', '2026-07-28', '10:00:00', '111.491'),
  // Aerosol con un costo de conteo raro: es poca plata, se deja como está
  m('A1', 'PERFUMES EN AEROSOL', 20, 'Registro Inventario', '2025-10-03', '10:00:00', '360'),
  m('A1', 'PERFUMES EN AEROSOL', 1, 'Sobrante', '2025-11-13', '10:00:00', '18.000'),
  m('A1', 'PERFUMES EN AEROSOL', 21, 'Registro Inventario', '2025-11-13', '10:00:00', '378'),
  // Conteo digitado en negativo
  m('E2', '212 VIP BLACK', -50, 'Registro Inventario', '2026-08-16', '01:49:34', '-12.281'),
];
const S = (cod, nom, medida, saldo) => [cod, nom, 'Materia Prima', medida, '', '', String(saldo), '0', '0', '0', '0', '0', ''];
const SALDOS = [S('E1', 'CREED SILVER', 'Gramos', 300), S('V1', 'TAPA PLANA 10 ML', 'Unidad', 17), S('O1', 'HONOR AND GLORY ORIGINAL', 'Unidad', 1), S('E2', '212 VIP BLACK', 'Gramos', -50), S('A1', 'PERFUMES EN AEROSOL', 'Unidad', 21)];
const VENTAS = [
  { nombre: 'CREED SILVER', cantidad: 60, valor: 21000 },
  { nombre: 'RECARGA 30ML', cantidad: 4, valor: 22560 }, // servicio
  { nombre: 'VALENTINO UOMO BIR', cantidad: 344, valor: 120400 }, // se vende pero no existe en inventario
];
const h = () => armarHistoria({ movimientos: MOV, saldos: SALDOS, ventasProducto: VENTAS });

test('armarHistoria: arranca en la primera venta y el stock anterior es lo contado antes', () => {
  const r = h();
  assert.equal(r.desde, '2025-11-05');
  assert.equal(r.valorAnterior, 17300 + 62000 + 50000 + 360);
  assert.equal(r.valorCompras, 300 * 173 + 111491);
  assert.equal(r.costoVendido, 8650 + 15500 + 1730);
});

test('armarHistoria: faltantes y sobrantes de los conteos desde la primera venta, sin la carga inicial', () => {
  const r = h();
  assert.equal(r.totalFaltante, 6920);
  assert.equal(r.totalSobrante, 9300 + 18000);
  assert.deepEqual(r.faltantes.map(p => [p.nombre, p.cantidad, p.unidad, p.valor]), [['CREED SILVER', 40, 'gr', 6920]]);
  assert.deepEqual(r.porMes, [{ mes: '2025-11', faltante: 0, sobrante: 18000 }, { mes: '2025-12', faltante: 6920, sobrante: 9300 }]);
});

test('armarHistoria: aparta los faltantes con un costo imposible y los conteos negativos', () => {
  const r = h();
  assert.deepEqual(r.raros.map(x => [x.nombre, x.cantidad, x.valor, x.valorReal]), [['HONOR AND GLORY ORIGINAL', 200, 22298200, 50000]]);
  assert.deepEqual(r.conteosNegativos.map(x => [x.nombre, x.cantidad, x.fecha]), [['212 VIP BLACK', -50, '2026-08-16']]);
});

test('armarHistoria: desde el último conteo, entradas y salidas llevan al saldo de hoy', () => {
  const r = h();
  // CREED: 310 − 10 = 300 ✓ · TAPA: 18 y hoy 17 ✗ · ORIGINAL: 1 ✓ · VIP BLACK: −50 ✓
  assert.deepEqual(r.noCuadran.map(p => [p.nombre, p.esperado, p.saldoHoy]), [['TAPA PLANA 10 ML', 18, 17]]);
  assert.equal(r.revisados, 5);
});

test('armarHistoria: ventas de productos que no existen en el inventario', () => {
  assert.deepEqual(h().ventasSinInventario.map(v => [v.nombre, v.cantidad]), [['VALENTINO UOMO BIR', 344]]);
});

test('textoHistoria: resumen desde el inicio, por mes, lo que más falta y lo que hay que revisar', () => {
  const t = textoHistoria(h(), { hasta: '2026-12-24' });
  assert.match(t, /DESDE QUE HAY VENTAS/);
  assert.match(t, /2025-11-05 → 2026-12-24/);
  assert.match(t, /Stock anterior.*\$129\.660/);
  assert.match(t, /CREED SILVER\* — 40 gr · \$6\.920/);
  assert.match(t, /dic 2025/);
  assert.match(t, /HONOR AND GLORY ORIGINAL.*\$22\.298\.200.*\$50\.000/);
  assert.match(t, /212 VIP BLACK.*-50/);
  assert.match(t, /TAPA PLANA 10 ML.*18.*17/);
  assert.match(t, /VALENTINO UOMO BIR/);
});
