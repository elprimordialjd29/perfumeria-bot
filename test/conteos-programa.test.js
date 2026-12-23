const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../conteos-programa');

const inv = [];
for (let i = 1; i <= 5; i++) inv.push({ nombre: `ORIGINAL ${i}`, categoria: 'ORIGINALES', saldo: 1, medida: 'Unidad', costoUnidad: 200000 });
for (let i = 1; i <= 8; i++) inv.push({ nombre: `ESENCIA ${i}`, categoria: 'ESENCIAS M', saldo: 250, medida: 'Gramos', costoUnidad: 300 });

function falsos({ abierto = null, vencidos = [], guardado = null } = {}) {
  const r = { creados: [], avisos: [], cfg: guardado };
  r.deps = {
    db: {
      conteoAbierto: async () => abierto,
      vencer: async () => { const v = vencidos; vencidos = []; return v; },
      historialSorpresas: async () => [],
      crearConteo: async o => { r.creados.push(o); abierto = { id: 9 }; return 9; },
    },
    cfg: { leer: async () => r.cfg, guardar: async v => { r.cfg = v; } },
    leerInventario: async () => inv,
    notificar: async t => { r.avisos.push(t); },
    azar: () => 0.5,
  };
  return r;
}

test('tic: crea la sorpresa una sola vez cuando llega la hora', async () => {
  const f = falsos({ guardado: { en: '2026-12-29T16:00:00.000Z', hecha: false } });
  await P.tic({ ...f.deps, ahora: new Date('2026-12-29T15:00:00Z') });
  assert.equal(f.creados.length, 0);
  await P.tic({ ...f.deps, ahora: new Date('2026-12-29T16:10:00Z') });
  assert.equal(f.creados.length, 1);
  assert.equal(f.creados[0].tipo, 'sorpresa');
  assert.equal(new Date(f.creados[0].vence).getTime(), new Date('2026-12-30T16:10:00Z').getTime());
  assert.ok(f.creados[0].items.length >= 5);
  assert.equal(f.cfg.hecha, true);
  assert.match(f.avisos[0], /sorpresa/i);
  await P.tic({ ...f.deps, ahora: new Date('2026-12-29T16:20:00Z') });
  assert.equal(f.creados.length, 1);
});

test('tic: avisa una vez por cada conteo vencido', async () => {
  const f = falsos({ vencidos: [{ id: 3, tipo: 'sorpresa', creado: '2026-12-28T16:00:00Z' }] });
  await P.tic({ ...f.deps, ahora: new Date('2026-12-29T17:00:00Z') });
  await P.tic({ ...f.deps, ahora: new Date('2026-12-29T17:10:00Z') });
  assert.equal(f.avisos.length, 1);
  assert.match(f.avisos[0], /Nadie|venci/i);
});

test('tic: sin próxima guardada, programa una para esta semana sin crearla ya', async () => {
  const f = falsos();
  await P.tic({ ...f.deps, ahora: new Date('2026-12-29T17:00:00Z') }); // martes
  assert.ok(f.cfg && f.cfg.en);
  assert.equal(f.cfg.hecha, false);
  assert.ok(new Date(f.cfg.en) > new Date('2026-12-29T17:00:00Z'));
  assert.equal(f.creados.length, 0);
});

test('nuevaSemana: programa la sorpresa de la semana', async () => {
  const f = falsos({ guardado: { en: '2026-12-22T16:00:00.000Z', hecha: true } });
  await P.nuevaSemana({ ...f.deps, ahora: new Date('2026-12-28T05:05:00Z') });
  assert.equal(f.cfg.hecha, false);
  assert.ok(f.cfg.en >= '2026-12-28T15:00:00.000Z' && f.cfg.en <= '2027-01-03T23:00:00.000Z');
});

test('abrirMensual: no abre si ya hay uno; si no, abre con todo menos insumos', async () => {
  const f = falsos({ abierto: { id: 1 } });
  assert.match((await P.abrirMensual({ ...f.deps, quien: 'Dueño' })).texto, /Ya hay un conteo abierto/);
  const g = falsos();
  const r = await P.abrirMensual({ ...g.deps, quien: 'Dueño' });
  assert.equal(g.creados[0].tipo, 'mensual');
  assert.equal(g.creados[0].items.length, inv.length);
  assert.match(r.texto, /13 productos/);
});

test('estadoConteo: cuántos van y quién está contando; sin conteo abierto lo dice', async () => {
  const f = falsos({ abierto: { id: 9, tipo: 'sorpresa', vence: '2026-12-30T16:10:00Z' } });
  f.deps.db.lineasParaContar = async () => [{ producto: 'A', contado: 1, contado_por: 'Ana' }, { producto: 'B', contado: null }, { producto: 'C', contado: 3, contado_por: 'Luis' }];
  const r = await P.estadoConteo(f.deps);
  assert.match(r.texto, /2 de 3/);
  assert.match(r.texto, /Ana/);
  assert.match(r.texto, /Luis/);
  const g = falsos();
  g.deps.db.listar = async () => [];
  assert.match((await P.estadoConteo(g.deps)).texto, /No hay (ningún )?conteo abierto/);
});
