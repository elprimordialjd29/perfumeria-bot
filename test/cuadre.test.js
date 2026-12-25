const test = require('node:test');
const assert = require('node:assert/strict');
const { armarCuadre, textoCuadre } = require('../cuadre');

// Filas tal como salen de VectorPOS (sin encabezado)
const MOV = [
  ['100000001', '212 VIP BLACK', '200', 'Compra', 'Compra Insumos 2026-12-11', '', '2026-12-11', '20:13:02', '166,26', 'PRINCIPAL'],
  ['100000001', '212 VIP BLACK', '-15', 'Producto Vendido', 'Factura No. 2260', 'MICHELL', '2026-12-22', '15:52:24', '2.493,86', 'PRINCIPAL'],
  ['100000002', '212 VIP ROSÉ', '65', 'Faltante', 'Diferencias Inventario 2026-12-20', 'Admin', '2026-12-20', '16:07:54', '11.922', 'PRINCIPAL'],
  ['100000002', '212 VIP ROSÉ', '365', 'Registro Inventario', 'Realizado 2026-12-21', 'Admin', '2026-12-20', '20:08:40', '66.948,09', 'PRINCIPAL'],
  ['100000003', 'TAPA PLANA 100ML', '27', 'Faltante', 'Diferencias Inventario 2026-12-02', 'Admin', '2026-12-02', '10:00:00', '99.010', 'PRINCIPAL'],
  ['100000004', 'BARARA KING', '64', 'Sobrante', 'Diferencias Inventario 2026-12-22', 'Admin', '2026-12-22', '10:00:00', '12.013', 'PRINCIPAL'],
  ['100000005', 'CREED SILVER', '-30', 'Producto Vendido', 'Factura No. 2261', 'MICHELL', '2026-12-22', '16:00:00', '5.195', 'PRINCIPAL'],
];
const FACTURAS = [
  ['10122026', 'CALEÑO PROVEEDOR', '33.252', '0', 'Tarjeta', '2026-12-11', '00:29:11', 'Admin', '1', 'PRINCIPAL', ''],
];
const COMPRAS = [['100000001', '212 VIP BLACK', '33.251,50', '200', 'Gramos']];
const SALDOS = [
  ['100000001', '212 VIP BLACK', 'Materia Prima', 'Gramos', '2026-08-16', '2026-08-16', '318', '700', '-332', '0', '0', '166,26', ''],
  ['100000002', '212 VIP ROSÉ', 'Materia Prima', 'Gramos', '2026-12-20', '2026-12-20', '350', '0', '-15', '0', '0', '183,42', ''],
  ['100000003', 'TAPA PLANA 100ML', 'Materia Prima', 'Unidad', '2026-12-02', '2026-12-02', '20', '0', '0', '0', '0', '3.667', ''],
  ['100000004', 'BARARA KING', 'Materia Prima', 'Gramos', '2026-12-22', '2026-12-22', '300', '0', '0', '0', '0', '187', ''],
  ['100000005', 'CREED SILVER', 'Materia Prima', 'Gramos', '2026-11-01', '2026-11-01', '-12', '0', '-30', '0', '0', '173,18', ''],
];

test('armarCuadre: compras contra facturas, faltantes y sobrantes con su costo, y saldos negativos', () => {
  const c = armarCuadre({ movimientos: MOV, facturas: FACTURAS, comprasInsumo: COMPRAS, saldos: SALDOS });
  assert.deepEqual(c.compras, { facturas: 33252, porProducto: 33252, entradas: 33252, cuadra: true, nFacturas: 1 });
  assert.equal(c.costoVendido, 7689);
  assert.deepEqual(c.faltantes.map(f => [f.nombre, f.cantidad, f.unidad, f.valor]), [['TAPA PLANA 100ML', 27, 'uds', 99010], ['212 VIP ROSÉ', 65, 'gr', 11922]]);
  assert.deepEqual(c.sobrantes.map(f => [f.nombre, f.cantidad, f.valor]), [['BARARA KING', 64, 12013]]);
  assert.equal(c.totalFaltante, 110932);
  assert.equal(c.totalSobrante, 12013);
  assert.equal(c.contados, 1); // solo 212 VIP ROSÉ tuvo registro de inventario
  assert.deepEqual(c.negativos.map(n => [n.nombre, n.saldo]), [['CREED SILVER', -12]]);
  // Vendidos en el período y nunca contados
  assert.deepEqual(c.vendidosSinContar, 2);
});

test('armarCuadre: avisa cuando las compras no cuadran con las facturas', () => {
  const c = armarCuadre({ movimientos: MOV, facturas: [...FACTURAS, ['X1', 'TEMU', '131.067', '0', 'Tarjeta', '2026-12-03', '', '', '', '', '']], comprasInsumo: COMPRAS, saldos: SALDOS });
  assert.equal(c.compras.cuadra, false);
  assert.match(textoCuadre(c, { desde: '2026-12-01', hasta: '2026-12-24' }), /No cuadran/);
});

test('textoCuadre: compras, faltantes con valor y lo que falta revisar', () => {
  const t = textoCuadre(armarCuadre({ movimientos: MOV, facturas: FACTURAS, comprasInsumo: COMPRAS, saldos: SALDOS }), { desde: '2026-12-01', hasta: '2026-12-24' });
  assert.match(t, /CUADRE/);
  assert.match(t, /Compras.*\$33\.252/);
  assert.match(t, /✅ Cuadran/);
  assert.match(t, /TAPA PLANA 100ML\* — 27 uds · \$99\.010/);
  assert.match(t, /212 VIP ROSÉ\* — 65 gr · \$11\.922/);
  assert.match(t, /Faltó.*\$110\.932/);
  assert.match(t, /CREED SILVER.*-12/);
});

test('esPreguntaCuadre: reconoce el cuadre de ventas, compras e inventario, no el de caja', () => {
  const { esPreguntaCuadre } = require('../cuadre');
  for (const t of ['cuadre', 'cuadre del mes', 'cuadra el inventario?', 'las ventas cuadran', 'que las ventas inventario y las compras cuadren', 'hay diferencias entre compras e inventario'])
    assert.equal(esPreguntaCuadre(t), true, t);
  for (const t of ['cuadre de caja', 'caja de hoy', 'ventas de hoy', 'inventario de esencias'])
    assert.equal(esPreguntaCuadre(t), false, t);
});

test('esPreguntaCuadre: también «descuadre», «cuánto falta en esencias», «faltante de envases», «qué no cruza»', () => {
  const { esPreguntaCuadre } = require('../cuadre');
  for (const t of ['descuadre de inventario', 'muéstrame el descuadre', 'cuánto falta en esencia', 'cuánto falta en esencias', 'faltante de envases', 'faltante de inventario',
    'qué no cruza en el inventario', 'las esencias no cruzan', 'cuánto me falta de envases', 'faltantes de esencias y envases', 'sobrante de envases'])
    assert.equal(esPreguntaCuadre(t), true, t);
  for (const t of ['faltantes críticos', 'faltantes en los conteos', 'faltantes del inventario físico', 'qué esencias se están acabando', 'inventario de envases', 'ventas no cruzan con los pagos'])
    assert.equal(esPreguntaCuadre(t), false, t);
});
