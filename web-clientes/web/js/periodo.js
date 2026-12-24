// Filtro por período: «Todos» (todo el año), uno o varios meses, o un rango Desde/Hasta.
// Las cifras salen del histórico exacto (PostgreSQL) y se calculan aquí mismo: cambiar de mes es instantáneo.
import { pedirBot } from './chu-api.js';
import { ventasPeriodo, ventasPorMes, barrasHorizontales, horasPico, pesos } from './graficas.js';
import { exportarExcel } from './exportar.js';

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const CORTO = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const hoyCO = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
const mm = (n) => String(n).padStart(2, '0');

function guardado(anio) { try { return JSON.parse(localStorage.getItem(`chu_historial_${anio}`) || 'null'); } catch { return null; } }
function guardar(d) { try { localStorage.setItem(`chu_historial_${d.anio}`, JSON.stringify(d)); } catch { /* sin espacio */ } }

/**
 * @param h          creador de elementos de la página
 * @param alCambiar  (esMesActual) => void — la vista de Resumen muestra sus gráficas del mes o las del período
 */
export function montarPeriodo(h, alCambiar) {
  const hoy = hoyCO();
  const anioActual = Number(hoy.slice(0, 4)), mesActual = Number(hoy.slice(5, 7));
  let anio = anioActual;
  let sel = new Set([mesActual]);
  let datos = guardado(anio);

  const chipTodos = h('button', { type: 'button', class: 'chip-mes', onclick: () => elegirTodos() }, 'Todos');
  const chips = MESES.map((m, i) => h('button', { type: 'button', class: 'chip-mes', 'aria-pressed': 'false', onclick: () => alternar(i + 1) },
    h('span', { class: 'solo-ancho' }, m), h('span', { class: 'solo-angosto' }, CORTO[i])));
  const opciones = () => MESES.map((m, i) => h('option', { value: String(i + 1) }, m));
  const desde = h('select', { 'aria-label': 'Desde', onchange: () => rango() }, opciones());
  const hasta = h('select', { 'aria-label': 'Hasta', onchange: () => rango() }, opciones());
  const selAnio = h('select', { 'aria-label': 'Año', class: 'sel-anio', onchange: () => cambiarAnio(Number(selAnio.value)) }, h('option', { value: String(anio) }, String(anio)));
  const estado = h('p', { class: 'periodo-ayuda' }, 'Toca varios meses para sumarlos, o elige un rango con Desde/Hasta. «Descargar Excel» baja lo elegido + inventario + clientes.');
  const TEXTO_EXCEL = 'Descargar Excel';
  const botonExcel = h('button', { type: 'button', class: 'secundario chico boton-excel', onclick: () => bajarExcel() }, TEXTO_EXCEL);

  const barra = h('div', { class: 'periodo' },
    h('div', { class: 'chips-meses', role: 'group', 'aria-label': 'Meses' }, chipTodos, ...chips),
    h('div', { class: 'periodo-rango' },
      h('label', {}, 'Desde ', desde), h('label', {}, 'Hasta ', hasta), h('label', { class: 'lbl-anio', hidden: true }, 'Año ', selAnio), botonExcel),
    estado);

  const kpis = h('div', { class: 'kpis kpis-periodo' });
  const graficas = h('div', { class: 'graficas' });
  const vista = h('div', { class: 'periodo-vista', hidden: true }, kpis, graficas);

  const esMesActual = () => anio === anioActual && sel.size === 1 && sel.has(mesActual);
  const conDatos = (m) => !!datos?.dias.some((d) => d[0].startsWith(`${anio}-${mm(m)}`));
  const futuro = (m) => anio > anioActual || (anio === anioActual && m > mesActual);

  const todosActivo = () => !esMesActual() && sel.size > 1 && MESES.every((_, i) => sel.has(i + 1) || futuro(i + 1) || (datos && !conDatos(i + 1)));
  function pintarBarra() {
    const todos = todosActivo();
    chipTodos.setAttribute('aria-pressed', String(todos));
    chips.forEach((c, i) => {
      c.setAttribute('aria-pressed', String(sel.has(i + 1)));
      c.disabled = futuro(i + 1) || (!!datos && !conDatos(i + 1) && !(anio === anioActual && i + 1 === mesActual));
    });
    const lista = [...sel].sort((a, b) => a - b);
    desde.value = String(lista[0] || 1); hasta.value = String(lista.at(-1) || 1);
  }

  function aplicar() {
    pintarBarra();
    const actual = esMesActual();
    vista.hidden = actual;
    alCambiar(actual);
    if (actual) { estado.textContent = 'Toca varios meses para sumarlos, o elige un rango con Desde/Hasta. «Descargar Excel» baja lo elegido + inventario + clientes.'; return; }
    if (!datos) { estado.textContent = 'Cargando el histórico de ventas…'; kpis.replaceChildren(...Array.from({ length: 4 }, () => h('div', { class: 'kpi esqueleto-kpi' }))); graficas.replaceChildren(); return; }
    pintarPeriodo();
  }

  function alternar(m) {
    if ((esMesActual() && m !== mesActual) || todosActivo()) sel = new Set([m]);
    else if (sel.has(m) && sel.size > 1) sel.delete(m);
    else sel.add(m);
    if (!sel.size) sel = new Set([mesActual]);
    aplicar();
  }
  function elegirTodos() {
    sel = new Set(MESES.map((_, i) => i + 1).filter((m) => !futuro(m) && (!datos || conDatos(m))));
    if (!sel.size) sel = new Set([mesActual]);
    aplicar();
  }
  function rango() {
    let a = Number(desde.value), b = Number(hasta.value);
    if (a > b) [a, b] = [b, a];
    sel = new Set(Array.from({ length: b - a + 1 }, (_, i) => a + i).filter((m) => !futuro(m)));
    if (!sel.size) sel = new Set([mesActual]);
    aplicar();
  }
  async function cambiarAnio(n) {
    anio = n;
    datos = guardado(anio);
    sel = new Set(anio === anioActual ? [mesActual] : MESES.map((_, i) => i + 1));
    aplicar();
    await cargar();
  }

  async function cargar() {
    try {
      const d = await (await pedirBot(`/api/panel/historial?anio=${anio}`)).json();
      if (d.anio !== anio) return;
      datos = d; guardar(d);
      selAnio.replaceChildren(...(d.anios?.length ? d.anios : [anio]).map((a) => h('option', { value: String(a) }, String(a))));
      selAnio.value = String(anio);
      selAnio.closest('label').hidden = (d.anios?.length || 1) < 2;
      aplicar();
    } catch (err) {
      if (!esMesActual()) estado.textContent = datos ? `${err.message} Mostrando lo último guardado.` : err.message;
    }
  }

  function nombrePeriodo(meses) {
    return meses.length === 12 || (meses.length > 1 && meses.length === MESES.filter((_, i) => !futuro(i + 1) && conDatos(i + 1)).length)
      ? `Todo ${anio}` : meses.length === 1 ? `${MESES[meses[0] - 1]} ${anio}` : meses.length > 2 && meses.at(-1) - meses[0] === meses.length - 1
        ? `${MESES[meses[0] - 1]} a ${MESES[meses.at(-1) - 1]} ${anio}` : meses.map((m) => CORTO[m - 1]).join(' + ') + ` ${anio}`;
  }

  // ── Excel del período elegido (+ inventario y clientes) ──
  async function bajarExcel() {
    if (botonExcel.disabled) return;
    botonExcel.disabled = true;
    const poner = (t) => { botonExcel.textContent = t; };
    try {
      if (!datos) { poner('Cargando ventas…'); await cargar(); }
      if (!datos) throw new Error('No pude cargar el histórico de ventas. Intenta de nuevo.');
      const meses = [...sel].sort((a, b) => a - b);
      const r = await exportarExcel({ anio, meses, datos, nombre: nombrePeriodo(meses) }, poner);
      poner('✓ Descargado');
      if (!r.inventario) estado.textContent = 'Excel descargado. El inventario no se pudo leer ahora; vuelve a intentarlo en un minuto para incluirlo.';
    } catch (err) {
      estado.textContent = err.message || 'No pude armar el Excel.';
      poner(TEXTO_EXCEL);
    } finally {
      setTimeout(() => { botonExcel.disabled = false; poner(TEXTO_EXCEL); }, 2500);
    }
  }

  // ── Cifras y gráficas del período ──
  let ultimoPintado = null;
  function pintarPeriodo() {
    const meses = [...sel].sort((a, b) => a - b);
    const claves = new Set(meses.map((m) => `${anio}-${mm(m)}`));
    const dias = datos.dias.filter((d) => claves.has(d[0].slice(0, 7))).map(([fecha, total, tickets, ef, bc, nq]) => ({ fecha, total, tickets, ef, bc, nq }));
    const total = dias.reduce((a, d) => a + d.total, 0);
    const tickets = dias.reduce((a, d) => a + d.tickets, 0);
    const conVentas = dias.filter((d) => d.total > 0);
    const porMes = meses.map((m) => {
      const k = `${anio}-${mm(m)}`;
      return { mes: k, corto: CORTO[m - 1], largo: `${MESES[m - 1]} ${anio}`, total: dias.filter((d) => d.fecha.startsWith(k)).reduce((a, d) => a + d.total, 0) };
    });
    const nombre = nombrePeriodo(meses);
    const incluyeHoy = claves.has(hoy.slice(0, 7));
    estado.textContent = `${nombre} · ${conVentas.length} días con ventas · cifras exactas del histórico${incluyeHoy ? ' (hoy se suma cada 45 min)' : ''}.`;

    const tile = (t, v, d) => h('div', { class: 'kpi' }, h('span', { class: 'kpi-titulo' }, t), h('strong', { class: 'kpi-valor' }, v), d ? h('span', { class: 'kpi-detalle' }, d) : null);
    const mejorMes = porMes.reduce((m, x) => (x.total > (m?.total ?? -1) ? x : m), null);
    const mejorDia = conVentas.reduce((m, x) => (x.total > (m?.total ?? -1) ? x : m), null);
    kpis.replaceChildren(
      tile(`Ventas · ${nombre}`, pesos(total), `${tickets.toLocaleString('es-CO')} ventas`),
      tile('Ticket promedio', pesos(tickets ? total / tickets : 0), 'por venta'),
      tile('Promedio por día', pesos(conVentas.length ? total / conVentas.length : 0), `en ${conVentas.length} días con ventas`),
      meses.length > 1
        ? tile('Mejor mes', mejorMes ? pesos(mejorMes.total) : '—', mejorMes ? mejorMes.largo : '')
        : tile('Mejor día', mejorDia ? pesos(mejorDia.total) : '—', mejorDia ? new Date(mejorDia.fecha + 'T12:00:00').toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' }) : ''),
    );

    // Cajeros y horas del período (sumados por mes en el servidor)
    const cajMap = new Map();
    for (const [mes, cajero, t, tk] of datos.cajeros) if (claves.has(mes)) { const c = cajMap.get(cajero) || { total: 0, tickets: 0 }; c.total += t; c.tickets += tk; cajMap.set(cajero, c); }
    const cajeros = [...cajMap].map(([nombre, c]) => ({ nombre, valor: c.total, detalle: `${c.tickets} ventas · ticket ${pesos(c.tickets ? c.total / c.tickets : 0)}` })).sort((a, b) => b.valor - a.valor);
    const pagos = [['Efectivo', 'ef'], ['Bancolombia', 'bc'], ['Nequi', 'nq']].map(([n, k]) => ({ nombre: n, valor: dias.reduce((a, d) => a + d[k], 0) })).filter((p) => p.valor > 0).sort((a, b) => b.valor - a.valor);
    // Las horas pueden empezar después que los días: el promedio se saca solo con los días que tienen horas
    const diasConHoras = conVentas.filter((d) => !datos.horasDesde || d.fecha >= datos.horasDesde).length;
    const horaMap = new Map();
    for (const [mes, hora, t] of datos.horas) if (claves.has(mes)) horaMap.set(hora, (horaMap.get(hora) || 0) + t);
    const horas = [...horaMap].filter(([, t]) => t > 0).sort((a, b) => a[0] - b[0]).map(([hora, t]) => ({ hora, promedio: Math.round(t / Math.max(1, diasConHoras)) }));
    const primerDia = `${anio}-${mm(meses[0])}-01`;
    const notaHoras = datos.horasDesde && datos.horasDesde > primerDia ? ` Las horas tienen datos desde el ${datos.horasDesde} (se siguen completando hacia atrás).` : '';
    const notaCajeros = datos.cajerosDesde && datos.cajerosDesde > primerDia ? `Los cajeros tienen datos desde el ${datos.cajerosDesde} (se siguen completando hacia atrás).` : '';

    const figs = [];
    if (meses.length > 1) figs.push(['Ventas por mes', (W) => ventasPorMes(porMes, W), mejorMes ? `El mejor mes fue ${mejorMes.largo} con ${pesos(mejorMes.total)}.` : '']);
    if (dias.length && dias.length <= 92) figs.push([`Ventas por día · ${nombre}`, (W) => ventasPeriodo(dias, W), mejorDia ? `Mejor día: ${pesos(mejorDia.total)} (${mejorDia.fecha}).` : '']);
    if (cajeros.length) figs.push([`Cajeros · ${nombre}`, (W) => barrasHorizontales(cajeros, { etiqueta: `Ventas por cajero, ${nombre}` }, W), notaCajeros]);
    if (pagos.length) figs.push([`Medios de pago · ${nombre}`, (W) => barrasHorizontales(pagos, { etiqueta: `Medios de pago, ${nombre}` }, W), '']);
    if (horas.length) figs.push([`Horas pico · ${nombre}`, (W) => horasPico({ horas }, W), 'Venta promedio por día en cada hora.' + notaHoras]);
    if (!dias.length) figs.push(['Sin ventas', null, 'No hay ventas guardadas en ese período.']);

    graficas.replaceChildren(...figs.map(([titulo, dibujo, nota]) => {
      const fig = h('figure', { class: 'grafica' }, h('figcaption', { class: 'grafica-titulo' }, titulo), h('div', { class: 'grafica-lienzo' }), h('p', { class: 'grafica-nota' }, nota));
      fig._dibujo = dibujo;
      return fig;
    }));
    ultimoPintado = graficas;
    dibujar();
  }

  function dibujar() {
    if (!ultimoPintado || vista.hidden) return;
    for (const fig of graficas.children) {
      const lienzo = fig.querySelector('.grafica-lienzo');
      const W = Math.round(lienzo.clientWidth);
      if (!W || !fig._dibujo || fig.dataset.w === String(W)) continue;
      fig.dataset.w = String(W);
      try { lienzo.replaceChildren(fig._dibujo(Math.max(300, W))); } catch { lienzo.replaceChildren(h('p', { class: 'nada' }, 'Sin datos suficientes.')); }
    }
  }
  let t = null;
  window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(dibujar, 150); });

  aplicar();
  cargar();
  return { barra, vista, dibujar };
}
