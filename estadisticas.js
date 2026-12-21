// Estadísticas del negocio: trae datos de VectorPOS, calcula métricas y arma
// las gráficas con su análisis. Una sola sesión de navegador (3 consultas).
const monitor = require('./monitor-pos');
const graficas = require('./graficas');

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const CACHE_MS = 10 * 60 * 1000;
let _cache = null;
let _enCurso = null;

const fechaUTC = iso => new Date(iso + 'T12:00:00Z');
const isoDe = d => d.toISOString().slice(0, 10);
function sumarDias(iso, n) {
  const d = fechaUTC(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return isoDe(d);
}
const diasEnMes = (anio, mes1) => new Date(Date.UTC(anio, mes1, 0)).getUTCDate();

async function obtenerDatos({ forzar = false } = {}) {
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

function calcularMetricas({ hoy, serie, cajeros, horas, metaMensual, generado }) {
  const porFecha = new Map(serie.map(d => [d.fecha, d]));
  const dia = f => porFecha.get(f) || { fecha: f, totalVentas: 0, tickets: 0, efectivo: 0, bancolombia: 0, nequi: 0 };

  const [anio, mes] = hoy.split('-').map(Number);
  const diaActual = Number(hoy.slice(8));
  const diasMes = diasEnMes(anio, mes);
  const anioAnt = mes === 1 ? anio - 1 : anio;
  const mesAnt = mes === 1 ? 12 : mes - 1;
  const diasMesAnt = diasEnMes(anioAnt, mesAnt);
  const pref = `${anio}-${String(mes).padStart(2, '0')}-`;
  const prefAnt = `${anioAnt}-${String(mesAnt).padStart(2, '0')}-`;

  const diasDelMes = [];
  for (let d = 1; d <= diaActual; d++) {
    const r = dia(pref + String(d).padStart(2, '0'));
    diasDelMes.push({ fecha: r.fecha, total: r.totalVentas, tickets: r.tickets });
  }
  const acumular = arr => { let s = 0; return arr.map(v => (s += v)); };
  const acumActual = acumular(diasDelMes.map(d => d.total));
  const totalesAnt = [];
  for (let d = 1; d <= diasMesAnt; d++) totalesAnt.push(dia(prefAnt + String(d).padStart(2, '0')).totalVentas);
  const acumAnt = acumular(totalesAnt);

  const totalMes = acumActual[acumActual.length - 1] || 0;
  const hoyDatos = dia(hoy);
  const totalHoy = hoyDatos.totalVentas;
  const ticketsHoy = hoyDatos.tickets;
  const ticketsMes = diasDelMes.reduce((s, d) => s + d.tickets, 0);
  const antMismaFecha = acumAnt[Math.min(diaActual, diasMesAnt) - 1] || 0;
  const variacionMismaFecha = antMismaFecha > 0 ? Math.round(((totalMes - antMismaFecha) / antMismaFecha) * 100) : 0;

  // Proyección con los días ya cerrados (hoy va a medias y la bajaría)
  const cerrado = totalMes - totalHoy;
  const proyeccion = diaActual > 1 ? Math.round((cerrado / (diaActual - 1)) * diasMes) : Math.round(totalHoy * diasMes);

  const ultimos30 = [];
  for (let i = 29; i >= 0; i--) {
    const r = dia(sumarDias(hoy, -i));
    ultimos30.push({ fecha: r.fecha, total: r.totalVentas });
  }
  const metaDiaria = Math.round(metaMensual / diasMes);
  const cerrados30 = ultimos30.filter(d => d.fecha !== hoy);
  const promedio30 = cerrados30.length ? Math.round(cerrados30.reduce((s, d) => s + d.total, 0) / cerrados30.length) : 0;

  const pagosSum = k => diasDelMes.reduce((s, d) => s + (dia(d.fecha)[k] || 0), 0);
  const efectivo = pagosSum('efectivo');
  const bancolombia = pagosSum('bancolombia');
  const nequi = pagosSum('nequi');
  const otros = Math.max(0, totalMes - efectivo - bancolombia - nequi);
  const pagos = [
    { nombre: 'Efectivo', valor: efectivo },
    { nombre: 'Bancolombia', valor: bancolombia },
    { nombre: 'Nequi', valor: nequi },
  ];
  if (otros > totalMes * 0.01) pagos.push({ nombre: 'Otros', valor: otros });

  const semana = {};
  for (let i = 1; i <= 84; i++) {
    const r = dia(sumarDias(hoy, -i));
    if (r.totalVentas <= 0) continue;
    const d = fechaUTC(r.fecha).getUTCDay();
    (semana[d] ||= { dia: d, suma: 0, dias: 0 });
    semana[d].suma += r.totalVentas;
    semana[d].dias++;
  }
  const porDiaSemana = Object.values(semana).map(s => ({ dia: s.dia, dias: s.dias, promedio: Math.round(s.suma / s.dias) }));

  const horasValidas = horas.filter(h => h.total > 0);
  const horasRango = horasValidas.length
    ? horas.filter(h => h.hora >= Math.min(...horasValidas.map(x => x.hora)) && h.hora <= Math.max(...horasValidas.map(x => x.hora)))
    : [];
  const horasProm = horasRango.map(h => ({ hora: h.hora, promedio: Math.round(h.total / 30) }));

  const mejorDiaMes = diasDelMes.reduce((a, b) => (b.total > a.total ? b : a), { total: 0 });

  return {
    hoy, diaActual, diasMes, metaMensual, metaDiaria,
    nombreMesActual: MESES[mes - 1], nombreMesAnt: MESES[mesAnt - 1],
    totalHoy, ticketsHoy, totalMes, ticketsMes,
    ticketPromedio: ticketsMes ? Math.round(totalMes / ticketsMes) : 0,
    pctMeta: metaMensual ? Math.round((totalMes / metaMensual) * 100) : 0,
    proyeccion, variacionMismaFecha, antMismaFecha, totalMesAnt: acumAnt[acumAnt.length - 1] || 0,
    diasDelMes, acumActual, acumAnt, ultimos30, promedio30,
    diasSobreMeta30: ultimos30.filter(d => d.total >= metaDiaria).length,
    mejorDiaMes,
    cajeros: [...cajeros].sort((a, b) => b.total - a.total),
    pagos, porDiaSemana, horas: horasProm,
    generadoTexto: generado.toLocaleString('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }),
  };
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
      `${vaBien ? '🟢 Vas por encima del ritmo necesario.' : `🔴 Vas debajo del ritmo: para cumplir necesitas ${p(Math.max(0, (m.metaMensual - m.totalMes) / Math.max(1, m.diasMes - m.diaActual + 1)))} por día de aquí en adelante.`}`;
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
    const tot = m.pagos.reduce((s, x) => s + x.valor, 0) || 1;
    const digital = m.pagos.filter(x => x.nombre !== 'Efectivo' && x.nombre !== 'Otros').reduce((s, x) => s + x.valor, 0);
    return `💳 *Medios de pago — ${m.nombreMesActual}*\n` +
      m.pagos.map(x => `• ${x.nombre}: ${p(x.valor)} (${Math.round(x.valor / tot * 100)}%)`).join('\n') +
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

module.exports = { obtenerDatos, calcularMetricas, generarGraficas, ANALISIS, ORDEN_TODAS, sumarDias };
