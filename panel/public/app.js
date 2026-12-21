/* global Chart */
const $ = id => document.getElementById(id);
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DIAS_CORTOS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

const pesos = n => '$' + Math.round(n || 0).toLocaleString('es-CO');
function pesosCorto(n) {
  const v = Math.round(n || 0);
  if (Math.abs(v) >= 1e6) return '$' + (v / 1e6).toLocaleString('es-CO', { maximumFractionDigits: 1 }) + ' M';
  if (Math.abs(v) >= 1e3) return '$' + Math.round(v / 1e3).toLocaleString('es-CO') + ' mil';
  return '$' + v;
}
const horaTxt = h => (h === 0 ? '12am' : h < 12 ? `${h}am` : h === 12 ? '12pm' : `${h - 12}pm`);
const nombreMes = ym => { const [a, m] = ym.split('-').map(Number); return `${cap(MESES[m - 1])} ${a}`; };
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function colores() {
  const cs = getComputedStyle(document.documentElement);
  const v = k => cs.getPropertyValue(k).trim();
  return {
    texto: v('--texto'), texto2: v('--texto-2'), grilla: v('--grilla'), superficie: v('--superficie'),
    s1: v('--serie-1'), s1s: v('--serie-1-suave'), s2: v('--serie-2'), s3: v('--serie-3'), s4: v('--serie-4'),
  };
}

const graficas = {};
function dibujar(id, config) {
  graficas[id]?.destroy();
  graficas[id] = new Chart($(id), config);
}

function base(c, { ejeX = true, leyenda = false } = {}) {
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  Chart.defaults.color = c.texto2;
  return {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: leyenda, labels: { color: c.texto, usePointStyle: true, boxWidth: 8, boxHeight: 8 } },
      tooltip: { callbacks: { label: ctx => `${ctx.dataset.label ? ctx.dataset.label + ': ' : ''}${pesos(ctx.parsed.y ?? ctx.parsed)}` } },
    },
    scales: {
      x: { display: ejeX, grid: { display: false }, ticks: { color: c.texto2, maxRotation: 0, autoSkipPadding: 8 } },
      y: { beginAtZero: true, grid: { color: c.grilla }, border: { display: false }, ticks: { color: c.texto2, callback: v => pesosCorto(v), maxTicksLimit: 5 } },
    },
  };
}

function kpi(t, v, d, clase = '') {
  return `<div class="kpi"><div class="t">${esc(t)}</div><div class="v">${esc(v)}</div><div class="d ${clase}">${esc(d)}</div></div>`;
}

function render(datos) {
  const m = datos.metricas;
  const c = colores();
  const mesLargo = cap(m.nombreMesActual);
  const actualizado = datos.ultimaSync ? new Date(datos.ultimaSync).toLocaleString('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—';
  $('subtitulo').textContent = `${nombreMes(datos.mes)} · datos de VectorPOS actualizados ${actualizado}`;

  const ritmoOk = m.totalMes / m.metaMensual >= m.diaActual / m.diasMes;
  const varClase = m.variacionMismaFecha >= 0 ? 'bueno' : 'malo';
  const primero = datos.esMesActual
    ? kpi('Hoy', pesosCorto(m.totalHoy), `${m.ticketsHoy} tickets`)
    : kpi('Mejor día', pesosCorto(m.mejorDiaMes.total), m.mejorDiaMes.fecha ? `día ${Number(m.mejorDiaMes.fecha.slice(8))}` : '—');
  $('kpis').innerHTML =
    primero +
    kpi(datos.esMesActual ? `Mes (${m.diaActual}/${m.diasMes} días)` : 'Total del mes', pesosCorto(m.totalMes), `${m.pctMeta}% de la meta`, m.pctMeta >= 100 ? 'bueno' : '') +
    (datos.esMesActual
      ? kpi('Proyección de cierre', pesosCorto(m.proyeccion), m.proyeccion >= m.metaMensual ? 'Alcanza la meta' : `Faltarían ${pesosCorto(m.metaMensual - m.proyeccion)}`, m.proyeccion >= m.metaMensual ? 'bueno' : 'malo')
      : kpi('Meta del mes', pesosCorto(m.metaMensual), m.totalMes >= m.metaMensual ? 'Cumplida' : `Faltaron ${pesosCorto(m.metaMensual - m.totalMes)}`, m.totalMes >= m.metaMensual ? 'bueno' : 'malo')) +
    kpi(`vs ${m.nombreMesAnt}`, `${m.variacionMismaFecha >= 0 ? '+' : ''}${m.variacionMismaFecha}%`, 'a la misma fecha', varClase) +
    kpi('Ticket promedio', pesosCorto(m.ticketPromedio), `${m.ticketsMes} tickets`);

  const pct = Math.min(100, m.pctMeta);
  $('lleno').style.width = pct + '%';
  $('raya').style.left = `calc(${Math.min(100, (m.diaActual / m.diasMes) * 100)}% - 1px)`;
  $('raya').hidden = !datos.esMesActual;
  $('notaMeta').textContent = datos.esMesActual
    ? `Meta ${pesos(m.metaMensual)} · llevas ${m.pctMeta}%; la raya marca dónde deberías ir hoy (${Math.round(m.diaActual / m.diasMes * 100)}%). ${ritmoOk ? 'Vas por encima del ritmo.' : `Necesitas ${pesos(Math.max(0, (m.metaMensual - m.totalMes) / Math.max(1, m.diasMes - m.diaActual + 1)))} por día para cumplir.`}`
    : `Meta ${pesos(m.metaMensual)} · el mes cerró en ${m.pctMeta}%.`;

  // Ventas por día del mes vs meta
  const dias = m.diasDelMes;
  dibujar('gVentas', {
    data: {
      labels: dias.map(d => Number(d.fecha.slice(8))),
      datasets: [
        { type: 'bar', label: 'Ventas', data: dias.map(d => d.total), backgroundColor: dias.map(d => (d.total >= m.metaDiaria ? c.s1 : c.s1s)), borderRadius: 4, borderSkipped: 'bottom', categoryPercentage: 0.9, barPercentage: 0.95 },
        { type: 'line', label: 'Meta diaria', data: dias.map(() => m.metaDiaria), borderColor: c.texto, borderWidth: 2, borderDash: [6, 5], pointRadius: 0, pointHitRadius: 0, pointStyle: 'line' },
      ],
    },
    options: { ...base(c, { leyenda: true }), plugins: { ...base(c, { leyenda: true }).plugins, tooltip: { callbacks: { title: it => `Día ${it[0].label}`, label: ctx => `${ctx.dataset.label}: ${pesos(ctx.parsed.y)}` } } } },
  });
  const diasMeta = dias.filter(d => d.total >= m.metaDiaria).length;
  $('resVentas').textContent = `${diasMeta} de ${dias.length} días llegaron a la meta diaria (${pesosCorto(m.metaDiaria)}).`;

  // Acumulado vs mes anterior
  const etiquetas = Array.from({ length: m.diasMes }, (_, i) => i + 1);
  const ultimo = m.acumActual[m.acumActual.length - 1] || 0;
  const proy = datos.esMesActual && m.diaActual < m.diasMes
    ? etiquetas.map(d => (d < m.diaActual ? null : d === m.diaActual ? ultimo : ultimo + ((m.proyeccion - ultimo) * (d - m.diaActual)) / (m.diasMes - m.diaActual)))
    : [];
  dibujar('gComparativo', {
    type: 'line',
    data: {
      labels: etiquetas,
      datasets: [
        { label: mesLargo, data: m.acumActual, borderColor: c.s1, backgroundColor: c.s1, borderWidth: 2.5, pointRadius: 0, tension: 0.25 },
        { label: cap(m.nombreMesAnt), data: m.acumAnt.slice(0, m.diasMes), borderColor: c.s2, backgroundColor: c.s2, borderWidth: 2.5, pointRadius: 0, tension: 0.25 },
        ...(proy.length ? [{ label: 'Proyección', data: proy, borderColor: c.s1, borderDash: [3, 5], borderWidth: 2, pointRadius: 0, pointStyle: 'line' }] : []),
        { label: 'Meta', data: etiquetas.map(() => m.metaMensual), borderColor: c.texto, borderDash: [6, 5], borderWidth: 1.5, pointRadius: 0, pointStyle: 'line' },
      ],
    },
    options: { ...base(c, { leyenda: true }), plugins: { ...base(c, { leyenda: true }).plugins, tooltip: { callbacks: { title: it => `Día ${it[0].label}`, label: ctx => (ctx.parsed.y == null ? null : `${ctx.dataset.label}: ${pesos(ctx.parsed.y)}`) } } } },
  });
  $('resComparativo').textContent = `Al día ${m.diaActual}: ${pesosCorto(ultimo)} · ${m.variacionMismaFecha >= 0 ? '+' : ''}${m.variacionMismaFecha}% vs ${m.nombreMesAnt}.${datos.esMesActual ? ` Proyección ${pesosCorto(m.proyeccion)}.` : ''}`;

  // Ventas por mes
  const meses = datos.meses;
  dibujar('gMeses', {
    type: 'bar',
    data: { labels: meses.map(x => cap(MESES[Number(x.mes.slice(5)) - 1]).slice(0, 3) + ' ' + x.mes.slice(2, 4)), datasets: [{ label: 'Ventas', data: meses.map(x => x.total), backgroundColor: meses.map(x => (x.mes === datos.mes ? c.s1 : c.s1s)), borderRadius: 4, borderSkipped: 'bottom' }] },
    options: base(c),
  });
  const mejorMes = meses.reduce((a, b) => (b.total > (a?.total || 0) ? b : a), null);
  $('resMeses').textContent = mejorMes ? `Mejor mes: ${nombreMes(mejorMes.mes)} con ${pesosCorto(mejorMes.total)}.` : 'Aún sin meses guardados.';

  // Cajeros
  const cajeros = m.cajeros;
  const totalCaj = cajeros.reduce((s, x) => s + x.total, 0) || 1;
  dibujar('gCajeros', {
    type: 'bar',
    data: { labels: cajeros.map(x => x.cajero), datasets: [{ label: 'Ventas', data: cajeros.map(x => x.total), backgroundColor: c.s1, borderRadius: 4, borderSkipped: 'left', maxBarThickness: 28 }] },
    options: {
      ...base(c), indexAxis: 'y',
      scales: { x: { beginAtZero: true, grid: { color: c.grilla }, border: { display: false }, ticks: { callback: v => pesosCorto(v), maxTicksLimit: 4 } }, y: { grid: { display: false }, ticks: { color: c.texto } } },
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => { const x = cajeros[ctx.dataIndex]; return `${pesos(x.total)} · ${Math.round(x.total / totalCaj * 100)}% · ${x.tickets} tickets`; } } } },
    },
  });
  $('resCajeros').textContent = cajeros[0] ? `${cajeros[0].cajero} lidera con ${Math.round(cajeros[0].total / totalCaj * 100)}% de las ventas.` : 'Sin datos de cajeros en este mes.';

  // Medios de pago
  const pagos = m.pagos.filter(p => p.valor > 0);
  const totalPagos = pagos.reduce((s, p) => s + p.valor, 0) || 1;
  dibujar('gPagos', {
    type: 'doughnut',
    data: { labels: pagos.map(p => p.nombre), datasets: [{ data: pagos.map(p => p.valor), backgroundColor: [c.s1, c.s2, c.s3, c.s4], borderColor: c.superficie, borderWidth: 2 }] },
    options: {
      responsive: true, maintainAspectRatio: false, cutout: '62%',
      plugins: {
        legend: { position: 'right', labels: { color: c.texto, usePointStyle: true, boxWidth: 8, boxHeight: 8, generateLabels: ch => ch.data.labels.map((l, i) => ({ text: `${l} ${Math.round(pagos[i].valor / totalPagos * 100)}%`, fillStyle: ch.data.datasets[0].backgroundColor[i], strokeStyle: 'transparent', fontColor: c.texto, pointStyle: 'circle', index: i })) } },
        tooltip: { callbacks: { label: ctx => `${ctx.label}: ${pesos(ctx.parsed)} (${Math.round(ctx.parsed / totalPagos * 100)}%)` } },
      },
    },
  });
  const digital = pagos.filter(p => p.nombre === 'Bancolombia' || p.nombre === 'Nequi').reduce((s, p) => s + p.valor, 0);
  $('resPagos').textContent = pagos.length ? `Transferencias: ${Math.round(digital / totalPagos * 100)}% de lo cobrado.` : 'Sin datos de pagos.';

  // Horas
  const horas = m.horas;
  const pico = horas.reduce((a, b) => (b.promedio > (a?.promedio || 0) ? b : a), null);
  dibujar('gHoras', {
    type: 'bar',
    data: { labels: horas.map(h => horaTxt(h.hora)), datasets: [{ label: 'Promedio por día', data: horas.map(h => h.promedio), backgroundColor: horas.map(h => (h === pico ? c.s1 : c.s1s)), borderRadius: 4, borderSkipped: 'bottom' }] },
    options: base(c),
  });
  $('resHoras').textContent = pico ? `Últimos 30 días · la hora pico es ${horaTxt(pico.hora)} (${pesosCorto(pico.promedio)} en promedio).` : 'Sin datos por hora.';

  // Días de la semana
  const orden = [1, 2, 3, 4, 5, 6, 0].map(d => m.porDiaSemana.find(x => x.dia === d) || { dia: d, promedio: 0 });
  const mejor = orden.reduce((a, b) => (b.promedio > a.promedio ? b : a));
  dibujar('gSemana', {
    type: 'bar',
    data: { labels: orden.map(d => DIAS_CORTOS[d.dia]), datasets: [{ label: 'Promedio', data: orden.map(d => d.promedio), backgroundColor: orden.map(d => (d === mejor ? c.s1 : c.s1s)), borderRadius: 4, borderSkipped: 'bottom' }] },
    options: base(c),
  });
  $('resSemana').textContent = mejor.promedio ? `Últimas 12 semanas · el mejor día es ${DIAS[mejor.dia]} (${pesosCorto(mejor.promedio)}).` : 'Sin datos suficientes.';

  // Tabla
  $('tablaDias').innerHTML = datos.dias.map(d => {
    const fecha = new Date(d.fecha + 'T12:00:00Z');
    const etiqueta = `${DIAS_CORTOS[fecha.getUTCDay()]} ${fecha.getUTCDate()}`;
    return `<tr><td>${etiqueta}</td><td class="${d.totalVentas >= m.metaDiaria ? 'meta-si' : ''}">${pesos(d.totalVentas)}</td><td>${d.tickets}</td>` +
      `<td>${d.tickets ? pesos(d.totalVentas / d.tickets) : '—'}</td><td>${pesos(d.efectivo)}</td><td>${pesos(d.bancolombia)}</td><td>${pesos(d.nequi)}</td></tr>`;
  }).join('') || '<tr><td colspan="7">Sin ventas registradas en este mes.</td></tr>';

  $('pie').textContent = `Meta diaria ${pesos(m.metaDiaria)} · los totales en verde llegaron a la meta.`;
}

function aviso(texto) {
  $('aviso').textContent = texto;
  $('aviso').hidden = false;
  $('contenido').hidden = true;
}

let ultimoDatos = null;
async function cargar() {
  const mes = $('mes').value;
  const r = await fetch(`/api/datos${mes ? `?mes=${mes}` : ''}`, { credentials: 'same-origin' });
  if (r.status === 401) { location.href = '/login'; return; }
  const datos = await r.json();
  if (datos.vacio || (datos.metricas && !datos.dias.length && !datos.meses.length)) {
    aviso('Aún no hay datos guardados. El bot los envía a esta base de datos cada 45 minutos; revisa con /historico en Telegram.');
    $('subtitulo').textContent = 'Esperando la primera sincronización';
    return;
  }
  if (datos.error) { aviso(datos.error); return; }
  $('aviso').hidden = true;
  $('contenido').hidden = false;
  ultimoDatos = datos;
  render(datos);
}

async function cargarMeses() {
  const r = await fetch('/api/meses', { credentials: 'same-origin' });
  if (r.status === 401) { location.href = '/login'; return; }
  const meses = await r.json();
  const actual = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }).slice(0, 7);
  const lista = meses.map(x => x.mes);
  if (!lista.includes(actual)) lista.unshift(actual);
  $('mes').innerHTML = lista.map(x => `<option value="${x}">${nombreMes(x)}</option>`).join('');
}

$('mes').addEventListener('change', cargar);
$('recargar').addEventListener('click', cargar);
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => ultimoDatos && render(ultimoDatos));

(async () => {
  try {
    await cargarMeses();
    await cargar();
  } catch (e) {
    aviso('No pude cargar los datos. Revisa que el panel esté conectado a la base de datos.');
  }
})();
