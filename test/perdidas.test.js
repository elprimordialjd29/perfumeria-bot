const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../perdidas');

const filaDetalle = ['100000131', 'ENVASE SINGLER COLOR 30ML', '20', 'Faltante', '28.103,50', 'Admin', 'PRINCIPAL', ''];
const filaAnulacion = ['2026-12-12', '12:03:50', '12:03:50', 'MOSTRADOR 2', 'RECARGA 30ML', '3', '13.800', '2181', 'MOISES DE ALBA', 'Admin', 'Factura Anulada', 'Mal facturado', 'PRINCIPAL', ''];

const linea = (fecha, codigo, cantidad = 6, costo = 1000, nombre = `PROD ${codigo}`, concepto = 'Faltante') =>
  ({ fecha, codigo, nombre, cantidad, concepto, costo, usuario: 'Admin' });
const estado = ({ lineas = [], anulaciones = [], registros = [], leidoOk = true } = {}) => P.armarEstado({ lineas, anulaciones, registros, leidoOk });

test('numeroCO entiende el formato colombiano', () => {
  assert.equal(P.numeroCO('253.151,49'), 253151.49);
  assert.equal(P.numeroCO('99.086'), 99086);
  assert.equal(P.numeroCO('0'), 0);
  assert.equal(P.numeroCO(''), 0);
  assert.equal(P.numeroCO('1.000'), 1000);
  assert.equal(P.numeroCO('12,5'), 12.5);
});

test('parsearDetalle convierte una fila del detalle de faltantes', () => {
  assert.deepEqual(P.parsearDetalle('2026-12-02', [filaDetalle]), [
    { fecha: '2026-12-02', codigo: '100000131', nombre: 'ENVASE SINGLER COLOR 30ML', cantidad: 20, concepto: 'Faltante', costo: 28103.5, usuario: 'Admin' },
  ]);
});

test('parsearAnulaciones convierte una fila de anulaciones', () => {
  assert.deepEqual(P.parsearAnulaciones([filaAnulacion]), [
    { fecha: '2026-12-12', hora: '12:03:50', producto: 'RECARGA 30ML', cantidad: 3, valor: 13800, factura: '2181', registro: 'MOISES DE ALBA', anulo: 'Admin', tipo: 'Factura Anulada', motivo: 'Mal facturado' },
  ]);
});

test('parsearRegistros convierte la lista de registros de saldo', () => {
  assert.deepEqual(P.parsearRegistros([['2026-12-22', '6', 'PRINCIPAL', '', '', '']]), [{ fecha: '2026-12-22', items: 6 }]);
});

test('primera vez: nada se anuncia como nuevo', () => {
  const c = P.compararEstado(null, estado({ lineas: [linea('2026-12-02', 'A')], registros: [{ fecha: '2026-12-03', items: 8 }] }));
  assert.equal(c.primeraVez, true);
  for (const k of ['faltantesNuevos', 'sobrantesNuevos', 'lineasCambiadas', 'anulacionesNuevas', 'registrosBorrados', 'registrosCambiados']) assert.equal(c[k].length, 0, k);
});

test('un faltante de otra fecha sale como nuevo', () => {
  const previo = estado({ lineas: [linea('2026-12-02', 'A')], registros: [{ fecha: '2026-12-03', items: 8 }] });
  const actual = estado({ lineas: [linea('2026-12-02', 'A'), linea('2026-12-21', 'B')], registros: [{ fecha: '2026-12-03', items: 8 }] });
  const c = P.compararEstado(previo, actual);
  assert.equal(c.primeraVez, false);
  assert.equal(c.faltantesNuevos.length, 1);
  assert.equal(c.faltantesNuevos[0].codigo, 'B');
});

test('si cambia la cantidad de una línea existente es «cambió», no nuevo', () => {
  const previo = estado({ lineas: [linea('2026-12-21', 'X', 6)], registros: [{ fecha: '2026-12-22', items: 6 }] });
  const actual = estado({ lineas: [linea('2026-12-21', 'X', 9)], registros: [{ fecha: '2026-12-22', items: 6 }] });
  const c = P.compararEstado(previo, actual);
  assert.equal(c.lineasCambiadas.length, 1);
  assert.equal(c.faltantesNuevos.length, 0);
});

test('un registro de saldo que desaparece se anuncia como borrado', () => {
  const previo = estado({ registros: [{ fecha: '2026-12-07', items: 6 }, { fecha: '2026-12-22', items: 6 }] });
  const actual = estado({ registros: [{ fecha: '2026-12-22', items: 6 }] });
  const c = P.compararEstado(previo, actual);
  assert.deepEqual(c.registrosBorrados.map(r => r.fecha), ['2026-12-07']);
});

test('una lectura fallida o vacía no anuncia borrados ni cambios', () => {
  const previo = estado({ lineas: [linea('2026-12-21', 'X', 6)], registros: [{ fecha: '2026-12-07', items: 6 }] });
  for (const actual of [estado({ leidoOk: false }), estado({ lineas: [linea('2026-12-21', 'X', 9)], registros: [] })]) {
    const c = P.compararEstado(previo, actual);
    assert.equal(c.registrosBorrados.length, 0);
    assert.equal(c.lineasCambiadas.length, 0);
  }
});

test('resumenMes solo suma el mes pedido', () => {
  const e = estado({ lineas: [linea('2026-11-30', 'A', 1, 5000), linea('2026-12-02', 'B', 2, 1000), linea('2026-12-02', 'C', 1, 3000), linea('2026-12-06', 'D', 1, 200, 'D', 'Sobrante')] });
  const r = P.resumenMes(e, '2026-12');
  assert.equal(r.faltante, 4000);
  assert.equal(r.sobrante, 200);
  assert.equal(r.conteos, 2);
  assert.equal(r.peores[0].nombre, 'PROD C');
});

test('mensajeCambios con un faltante nuevo', () => {
  const previo = estado({ registros: [{ fecha: '2026-12-03', items: 8 }] });
  const actual = estado({ lineas: P.parsearDetalle('2026-12-02', [filaDetalle]), registros: [{ fecha: '2026-12-03', items: 8 }] });
  const c = P.compararEstado(previo, actual);
  const m = P.mensajeCambios(c, P.resumenMes(actual, '2026-12'));
  assert.match(m.texto, /ENVASE SINGLER COLOR 30ML/);
  assert.match(m.texto, /20/);
  assert.match(m.texto, /\$28\.104/);
  assert.match(m.texto, /mes/i);
  assert.doesNotMatch(m.voz, /[*_]/);
});

test('mensajeCambios sin novedades devuelve null', () => {
  const e = estado({ registros: [{ fecha: '2026-12-03', items: 8 }] });
  assert.equal(P.mensajeCambios(P.compararEstado(e, e), P.resumenMes(e, '2026-12')), null);
});

test('mensajeCambios la primera vez manda un resumen', () => {
  const actual = estado({ lineas: [linea('2026-12-02', 'A', 1, 489760)] });
  const m = P.mensajeCambios(P.compararEstado(null, actual), P.resumenMes(actual, '2026-12'));
  assert.match(m.texto, /^📋/);
  assert.match(m.texto, /\$489\.760/);
});

// ── revisar (Task 3) ──
function falsos({ guardado = null, leido }) {
  const llamadas = { notificar: [], guardar: [] };
  return {
    llamadas,
    deps: {
      cargar: async () => guardado,
      guardar: async e => { llamadas.guardar.push(e); guardado = e; },
      notificar: async t => { llamadas.notificar.push(t); },
      leer: async () => leido,
      hoy: '2026-12-23',
    },
  };
}

test('revisar: la primera vez manda un solo resumen y guarda', async () => {
  const leido = estado({ lineas: [linea('2026-12-02', 'A', 1, 489760)], registros: [{ fecha: '2026-12-03', items: 8 }] });
  const { llamadas, deps } = falsos({ leido });
  await P.revisar(deps);
  assert.equal(llamadas.notificar.length, 1);
  assert.match(llamadas.notificar[0], /^📋/);
  assert.equal(llamadas.guardar.length, 1);
});

test('revisar: sin novedades no avisa', async () => {
  const leido = estado({ lineas: [linea('2026-12-02', 'A')], registros: [{ fecha: '2026-12-03', items: 8 }] });
  const { llamadas, deps } = falsos({ guardado: leido, leido });
  await P.revisar(deps);
  assert.equal(llamadas.notificar.length, 0);
});

test('revisar: si la lectura falla no guarda y avisa', async () => {
  const previo = estado({ lineas: [linea('2026-12-02', 'A')], registros: [{ fecha: '2026-12-03', items: 8 }] });
  const { llamadas, deps } = falsos({ guardado: previo, leido: estado({ leidoOk: false }) });
  await P.revisar(deps);
  assert.equal(llamadas.guardar.length, 0);
  assert.equal(llamadas.notificar.length, 1);
  assert.match(llamadas.notificar[0], /No pude revisar los faltantes de VectorPOS hoy/);
});

// ── Correcciones de la revisión final ──
test('cambio de mes: los registros que salen del rango no se anuncian como borrados', () => {
  const previo = P.armarEstado({ desde: '2026-11-01', leidoOk: true, lineas: [linea('2026-11-05', 'A')], registros: [{ fecha: '2026-11-05', items: 3 }, { fecha: '2026-12-03', items: 8 }] });
  const actual = P.armarEstado({ desde: '2026-12-01', leidoOk: true, lineas: [], registros: [{ fecha: '2026-12-03', items: 8 }] });
  const c = P.compararEstado(previo, actual);
  assert.equal(c.registrosBorrados.length, 0);
  assert.equal(c.lineasDesaparecidas.length, 0);
});

test('una línea de faltante que desaparece (conteo «cuadrado») se anuncia', () => {
  const regs = [{ fecha: '2026-12-22', items: 6 }];
  const previo = P.armarEstado({ desde: '2026-11-01', leidoOk: true, lineas: [linea('2026-12-21', 'X', 9, 5000, 'JADORE FEM'), linea('2026-12-21', 'Y')], registros: regs });
  const actual = P.armarEstado({ desde: '2026-11-01', leidoOk: true, lineas: [linea('2026-12-21', 'Y')], registros: regs });
  const c = P.compararEstado(previo, actual);
  assert.equal(c.lineasDesaparecidas.length, 1);
  const m = P.mensajeCambios(c, P.resumenMes(actual, '2026-12'));
  assert.match(m.texto, /JADORE FEM/);
  assert.match(m.texto, /desapareci/i);
});

test('lectura sin faltantes cuando antes había: no se compara ni se guarda', async () => {
  const regs = [{ fecha: '2026-12-03', items: 8 }];
  const previo = P.armarEstado({ desde: '2026-11-01', leidoOk: true, lineas: [linea('2026-12-02', 'A')], registros: regs });
  const vacio = P.armarEstado({ desde: '2026-11-01', leidoOk: true, lineas: [], registros: regs });
  assert.equal(P.compararEstado(previo, vacio).lineasDesaparecidas.length, 0);
  const { llamadas, deps } = falsos({ guardado: previo, leido: vacio });
  deps.hoy = '2026-12-24';
  await P.revisar(deps);
  assert.equal(llamadas.guardar.length, 0);
});

test('lectura sin anulaciones cuando antes había: no se guarda', async () => {
  const regs = [{ fecha: '2026-12-03', items: 8 }];
  const anul = [{ fecha: '2026-12-12', hora: '12:03:50', producto: 'R', cantidad: 1, valor: 100, factura: '1', registro: 'a', anulo: 'b', tipo: '', motivo: '' }];
  const previo = P.armarEstado({ desde: '2026-11-01', leidoOk: true, lineas: [linea('2026-12-02', 'A')], anulaciones: anul, registros: regs });
  const sinAnul = P.armarEstado({ desde: '2026-11-01', leidoOk: true, lineas: [linea('2026-12-02', 'A')], anulaciones: [], registros: regs });
  const { llamadas, deps } = falsos({ guardado: previo, leido: sinAnul });
  deps.hoy = '2026-12-25';
  await P.revisar(deps);
  assert.equal(llamadas.guardar.length, 0);
});

test('si el aviso no sale, no se guarda (se reintenta la próxima noche)', async () => {
  const leido = estado({ lineas: [linea('2026-12-02', 'A')], registros: [{ fecha: '2026-12-03', items: 8 }] });
  const { llamadas, deps } = falsos({ leido });
  deps.notificar = async () => { throw new Error('Telegram caído'); };
  await assert.rejects(P.revisar(deps));
  assert.equal(llamadas.guardar.length, 0);
});

test('si VectorPOS no deja entrar, avisa «No pude revisar» y no guarda', async () => {
  const { llamadas, deps } = falsos({ leido: null });
  deps.leer = async () => { throw new Error('login falló'); };
  deps.hoy = '2026-12-26';
  await P.revisar(deps);
  assert.equal(llamadas.guardar.length, 0);
  assert.match(llamadas.notificar[0] || '', /No pude revisar los faltantes de VectorPOS hoy/);
});

test('esPreguntaPerdidas: pérdidas sí; el informe de faltantes y «robot» no', () => {
  for (const t of ['cuánto se ha perdido este mes', '¿me están robando?', 'pérdidas de inventario', 'anulaciones del mes', 'faltantes de los conteos', 'sobrantes']) assert.equal(P.esPreguntaPerdidas(t), true, t);
  for (const t of ['faltantes', 'faltante de mercancía', 'robot', 'pérdidas potenciales', 'balance crítico', 'vendí un perfume']) assert.equal(P.esPreguntaPerdidas(t), false, t);
});
