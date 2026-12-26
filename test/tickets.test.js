const test = require('node:test');
const assert = require('node:assert');
const { leerFacturas, leerLineas, armarTickets, textoTicket, ticketsNuevos } = require('../tickets');

const CAB_F = ['Estado', 'Factura', 'Mesa', 'Estado DIAN', 'Total', 'SubTotal', 'NINGUNO', 'ImpConsumo. Licores', 'Propina', 'Domicilio', 'Total Pagado', 'Hrs', 'Fecha', 'Vendedor', 'Personas', 'Documento Vendedor', 'Cajero'];
const CAB_L = ['Factura', 'Mesa', 'Cantidad', 'Producto', 'Total', 'Base', 'NINGUNO', 'Categoria', 'Area', 'Detalle', 'Costo', 'Hrs', 'Fecha', 'Vendedor'];
const fac = (estado, n, total, hora) => [estado, n, 'MOSTRADOR', '', total, total, '0', '0', '0', '0', total, hora, '2026-12-26', 'MOISES DE ALBA', '1', '', 'MOISES DE ALBA'];
const lin = (n, cant, prod, total, cat, hora) => [n, 'MOSTRADOR', cant, prod, total, total, '0', cat, '', '', '', hora, '2026-12-26', 'MOISES DE ALBA'];

const FACTURAS = [CAB_F, fac('Pagada', '2304', '55.000', '11:53:38'), fac('Pagada', '2309', '200.000', '17:00:10'), fac('Anulada', '2310', '20.000', '17:20:00')];
const LINEAS = [CAB_L,
  lin('2304', '50', '212 VIP BLACK', '17.500', 'ESENCIAS M', '11:53:38'),
  lin('2304', '15', 'CREED SILVER', '5.250', 'ESENCIAS M', '11:53:38'),
  lin('2304', '4', 'ENVASE SINGLER COLOR 30ML', '32.250', 'ENVASE', '11:53:38'),
  lin('2309', '1', 'ASAD LATTAFA', '195.000', 'ORIGINALES', '17:00:10'),
  lin('2309', '1', 'TAPA PLANA 100ML', '5.000', 'ENVASE', '17:00:10'),
];

test('lee la lista de facturas por nombre de columna', () => {
  const f = leerFacturas(FACTURAS);
  assert.deepStrictEqual(f[0], { numero: 2304, estado: 'Pagada', total: 55000, hora: '11:53:38', fecha: '2026-12-26', vendedor: 'MOISES DE ALBA', cajero: 'MOISES DE ALBA' });
  assert.strictEqual(f.length, 3);
});

test('lee los productos de cada factura con su categoría', () => {
  const l = leerLineas(LINEAS);
  assert.deepStrictEqual(l[3], { numero: 2309, nombre: 'ASAD LATTAFA', cantidad: 1, valor: 195000, categoria: 'ORIGINALES' });
});

test('arma cada ticket con sus productos, en orden, y revisa que cuadre', () => {
  const t = armarTickets(leerFacturas(FACTURAS), leerLineas(LINEAS));
  assert.deepStrictEqual(t.map((x) => x.numero), [2304, 2309, 2310]);
  assert.strictEqual(t[0].items.length, 3);
  assert.strictEqual(t[0].cuadra, true);
  assert.strictEqual(t[1].items[0].nombre, 'ASAD LATTAFA');
  assert.strictEqual(t[2].anulada, true);
});

test('un ticket que no cuadra con sus productos queda marcado', () => {
  const t = armarTickets(leerFacturas([CAB_F, fac('Pagada', '2400', '50.000', '10:00:00')]), leerLineas([CAB_L, lin('2400', '1', 'X', '30.000', 'ENVASE', '10:00:00')]));
  assert.strictEqual(t[0].cuadra, false);
});

test('texto de un ticket: número, hora, vendedor, total y productos agrupados con su medida', () => {
  const [, t2309] = armarTickets(leerFacturas(FACTURAS), leerLineas(LINEAS));
  const txt = textoTicket(t2309);
  assert.match(txt, /Ticket 2309/);
  assert.match(txt, /5:00 p\. m\./);
  assert.match(txt, /Moises/i);
  assert.match(txt, /\$200\.000/);
  assert.match(txt, /Originales\* — \$195\.000\n• ASAD LATTAFA: 1 unidad — \$195\.000/);
  assert.doesNotMatch(txt, /1 gr/);
});

test('ticket anulado se dice claramente', () => {
  const t = armarTickets(leerFacturas(FACTURAS), leerLineas(LINEAS));
  assert.match(textoTicket(t[2]), /ANULADO/);
});

test('tickets nuevos: los posteriores al último avisado; la primera vez, los que pasan del total ya avisado', () => {
  const t = armarTickets(leerFacturas(FACTURAS), leerLineas(LINEAS));
  assert.deepStrictEqual(ticketsNuevos(t, { ultimo: 2304 }).map((x) => x.numero), [2309, 2310], 'las anulaciones también se avisan');
  assert.deepStrictEqual(ticketsNuevos(t, { ultimo: null, totalAvisado: 55000 }).map((x) => x.numero), [2309]);
  assert.deepStrictEqual(ticketsNuevos(t, { ultimo: null, totalAvisado: 0 }).map((x) => x.numero), [2304, 2309]);
  assert.deepStrictEqual(ticketsNuevos(t, { ultimo: 2310 }), []);
});

test('pedir los tickets: hoy, ayer o una fecha', () => {
  const D = require('../diccionario');
  for (const f of ['tickets de hoy', 'ventas ticket por ticket', 'qué se vendió en cada ticket', 'ventas discriminadas', 'factura por factura'])
    assert.strictEqual(D.rutaDirecta(f)?.id, 'tickets', f);
  const { diaDePregunta } = require('../tickets');
  assert.strictEqual(diaDePregunta('tickets de hoy', '2026-12-26'), '2026-12-26');
  assert.strictEqual(diaDePregunta('tickets de ayer', '2026-12-26'), '2026-12-25');
  assert.strictEqual(diaDePregunta('tickets del 2026-12-20', '2026-12-26'), '2026-12-20');
  assert.strictEqual(D.MENU['61'], 'tickets');
});

test('lista del día: resumen arriba y cada ticket con lo suyo, en mensajes que caben en Telegram', () => {
  const { textoTickets } = require('../tickets');
  const muchos = Array.from({ length: 40 }, (_, i) => ({ numero: 3000 + i, estado: 'Pagada', total: 20000, hora: '10:00:00', vendedor: 'MICHELL', anulada: false, cuadra: true, suma: 20000,
    items: [{ nombre: 'YARA', cantidad: 15, valor: 5250, categoria: 'ESENCIAS F' }, { nombre: 'ENVASE SINGLER COLOR 30ML', cantidad: 1, valor: 14750, categoria: 'ENVASE' }] }));
  const r = textoTickets(muchos, '2026-12-26');
  assert.strictEqual(r.tipo, 'mensajes');
  assert.match(r.partes[0], /TICKETS DEL 2026-12-26/);
  assert.match(r.partes[0], /40 tickets · \$800\.000/);
  assert.ok(r.partes.every((p) => p.length <= 3900));
  const todo = r.partes.join('\n');
  for (let i = 0; i < 40; i++) assert.ok(todo.includes(`Ticket ${3000 + i}`));
  assert.match(textoTickets([], '2026-12-26'), /No hay tickets/);
});

test('aviso venta por venta: formato de siempre, productos de ese ticket y todas las ventas del día hasta ahí', () => {
  const { textoAvisoTicket } = require('../tickets');
  const dia = armarTickets(leerFacturas(FACTURAS), leerLineas(LINEAS)); // 2304 ($55.000), 2309 ($200.000), 2310 anulado
  const t = textoAvisoTicket(dia[1], dia, { fecha: '2026-12-26', metaDiaria: 322581 });
  assert.match(t, /NUEVA VENTA — 2026-12-26/);
  assert.match(t, /Ticket 2309 · 5:00 p\. m\. · Moises De Alba/);
  assert.match(t, /💰 \*\+\$200\.000\*/);
  assert.match(t, /Antes: \*\$55\.000\*/);
  assert.match(t, /Total del día: \*\$255\.000\*/);
  assert.match(t, /79% meta/);
  assert.match(t, /Productos de esta venta/);
  assert.match(t, /ASAD LATTAFA: 1 unidad — \$195\.000/);
  assert.match(t, /Ventas del día \(2\)/);
  assert.match(t, /11:53 a\. m\. · \$55\.000 — 212 VIP BLACK, CREED SILVER y 1 más/);
  assert.match(t, /👉 5:00 p\. m\. · \$200\.000 — ASAD LATTAFA, TAPA PLANA 100ML/);
  assert.doesNotMatch(t, /2310|ANULAD/, 'lo que viene después no sale en el aviso de esta venta');
});

test('caja del día: cada ticket con su hora, valor y productos (perfumes primero); anulados marcados', () => {
  const { bloquesTicketsCaja } = require('../tickets');
  const dia = armarTickets(leerFacturas(FACTURAS), leerLineas(LINEAS)); // 2304, 2309, 2310 anulado
  const b = bloquesTicketsCaja(dia);
  assert.strictEqual(b.length, 3);
  assert.match(b[0], /^🧾 \*2304\* · 11:53 a\. m\. · \$55\.000/);
  assert.match(b[1], /🧾 \*2309\* · 5:00 p\. m\. · \$200\.000\n {3}• ASAD LATTAFA: 1 unidad — \$195\.000\n {3}• TAPA PLANA 100ML: 1 unidad — \$5\.000/);
  assert.match(b[2], /❌ \*2310\*.*ANULADO/);
});

test('una sola meta del día en todos los mensajes: lo que falta del mes ÷ días que quedan', async () => {
  const { metaDelDia } = require('../metricas');
  const est = (metaHoy) => ({ obtenerDatosRapido: async () => ({ datos: {} }), calcularMetricas: () => ({ metaHoy, diasQuedan: 6 }) });
  assert.strictEqual(await metaDelDia(est(892667), { meta: 10000000, diasEnMes: 31 }), 892667);
  const falla = { obtenerDatosRapido: async () => { throw new Error('sin datos'); } };
  assert.strictEqual(await metaDelDia(falla, { meta: 10000000, diasEnMes: 31 }), 322581);
});
