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

test('balanceProductos: inicio + compras − ventas − bajas − faltantes + sobrantes = hoy, con la merma de cada esencia', () => {
  const { balanceProductos } = require('../cuadre');
  const MV = [
    // Esencia contada antes de la primera venta: 1000 g; vende 500; merma 10 g (2%) → hoy 490+300 compra
    m('E1', 'CREED SILVER', 1000, 'Registro Inventario', '2025-10-03', '10:00:00', '173.000'),
    m('E1', 'CREED SILVER', -500, 'Producto Vendido', '2025-11-05', '10:00:00', '86.500'),
    m('E1', 'CREED SILVER', 300, 'Compra', '2025-11-20', '10:00:00', '173'),
    m('E1', 'CREED SILVER', 10, 'Faltante', '2025-12-01', '10:00:00', '1.730'),
    m('E1', 'CREED SILVER', 790, 'Registro Inventario', '2025-12-01', '10:00:00', '136.670'),
    // Esencia con merma alta: vende 100, faltan 30 (30%)
    m('E2', 'OMBRE NOMADE', 200, 'Registro Inventario', '2025-10-03', '10:00:00', '40.000'),
    m('E2', 'OMBRE NOMADE', -100, 'Producto Vendido', '2025-11-06', '10:00:00', '20.000'),
    m('E2', 'OMBRE NOMADE', 30, 'Faltante', '2025-12-01', '10:00:00', '6.000'),
    m('E2', 'OMBRE NOMADE', 70, 'Registro Inventario', '2025-12-01', '10:00:00', '14.000'),
    // Envase: entra después (su primer conteo es la carga, no un sobrante), 2 defectuosos de baja, falta 1
    m('V1', 'TAPA PLANA 50 ML', -3, 'Producto Vendido', '2025-11-07', '10:00:00', '9.000'),
    m('V1', 'TAPA PLANA 50 ML', 53, 'Sobrante', '2025-11-08', '10:00:00', '159.000'),
    m('V1', 'TAPA PLANA 50 ML', 50, 'Registro Inventario', '2025-11-08', '10:00:00', '150.000'),
    m('V1', 'TAPA PLANA 50 ML', -2, 'De Baja', '2025-11-10', '10:00:00', '6.000'),
    m('V1', 'TAPA PLANA 50 ML', -10, 'Producto Vendido', '2025-11-11', '10:00:00', '30.000'),
    m('V1', 'TAPA PLANA 50 ML', 1, 'Faltante', '2025-12-01', '10:00:00', '3.000'),
    m('V1', 'TAPA PLANA 50 ML', 37, 'Registro Inventario', '2025-12-01', '10:00:00', '111.000'),
    // Se agotó y no se volvió a comprar: cuadra en 0
    m('V2', 'TAPA BALA 50ML', 5, 'Registro Inventario', '2025-10-03', '10:00:00', '15.000'),
    m('V2', 'TAPA BALA 50ML', -5, 'Producto Vendido', '2025-11-09', '10:00:00', '15.000'),
    // Conteo que fija el saldo sin anotar diferencia: aparecieron 20 envases sin compra
    m('V3', 'ENVASE YARA 50ML', 10, 'Registro Inventario', '2025-10-03', '10:00:00', '40.000'),
    m('V3', 'ENVASE YARA 50ML', 30, 'Registro Inventario', '2025-11-20', '10:00:00', '120.000'),
  ];
  const SL = [S('E1', 'CREED SILVER', 'Gramos', 790), S('E2', 'OMBRE NOMADE', 'Gramos', 70), S('V1', 'TAPA PLANA 50 ML', 'Unidad', 37), S('V2', 'TAPA BALA 50ML', 'Unidad', 0), S('V3', 'ENVASE YARA 50ML', 'Unidad', 30)];
  const b = balanceProductos({ movimientos: MV, saldos: SL, mermaMax: 3 });
  const p = Object.fromEntries(b.productos.map(x => [x.nombre, x]));
  assert.deepEqual([p['CREED SILVER'].inicio, p['CREED SILVER'].compras, p['CREED SILVER'].vendido, p['CREED SILVER'].perdida, p['CREED SILVER'].hoy, p['CREED SILVER'].cuadra], [1000, 300, 500, 10, 790, true]);
  assert.equal(p['CREED SILVER'].merma, 2);
  assert.equal(p['OMBRE NOMADE'].merma, 30);
  assert.deepEqual([p['TAPA PLANA 50 ML'].inicio, p['TAPA PLANA 50 ML'].vendido, p['TAPA PLANA 50 ML'].bajas, p['TAPA PLANA 50 ML'].perdida, p['TAPA PLANA 50 ML'].cuadra], [50, 10, 2, 1, true]);
  assert.equal(p['TAPA BALA 50ML'].cuadra, true);
  assert.equal(b.cuadran, 4);
  // Lo que hay hoy contra stock anterior + compras − ventas − defectuosos (no depende del orden)
  assert.deepEqual([p['CREED SILVER'].ajuste, p['CREED SILVER'].valorAjuste], [-10, -1730]);
  assert.deepEqual([p['ENVASE YARA 50ML'].ajuste, p['ENVASE YARA 50ML'].oculto, p['ENVASE YARA 50ML'].cuadra], [20, 20, false]);
  assert.deepEqual(b.sinRegistrar.map(x => [x.nombre, x.oculto]), [['ENVASE YARA 50ML', 20]]);
  assert.deepEqual([b.totalFalta, b.totalSobra], [1730 + 6000 + 3000, 80000]);
  assert.deepEqual(b.porTipo, { esencias: { falta: 7730, sobra: 0 }, envases: { falta: 3000, sobra: 80000 }, originales: { falta: 0, sobra: 0 } });
  assert.deepEqual(b.mermaAlta.map(x => [x.nombre, x.merma]), [['OMBRE NOMADE', 30]]);
  assert.deepEqual(b.mermaNormal, { productos: 1, gramos: 10, vendidos: 500 });
  assert.deepEqual(b.unidadesFaltantes.map(x => [x.nombre, x.perdida]), [['TAPA PLANA 50 ML', 1]]);
  assert.deepEqual(b.bajas.map(x => [x.nombre, x.cantidad, x.valor]), [['TAPA PLANA 50 ML', 2, 6000]]);
  const t = require('../cuadre').textoBalance(b);
  assert.match(t, /4 de 5 productos/);
  assert.match(t, /Esencias: falta \$7\.730/);
  assert.match(t, /Envases: falta \$3\.000 · sobra \$80\.000/);
  assert.match(t, /ENVASE YARA 50ML.*\+20 uds/);
  assert.match(t, /OMBRE NOMADE\* — 30 gr de 100 vendidos \(30%\)/);
  assert.match(t, /TAPA PLANA 50 ML\* — 1 uds/);
  assert.match(t, /Defectuosos.*TAPA PLANA 50 ML: 2 uds/s);
});

test('pérdida producto por producto: envases y esencias con cantidad, costo y valor, y suman el total', () => {
  const { textoPerdidaDetalle } = require('../cuadre');
  const items = [
    { nombre: 'TAPA PLANA 50 ML', unidad: 'uds', cantidad: 12, valor: 18000 }, { nombre: 'ENVASE SINGLER COLOR 30ML', unidad: 'uds', cantidad: 20, valor: 40000 },
    { nombre: 'SAUVAGE', unidad: 'gr', cantidad: 85, valor: 34000 }, { nombre: 'ACQUA DI GIO', unidad: 'gr', cantidad: 40.5, valor: 12150 },
    { nombre: 'KHAMRAH ORIGINAL', unidad: 'uds', cantidad: 1, valor: 150000 }, { nombre: 'HONOR AND GLORY ORIGINAL', unidad: 'gr', cantidad: 10, valor: 2500 },
    { nombre: 'YARA', unidad: 'gr', cantidad: -30, valor: -10500 },
  ];
  const t = textoPerdidaDetalle({ titulo: 'LO QUE FALTÓ EN LOS CONTEOS', desde: '2025-11-05', items });
  assert.match(t, /LO QUE FALTÓ EN LOS CONTEOS/);
  assert.match(t, /ENVASES\* — falta \*\$58\.000/);
  assert.match(t, /1\. ENVASE SINGLER COLOR 30ML — 20 uds × \$2\.000 = \*\$40\.000\*/);
  assert.match(t, /2\. TAPA PLANA 50 ML — 12 uds × \$1\.500 = \*\$18\.000\*/);
  assert.match(t, /ESENCIAS\* — falta \*\$48\.650/);  // 34.000 + 12.150 + 2.500: en gramos es esencia aunque diga «original»
  assert.match(t, /SAUVAGE — 85 gr × \$400 = \*\$34\.000\*/);
  assert.match(t, /ACQUA DI GIO — 40,5 gr × \$300/);
  assert.match(t, /ORIGINALES\* — falta \*\$150\.000/);
  assert.match(t, /Falta: \*\$256\.650/);
  assert.match(t, /Sobra: \*\$10\.500/);
  assert.match(t, /Pérdida neta: \$246\.150/);
  assert.match(t, /YARA — \+30 gr = \$10\.500/);
  // neto por tipo: esencias 48.650 − 10.500 = 38.150 · envases 58.000 · originales 150.000
  assert.match(t, /💧 Esencias: falta \$48\.650 − sobra \$10\.500 = \*pierdes \$38\.150\*/);
  assert.match(t, /🧴 Envases: falta \$58\.000 − sobra \$0 = \*pierdes \$58\.000\*/);
  assert.ok(t.indexOf('SINGLER') < t.indexOf('TAPA PLANA'), 'de mayor a menor');
});

test('armarHistoria deja los sobrantes por producto, y faltantes − sobrantes = la pérdida neta', () => {
  const { armarHistoria } = require('../cuadre');
  const h = armarHistoria({ movimientos: MOV, saldos: SALDOS, ventasProducto: VENTAS });
  const neto = h.faltantes.reduce((t, p) => t + p.valor, 0) + h.sobrantes.reduce((t, p) => t + p.valor, 0);
  assert.ok(Array.isArray(h.sobrantes));
  assert.ok(h.sobrantes.every(p => p.valor < 0));
  assert.ok(Math.abs(neto - (h.totalFaltante - h.totalSobrante)) <= h.faltantes.length + h.sobrantes.length);
});

test('pregunta por la pérdida discriminada', () => {
  const { esPreguntaPerdidaDetalle, esPreguntaDescuadreDetalle } = require('../cuadre');
  for (const t of ['pérdida por producto', 'discrimina la pérdida', 'detalle de la pérdida', 'de dónde sale la pérdida', 'desglose de la pérdida', 'qué productos faltan', 'pérdida discriminada', 'dame la pérdida de inventario por producto'])
    assert.ok(esPreguntaPerdidaDetalle(t), t);
  for (const t of ['pérdidas', 'cuadre', 'qué esencias se están acabando', 'faltantes en los conteos', 'descuadre por producto']) assert.ok(!esPreguntaPerdidaDetalle(t), t);
  for (const t of ['descuadre por producto', 'descuadre discriminado', 'detalle del descuadre']) assert.ok(esPreguntaDescuadreDetalle(t), t);
  assert.ok(!esPreguntaDescuadreDetalle('pérdida por producto'));
});
