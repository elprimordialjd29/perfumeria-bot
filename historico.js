// Guarda el histórico de ventas de VectorPOS en el PostgreSQL propio (servidor
// 207.180.243.127) para el panel web. Sin DATABASE_URL no hace nada.
const { Pool, types } = require('pg');
const monitor = require('./monitor-pos');
const { sumarDias, calcularMetricas } = require('./metricas');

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

/** El bloque que sigue hacia atrás desde «hasta» (sin incluirlo), sin pasar de «limite». */
function bloqueAnterior(hasta, limite, dias) {
  if (!hasta || hasta <= limite) return null;
  const fin = sumarDias(hasta, -1);
  const ini = [sumarDias(fin, -(dias - 1)), limite].sort()[1];
  return { ini, fin };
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

    // Histórico de días: un bloque de ~3 meses por ciclo, hacia atrás
    const bloqueDias = bloqueAnterior((await leerEstado('general_hasta')) || ayer, limite, BLOQUE_DIAS);
    if (bloqueDias) {
      await guardarVentasDia(await monitor.extraerVentasGenerales(page, bloqueDias.ini, bloqueDias.fin));
      await guardarEstado('general_hasta', bloqueDias.ini);
      detalle.push(`días ${bloqueDias.ini} a ${bloqueDias.fin}`);
    }
    // Horas por separado: la tabla de horas llegó después y los meses viejos quedaron sin horas
    const bloqueHoras = bloqueAnterior((await leerEstado('horas_hasta')) || ayer, limite, BLOQUE_DIAS);
    if (bloqueHoras) {
      await guardarHoras(await monitor.extraerVentasPorHoraDia(page, bloqueHoras.ini, bloqueHoras.fin));
      await guardarEstado('horas_hasta', bloqueHoras.ini);
      detalle.push(`horas ${bloqueHoras.ini} a ${bloqueHoras.fin}`);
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
    require('./salud').marcar('historico', true, ultimo.detalle);
    console.log(`🗄️ Histórico sincronizado: ${ultimo.detalle}`);
  } catch (e) {
    ultimo = { ok: false, fecha: new Date(), detalle: e.message };
    require('./salud').marcar('historico', false, e.message);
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

// Resumen del negocio en texto, para que la IA "conozca" la tienda sin abrir VectorPOS.
async function perfilNegocio() {
  if (!activo()) return null;
  await prepararTablas();
  const hoy = monitor.fechaHoy();
  const q = async (sql, p) => (await db().query(sql, p)).rows;
  const [serie, cajeros, horas, meses] = await Promise.all([
    q(`select fecha, total as "totalVentas", tickets, efectivo, bancolombia, nequi
         from ventas_dia where fecha between $1 and $2 order by fecha`, [sumarDias(hoy, -92), hoy]),
    q(`select cajero, sum(total)::bigint total, sum(tickets)::int tickets from ventas_cajero_dia
         where fecha between $1 and $2 group by cajero order by total desc`, [sumarDias(hoy, -29), hoy]),
    q(`select hora, sum(total)::bigint total from ventas_hora_dia
         where fecha between $1 and $2 group by hora order by hora`, [sumarDias(hoy, -29), hoy]),
    q(`select to_char(fecha, 'YYYY-MM') mes, sum(total)::bigint total from ventas_dia
         where fecha >= (date_trunc('month', $1::date) - interval '12 months') group by 1 order by 1`, [hoy]),
  ]);
  if (!serie.length) return null;
  const m = calcularMetricas({ hoy, serie, cajeros, horas, metaMensual: monitor.META_MENSUAL, generado: new Date() });
  const $ = n => '$' + Math.round(n).toLocaleString('es-CO');
  const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  const mejorDia = [...m.porDiaSemana].sort((a, b) => b.promedio - a.promedio)[0];
  const peorDia = [...m.porDiaSemana].sort((a, b) => a.promedio - b.promedio)[0];
  const pico = [...m.horas].sort((a, b) => b.promedio - a.promedio)[0];
  const totalPagos = m.pagos.reduce((s, p) => s + p.valor, 0) || 1;
  const totalCaj = cajeros.reduce((s, c) => s + c.total, 0) || 1;
  return [
    `Promedio de venta diaria (últimos 30 días): ${$(m.promedio30)}; ticket promedio del mes: ${$(m.ticketPromedio)}.`,
    `Mes actual (${m.nombreMesActual}) va en ${$(m.totalMes)} (${m.pctMeta}% de la meta de ${$(m.metaMensual)}), proyección ${$(m.proyeccion)}; ${m.variacionMismaFecha >= 0 ? '+' : ''}${m.variacionMismaFecha}% vs ${m.nombreMesAnt} a la misma fecha.`,
    meses.length ? `Ventas por mes: ${meses.map(x => `${x.mes} ${$(x.total)}`).join(', ')}.` : '',
    mejorDia ? `Mejor día de la semana: ${DIAS[mejorDia.dia]} (${$(mejorDia.promedio)}); más flojo: ${DIAS[peorDia.dia]} (${$(peorDia.promedio)}).` : '',
    pico ? `Hora pico: ${pico.hora}:00 (${$(pico.promedio)} promedio por día).` : '',
    `Medios de pago del mes: ${m.pagos.map(p => `${p.nombre} ${Math.round(p.valor / totalPagos * 100)}%`).join(', ')}.`,
    cajeros.length ? `Cajeros últimos 30 días: ${cajeros.map(c => `${c.cajero} ${$(c.total)} (${Math.round(c.total / totalCaj * 100)}%)`).join(', ')}.` : '',
  ].filter(Boolean).join('\n');
}


// Datos de un año para el filtro por meses del panel web (cifras exactas del histórico).
const _anios = new Map(); // anio → { ts, datos }
async function datosAnio(anio) {
  if (!activo()) throw new Error('Histórico desactivado (falta DATABASE_URL)');
  anio = Number(anio);
  const g = _anios.get(anio);
  if (g && Date.now() - g.ts < 10 * 60 * 1000) return g.datos;
  await prepararTablas();
  const ini = `${anio}-01-01`, fin = `${anio}-12-31`;
  const [dias, cajeros, horas, rango] = await Promise.all([
    db().query(`select fecha, total, tickets, efectivo, bancolombia, nequi from ventas_dia where fecha between $1 and $2 order by fecha`, [ini, fin]),
    db().query(`select to_char(fecha, 'YYYY-MM') mes, cajero, sum(total) total, sum(tickets) tickets, count(*) dias
                from ventas_cajero_dia where fecha between $1 and $2 group by 1, 2 order by 1, 3 desc`, [ini, fin]),
    db().query(`select to_char(fecha, 'YYYY-MM') mes, hora, sum(total) total from ventas_hora_dia where fecha between $1 and $2 group by 1, 2 order by 1, 2`, [ini, fin]),
    db().query(`select (select min(fecha) from ventas_dia) dias_desde, (select max(fecha) from ventas_dia) dias_hasta,
                       (select min(fecha) from ventas_cajero_dia) cajeros_desde, (select min(fecha) from ventas_hora_dia) horas_desde`),
  ]);
  const r = rango.rows[0] || {};
  const desdeAnio = r.dias_desde ? Number(String(r.dias_desde).slice(0, 4)) : anio;
  const hastaAnio = r.dias_hasta ? Number(String(r.dias_hasta).slice(0, 4)) : anio;
  const datos = {
    anio,
    anios: Array.from({ length: Math.max(1, hastaAnio - desdeAnio + 1) }, (_, i) => hastaAnio - i),
    diasDesde: r.dias_desde, diasHasta: r.dias_hasta, cajerosDesde: r.cajeros_desde, horasDesde: r.horas_desde,
    dias: dias.rows.map(d => [d.fecha, d.total, d.tickets, d.efectivo, d.bancolombia, d.nequi]),
    cajeros: cajeros.rows.map(c => [c.mes, c.cajero, Number(c.total), Number(c.tickets), Number(c.dias)]),
    horas: horas.rows.map(h => [h.mes, h.hora, Number(h.total)]),
  };
  _anios.set(anio, { ts: Date.now(), datos });
  return datos;
}

async function cerrar() { if (pool) { await pool.end().catch(() => {}); pool = null; } }

module.exports = { bloqueAnterior, cerrar, datosAnio, iniciar, sincronizar, resumenEstado, prepararTablas, activo, perfilNegocio };
