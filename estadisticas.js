// Estadísticas del negocio: trae datos de VectorPOS, calcula métricas y arma
// las gráficas con su análisis. Una sola sesión de navegador (3 consultas).
const monitor = require('./monitor-pos');
const graficas = require('./graficas');
const { calcularMetricas, sumarDias } = require('./metricas');

const CACHE_MS = 10 * 60 * 1000;
let _cache = null;
let _enCurso = null;

// La última lectura se guarda en la base (config) para que, tras reiniciar el bot,
// la página y Telegram respondan al instante con esos datos mientras se actualizan.
const CLAVE_DB = 'estadisticas_cache';
let _cargadoDeDb = false;
async function _cargarDeDb() {
  if (_cargadoDeDb || _cache) return;
  _cargadoDeDb = true;
  try {
    const txt = await require('./database').leerConfig(CLAVE_DB);
    if (!txt) return;
    const d = JSON.parse(txt);
    d.generado = new Date(d.generado);
    _cache = { ts: d.generado.getTime(), datos: d };
    console.log(`📊 Estadísticas recuperadas de la base (de ${d.generado.toISOString()})`);
  } catch (e) { console.warn('📊 No pude leer estadísticas guardadas:', e.message); }
}

/**
 * Igual que obtenerDatos, pero si ya hay datos (aunque tengan más de 10 min) los devuelve
 * enseguida y los actualiza por detrás. `edadMs` dice qué tan viejos son.
 */
async function obtenerDatosRapido() {
  await _cargarDeDb();
  if (_cache) {
    const edadMs = Date.now() - _cache.ts;
    if (edadMs >= CACHE_MS && !_enCurso) obtenerDatos({ forzar: true }).catch(e => console.warn('📊 Actualización en segundo plano:', e.message));
    return { datos: _cache.datos, edadMs, actualizando: !!_enCurso };
  }
  const datos = await obtenerDatos();
  return { datos, edadMs: 0, actualizando: false };
}

/** Deja las cifras listas cada 15 min en horario de tienda (8 am – 9 pm), si nadie más usa VectorPOS. */
function iniciarPrecalentado() {
  const tick = () => {
    const h = Number(new Date().toLocaleString('en-US', { timeZone: 'America/Bogota', hour: 'numeric', hour12: false }));
    if (h < 8 || h >= 21 || _enCurso) return;
    if (_cache && Date.now() - _cache.ts < 12 * 60 * 1000) return;
    obtenerDatos({ forzar: true }).catch(e => console.warn('📊 Precalentado:', e.message));
  };
  setTimeout(tick, 3 * 60 * 1000);
  setInterval(tick, 15 * 60 * 1000);
}

async function obtenerDatos({ forzar = false } = {}) {
  await _cargarDeDb();
  if (!forzar && _cache && Date.now() - _cache.ts < CACHE_MS) return _cache.datos;
  if (_enCurso) return _enCurso; // dos pedidos seguidos comparten la misma consulta
  _enCurso = (async () => {
    const hoy = monitor.fechaHoy();
    const desde = sumarDias(hoy, -92);
    const inicioMes = hoy.slice(0, 8) + '01';
    let browser = null;
    try {
      const sesion = await monitor.crearSesionPOS();
      browser = sesion.browser;
      const serie = await monitor.extraerVentasGenerales(sesion.page, desde, hoy);
      // Caja abierta: hoy aún no sale en ventas generales → se toma de "venta por producto"
      if (!serie.some(d => d.fecha === hoy && d.totalVentas > 0)) {
        const prod = await monitor.extraerVentasProducto(sesion.page, hoy, hoy).catch(() => []);
        const t = Math.round(prod.reduce((s, p) => s + (p.valor || 0), 0));
        if (t > 0) {
          const i = serie.findIndex(d => d.fecha === hoy);
          const fila = { fecha: hoy, totalVentas: t, tickets: 0, efectivo: 0, bancolombia: 0, nequi: 0, enVivo: true };
          if (i >= 0) serie[i] = { ...serie[i], ...fila }; else serie.push(fila);
        }
      }
      const cajeros = await monitor.extraerVentasCajero(sesion.page, inicioMes, hoy).catch(e => {
        console.warn('estadísticas: sin cajeros —', e.message);
        return [];
      });
      const horas = await monitor.extraerVentasPorHora(sesion.page, sumarDias(hoy, -29), hoy).catch(e => {
        console.warn('estadísticas: sin horas —', e.message);
        return [];
      });
      const datos = { hoy, serie, cajeros, horas, metaMensual: monitor.META_MENSUAL, generado: new Date() };
      _cache = { ts: Date.now(), datos };
      require('./database').guardarConfig(CLAVE_DB, JSON.stringify(datos)).catch(() => {});
      return datos;
    } finally {
      if (browser) await browser.close().catch(() => {});
    }
  })();
  try {
    return await _enCurso;
  } finally {
    _enCurso = null;
  }
}

const p = graficas.pesos;
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const horaTxt = h => (h === 0 ? '12 am' : h < 12 ? `${h} am` : h === 12 ? '12 pm' : `${h - 12} pm`);

// Análisis corto que acompaña cada gráfica (Markdown de Telegram, < 1024 caracteres)
const ANALISIS = {
  tablero: m => {
    const ritmo = m.diaActual / m.diasMes;
    const vaBien = m.totalMes / m.metaMensual >= ritmo;
    return `📊 *Tablero — ${m.nombreMesActual}*\n` +
      `Hoy: *${p(m.totalHoy)}* (${m.ticketsHoy} tickets)\n` +
      `Mes: *${p(m.totalMes)}* — ${m.pctMeta}% de la meta\n` +
      `Proyección: *${p(m.proyeccion)}* ${m.proyeccion >= m.metaMensual ? '✅ alcanza la meta' : '⚠️ no alcanza'}\n` +
      `${vaBien ? '🟢 Vas por encima del ritmo necesario.' : `🔴 Vas debajo del ritmo: para cumplir necesitas ${p(m.necesarioPorDia ?? m.metaHoy)} por día de aquí en adelante (se recalcula cada día con el cierre).`}`;
  },
  ventas: m => `📈 *Ventas por día*\n` +
    `${m.diasSobreMeta30} de los últimos 30 días llegaron a la meta diaria (${p(m.metaDiaria)}).\n` +
    `Promedio: ${p(m.promedio30)} por día` +
    (m.promedio30 < m.metaDiaria ? ` — faltan ${p(m.metaDiaria - m.promedio30)} diarios para el ritmo de la meta.` : ' — por encima de la meta. 💪'),
  comparativo: m => `📅 *${cap(m.nombreMesActual)} vs ${m.nombreMesAnt}*\n` +
    `Al día ${m.diaActual} llevas ${p(m.totalMes)}; ${m.nombreMesAnt} iba en ${p(m.antMismaFecha)} ` +
    `(${m.variacionMismaFecha >= 0 ? '+' : ''}${m.variacionMismaFecha}%).\n` +
    `${cap(m.nombreMesAnt)} cerró en ${p(m.totalMesAnt)}. Proyección de este mes: ${p(m.proyeccion)}.`,
  cajeros: m => {
    if (!m.cajeros.length) return '👥 *Cajeros*\nSin ventas por cajero este mes.';
    const total = m.cajeros.reduce((s, c) => s + c.total, 0) || 1;
    const top = m.cajeros[0];
    const ticketTop = [...m.cajeros].filter(c => c.tickets > 0).sort((a, b) => b.total / b.tickets - a.total / a.tickets)[0];
    return `👥 *Cajeros del mes*\n🥇 ${top.cajero}: ${p(top.total)} (${Math.round(top.total / total * 100)}%)\n` +
      (ticketTop ? `🎯 Mejor ticket promedio: ${ticketTop.cajero} con ${p(ticketTop.total / ticketTop.tickets)} por venta.` : '');
  },
  pagos: m => {
    const pagos = require('./medios-pago').pagosClaros(m);
    const tot = pagos.reduce((s, x) => s + x.valor, 0) || 1;
    const digital = pagos.filter(x => x.nombre !== 'Efectivo' && x.nombre !== 'Otros' && x.nombre !== 'Hoy abierto').reduce((s, x) => s + x.valor, 0);
    return `💳 *Medios de pago — ${m.nombreMesActual}*\n` +
      pagos.map(x => `• ${x.nombre}: ${p(x.valor)} (${Math.round(x.valor / tot * 100)}%)`).join('\n') +
      `\nTransferencias: ${Math.round(digital / tot * 100)}% del total.`;
  },
  horas: m => {
    if (!m.horas.length) return '🕐 *Horas*\nSin datos por hora.';
    const orden = [...m.horas].sort((a, b) => b.promedio - a.promedio);
    const flojas = [...m.horas].filter(h => h.promedio > 0).sort((a, b) => a.promedio - b.promedio).slice(0, 2);
    return `🕐 *Horas pico (últimos 30 días)*\n🔥 Más ventas: ${orden.slice(0, 3).map(h => horaTxt(h.hora)).join(', ')}.\n` +
      `😴 Más flojas: ${flojas.map(h => horaTxt(h.hora)).join(', ')} — buen momento para publicar en redes o hacer promociones.`;
  },
  semana: m => {
    const orden = [...m.porDiaSemana].sort((a, b) => b.promedio - a.promedio);
    if (!orden.length) return '📆 *Días de la semana*\nSin datos suficientes.';
    const peor = orden[orden.length - 1];
    return `📆 *Días de la semana (12 semanas)*\n🏆 Mejor: ${DIAS[orden[0].dia]} (${p(orden[0].promedio)} en promedio).\n` +
      `📉 Más flojo: ${DIAS[peor.dia]} (${p(peor.promedio)}). Refuerza ese día con promociones o difusión.`;
  },
};

const ORDEN_TODAS = ['tablero', 'ventas', 'comparativo', 'cajeros', 'pagos', 'horas', 'semana'];

// Devuelve { tipo: 'fotos', fotos: [{ buffer, caption }] } para bot.js
async function generarGraficas(tipos = ORDEN_TODAS) {
  const datos = await obtenerDatos();
  const m = calcularMetricas(datos);
  const fotos = [];
  for (const t of tipos) {
    fotos.push({ buffer: await graficas.dibujar(t, m), caption: ANALISIS[t](m) });
  }
  return { tipo: 'fotos', fotos };
}

/** Otro informe leyó las ventas de hoy (caja abierta) más tarde: la tarjeta «Hoy» toma esa cifra. */
function anotarVentaHoyEnVivo(total, fecha) {
  if (!_cache) return false;
  const ok = require('./metricas').ponerHoyEnVivo(_cache.datos, total, fecha);
  if (ok) _cache.datos.hoyLeidoEn = new Date();
  return ok;
}

module.exports = { anotarVentaHoyEnVivo, obtenerDatos, obtenerDatosRapido, iniciarPrecalentado, calcularMetricas, generarGraficas, ANALISIS, ORDEN_TODAS, sumarDias };
