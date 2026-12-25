const test = require('node:test');
const assert = require('node:assert');
const au = require('../auditoria');

const CAB = ['Dia', 'Total Ventas', 'Propinas', 'SubTotal', 'Descuentos', 'Ocupacion', 'Consumo Promedio', 'Tickets', 'Ticket promedio', 'Efectivo', 'NINGUNO', 'Bancolombia', 'Nequi', 'Tarjeta'];
const fila = (fecha, total, { desc = 0, ef = total, ning = 0, banco = 0 } = {}) => [fecha, total.toLocaleString('es-CO'), '0', String(total), String(desc), '1', '0', '3', '0', ef.toLocaleString('es-CO'), String(ning), String(banco), '0', '0'];

test('lee las ventas por día con todos los medios de pago', () => {
  const d = au.filasVentasDia([CAB, fila('2026-12-01', 100000, { desc: 5000, ef: 60000, banco: 40000 }), ['Total', '1']]);
  assert.deepStrictEqual(d, [{ fecha: '2026-12-01', total: 100000, descuentos: 5000, tickets: 3, pagos: { Efectivo: 60000, NINGUNO: 0, Bancolombia: 40000, Nequi: 0, Tarjeta: 0 } }]);
});

const base = (x = {}) => ({ hoy: '2026-12-25', ventasDias: [], cierres: new Set(), gastos: [], anulaciones: [], extras: {}, inventario: [], ...x });
const claves = h => h.map(x => x.clave);

test('venta que no cruza con los medios de pago', () => {
  const v = au.filasVentasDia([CAB, fila('2026-12-01', 100000, { ef: 80000 })]);
  const h = au.auditar(base({ ventasDias: v, cierres: new Set(['2026-12-01']) }));
  assert.deepStrictEqual(claves(h), ['cruce|2026-12-01']);
  assert.strictEqual(h[0].gravedad, 'alta');
  assert.match(h[0].detalle, /\$20\.000/);
  assert.ok(h[0].solucion);
});

test('venta sin medio de pago (NINGUNO)', () => {
  const v = au.filasVentasDia([CAB, fila('2026-12-02', 50000, { ef: 30000, ning: 20000 })]);
  assert.ok(claves(au.auditar(base({ ventasDias: v, cierres: new Set(['2026-12-02']) }))).includes('ninguno|2026-12-02'));
});

test('descuentos fuera de lo normal: grandes o mucho del día', () => {
  const v = au.filasVentasDia([CAB,
    fila('2026-12-03', 400000, { desc: 55000 }),   // grande
    fila('2026-12-04', 60000, { desc: 15000 }),    // 25% del día
    fila('2026-12-05', 300000, { desc: 10000 })]); // normal
  const h = au.auditar(base({ ventasDias: v, cierres: new Set(['2026-12-03', '2026-12-04', '2026-12-05']) }));
  assert.deepStrictEqual(claves(h).sort(), ['descuento|2026-12-03', 'descuento|2026-12-04']);
});

test('día con ventas y sin cierre de caja (hoy no cuenta)', () => {
  const v = au.filasVentasDia([CAB, fila('2026-12-06', 90000), fila('2026-12-25', 50000)]);
  assert.deepStrictEqual(claves(au.auditar(base({ ventasDias: v }))), ['cierre|2026-12-06']);
});

test('gasto anotado dos veces', () => {
  const g = { concepto: 'ARRENDAMIENTO LOCAL', valor: 1000000, detalle: '', proveedor: 'Dueño', documento: '1', medioPago: 'Efectivo', fecha: '2026-12-15' };
  const h = au.auditar(base({ gastos: [g, { ...g }] }));
  assert.strictEqual(h.length, 1);
  assert.match(h[0].clave, /^gastodup\|2026-12-15/);
  assert.match(h[0].solucion, /borra uno/i);
});

test('gasto grande sin proveedor', () => {
  const h = au.auditar(base({ gastos: [{ concepto: 'Muebles y Enseres', valor: 300000, proveedor: '', documento: '9', fecha: '2026-12-10' }] }));
  assert.strictEqual(h[0].gravedad, 'baja');
});

const anul = (x = {}) => ({ fecha: '2026-12-10', hora: '12:00', producto: 'Perfume 50ml', cantidad: 1, valor: 20000, factura: '100', registro: 'Admin', anulo: 'Admin', tipo: 'Factura Anulada', motivo: 'mal facturado', ...x });

test('anulaciones: grandes, hechas por un cajero y muchas en un día', () => {
  const h = au.auditar(base({ anulaciones: [anul({ valor: 80000, factura: '1' }), anul({ anulo: 'MOISES DE ALBA', registro: 'MOISES DE ALBA', factura: '2' }), anul({ factura: '3' })] }));
  assert.ok(claves(h).some(k => k.startsWith('anul|')), 'grande');
  assert.ok(claves(h).some(k => k.startsWith('anulcaj|')), 'cajero');
  const dia = au.auditar(base({ anulaciones: [1, 2, 3, 4, 5].map(i => anul({ factura: String(i), hora: `12:0${i}` })) }));
  assert.ok(claves(dia).includes('anuldia|2026-12-10'));
});

test('mes con anulaciones muy por encima de lo normal', () => {
  const meses = ['2026-08', '2026-09', '2026-10'].flatMap(m => [anul({ fecha: `${m}-05`, valor: 20000, factura: m })]);
  const dic = [1, 2, 3, 4, 5, 6].map(i => anul({ fecha: `2026-11-0${i}`, valor: 25000, factura: 'n' + i }));
  assert.ok(claves(au.auditar(base({ anulaciones: [...meses, ...dic] }))).includes('anulmes|2026-11'));
});

test('cortesías y reversiones nuevas', () => {
  const h = au.auditar(base({ extras: { cortesias: [{ fecha: '2026-12-11', detalle: 'Perfume 30ml · Admin', valor: 25000 }], reversiones: [] } }));
  assert.match(h[0].clave, /^cortesias\|2026-12-11/);
});

test('inventario: saldo negativo y producto con costo cero', () => {
  const h = au.auditar(base({ inventario: [{ nombre: 'Envase 30', saldo: -2, medida: 'und', costoUnidad: 1500 }, { nombre: 'Esencia X', saldo: 300, medida: 'gr', costoUnidad: 0 }, { nombre: 'Ok', saldo: 5, costoUnidad: 100 }] }));
  assert.deepStrictEqual(claves(h).sort(), ['costo0|Esencia X', 'neg|Envase 30']);
});

test('ordena de lo más grave a lo menos', () => {
  const v = au.filasVentasDia([CAB, fila('2026-12-01', 100000, { ef: 80000 }), fila('2026-12-06', 90000)]);
  const h = au.auditar(base({ ventasDias: v, cierres: new Set(['2026-12-01']), inventario: [{ nombre: 'E', saldo: 3, costoUnidad: 0 }] }));
  assert.deepStrictEqual(h.map(x => x.gravedad), ['alta', 'media', 'baja']);
});

test('solo lo nuevo: compara con las claves ya avisadas', () => {
  const h = [{ clave: 'a' }, { clave: 'b' }];
  assert.deepStrictEqual(au.nuevos(h, ['a']).map(x => x.clave), ['b']);
});

test('texto: cada hallazgo con su solución, y limita la lista', () => {
  const muchos = Array.from({ length: 30 }, (_, i) => ({ clave: 'k' + i, gravedad: 'media', titulo: `Cosa ${i}`, detalle: 'd', solucion: 'Haz esto' }));
  const t = au.textoAuditoria(muchos, { titulo: 'AUDITORÍA' });
  assert.match(t, /AUDITORÍA/);
  assert.match(t, /👉 Haz esto/);
  assert.match(t, /y 15 más/);
  assert.match(au.textoAuditoria([], { titulo: 'X' }), /Todo cuadra/);
});

test('preguntas que piden la auditoría', () => {
  for (const t of ['audita todo', 'auditoría', 'qué no cuadra', 'hay anomalías?', 'cosas raras en las ventas', 'revisa todo el sistema']) assert.ok(au.esPreguntaAuditoria(t), t);
  assert.ok(!au.esPreguntaAuditoria('cuánto vendimos hoy'));
});

test('tabla genérica (cortesías, reversiones): fecha, detalle y valor por nombre de columna', () => {
  const l = au.filasGenericas([['Fecha', 'Hora', 'Producto', 'Cantidad', 'Valor', 'Usuario', 'Motivo'], ['2026-12-11', '12:00', 'Perfume 30ml', '1', '25.000', 'Admin', 'cliente fiel'], ['Total', '', '', '', '25.000']]);
  assert.deepStrictEqual(l, [{ fecha: '2026-12-11', detalle: 'Perfume 30ml · Admin · cliente fiel', valor: 25000 }]);
  assert.deepStrictEqual(au.filasGenericas([]), []);
});

test('auditoría completa muestra todo', () => {
  const muchos = Array.from({ length: 30 }, (_, i) => ({ clave: 'k' + i, gravedad: 'media', titulo: `Cosa ${i}`, detalle: 'd', solucion: 'x' }));
  assert.doesNotMatch(au.textoAuditoria(muchos, { max: Infinity }), /más/);
});

test('revisión nocturna: la primera vez todo, después solo lo nuevo', async () => {
  const { revisar } = require('../auditoria-pos');
  const g = { concepto: 'NOMINA', valor: 500000, proveedor: 'x', fecha: '2026-12-15' };
  let guardado = null; const enviados = [];
  const deps = (gastos) => ({ leer: async () => base({ gastos, fallas: [] }), cargar: async () => guardado, guardar: async v => { guardado = v; }, notificar: async t => { enviados.push(t); } });
  await revisar(deps([g, { ...g }]));
  assert.match(enviados[0], /PRIMERA AUDITORÍA/);
  await revisar(deps([g, { ...g }]));
  assert.strictEqual(enviados.length, 1, 'no repite');
  const otro = { concepto: 'ARRIENDO', valor: 1000000, proveedor: 'x', fecha: '2026-12-16' };
  await revisar(deps([g, { ...g }, otro, { ...otro }]));
  assert.strictEqual(enviados.length, 2);
  assert.match(enviados[1], /LO NUEVO/);
  assert.match(enviados[1], /ARRIENDO/);
  assert.doesNotMatch(enviados[1], /NOMINA/);
});

test('si el aviso no sale, no lo marca como avisado', async () => {
  const { revisar } = require('../auditoria-pos');
  const g = { concepto: 'NOMINA', valor: 500000, proveedor: 'x', fecha: '2026-12-15' };
  let guardado = null;
  await assert.rejects(revisar({ leer: async () => base({ gastos: [g, { ...g }], fallas: [] }), cargar: async () => guardado, guardar: async v => { guardado = v; }, notificar: async () => { throw new Error('sin red'); } }));
  assert.strictEqual(guardado, null);
});

test('una venta anulada con varios productos cuenta como una sola', () => {
  const lineas = ['A', 'B', 'C', 'D', 'E', 'F'].map(p => anul({ producto: p, factura: '50', anulo: 'MOISES DE ALBA', valor: 5000 }));
  const h = au.auditar(base({ anulaciones: lineas }));
  assert.deepStrictEqual(claves(h), ['anulcaj|2026-12-10|50|MOISES DE ALBA']);
  assert.match(h[0].detalle, /\$30\.000/);
  assert.match(h[0].detalle, /6 productos/);
});

test('anulación grande se mide por venta (suma de sus productos)', () => {
  const h = au.auditar(base({ anulaciones: [anul({ producto: 'A', factura: '9', valor: 30000 }), anul({ producto: 'B', factura: '9', valor: 30000 })] }));
  assert.ok(claves(h).includes('anul|2026-12-10|9|Admin'));
});

test('muchas anulaciones: comparado con lo normal de la tienda, no con un número fijo', () => {
  const normal = ['2026-12-01', '2026-12-02', '2026-12-03'].flatMap(f => [1, 2, 3].map(i => anul({ fecha: f, factura: f + i })));
  const pico = [1, 2, 3, 4, 5, 6].map(i => anul({ fecha: '2026-12-09', factura: 'p' + i }));
  const dosFacturasMuchasLineas = [1, 2, 3, 4, 5, 6].map(i => anul({ fecha: '2026-12-08', factura: i % 2 ? 'x' : 'y', producto: 'L' + i }));
  const h = au.auditar(base({ anulaciones: [...normal, ...pico, ...dosFacturasMuchasLineas] }));
  assert.deepStrictEqual(claves(h).filter(k => k.startsWith('anuldia')), []);
  const fuerte = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(i => anul({ fecha: '2026-12-11', factura: 'f' + i }));
  const h2 = au.auditar(base({ anulaciones: [...normal, ...fuerte] }));
  assert.deepStrictEqual(claves(h2).filter(k => k.startsWith('anuldia')), ['anuldia|2026-12-11']);
  assert.match(h2.find(x => x.clave === 'anuldia|2026-12-11').detalle, /lo normal es 3/);
});

test('reversiones: solo las grandes que no salen ya como anulación', () => {
  const extras = { reversiones: [{ fecha: '2026-12-10', detalle: 'TAPA · 508 · ya facturado', valor: 25000 }, { fecha: '2026-12-10', detalle: 'KHAMRAH · 725 · mal facturado', valor: 220000 }, { fecha: '2026-12-12', detalle: 'SAUVAGE · 801 · cliente devolvió', valor: 90000 }] };
  const h = au.auditar(base({ extras, anulaciones: [anul({ factura: '725', valor: 220000 })] }));
  assert.deepStrictEqual(claves(h).filter(k => k.startsWith('reversiones')), ['reversiones|2026-12-12|sauvage · 801 · cliente devolvio|90000']);
});

test('cuando hay muchos, el texto dice cuántos hay de cada tipo', () => {
  const muchos = Array.from({ length: 20 }, (_, i) => ({ clave: (i % 2 ? 'anulcaj|' : 'gastodup|') + i, gravedad: 'media', titulo: 't', detalle: 'd', solucion: 's' }));
  assert.match(au.textoAuditoria(muchos), /anulaciones de cajero: 10/);
  assert.match(au.textoAuditoria(muchos), /gastos repetidos: 10/);
});

test('«no cruza» del inventario es el cuadre, no la auditoría', () => {
  for (const t of ['qué no cruza en el inventario', 'las esencias no cruzan', 'no cuadra el inventario de envases']) assert.ok(!au.esPreguntaAuditoria(t), t);
  assert.ok(au.esPreguntaAuditoria('qué no cruza'));
});
