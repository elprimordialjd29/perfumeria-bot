// Corre contra un PostgreSQL de prueba: DATABASE_URL=postgres://postgres:chu@localhost/chu_test
const test = require('node:test');
const assert = require('node:assert/strict');

const URL = process.env.CONTEOS_TEST_DB;
const saltar = !URL && 'sin CONTEOS_TEST_DB (PostgreSQL de prueba)';
if (URL) process.env.DATABASE_URL = URL;
const D = URL ? require('../conteos-db') : null;

const items = [
  { nombre: 'JADORE FEM', categoria: 'ESENCIAS F', saldo: 300, medida: 'Gramos', costoUnidad: 100 },
  { nombre: 'TAPA PLANA 100ML', categoria: 'ENVASE', saldo: 30, medida: 'Unidad', costoUnidad: 3667 },
];

test('crear, contar y leer: el trabajador nunca recibe lo esperado', { skip: saltar }, async () => {
  await D.borrarTodo();
  const id = await D.crearConteo({ tipo: 'mensual', vence: null, abiertoPor: 'admin', items });
  const abierto = await D.conteoAbierto();
  assert.equal(abierto.id, id);
  await D.guardarLinea(id, 'JADORE FEM', 12.5, 'Moises');
  const lineas = await D.lineasParaContar(id);
  assert.equal(lineas.length, 2);
  const texto = JSON.stringify(lineas);
  assert.doesNotMatch(texto, /esperado|diferencia|valor|costo/);
  assert.equal(lineas.find(l => l.producto === 'JADORE FEM').contado, 12.5);
});

test('dos personas cuentan lo mismo: queda la última con su nombre', { skip: saltar }, async () => {
  await D.borrarTodo();
  const id = await D.crearConteo({ tipo: 'sorpresa', vence: new Date(Date.now() + 86400000).toISOString(), abiertoPor: 'Chu', items });
  await D.guardarLinea(id, 'TAPA PLANA 100ML', 29, 'Moises');
  await D.guardarLinea(id, 'TAPA PLANA 100ML', 30, 'Ana');
  const det = await D.detalle(id);
  const l = det.lineas.find(x => x.producto === 'TAPA PLANA 100ML');
  assert.equal(l.contado, 30);
  assert.equal(l.contado_por, 'Ana');
});

test('guardar una línea de un producto que no está en el conteo, o de un conteo cerrado, falla', { skip: saltar }, async () => {
  await D.borrarTodo();
  const id = await D.crearConteo({ tipo: 'mensual', vence: null, abiertoPor: 'admin', items });
  await assert.rejects(D.guardarLinea(id, 'NO EXISTE', 1, 'Ana'));
  await D.terminar(id, 'Ana', new Map());
  await assert.rejects(D.guardarLinea(id, 'JADORE FEM', 1, 'Ana'));
});

test('terminar evalúa con lo esperado al inicio y al final', { skip: saltar }, async () => {
  await D.borrarTodo();
  const id = await D.crearConteo({ tipo: 'mensual', vence: null, abiertoPor: 'admin', items });
  await D.guardarLinea(id, 'JADORE FEM', 280, 'Moises');
  await D.guardarLinea(id, 'TAPA PLANA 100ML', 29, 'Ana');
  const ev = await D.terminar(id, 'Ana', new Map([['TAPA PLANA 100ML', 29]]));
  assert.equal(ev.find(l => l.producto === 'JADORE FEM').estado, 'faltante');
  assert.equal(ev.find(l => l.producto === 'JADORE FEM').valor, -2000);
  assert.equal(ev.find(l => l.producto === 'TAPA PLANA 100ML').estado, 'ok');
  const det = await D.detalle(id);
  assert.equal(det.conteo.estado, 'terminado');
  assert.equal(det.conteo.terminado_por, 'Ana');
  assert.equal(await D.conteoAbierto(), null);
});

test('aprobar dos veces: solo una pasa', { skip: saltar }, async () => {
  await D.borrarTodo();
  const id = await D.crearConteo({ tipo: 'mensual', vence: null, abiertoPor: 'admin', items });
  await D.terminar(id, 'Ana', new Map());
  const [a, b] = await Promise.all([D.marcarAprobando(id), D.marcarAprobando(id)]);
  assert.deepEqual([a, b].sort(), [false, true]);
  await D.marcarAprobado(id, '2026-12-23');
  assert.equal((await D.detalle(id)).conteo.estado, 'aprobado');
});

test('vencer: los abiertos con plazo pasado se marcan vencidos y se devuelven', { skip: saltar }, async () => {
  await D.borrarTodo();
  const id = await D.crearConteo({ tipo: 'sorpresa', vence: new Date(Date.now() - 1000).toISOString(), abiertoPor: 'Chu', items });
  assert.equal(await D.conteoAbierto(), null);
  const v = await D.vencer();
  assert.deepEqual(v.map(c => c.id), [id]);
  assert.deepEqual(await D.vencer(), []);
  const lista = await D.listar({ limite: 5 });
  assert.equal(lista[0].estado, 'vencido');
});

test('cancelar solo cierra lo abierto; anteriorTerminado da la fecha del conteo previo', { skip: saltar }, async () => {
  await D.borrarTodo();
  const a = await D.crearConteo({ tipo: 'mensual', vence: null, abiertoPor: 'admin', items });
  await D.terminar(a, 'Ana', new Map());
  const b = await D.crearConteo({ tipo: 'sorpresa', vence: null, abiertoPor: 'Chu', items });
  assert.equal(await D.cancelar(a), false);
  assert.ok((await D.anteriorTerminado(b)).startsWith(new Date().toISOString().slice(0, 4)));
  assert.equal(await D.anteriorTerminado(a), null);
  assert.equal(await D.cancelar(b), true);
  assert.equal(await D.conteoAbierto(), null);
});

test.after(async () => { if (D) await D.cerrar(); });

test('terminar recuerda si se pudo leer VectorPOS al final (fin_leido)', { skip: saltar }, async () => {
  await D.borrarTodo();
  const a = await D.crearConteo({ tipo: 'mensual', vence: null, abiertoPor: 'admin', items });
  await D.terminar(a, 'Ana', new Map()); // no se pudo leer
  assert.equal((await D.detalle(a)).conteo.fin_leido, false);
  const b = await D.crearConteo({ tipo: 'mensual', vence: null, abiertoPor: 'admin', items });
  await D.terminar(b, 'Ana', new Map([['JADORE FEM', 300], ['TAPA PLANA 100ML', 30]]));
  assert.equal((await D.detalle(b)).conteo.fin_leido, true);
});
