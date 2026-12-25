const test = require('node:test');
const assert = require('node:assert');
const fotos = require('../fotos');
const HOY = '2026-12-25';

const compra = { esComprobante: true, tipo: 'compra', proveedor: 'CALEÑO PROVEEDOR', fecha: '2026-12-20', total: 45000, concepto: '', medioPago: 'transferencia',
  items: [{ nombre: 'envase 30 ml tapa plata', cantidad: 10, unidad: 'und', valor: 30000 }, { nombre: 'esencia Sauvage', cantidad: 50, unidad: 'gr', valor: 15000 }] };

test('una factura de mercancía se vuelve «registra la compra…» y la entiende el flujo de compras', () => {
  const t = fotos.armarTexto(compra, '', HOY);
  assert.match(t, /^registra la compra de CALEÑO PROVEEDOR/);
  assert.match(t, /10 und envase 30 ml tapa plata por \$30\.000/);
  assert.match(t, /total \$45\.000/);
  assert.match(t, /20 de diciembre/);
  assert.ok(require('../compras').pareceCompra(t));
});

test('un recibo de servicio se vuelve «registra el gasto…» y lo entiende el flujo de gastos', () => {
  const t = fotos.armarTexto({ esComprobante: true, tipo: 'gasto', proveedor: 'Air-e', fecha: HOY, total: 120000, concepto: 'recibo de la luz', medioPago: 'efectivo', items: [] }, '', HOY);
  assert.match(t, /^registra el gasto/);
  assert.match(t, /recibo de la luz/);
  assert.match(t, /\$120\.000/);
  assert.ok(require('../registros').pareceGasto(t));
});

test('si en la foto dices que lo pagaste tú, va a tu inversión', () => {
  const t = fotos.armarTexto(compra, 'lo pagué yo', HOY);
  const a = require('../inversion').interpretarAporte(t, HOY);
  assert.ok(a, t);
  assert.strictEqual(a.valor, 45000);
  assert.strictEqual(a.tipo, 'compra');
});

test('del mes pasado: lo dice para que quede en su mes', () => {
  const t = fotos.armarTexto({ ...compra, fecha: '2026-11-19' }, 'de mi bolsillo', HOY);
  assert.strictEqual(require('../inversion').interpretarAporte(t, HOY).mes, '2026-11');
});

test('lo que escribes en la foto se suma a lo que se leyó', () => {
  assert.match(fotos.armarTexto(compra, 'pagado con nequi', HOY), /pagado con nequi/);
});

test('si no es un comprobante o no tiene total, no inventa nada', () => {
  assert.strictEqual(fotos.armarTexto({ esComprobante: false }, '', HOY), null);
  assert.strictEqual(fotos.armarTexto({ ...compra, total: 0 }, '', HOY), null);
});

test('lee el JSON aunque venga con texto alrededor', () => {
  assert.deepStrictEqual(fotos.leerJSON('Aquí está:\n```json\n{"total": 5}\n```'), { total: 5 });
  assert.strictEqual(fotos.leerJSON('nada'), null);
});
