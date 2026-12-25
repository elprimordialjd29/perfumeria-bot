const test = require('node:test');
const assert = require('node:assert');
const { crearLector } = require('../lector');

const reloj = () => { let t = 1_000_000; return { ahora: () => t, pasar: (ms) => { t += ms; } }; };
const MIN = 60 * 1000;

test('dos pedidos al mismo tiempo leen VectorPOS una sola vez', async () => {
  let lecturas = 0;
  const l = crearLector(async () => { lecturas++; await new Promise(r => setTimeout(r, 20)); return 'datos'; }, { fresco: 20 * MIN, viejo: 26 * 60 * MIN });
  const [a, b] = await Promise.all([l.obtener(), l.obtener()]);
  assert.strictEqual(a, 'datos');
  assert.strictEqual(b, 'datos');
  assert.strictEqual(lecturas, 1);
});

test('dentro del tiempo fresco devuelve lo guardado sin leer', async () => {
  const r = reloj();
  let lecturas = 0;
  const l = crearLector(async () => ++lecturas, { fresco: 20 * MIN, viejo: 26 * 60 * MIN, ahora: r.ahora });
  await l.obtener();
  r.pasar(10 * MIN);
  assert.strictEqual(await l.obtener(), 1);
  assert.strictEqual(lecturas, 1);
  assert.strictEqual(l.edadSeg(), 600);
});

test('rápido: con copia vieja la entrega al instante y actualiza por detrás', async () => {
  const r = reloj();
  let lecturas = 0, soltar;
  const l = crearLector(async () => { lecturas++; if (lecturas > 1) await new Promise(res => { soltar = res; }); return lecturas; },
    { fresco: 20 * MIN, viejo: 26 * 60 * MIN, ahora: r.ahora });
  await l.obtener();
  r.pasar(2 * 60 * MIN);
  assert.strictEqual(await l.obtener({ rapido: true }), 1, 'entrega la copia de hace 2 horas');
  assert.strictEqual(lecturas, 2, 'y ya empezó a leer de nuevo');
  assert.strictEqual(l.actualizando(), true);
  soltar();
  await new Promise(res => setImmediate(res));
  assert.strictEqual(await l.obtener({ rapido: true }), 2);
  assert.strictEqual(l.actualizando(), false);
});

test('sin rápido, una copia vieja obliga a leer de nuevo', async () => {
  const r = reloj();
  let lecturas = 0;
  const l = crearLector(async () => ++lecturas, { fresco: 20 * MIN, viejo: 26 * 60 * MIN, ahora: r.ahora });
  await l.obtener();
  r.pasar(30 * MIN);
  assert.strictEqual(await l.obtener(), 2);
});

test('rápido no entrega copias de más de un día', async () => {
  const r = reloj();
  let lecturas = 0;
  const l = crearLector(async () => ++lecturas, { fresco: 20 * MIN, viejo: 26 * 60 * MIN, ahora: r.ahora });
  await l.obtener();
  r.pasar(27 * 60 * MIN);
  assert.strictEqual(await l.obtener({ rapido: true }), 2);
});

test('forzar lee de nuevo aunque haya copia fresca', async () => {
  let lecturas = 0;
  const l = crearLector(async () => ++lecturas, { fresco: 20 * MIN, viejo: 26 * 60 * MIN });
  await l.obtener();
  assert.strictEqual(await l.obtener({ forzar: true }), 2);
});

test('si la lectura falla se puede volver a intentar y la copia anterior sigue', async () => {
  const r = reloj();
  let falla = false, lecturas = 0;
  const avisos = [];
  const l = crearLector(async () => { lecturas++; if (falla) throw new Error('VectorPOS caído'); return 'ok'; },
    { fresco: 20 * MIN, viejo: 26 * 60 * MIN, ahora: r.ahora, avisar: (t) => avisos.push(t) });
  await l.obtener();
  r.pasar(30 * MIN);
  falla = true;
  await assert.rejects(l.obtener(), /VectorPOS caído/);
  assert.strictEqual(await l.obtener({ rapido: true }), 'ok', 'la copia anterior no se pierde');
  await new Promise(res => setImmediate(res));
  assert.match(avisos.join(' '), /VectorPOS caído/, 'el fallo por detrás queda avisado');
  falla = false;
  assert.strictEqual(await l.obtener(), 'ok');
  assert.ok(lecturas >= 3);
});

test('guardado() da la copia sin leer, o null', async () => {
  const l = crearLector(async () => 'x', { fresco: MIN, viejo: 2 * MIN });
  assert.strictEqual(l.guardado(), null);
  assert.strictEqual(l.edadSeg(), null);
  await l.obtener();
  assert.strictEqual(l.guardado().valor, 'x');
});
