// Guarda el histórico de ventas de VectorPOS en el PostgreSQL propio (servidor
// 207.180.243.127) para el panel web. Sin DATABASE_URL no hace nada.
const { Pool, types } = require('pg');
const monitor = require('./monitor-pos');
const { sumarDias } = require('./metricas');

types.setTypeParser(1082, v => v);             // date   → 'YYYY-MM-DD'
types.setTypeParser(20, v => parseInt(v, 10)); // bigint → number

const DIAS_HISTORICO = 400;        // ~13 meses
const BLOQUE_DIAS = 92;            // días por consulta al rellenar el histórico
const CAJEROS_POR_CICLO = 4;       // días de cajeros por ciclo en horario de tienda (1 consulta por día)
const CAJEROS_POR_CICLO_NOCHE = 15; // de noche nadie usa el bot: se rellena más rápido
const INTERVALO_MS = 45 * 60 * 1000;

let pool = null;
let tablasListas = false;
let enCurso = false;
let ultimo = { ok: null, fecha: null, detalle: 'sin ejecutar' };

const activo = () => !!process.env.DATABASE_URL;

function db() {
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : false,
      max: 3,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
    });
    pool.on('error', e => console.error('⚠️ PostgreSQL histórico:', e.message));
  }
  return pool;
}

async function prepararTablas() {
  if (tablasListas) return;
  await db().query(`
    create table if not exists ventas_dia (
      fecha date primary key,
      total bigint not null default 0,
      tickets integer not null default 0,
      efectivo bigint not null default 0,
      bancolombia bigint not null default 0,
      nequi bigint not null default 0,
      actualizado timestamptz not null default now()
    );
    create table if not exists ventas_cajero_dia (
      fecha date not null,
      cajero text not null,
      total bigint not null default 0,
      tickets integer not null default 0,
      efectivo bigint not null default 0,
      bancolombia bigint not null default 0,
      nequi bigint not null default 0,
      actualizado timestamptz not null default now(),
      primary key (fecha, cajero)
    );
    create table if not exists ventas_hora_dia (
      fecha date not null,
      hora smallint not null,
      total bigint not null default 0,
      primary key (fecha, hora)
    );
    create table if not exists sync_estado (
      clave text primary key,
      valor text not null,
      actualizado timestamptz not null default now()
    );
  `);
  tablasListas = true;
}

const entero = v => Math.round(Number(v) || 0);

async function guardarVentasDia(filas) {
  for (const d of filas) {
    await db().query(
      `insert into ventas_dia (fecha, total, tickets, efectivo, bancolombia, nequi, actualizado)
       values ($1, $2, $3, $4, $5, $6, now())
       on conflict (fecha) do update set total = excluded.total, tickets = excluded.tickets,
         efectivo = excluded.efectivo, bancolombia = excluded.bancolombia, nequi = excluded.nequi, actualizado = now()`,
      [d.fecha, entero(d.totalVentas), entero(d.tickets), entero(d.efectivo), entero(d.bancolombia), entero(d.nequi)]
    );
  }
}

async function guardarHoras(filas) {
  for (const h of filas) {
    await db().query(
      `insert into ventas_hora_dia (fecha, hora, total) values ($1, $2, $3)
       on conflict (fecha, hora) do update set total = excluded.total`,
      [h.fecha, h.hora, entero(h.total)]
    );
  }
}

// Reemplaza los cajeros de un día completo (un cajero que desaparece del reporte no debe quedar)
async function guardarCajerosDia(fecha, cajeros) {
  const cliente = await db().connect();
  try {
    await cliente.query('begin');
    await cliente.query('delete from ventas_cajero_dia where fecha = $1', [fecha]);
    for (const c of cajeros) {
      if (!c.cajero) continue;
      await cliente.query(
        `insert into ventas_cajero_dia (fecha, cajero, total, tickets, efectivo, bancolombia, nequi)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [fecha, c.cajero, entero(c.total), entero(c.tickets), entero(c.efectivo), entero(c.bancolombia), entero(c.nequi)]
      );
    }
    await cliente.query('commit');
  } catch (e) {
    await cliente.query('rollback').catch(() => {});
    throw e;
  } finally {
    cliente.release();
  }
}

async function leerEstado(clave) {
  const r = await db().query('select valor from sync_estado where clave = $1', [clave]);
  return r.rows[0]?.valor || null;
}

async function guardarEstado(clave, valor) {
  await db().query(
    `insert into sync_estado (clave, valor, actualizado) values ($1, $2, now())
     on conflict (clave) do update set valor = excluded.valor, actualizado = now()`,
    [clave, valor]
  );
}

// Un ciclo: refresca ayer y hoy, y rellena un poco más del histórico.
async function sincronizar() {
  if (!activo() || enCurso) return;
  enCurso = true;
  let browser = null;
  const detalle = [];
  try {
    await prepararTablas();
    const hoy = monitor.fechaHoy();
    const ayer = sumarDias(hoy, -1);
    const limite = sumarDias(hoy, -DIAS_HISTORICO);

    const sesion = await monitor.crearSesionPOS({ background: true });
    browser = sesion.browser;
    const page = sesion.page;

    await guardarVentasDia(await monitor.extraerVentasGenerales(page, ayer, hoy));
    await guardarHoras(await monitor.extraerVentasPorHoraDia(page, ayer, hoy));
    for (const f of [ayer, hoy]) await guardarCajerosDia(f, await monitor.extraerVentasCajero(page, f, f));
    detalle.push('ayer y hoy');

    // Histórico de días y horas: un bloque de ~3 meses por ciclo, hacia atrás
    const generalHasta = (await leerEstado('general_hasta')) || ayer;
    if (generalHasta > limite) {
      const fin = sumarDias(generalHasta, -1);
      const ini = [sumarDias(fin, -(BLOQUE_DIAS - 1)), limite].sort()[1];
      await guardarVentasDia(await monitor.extraerVentasGenerales(page, ini, fin));
      await guardarHoras(await monitor.extraerVentasPorHoraDia(page, ini, fin));
      await guardarEstado('general_hasta', ini);
      detalle.push(`días ${ini} a ${fin}`);
    }

    // Histórico de cajeros: VectorPOS solo da totales del rango, así que va día por día
    const horaCO = Number(new Date().toLocaleString('en-US', { timeZone: 'America/Bogota', hour: 'numeric', hour12: false }));
    const porCiclo = horaCO >= 22 || horaCO < 7 ? CAJEROS_POR_CICLO_NOCHE : CAJEROS_POR_CICLO;
    let cajerosHasta = (await leerEstado('cajeros_hasta')) || ayer;
    for (let i = 0; i < porCiclo && cajerosHasta > limite; i++) {
      const f = sumarDias(cajerosHasta, -1);
      await guardarCajerosDia(f, await monitor.extraerVentasCajero(page, f, f));
      cajerosHasta = f;
      await guardarEstado('cajeros_hasta', f);
    }
    detalle.push(`cajeros hasta ${cajerosHasta}`);

    ultimo = { ok: true, fecha: new Date(), detalle: detalle.join(' · ') };
    console.log(`🗄️ Histórico sincronizado: ${ultimo.detalle}`);
  } catch (e) {
    ultimo = { ok: false, fecha: new Date(), detalle: e.message };
    console.warn('🗄️ Histórico: no se pudo sincronizar —', e.message);
  } finally {
    if (browser) await browser.close().catch(() => {});
    enCurso = false;
  }
}

function iniciar() {
  if (!activo()) {
    console.log('🗄️ Histórico desactivado (falta DATABASE_URL)');
    return;
  }
  console.log('🗄️ Histórico activo: sincroniza cada 45 min');
  setTimeout(sincronizar, 3 * 60 * 1000); // dejar arrancar el bot primero
  setInterval(sincronizar, INTERVALO_MS);
}

async function resumenEstado() {
  if (!activo()) return '🗄️ *Histórico:* desactivado (falta la variable DATABASE_URL en Railway).';
  try {
    await prepararTablas();
    const r = await db().query(`
      select (select count(*) from ventas_dia) dias, (select min(fecha) from ventas_dia) desde,
             (select max(fecha) from ventas_dia) hasta, (select count(distinct fecha) from ventas_cajero_dia) dias_cajeros`);
    const x = r.rows[0];
    const cuando = ultimo.fecha ? ultimo.fecha.toLocaleString('es-CO', { timeZone: 'America/Bogota' }) : 'aún no';
    return `🗄️ *Histórico en PostgreSQL*\n` +
      `Días guardados: ${x.dias} (${x.desde || '—'} a ${x.hasta || '—'})\n` +
      `Días con cajeros: ${x.dias_cajeros}\n` +
      `Última sincronización: ${cuando} ${ultimo.ok === false ? '❌ ' + ultimo.detalle : ultimo.ok ? '✅' : ''}`;
  } catch (e) {
    return `🗄️ *Histórico:* no pude conectar a PostgreSQL — ${e.message}`;
  }
}

module.exports = { iniciar, sincronizar, resumenEstado, prepararTablas, activo };
