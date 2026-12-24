const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');

const URL_PRUEBA = process.env.CONTEOS_TEST_DB;
if (URL_PRUEBA) process.env.DATABASE_URL = URL_PRUEBA;
// monitor-pos falso: deja temporizadores al cargarse y aquí no se lee VectorPOS de verdad
const llamadas = { horas: [], generales: [] };
const ruta = require.resolve('../monitor-pos');
const falso = new Module(ruta); falso.loaded = true;
falso.exports = {
  META_MENSUAL: 20000000,
  fechaHoy: () => '2026-12-24',
  crearSesionPOS: async () => ({ browser: { close: async () => {} }, page: {} }),
  extraerVentasGenerales: async (pg, ini, fin) => { llamadas.generales.push([ini, fin]); return []; },
  extraerVentasPorHoraDia: async (pg, ini, fin) => { llamadas.horas.push([ini, fin]); return []; },
  extraerVentasCajero: async () => [],
};
require.cache[ruta] = falso;
const H = require('../historico');

test('bloqueAnterior: el bloque que sigue hacia atrás, sin pasar del límite', () => {
  assert.deepEqual(H.bloqueAnterior('2026-12-23', '2025-11-19', 92), { ini: '2026-09-22', fin: '2026-12-22' });
  assert.deepEqual(H.bloqueAnterior('2025-12-01', '2025-11-19', 92), { ini: '2025-11-19', fin: '2025-11-30' });
  assert.equal(H.bloqueAnterior('2025-11-19', '2025-11-19', 92), null);
});

test('las horas se rellenan hacia atrás aunque los días ya estén completos', { skip: !URL_PRUEBA && 'sin CONTEOS_TEST_DB' }, async () => {
  const { Pool } = require('pg'); const pg = new Pool({ connectionString: URL_PRUEBA });
  try {
    await H.prepararTablas();
    await pg.query("delete from sync_estado where clave in ('general_hasta','horas_hasta','cajeros_hasta')");
    await pg.query("insert into sync_estado (clave, valor) values ('general_hasta', '2000-01-01'), ('cajeros_hasta', '2000-01-01')");
    llamadas.horas.length = 0;
    await H.sincronizar();
    // ayer y hoy, y además un bloque de horas hacia atrás desde antier
    assert.deepEqual(llamadas.horas[0], ['2026-12-23', '2026-12-24']);
    assert.deepEqual(llamadas.horas[1], ['2026-09-22', '2026-12-22']);
    assert.equal((await pg.query("select valor from sync_estado where clave = 'horas_hasta'")).rows[0].valor, '2026-09-22');
  } finally {
    await pg.query("delete from sync_estado where clave in ('general_hasta','horas_hasta','cajeros_hasta')");
    await pg.end();
  }
});

test('datosAnio dice desde qué fecha hay ventas por hora', { skip: !URL_PRUEBA && 'sin CONTEOS_TEST_DB' }, async () => {
  const { Pool } = require('pg'); const pg = new Pool({ connectionString: URL_PRUEBA });
  try {
    await H.prepararTablas();
    await pg.query("delete from ventas_dia where fecha between '2024-01-01' and '2024-12-31'");
    await pg.query("delete from ventas_hora_dia where fecha between '2024-01-01' and '2024-12-31'");
    await pg.query("insert into ventas_dia (fecha, total) values ('2024-01-05', 100)");
    await pg.query("insert into ventas_hora_dia (fecha, hora, total) values ('2024-11-01', 10, 50)");
    const d = await H.datosAnio(2024);
    assert.equal(d.horasDesde, '2024-11-01');
  } finally {
    await pg.query("delete from ventas_dia where fecha between '2024-01-01' and '2024-12-31'");
    await pg.query("delete from ventas_hora_dia where fecha between '2024-01-01' and '2024-12-31'");
    await pg.end();
  }
});

test.after(async () => { await H.cerrar?.(); });
