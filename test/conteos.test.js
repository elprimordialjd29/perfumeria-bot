const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../conteos');

test('leerCantidad: coma o punto decimal, punto de miles y vacío', () => {
  assert.equal(C.leerCantidad('12,5'), 12.5);
  assert.equal(C.leerCantidad('12.5'), 12.5);
  assert.equal(C.leerCantidad('1.000'), 1000);
  assert.equal(C.leerCantidad(' 7 '), 7);
  assert.equal(C.leerCantidad(''), null);
  assert.equal(C.leerCantidad('abc'), null);
  assert.equal(C.leerCantidad('-3'), null);
});

test('tolerancia: esencias 3 g o 1 %; unidades 0', () => {
  assert.equal(C.tolerancia('Gramos', 100), 3);
  assert.equal(C.tolerancia('gr', 500), 5);
  assert.equal(C.tolerancia('Unidad', 50), 0);
  assert.equal(C.tolerancia('u', 50), 0);
});

test('evaluarLinea: dentro de la tolerancia, faltante, sobrante y venta durante el conteo', () => {
  const g = { medida: 'Gramos', costoUnidad: 100 };
  assert.equal(C.evaluarLinea({ ...g, esperadoInicio: 300, esperadoFin: 300, contado: 298 }).estado, 'ok');
  const f = C.evaluarLinea({ ...g, esperadoInicio: 300, esperadoFin: 300, contado: 280 });
  assert.deepEqual(f, { estado: 'faltante', diferencia: -20, valor: -2000 });
  const u = { medida: 'Unidad', costoUnidad: 5000 };
  assert.equal(C.evaluarLinea({ ...u, esperadoInicio: 10, esperadoFin: 10, contado: 9 }).estado, 'faltante');
  assert.equal(C.evaluarLinea({ ...u, esperadoInicio: 10, esperadoFin: 10, contado: 11 }).estado, 'sobrante');
  assert.equal(C.evaluarLinea({ ...u, esperadoInicio: 10, esperadoFin: 9, contado: 9 }).estado, 'ok');
  assert.equal(C.evaluarLinea({ ...u, esperadoInicio: 10, esperadoFin: 9, contado: 10 }).estado, 'ok');
  assert.equal(C.evaluarLinea({ ...u, esperadoInicio: 10, esperadoFin: 9, contado: 7 }).estado, 'revisar');
  assert.equal(C.evaluarLinea({ ...u, esperadoInicio: 10, esperadoFin: 10, contado: null }).estado, 'sin contar');
});

function inventario() {
  const items = [];
  for (let i = 1; i <= 8; i++) items.push({ nombre: `ORIGINAL ${i}`, categoria: 'ORIGINALES', saldo: 2, medida: 'Unidad', costoUnidad: 100000 * i });
  for (let i = 1; i <= 20; i++) items.push({ nombre: `ESENCIA ${i}`, categoria: 'ESENCIAS F', saldo: 300, medida: 'Gramos', costoUnidad: 300 });
  for (let i = 1; i <= 10; i++) items.push({ nombre: `ENVASE ${i}`, categoria: 'ENVASE', saldo: 40, medida: 'Unidad', costoUnidad: 1500 });
  items.push({ nombre: 'ALCOHOL', categoria: 'INSUMOS VARIOS', saldo: 9000, medida: 'Unidad', costoUnidad: 30 });
  items.push({ nombre: 'ORIGINAL AGOTADO', categoria: 'ORIGINALES', saldo: 0, medida: 'Unidad', costoUnidad: 900000 });
  return items;
}
const azarFijo = (semilla = 1) => { let s = semilla; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; };

test('elegirSorpresa: 3 originales, 5 a 10 productos, nunca insumos ni agotados', () => {
  for (let semilla = 1; semilla < 30; semilla++) {
    const e = C.elegirSorpresa(inventario(), [], azarFijo(semilla));
    assert.equal(e.filter(p => p.categoria === 'ORIGINALES').length, 3);
    assert.ok(e.length >= 5 && e.length <= 10, `largo ${e.length}`);
    assert.ok(!e.some(p => p.categoria === 'INSUMOS VARIOS'));
    assert.ok(!e.some(p => p.saldo <= 0));
    assert.equal(new Set(e.map(p => p.nombre)).size, e.length);
  }
});

test('elegirSorpresa: no repite originales de las 2 sorpresas anteriores', () => {
  const historial = [{ productos: ['ORIGINAL 8', 'ORIGINAL 7', 'ORIGINAL 6'] }, { productos: ['ORIGINAL 5', 'ORIGINAL 4', 'ESENCIA 1'] }];
  for (let semilla = 1; semilla < 20; semilla++) {
    const orig = C.elegirSorpresa(inventario(), historial, azarFijo(semilla)).filter(p => p.categoria === 'ORIGINALES').map(p => p.nombre);
    assert.deepEqual(orig.sort(), ['ORIGINAL 1', 'ORIGINAL 2', 'ORIGINAL 3']);
  }
});

test('paraContar: el conteo mensual deja fuera insumos (alcohol)', () => {
  const l = C.paraContar(inventario());
  assert.ok(!l.some(p => p.categoria === 'INSUMOS VARIOS'));
  assert.ok(l.some(p => p.nombre === 'ORIGINAL AGOTADO'));
});

test('resumenConteo y mensajeConteo: faltante en pesos, quién contó y quién trabajó', () => {
  const lineas = [
    { producto: 'JADORE FEM', medida: 'Gramos', contado: 280, contado_por: 'Moises', esperado_fin: 300, estado: 'faltante', diferencia: -20, valor: -2000 },
    { producto: 'TAPA PLANA 100ML', medida: 'Unidad', contado: 30, contado_por: 'Moises', esperado_fin: 30, estado: 'ok', diferencia: 0, valor: 0 },
    { producto: 'ENVASE X', medida: 'Unidad', contado: 12, contado_por: 'Ana', esperado_fin: 10, estado: 'sobrante', diferencia: 2, valor: 3000 },
    { producto: 'ORIGINAL 1', medida: 'Unidad', contado: 1, contado_por: 'Ana', esperado_fin: 3, estado: 'revisar', diferencia: -2, valor: -200000 },
  ];
  const r = C.resumenConteo(lineas);
  assert.equal(r.faltante, 2000);
  assert.equal(r.sobrante, 3000);
  assert.equal(r.revisar, 1);
  assert.equal(r.malas.length, 3);
  const m = C.mensajeConteo({ tipo: 'sorpresa', contadoPor: ['Moises', 'Ana'], lineas, resumen: r, trabajaron: ['Moises', 'Ana', 'Luis'] });
  assert.match(m.texto, /JADORE FEM/);
  assert.match(m.texto, /\$2\.000/);
  assert.match(m.texto, /Moises/);
  assert.match(m.texto, /Trabajaron/);
  assert.match(m.texto, /Luis/);
  assert.doesNotMatch(m.voz, /[*_]/);
  const bien = C.mensajeConteo({ tipo: 'mensual', contadoPor: ['Ana'], lineas: [lineas[1]], resumen: C.resumenConteo([lineas[1]]), trabajaron: [] });
  assert.match(bien.texto, /cuadr|Todo bien|sin diferencias/i);
});

// ── Task 4: sorpresa semanal y chat ──
const horaBogota = d => Number(new Date(d).toLocaleString('en-US', { timeZone: 'America/Bogota', hour: 'numeric', hour12: false }));
const diaBogota = d => new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });

test('proximaSorpresa: entre el lunes y el domingo de esa semana, de 10:00 a 17:59 en Bogotá', () => {
  const lunes = new Date('2026-12-28T05:05:00Z'); // lunes 00:05 en Bogotá
  const dias = new Set();
  for (let semilla = 1; semilla < 60; semilla++) {
    const p = C.proximaSorpresa(lunes, azarFijo(semilla * 7919 + 12345));
    const h = horaBogota(p);
    assert.ok(h >= 10 && h <= 17, `hora ${h}`);
    const d = diaBogota(p);
    assert.ok(d >= '2026-12-28' && d <= '2027-01-03', d);
    dias.add(d);
  }
  assert.ok(dias.size >= 4, 'reparte los días');
});

test('debeCrearSorpresa: solo si ya llegó la hora, no hay otro abierto y es horario de tienda', () => {
  const proxima = new Date('2026-12-29T16:00:00Z'); // 11:00 Bogotá
  assert.equal(C.debeCrearSorpresa({ ahora: new Date('2026-12-29T15:59:00Z'), proxima, abierto: false }), false);
  assert.equal(C.debeCrearSorpresa({ ahora: new Date('2026-12-29T16:05:00Z'), proxima, abierto: false }), true);
  assert.equal(C.debeCrearSorpresa({ ahora: new Date('2026-12-29T16:05:00Z'), proxima, abierto: true }), false);
  assert.equal(C.debeCrearSorpresa({ ahora: new Date('2026-12-30T02:00:00Z'), proxima, abierto: false }), false); // 9 p. m.
  assert.equal(C.debeCrearSorpresa({ ahora: new Date('2026-12-30T15:10:00Z'), proxima, abierto: false }), true);  // al otro día 10:10
  assert.equal(C.debeCrearSorpresa({ ahora: new Date('2026-12-29T16:05:00Z'), proxima: null, abierto: false }), false);
});

test('pedidoConteo: abrir el conteo o preguntar cómo va', () => {
  for (const t of ['abre el conteo del mes', 'abrir inventario del mes', 'abramos el conteo', 'Chu, abre el inventario']) assert.equal(C.pedidoConteo(t), 'abrir', t);
  for (const t of ['¿cómo va el conteo?', 'como va el inventario', 'estado del conteo', 'quién está contando']) assert.equal(C.pedidoConteo(t), 'estado', t);
  for (const t of ['inventario completo', 'abre la caja', 'cuánto se ha perdido', 'conteo de ventas de hoy']) assert.equal(C.pedidoConteo(t), null, t);
});

test('mensajeConteo: dice cuántos productos quedaron sin contar', () => {
  const lineas = [{ producto: 'A', medida: 'Unidad', contado: null, estado: 'sin contar', valor: 0 }, { producto: 'B', medida: 'Unidad', contado: 3, esperado_fin: 3, estado: 'ok', valor: 0 }];
  const m = C.mensajeConteo({ tipo: 'mensual', contadoPor: ['Ana'], lineas, resumen: C.resumenConteo(lineas), trabajaron: [] });
  assert.match(m.texto, /Sin contar: 1 producto/);
  assert.match(m.voz, /1 sin contar/);
});

test('lineasParaPasar: solo faltantes, sobrantes y lo que cuadró sin moverse; nunca «revisar» ni «sin contar»', () => {
  const lineas = [
    { producto: 'FALTA', contado: 10, esperado_inicio: 20, esperado_fin: 20, estado: 'faltante' },
    { producto: 'SOBRA', contado: 5, esperado_inicio: 3, esperado_fin: 3, estado: 'sobrante' },
    { producto: 'QUIETO', contado: 7, esperado_inicio: 7, esperado_fin: 7, estado: 'ok' },
    { producto: 'VENDIDO', contado: 9, esperado_inicio: 9, esperado_fin: 8, estado: 'ok' }, // se vendió mientras contaban
    { producto: 'DUDA', contado: 4, esperado_inicio: 9, esperado_fin: 8, estado: 'revisar' },
    { producto: 'NADA', contado: null, esperado_inicio: 2, esperado_fin: 2, estado: 'sin contar' },
  ];
  assert.deepEqual(C.lineasParaPasar(lineas).map(l => l.producto), ['FALTA', 'SOBRA', 'QUIETO']);
});

// ── Aprobar y pasar a VectorPOS (saldo-pos.js) ──
function dbFalsa(estado = 'terminado') {
  const llamadas = [];
  const c = { id: 7, estado, terminado: new Date('2026-12-23T20:00:00Z') };
  const lineas = [{ producto: 'JADORE FEM', medida: 'Gramos', contado: 12.5, esperado_inicio: 300, esperado_fin: 300, estado: 'faltante' }];
  return {
    llamadas, c,
    async marcarAprobando(id) { await new Promise(r => setTimeout(r, 5)); if (c.estado !== 'terminado') return false; c.estado = 'aprobando'; llamadas.push('aprobando'); return true; },
    async marcarAprobado(id, reg) { c.estado = 'aprobado'; llamadas.push(`aprobado:${reg}`); },
    async soltarAprobando(id) { if (c.estado === 'aprobando') c.estado = 'terminado'; llamadas.push('soltar'); },
    async detalle(id) { return { conteo: c, lineas }; },
  };
}

test('aprobar: dos aprobaciones a la vez escriben en VectorPOS una sola vez', async () => {
  const { aprobar } = require('../saldo-pos');
  const db = dbFalsa();
  let escrituras = 0;
  const registrar = async () => { escrituras++; await new Promise(r => setTimeout(r, 20)); return { registro: 'R1', lineas: 1 }; };
  const [a, b] = await Promise.all([aprobar({ db, id: 7, registrar }), aprobar({ db, id: 7, registrar })]);
  assert.equal(escrituras, 1);
  assert.equal(db.c.estado, 'aprobado');
  assert.equal([a, b].filter(r => r.ok).length, 1);
  assert.match([a, b].find(r => !r.ok).texto, /ya se est[aá] pasando|ya se pas[oó]/);
});

test('aprobar: lo que se manda a registrar son las líneas aprobadas con la fecha del conteo', async () => {
  const { aprobar } = require('../saldo-pos');
  const db = dbFalsa();
  let recibido;
  await aprobar({ db, id: 7, registrar: async (lineas, estado, P, o) => { recibido = { lineas, o }; return { registro: 'R1', lineas: 1 }; } });
  assert.deepEqual(recibido.lineas.map(l => [l.producto, l.cantidad]), [['JADORE FEM', 12.5]]);
  assert.equal(recibido.o.fecha, '2026-12-23');
});

test('aprobar: si falla antes de «Guardar registro» se puede repetir; si falla después, no', async () => {
  const { aprobar } = require('../saldo-pos');
  const antes = dbFalsa();
  const r1 = await aprobar({ db: antes, id: 7, registrar: async () => { throw new Error('no encontré el producto'); } });
  assert.equal(r1.ok, false);
  assert.equal(antes.c.estado, 'terminado');
  assert.match(r1.texto, /No se guardó nada/);

  const despues = dbFalsa();
  const r2 = await aprobar({ db: despues, id: 7, registrar: async (l, estado) => { estado.clic = true; throw new Error('se cayó la página'); } });
  assert.equal(r2.ok, false);
  assert.equal(despues.c.estado, 'aprobando'); // no se deja repetir: podría duplicarse
  assert.match(r2.texto, /revisa VectorPOS → Registro de saldo antes de repetir/);
});

test('aprobar en simulacro: no marca aprobado y deja repetir', async () => {
  const { aprobar } = require('../saldo-pos');
  const db = dbFalsa();
  const r = await aprobar({ db, id: 7, simulacro: true, registrar: async (l, e, P, o) => ({ simulacro: o.simulacro, lineas: l.length }) });
  assert.equal(r.ok, true);
  assert.equal(db.c.estado, 'terminado');
  assert.match(r.texto, /[Ee]nsayo/);
  assert.ok(!db.llamadas.some(x => x.startsWith('aprobado')));
});

test('esFilaDe y tieneCantidad: la celda del producto puede traer el código delante o en un campo', () => {
  const { esFilaDe, tieneCantidad } = require('../saldo-pos');
  const fila = ['100000001 | 212 VIP BLACK', 'Nuevo', '318', '166.2575', ''];
  assert.equal(esFilaDe(fila, '212 VIP BLACK'), true);
  assert.equal(esFilaDe(['100000001 212 VIP BLACK', '318'], '212 VIP BLACK'), true);
  assert.equal(esFilaDe(fila, '212 VIP'), false); // no confunde un nombre con otro más largo
  assert.equal(tieneCantidad(fila, 318), true);
  assert.equal(tieneCantidad(['x | 12,5'], 12.5), true);
  assert.equal(tieneCantidad(fila, 31), false);
});

test('fechasEnLista: VectorPOS guarda el registro con un día menos; se busca de las dos formas', () => {
  const { fechasEnLista } = require('../saldo-pos');
  const f = fechasEnLista('2027-01-01');
  for (const x of ['2027-01-01', '01/01/2027', '01 Ene', '2026-12-31', '31/12/2026', '31 Dic']) assert.ok(f.includes(x), x);
});

test('aprobar: si al terminar no se pudo leer VectorPOS, no escribe y deja repetir', async () => {
  const { aprobar } = require('../saldo-pos');
  const db = dbFalsa();
  db.c.fin_leido = false;
  let escrituras = 0;
  const r = await aprobar({ db, id: 7, registrar: async () => { escrituras++; return { registro: 'R', lineas: 1 }; } });
  assert.equal(escrituras, 0);
  assert.equal(r.ok, false);
  assert.match(r.texto, /no pude leer VectorPOS/i);
  assert.equal(db.c.estado, 'terminado');
});

test('revisarFila: la fila nueva debe ser del producto elegido y con su cantidad', () => {
  const { revisarFila } = require('../saldo-pos');
  const l = { producto: '9PM ORIGINAL', cantidad: 1 };
  assert.equal(revisarFila(['9PM ORIGINAL | 115200018 | 9PM ORIGINAL | 1', 'Nuevo', '1', '138333', 'Quitar producto'], l), null);
  assert.match(revisarFila(['212 VIP BLACK | 100000001 | 212 VIP BLACK | 1', 'Nuevo', '1', '166.2575', ''], l), /no es de «9PM ORIGINAL»/);
  assert.match(revisarFila(['9PM ORIGINAL | 115200018 | 9PM ORIGINAL | 1', 'Nuevo', '2', '138333', ''], l), /cantidad/);
  // la cantidad debe estar en la columna «Nueva cantidad», no en el costo ni en el código
  assert.match(revisarFila(['9PM ORIGINAL | 115200018 | 9PM ORIGINAL | 1', 'Nuevo', '5', '1', ''], l), /cantidad/);
});

test('leerPrueba: SALDO_PRUEBA necesita nombre y una cantidad clara', () => {
  const { leerPrueba } = require('../saldo-pos');
  assert.deepEqual(leerPrueba('9PM ORIGINAL|1'), { producto: '9PM ORIGINAL', cantidad: 1 });
  assert.deepEqual(leerPrueba('JADORE|12,5'), { producto: 'JADORE', cantidad: 12.5 });
  assert.deepEqual(leerPrueba('ENVASE|1.000'), { producto: 'ENVASE', cantidad: 1000 });
  assert.equal(leerPrueba('9PM ORIGINAL|'), null);
  assert.equal(leerPrueba('9PM ORIGINAL'), null);
  assert.equal(leerPrueba('|3'), null);
  assert.equal(leerPrueba(''), null);
});
