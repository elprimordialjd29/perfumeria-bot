// Cálculo de métricas del negocio a partir de datos diarios. Sin dependencias:
// lo usan el bot (gráficas de Telegram) y el panel web.
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

const fechaUTC = iso => new Date(iso + 'T12:00:00Z');
const isoDe = d => d.toISOString().slice(0, 10);
function sumarDias(iso, n) {
  const d = fechaUTC(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return isoDe(d);
}
const diasEnMes = (anio, mes1) => new Date(Date.UTC(anio, mes1, 0)).getUTCDate();

function calcularMetricas({ hoy, serie, cajeros, horas, metaMensual, generado, diasHoras = 30 }) {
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
  // Meta de hoy: lo que faltaba al cierre de ayer, repartido entre los días que quedan (contando hoy).
  // No cambia durante el día y se recalcula sola cada día después del cierre.
  const diasQuedan = Math.max(1, diasMes - diaActual + 1);
  const faltabaAlCierre = Math.max(0, metaMensual - cerrado);
  // Ritmo: lo que falta del mes (ya con lo vendido hoy) repartido entre los días que quedan contando hoy.
  // Es la misma cuenta de «Ventas de hoy», «Ventas del mes», el reporte general y «¿Cómo voy?».
  const necesarioPorDia = Math.round(Math.max(0, metaMensual - totalMes) / diasQuedan);
  // Meta de hoy ACUMULATIVA: la meta de cada día hasta hoy, menos lo vendido hasta ayer.
  // Lo que no se vendió un día se suma completo al siguiente; lo que se vendió de más, se descuenta.
  const metaHoy = Math.max(0, Math.min(faltabaAlCierre, Math.round(metaDiaria * diaActual - cerrado)));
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
  const horasProm = horasRango.map(h => ({ hora: h.hora, promedio: Math.round(h.total / diasHoras) }));

  const mejorDiaMes = diasDelMes.reduce((a, b) => (b.total > a.total ? b : a), { total: 0 });

  return {
    hoy, diaActual, diasMes, metaMensual, metaDiaria, metaHoy, necesarioPorDia, diasQuedan, cerrado, faltabaAlCierre,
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

/** La «meta de hoy» del panel, para que Chu diga el mismo número en todas partes. */
async function metaDeHoy(estadisticas, respaldo) {
  try {
    const { datos } = await estadisticas.obtenerDatosRapido();
    const m = estadisticas.calcularMetricas(datos);
    if (m?.metaHoy == null) return { porDia: respaldo.necesario, ...respaldo };
    return { necesario: m.metaHoy, porDia: m.necesarioPorDia ?? respaldo.porDia ?? respaldo.necesario, diasQuedan: m.diasQuedan };
  } catch { return { porDia: respaldo.necesario, ...respaldo }; }
}

/**
 * Con la caja abierta, el total de hoy sale de «venta por producto». Si otro informe lo leyó
 * más tarde, la tarjeta «Hoy» toma esa misma cifra para que las dos digan lo mismo.
 * No toca un día que VectorPOS ya cerró (ese lo manda «ventas generales»).
 */
function ponerHoyEnVivo(datos, total, fecha) {
  if (!datos || datos.hoy !== fecha || !(total >= 0)) return false;
  const fila = datos.serie.find(d => d.fecha === fecha);
  if (fila && !fila.enVivo && fila.totalVentas > 0) return false;
  if (fila) Object.assign(fila, { totalVentas: total, enVivo: true });
  else datos.serie.push({ fecha, totalVentas: total, tickets: 0, efectivo: 0, bancolombia: 0, nequi: 0, enVivo: true });
  return true;
}

/** La meta del día en número: la del panel; si no se puede calcular, la meta del mes ÷ días del mes. */
async function metaDelDia(estadisticas, { meta, diasEnMes }) {
  const fija = Math.round(meta / diasEnMes);
  return (await metaDeHoy(estadisticas, { necesario: fija })).necesario || fija;
}

/**
 * La meta de hoy por partes: la normal del día (meta del mes ÷ días), lo atrasado del mes que se suma hoy
 * (o lo adelantado que se descuenta) y lo vendido hasta ayer. Sin datos: la meta del mes ÷ días, sin mes.
 */
async function detalleMetaHoy(estadisticas, { meta, diasEnMes }) {
  const fija = Math.round(meta / diasEnMes);
  let m = null;
  try { m = estadisticas.calcularMetricas((await estadisticas.obtenerDatosRapido()).datos); } catch { m = null; }
  if (m?.metaHoy == null) {
    return { metaHoy: fija, base: fija, atrasado: 0, adelantado: 0, diasQuedan: null, metaMensual: meta, cerrado: null, diasCerrados: 0, nombreMes: '' };
  }
  const base = m.metaDiaria || fija;
  return {
    metaHoy: m.metaHoy, base,
    atrasado: Math.max(0, m.metaHoy - base), adelantado: Math.max(0, base - m.metaHoy),
    diasQuedan: m.diasQuedan, metaMensual: m.metaMensual || meta,
    cerrado: m.cerrado ?? null, diasCerrados: Math.max(0, (m.diaActual || 1) - 1), nombreMes: m.nombreMesActual || '',
  };
}

const $ = (n) => '$' + Math.round(n || 0).toLocaleString('es-CO');
const barraMeta = (pct) => { const b = Math.min(10, Math.max(0, Math.round(pct / 10))); return '🟩'.repeat(b) + '⬜'.repeat(10 - b); };

/** Bloque de Telegram con la meta de hoy explicada y el mes completo. `cerrado`: el día ya terminó. */
function textoMetaHoy(d, total, { cerrado = false } = {}) {
  const pct = d.metaHoy > 0 ? Math.round((total / d.metaHoy) * 100) : 100;
  let t = `\n🎯 *META DE HOY: ${$(d.metaHoy)}*\n`;
  if (d.atrasado > 0) t += `   ├ Meta normal del día: ${$(d.base)}\n   └ Atrasado del mes: ${$(d.atrasado)}\n`;
  else if (d.adelantado > 0) t += `   _Meta normal ${$(d.base)} − vas adelantado ${$(d.adelantado)}_\n`;
  t += `${barraMeta(pct)} ${Math.min(pct, 999)}%\n`;
  const falta = d.metaHoy - total;
  if (d.metaHoy === 0) t += `🏆 *Meta del mes cumplida:* hoy todo es ganancia extra\n`;
  else if (falta > 0) {
    t += `⏳ ${cerrado ? 'Faltaron' : 'Faltan'} *${$(falta)}* para ponerte al día\n`;
    if (d.atrasado > 0) t += total >= d.base ? `✅ La meta normal del día ya se pasó (${$(d.base)})\n` : `🔸 Para la meta normal del día ${cerrado ? 'faltaron' : 'faltan'} ${$(d.base - total)}\n`;
  } else t += `🏆 *¡Meta de hoy cumplida!* +${$(-falta)}\n`;

  if (d.cerrado != null) {
    const vendido = d.cerrado + total;
    const faltaMes = Math.max(0, d.metaMensual - vendido);
    t += `\n📆 *${(d.nombreMes || 'mes').toUpperCase()} · META ${$(d.metaMensual)}*\n`;
    t += `💰 Vendido: *${$(vendido)}* (${Math.round((vendido / d.metaMensual) * 100)}%)\n`;
    t += faltaMes > 0 ? `📉 Falta para ${$(d.metaMensual)}: *${$(faltaMes)}*\n` : `🏆 *Meta del mes cumplida* (+${$(vendido - d.metaMensual)})\n`;
    if (d.diasCerrados > 0) t += `📊 Promedio por día: ${$(d.cerrado / d.diasCerrados)} _(${d.diasCerrados} días cerrados)_\n`;
    if (faltaMes > 0 && d.diasQuedan) t += `📌 Necesario por día: *${$(faltaMes / d.diasQuedan)}* _(${d.diasQuedan} días, contando hoy)_\n`;
  }
  return t;
}

/** Dos líneas para el aviso de cada venta. */
function textoMetaCorta(d, total) {
  const pct = d.metaHoy > 0 ? Math.round((total / d.metaHoy) * 100) : 100;
  let t = `${barraMeta(pct)} ${Math.min(pct, 999)}% de la meta de hoy (${$(d.metaHoy)})\n`;
  if (d.atrasado > 0) t += `_${$(d.base)} del día + ${$(d.atrasado)} atrasados_${total >= d.base ? ' · ✅ meta normal del día ya se pasó' : ''}\n`;
  if (d.cerrado != null) {
    const vendido = d.cerrado + total;
    const faltaMes = Math.max(0, d.metaMensual - vendido);
    t += `📆 Mes: ${$(vendido)} de ${$(d.metaMensual)}${faltaMes > 0 ? ` · faltan ${$(faltaMes)}` : ' · 🏆 cumplida'}\n`;
  }
  return t;
}

/**
 * Rango que llega hasta hoy con la caja de hoy abierta: VectorPOS aún no reparte lo de hoy por cajero, medio
 * de pago ni tickets. Devuelve lo de hoy aparte y el promedio por ticket con lo ya repartido.
 */
function cajaAbiertaEnRango({ total, totalDeCajeros, ticketsDeCajeros, ventas = [], hoy, desde, hasta }) {
  const repartido = ticketsDeCajeros > 0 && totalDeCajeros > 0;
  const hoyCerrado = ventas.some((v) => v.fecha === hoy && v.totalVentas > 0);
  const abierta = repartido && desde < hoy && hasta >= hoy && !hoyCerrado && total > totalDeCajeros;
  const base = repartido ? totalDeCajeros : total;
  return {
    abierta, hoy: abierta ? Math.round(total - totalDeCajeros) : 0, base,
    promedioTicket: ticketsDeCajeros > 0 ? Math.round(base / ticketsDeCajeros) : 0,
  };
}

module.exports = { cajaAbiertaEnRango, detalleMetaHoy, textoMetaHoy, textoMetaCorta, metaDelDia, ponerHoyEnVivo, calcularMetricas, sumarDias, diasEnMes, MESES, metaDeHoy };
