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
