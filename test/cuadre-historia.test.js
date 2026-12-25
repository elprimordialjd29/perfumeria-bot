const test = require('node:test');
const assert = require('node:assert/strict');
const { armarHistoria, textoHistoria } = require('../cuadre');

// Movimientos: Codigo|Nombre|Cantidad|Concepto|Detalle|Usuario|Fecha|Hora|costo|idSyA
const m = (cod, nom, cant, conc, det, fecha, costo) => [cod, nom, String(cant), conc, det, 'Admin', fecha, '10:00', costo, 'PRINCIPAL'];
const MOV = [
  // Esencia: stock anterior 100 g, compra 300, vende 150 directo + 5 por preparación, conteo encuentra 40 g menos
  m('E1', 'CREED SILVER', 100, 'Registro Inventario', 'Realizado 2025-10-04', '2025-10-03', '17.300'),
  m('E1', 'CREED SILVER', 300, 'Compra', 'Compra Insumos', '2025-11-05', '173'),
  m('E1', 'CREED SILVER', -150, 'Producto Vendido', 'Producto Vendido Factura No. 1', '2025-11-06', '25.950'),
  m('E1', 'CREED SILVER', -5, 'Producto Vendido', 'Preparacion de [5.00] ADICIONAL GRAMO CREED', '2025-11-07', '865'),
  m('E1', 'CREED SILVER', 40, 'Faltante', 'Diferencias Inventario 2025-12-01', '2025-12-01', '6.920'),
  m('E1', 'CREED SILVER', 205, 'Registro Inventario', 'Realizado 2025-12-01', '2025-12-01', '35.465'),
  // Envase: sin conteo inicial; compra 50, el reporte de ventas dice 12 pero solo 10 descontaron inventario
  m('V1', 'TAPA PLANA 10 ML', 50, 'Compra', 'Compra Insumos', '2025-11-05', '3.100'),
  m('V1', 'TAPA PLANA 10 ML', -10, 'Producto Vendido', 'Producto Vendido Factura No. 2', '2025-11-06', '31.000'),
  m('V1', 'TAPA PLANA 10 ML', -2, 'Inventario Enviado POS', 'descuadre', '2025-12-14', '6.200'),
];
const SALDOS = [
  ['E1', 'CREED SILVER', 'Materia Prima', 'Gramos', '2025-12-01', '2025-12-01', '205', '0', '0', '0', '0', '173', ''],
  ['V1', 'TAPA PLANA 10 ML', 'Materia Prima', 'Unidad', '', '', '38', '50', '-12', '0', '0', '3.100', ''],
];
const VENTAS = [
  { nombre: 'CREED SILVER', cantidad: 150, valor: 52500 },
  { nombre: 'TAPA PLANA 10 ML', cantidad: 12, valor: 36000 },
  { nombre: 'RECARGA 30ML', cantidad: 4, valor: 22560 }, // servicio: no es inventario
];

test('armarHistoria: stock anterior + compras − ventas ± conteos = stock de hoy, producto por producto', () => {
  const h = armarHistoria({ movimientos: MOV, saldos: SALDOS, ventasProducto: VENTAS });
  assert.equal(h.desde, '2025-10-03');
  const creed = h.productos.find(p => p.nombre === 'CREED SILVER');
  assert.deepEqual({ ...creed, fechas: undefined }, {
    codigo: 'E1', nombre: 'CREED SILVER', unidad: 'gr', anterior: 100, compras: 300, vendido: 155, faltante: 40, sobrante: 0, otros: 0,
    esperado: 205, saldoHoy: 205, cuadra: true, valorFaltante: 6920, valorSobrante: 0, ultimoConteo: '2025-12-01', fechas: undefined,
  });
  const tapa = h.productos.find(p => p.nombre === 'TAPA PLANA 10 ML');
  assert.equal(tapa.anterior, 0);
  assert.equal(tapa.otros, -2);
  assert.equal(tapa.esperado, 38);
  assert.equal(tapa.cuadra, true);
  assert.equal(tapa.ultimoConteo, null);
  assert.equal(h.noCuadran.length, 0);
  assert.equal(h.valorAnterior, 17300);
  assert.equal(h.valorCompras, 300 * 173 + 50 * 3100);
  assert.equal(h.costoVendido, 25950 + 865 + 31000);
  assert.equal(h.totalFaltante, 6920);
  assert.equal(h.nuncaContados, 1);
});

test('armarHistoria: ventas del reporte que no descontaron inventario', () => {
  const h = armarHistoria({ movimientos: MOV, saldos: SALDOS, ventasProducto: VENTAS });
  // TAPA: el reporte vendió 12 y solo 10 salieron del inventario. CREED: 150 y 150 (las 5 g de preparación no cuentan aquí)
  assert.deepEqual(h.ventasSinDescontar.map(v => [v.nombre, v.vendido, v.descontado]), [['TAPA PLANA 10 ML', 12, 10]]);
});

test('textoHistoria: desde el primer conteo, con el resumen y los faltantes', () => {
  const t = textoHistoria(armarHistoria({ movimientos: MOV, saldos: SALDOS, ventasProducto: VENTAS }), { hasta: '2026-12-24' });
  assert.match(t, /DESDE EL INICIO/);
  assert.match(t, /2025-10-03 → 2026-12-24/);
  assert.match(t, /Stock anterior.*\$17\.300/);
  assert.match(t, /✅ .*2 productos/);
  assert.match(t, /CREED SILVER\* — 40 gr · \$6\.920/);
  assert.match(t, /TAPA PLANA 10 ML.*vendió 12.*descontó 10/);
});
