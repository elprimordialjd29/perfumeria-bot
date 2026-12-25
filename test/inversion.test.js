const test = require('node:test');
const assert = require('node:assert');
const inv = require('../inversion');

const HOY = '2026-12-25';

test('entiende «puse 500 mil de mi bolsillo para envases» como compra de este mes', () => {
  const a = inv.interpretarAporte('puse 500 mil de mi bolsillo para envases', HOY);
  assert.deepStrictEqual(a, { mes: '2026-12', quien: '', concepto: 'envases', valor: 500000, tipo: 'compra' });
});

test('montos en varias formas', () => {
  assert.strictEqual(inv.interpretarAporte('invertí 1 millón en esencias', HOY).valor, 1000000);
  assert.strictEqual(inv.interpretarAporte('invertí 1,5 millones en esencias', HOY).valor, 1500000);
  assert.strictEqual(inv.interpretarAporte('pagué yo $2.215.320 al proveedor', HOY).valor, 2215320);
  assert.strictEqual(inv.interpretarAporte('saqué de mi bolsillo 300k para la luz', HOY).valor, 300000);
  assert.strictEqual(inv.interpretarAporte('aporté 1 millón 200 mil para el local', HOY).valor, 1200000);
});

test('un gasto (no mercancía) queda como gasto y con el mes dicho', () => {
  const a = inv.interpretarAporte('en noviembre pagué yo 120 mil de la luz', HOY);
  assert.strictEqual(a.tipo, 'gasto');
  assert.strictEqual(a.mes, '2026-11');
  assert.match(a.concepto, /luz/);
});

test('reconoce a quién se le pagó', () => {
  const a = inv.interpretarAporte('le di de mi bolsillo 200 mil a Moisés de bonificación', HOY);
  assert.strictEqual(a.quien, 'Moisés');
  assert.strictEqual(a.tipo, 'gasto');
});

test('no confunde preguntas ni ventas con plata del dueño', () => {
  assert.strictEqual(inv.interpretarAporte('cuánto vendimos hoy', HOY), null);
  assert.strictEqual(inv.interpretarAporte('se pagó el arriendo, 1 millón', HOY), null);
  assert.strictEqual(inv.interpretarAporte('cuánto he invertido', HOY), null);
});

test('el sueldo de Michell no se anota: Chu ya lo cuenta solo', () => {
  const a = inv.interpretarAporte('le pagué yo la quincena a Michell, 500 mil', HOY);
  assert.strictEqual(a.yaContado, true);
});

test('pregunta por la inversión', () => {
  for (const t of ['cuánto he invertido', 'cuánta plata he puesto de mi bolsillo', 'mi inversión', 'muéstrame la inversión']) assert.ok(inv.esPreguntaInversion(t), t);
  assert.ok(!inv.esPreguntaInversion('cuánto vendimos'));
});

test('confirmar y cancelar', () => {
  assert.ok(inv.esConfirmacion('sí'));
  assert.ok(inv.esConfirmacion('Dale, anótalo'));
  assert.ok(inv.esCancelacion('no'));
  assert.ok(inv.esCancelacion('cancela'));
  assert.ok(!inv.esConfirmacion('cuánto vendimos'));
});

test('anotar pide confirmación y solo guarda al decir sí', async () => {
  let guardado = [];
  const almacen = { leer: async () => guardado, escribir: async (l) => { guardado = l; } };
  const r1 = await inv.atender('puse 500 mil de mi bolsillo para envases', { hoy: HOY, chat: 1, almacen });
  assert.match(r1, /¿Lo anoto\?/);
  assert.strictEqual(guardado.length, 0);
  const r2 = await inv.atender('sí', { hoy: HOY, chat: 1, almacen });
  assert.match(r2, /Anotado/);
  assert.strictEqual(guardado.length, 1);
  assert.strictEqual(guardado[0].valor, 500000);
  assert.ok(guardado[0].id);
  // otro «sí» ya no anota nada
  assert.strictEqual(await inv.atender('sí', { hoy: HOY, chat: 1, almacen }), null);
});

test('cancelar no guarda', async () => {
  let guardado = [];
  const almacen = { leer: async () => guardado, escribir: async (l) => { guardado = l; } };
  await inv.atender('invertí 1 millón en esencias', { hoy: HOY, chat: 2, almacen });
  assert.match(await inv.atender('no', { hoy: HOY, chat: 2, almacen }), /No anoté/);
  assert.strictEqual(guardado.length, 0);
});

test('borrar un registro por número', async () => {
  let guardado = [{ id: 7, mes: '2026-12', quien: '', concepto: 'envases', valor: 500000, tipo: 'compra' }];
  const almacen = { leer: async () => guardado, escribir: async (l) => { guardado = l; } };
  assert.match(await inv.atender('borra la inversión 7', { hoy: HOY, chat: 3, almacen }), /Borré/);
  assert.strictEqual(guardado.length, 0);
});

test('todos los aportes: los de base más los anotados por chat', async () => {
  const almacen = { leer: async () => [{ id: 1, mes: '2026-12', quien: '', concepto: 'envases', valor: 500000, tipo: 'compra' }] };
  const l = await inv.listar({ almacen });
  assert.strictEqual(l.length, require('../cuenta-mes').APORTES.length + 1);
});

test('resumen de la inversión: total, compras, gastos y por mes', () => {
  const t = inv.textoInversion({
    aportes: [
      { mes: '2026-11', quien: '', concepto: 'luz', valor: 100000, tipo: 'gasto' },
      { mes: '2026-12', quien: 'CALEÑO', concepto: 'esencias', valor: 2000000, tipo: 'compra', id: 4 },
    ],
    sueldosPagados: 5000000,
  });
  assert.match(t, /\$7\.100\.000/);
  assert.match(t, /Mercancía.*\$2\.000\.000/);
  assert.match(t, /Sueldo de Michell.*\$5\.000\.000/);
  assert.match(t, /noviembre 2026/);
  assert.match(t, /#4/);
});

test('«metí la compra…» es registrar en VectorPOS, no plata del dueño', () => {
  assert.strictEqual(inv.interpretarAporte('metí la compra de esencias por 300 mil', HOY), null);
  assert.ok(inv.interpretarAporte('metí de mi bolsillo 300 mil para esencias', HOY));
});
