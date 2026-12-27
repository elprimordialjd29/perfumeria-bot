// Pestaña «Reportes» (solo administrador): cifras, gráficas e informes de Chu (VectorPOS).
// Rápida: muestra al instante lo último que se vio (guardado en este equipo y en el bot)
// y actualiza por detrás. Las gráficas se dibujan aquí mismo, en modo oscuro.
import { pedirBot, informeBonito, haceCuanto } from './chu-api.js';
import { ventasPorDia, acumulado, barrasHorizontales, horasPico, diasSemana, pesos, animarCifras } from './graficas.js';
import { montarChu } from './chu.js';
import { montarPeriodo } from './periodo.js';
import { montarDecisiones } from './decisiones.js';
import { ticketPromedio, pagosClaros, mismoCorteAnioPasado } from './recomendaciones.js';

const SECCIONES = [
  ['resumen', 'Resumen'],
  ['decisiones', 'Decisiones'],
  ['ventas', 'Ventas'],
  ['inventario', 'Inventario'],
  ['caja', 'Gastos y caja'],
  ['auditor', 'Contador y auditor'],
];
const INFORMES = {
  ventas: [
    ['1', 'Ventas de hoy', 'Total, productos vendidos y meta del día'],
    ['61', 'Tickets de hoy', 'Venta por venta: hora, quién vendió y cada producto'],
    ['2', 'Ventas del mes', 'Avance de la meta y ranking de cajeros'],
    ['4', 'Últimos 7 días', 'Total, tickets, medios de pago y productos'],
    ['3', 'Mes anterior', 'Cierre completo del mes pasado'],
    ['6', 'Reporte general', 'Ayer, el mes y el inventario en un solo informe'],
    ['14', 'Más vendidos', 'Productos del mes por categoría'],
    ['8', 'Ranking de cajeros', 'Quién vendió más este mes'],
    ['7', 'Quién trabajó hoy', 'Cajeros con ventas hoy'],
    ['9', 'Ventas por hora', 'Horas fuertes y flojas'],
    ['10', 'Medios de pago hoy', 'Efectivo, Bancolombia, Nequi'],
  ],
  inventario: [
    ['15', 'Ventas vs inventario', 'Cuánto dura cada producto'],
    ['16', 'Inventario completo', 'Todo el stock con su valor'],
    ['17', 'Esencias', 'Todas las esencias'],
    ['28', 'Esencias masculinas', ''],
    ['29', 'Esencias femeninas', ''],
    ['30', 'Esencias unisex', ''],
    ['18', 'Envases', 'Frascos, tapas y atomizadores'],
    ['19', 'Originales', 'Perfumes originales'],
  ],
  caja: [
    ['11', 'Caja de hoy', 'Cuadre y medios de pago'],
    ['12', 'Caja 7 días', 'Cierres de la semana'],
    ['13', 'Caja del mes', 'Cierres del mes'],
    ['22', 'Gastos del mes', 'Gastos registrados en VectorPOS'],
    ['23', 'Redes: checklist de hoy', 'Publicaciones del día'],
    ['24', 'Redes: plan de la semana', ''],
  ],
  // Los mismos números del menú de Telegram (diccionario.js en el bot)
  cuentas: [
    ['50', '¿Cómo voy?', 'Metas del día y del mes, lo que se acaba'],
    ['62', 'Tu plata total', 'Cuánto tienes en mercancía y en plata, y lo que has puesto'],
    ['63', 'Valor real del inventario', 'Lo que hay hoy en el local, producto por producto, a lo que pagaste'],
    ['51', 'Cuenta del mes', 'Ganancia real, gastos fijos y equilibrio'],
    ['52', 'Pendientes por anotar', 'Sueldos, arriendo y pagos que faltan en VectorPOS'],
    ['53', 'Mi inversión', 'Lo que has puesto de tu bolsillo'],
  ],
  auditoria: [
    ['54', 'Auditoría', 'Lo que no cuadra, cada cosa con su solución'],
    ['55', 'Auditoría completa', 'Todos los hallazgos, sin recortar'],
  ],
  perdidas: [
    ['56', 'Cuadre de inventario', 'Ventas, compras e inventario desde la primera venta'],
    ['57', 'Pérdida por producto', 'Lo que faltó en los conteos, con su valor y Excel'],
    ['58', 'Descuadre por producto', 'Todo lo que no cruza, producto por producto'],
    ['59', 'Pérdidas en los conteos', 'Faltantes y sobrantes de cada conteo'],
  ],
  ayuda: [
    ['60', 'Diccionario de Chu', 'Todo lo que le puedes preguntar'],
  ],
};
const CLAVE_CACHE = 'chu_metricas_v1';

function leerGuardado() {
  try { return JSON.parse(localStorage.getItem(CLAVE_CACHE) || 'null'); } catch { return null; }
}
function guardar(m) {
  try { localStorage.setItem(CLAVE_CACHE, JSON.stringify({ ...m, guardadoEn: Date.now() })); } catch { /* sin almacenamiento */ }
}

export async function vistaReportes(h, avisar) {
  let seccion = 'resumen';
  try { seccion = localStorage.getItem('chu_seccion') || 'resumen'; } catch { /* nada */ }
  if (!SECCIONES.some(([k]) => k === seccion)) seccion = 'resumen';

  const estado = h('p', { class: 'estado-datos', role: 'status' }, 'Cargando…');
  const botonActualizar = h('button', { type: 'button', class: 'secundario chico', onclick: () => cargar(true) }, 'Actualizar');
  const kpis = h('div', { class: 'kpis' });
  const graficasResumen = h('div', { class: 'graficas' });
  const graficasVentas = h('div', { class: 'graficas' });
  const paneles = {};
  const pestanas = h('div', { class: 'segmentos', role: 'tablist', 'aria-label': 'Secciones de reportes' });

  const dialogo = h('dialog', { class: 'dialogo-informe', 'aria-labelledby': 'titulo-informe' });
  dialogo.addEventListener('close', () => dialogo.replaceChildren());

  // ── Secciones ──
  for (const [clave, nombre] of SECCIONES) {
    pestanas.append(h('button', { type: 'button', role: 'tab', id: `tab-${clave}`, 'aria-controls': `panel-${clave}`, class: 'segmento',
      onclick: () => elegir(clave) }, clave === 'caja' ? ['Gastos', h('span', { class: 'solo-ancho' }, ' y caja')] : clave === 'auditor' ? ['Contador', h('span', { class: 'solo-ancho' }, ' y auditor')] : nombre));
    paneles[clave] = h('section', { role: 'tabpanel', id: `panel-${clave}`, 'aria-labelledby': `tab-${clave}`, class: 'panel-seccion' });
  }
  pestanas.addEventListener('keydown', (ev) => {
    const i = SECCIONES.findIndex(([k]) => k === seccion);
    const n = ev.key === 'ArrowRight' ? i + 1 : ev.key === 'ArrowLeft' ? i - 1 : null;
    if (n == null) return;
    const k = SECCIONES[(n + SECCIONES.length) % SECCIONES.length][0];
    elegir(k); pestanas.querySelector(`#tab-${k}`)?.focus();
  });
  function elegir(clave) {
    seccion = clave;
    try { localStorage.setItem('chu_seccion', clave); } catch { /* nada */ }
    for (const [k] of SECCIONES) {
      const tab = pestanas.querySelector(`#tab-${k}`);
      tab.setAttribute('aria-selected', String(k === clave));
      tab.tabIndex = k === clave ? 0 : -1;
      paneles[k].hidden = k !== clave;
    }
    // En el celular la barra se desliza: que la sección elegida quede a la vista
    requestAnimationFrame(() => {
      const tab = pestanas.querySelector(`#tab-${clave}`);
      if (!tab || pestanas.scrollWidth <= pestanas.clientWidth) return;
      const b = pestanas.getBoundingClientRect(), r = tab.getBoundingClientRect();
      pestanas.scrollLeft += r.left - b.left - (b.width - r.width) / 2;
    });
    dibujarGraficas();
    periodo?.dibujar();
    if (clave === 'decisiones') decisiones.cargar();
  }

  const tarjetasInformes = (lista) => h('div', { class: 'tarjetas-informe' }, lista.map(([op, nombre, desc]) =>
    h('button', { type: 'button', class: 'tarjeta-informe', onclick: () => abrirInforme(op, nombre) },
      h('strong', {}, nombre), desc ? h('span', {}, desc) : null)));

  const figura = (titulo, id) => h('figure', { class: 'grafica', 'data-g': id },
    h('figcaption', { class: 'grafica-titulo' }, titulo), h('div', { class: 'grafica-lienzo' }, h('div', { class: 'esqueleto' })), h('p', { class: 'grafica-nota' }));

  graficasResumen.append(
    figura('Ventas por día · últimos 30 días', 'ventas'),
    figura('Acumulado del mes vs mes anterior', 'comparativo'),
    figura('Cajeros del mes', 'cajeros'),
    figura('Medios de pago del mes', 'pagos'));
  graficasVentas.append(
    figura('Horas pico · promedio por día', 'horas'),
    figura('Días de la semana · promedio', 'semana'));

  // Filtro de período: el mes actual muestra sus gráficas de siempre; otros meses o «Todos», las del período
  let periodo = null;
  periodo = montarPeriodo(h, (mesActual) => {
    graficasResumen.hidden = !mesActual;
    requestAnimationFrame(() => (mesActual ? dibujarGraficas() : periodo?.dibujar()));
  });
  paneles.resumen.append(kpis, periodo.barra, graficasResumen, periodo.vista);
  paneles.ventas.append(graficasVentas, h('h2', { class: 'subtitulo' }, 'Informes de ventas'), tarjetasInformes(INFORMES.ventas));
  paneles.inventario.append(h('p', { class: 'nota' }, 'El inventario se lee completo de VectorPOS y queda listo 10 minutos para todos los informes de esta sección.'), tarjetasInformes(INFORMES.inventario));
  paneles.caja.append(tarjetasInformes(INFORMES.caja));
  paneles.auditor.append(
    h('p', { class: 'nota' }, 'Lo mismo que Chu te responde en Telegram. La primera vez que se lee todo VectorPOS tarda unos 2 minutos.'),
    h('h2', { class: 'subtitulo' }, 'Cuentas y finanzas'), tarjetasInformes(INFORMES.cuentas),
    h('h2', { class: 'subtitulo' }, 'Auditoría'), tarjetasInformes(INFORMES.auditoria),
    h('h2', { class: 'subtitulo' }, 'Inventario y pérdidas'), tarjetasInformes(INFORMES.perdidas),
    h('h2', { class: 'subtitulo' }, 'Ayuda'), tarjetasInformes(INFORMES.ayuda));
  const decisiones = montarDecisiones(h);
  paneles.decisiones.append(decisiones.vista);

  // ── Cifras y gráficas ──
  const horaBogota = (f) => (f ? new Date(f).toLocaleTimeString('es-CO', { timeZone: 'America/Bogota', hour: 'numeric', minute: '2-digit', hour12: true }) : '—');
  let yaAnimado = false;
  function pintar(m) {
    // Meta de hoy acumulativa (la calcula metricas.js): lo que no se vendió antes se suma a hoy. Fija durante el día.
    const necesario = m.metaHoy ?? Math.max(0, (m.metaMensual - (m.totalMes - m.totalHoy)) / Math.max(1, m.diasMes - m.diaActual + 1));
    const pct = Math.min(100, m.pctMeta);
    const ritmo = (m.diaActual / m.diasMes) * 100;
    const tile = (titulo, valor, detalle, extra, clase = '') => h('div', { class: `kpi ${clase}` },
      h('span', { class: 'kpi-titulo' }, titulo), h('strong', { class: 'kpi-valor' }, valor),
      detalle ? h('span', { class: 'kpi-detalle' }, detalle) : null, extra);
    const tileAnio = tile('Mismo mes, año pasado', '…', 'Buscando');
    const varTxt = `${m.variacionMismaFecha >= 0 ? '▲ +' : '▼ '}${m.variacionMismaFecha}%`;
    kpis.replaceChildren(
      tile(`Mes de ${m.nombreMesActual}`, pesos(m.totalMes), `${m.pctMeta}% de la meta de ${pesos(m.metaMensual)} · a hoy debería ir en ${Math.round(ritmo)}%`,
        [h('div', { class: 'barra-meta', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct), 'aria-label': 'Avance de la meta' },
          h('span', { style: `width:${pct}%` }), h('i', { style: `left:${Math.min(100, ritmo)}%`, title: 'Donde debería ir hoy' })),
        h('p', { class: `comparacion ${m.variacionMismaFecha >= 0 ? 'bien' : 'alerta'}` },
          h('strong', {}, varTxt), ` vs ${m.nombreMesAnt} a la misma fecha (${pesos(m.antMismaFecha)}) · ${m.nombreMesAnt} cerró en ${pesos(m.totalMesAnt)}`)], 'principal'),
      m.hoy !== new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' })
        ? tile('Hoy', '—', 'Esperando los datos de hoy')
        : tile('Hoy', pesos(m.totalHoy), m.ticketsHoy ? `${m.ticketsHoy} ${m.ticketsHoy === 1 ? 'venta' : 'ventas'}` : `Caja abierta · leído a las ${horaBogota(m.hoyLeidoEn || m.generado)}`),
      tile('Meta de hoy', pesos(necesario), `${m.diasMes - m.diaActual + 1} días quedan, contando hoy · se recalcula sola tras cada cierre`),
      tile('Si seguimos a este ritmo', pesos(m.proyeccion),
        `Así cerraría ${m.nombreMesActual}: promedio de ${pesos(m.proyeccion / m.diasMes)} por día × ${m.diasMes} días. `
          + (m.proyeccion >= m.metaMensual ? '✓ Alcanza la meta' : `Quedarían faltando ${pesos(m.metaMensual - m.proyeccion)} para la meta`),
        null, m.proyeccion >= m.metaMensual ? 'bien' : 'alerta'),
      tile('Ticket promedio', pesos(ticketPromedio(m)), `${m.ticketsMes} ventas cerradas en el mes`),
      tileAnio,
    );
    compararAnio(m, tileAnio);
    if (!yaAnimado) { // solo la primera vez: las cifras cuentan y las tarjetas entran
      yaAnimado = true;
      kpis.classList.add('animar');
      animarCifras(kpis);
      setTimeout(() => kpis.classList.remove('animar'), 1500);
    }

    ultimo = m;
    for (const fig of [...graficasResumen.children, ...graficasVentas.children]) {
      fig.dataset.w = '';
      const nota = (m.analisis?.[fig.dataset.g] || '').split('\n').slice(1).join(' ').replace(/[*_]/g, '');
      fig.querySelector('.grafica-nota').textContent = nota;
    }
    dibujarGraficas();
  }

  async function compararAnio(m, el) {
    const valor = el.querySelector('.kpi-valor'), detalle = el.querySelector('.kpi-detalle');
    try {
      const anio = Number(m.hoy.slice(0, 4)) - 1;
      const d = await (await pedirBot(`/api/panel/historial?anio=${anio}`)).json();
      const antes = mismoCorteAnioPasado(d.dias, m.hoy);
      if (!antes) { valor.textContent = '—'; detalle.textContent = 'Sin datos de ese mes'; return; }
      const cambio = Math.round((m.totalMes / antes - 1) * 100);
      valor.textContent = `${cambio >= 0 ? '▲ +' : '▼ '}${cambio}%`;
      detalle.textContent = `Llevas ${pesos(m.totalMes)}; a esta fecha ibas en ${pesos(antes)}`;
      el.classList.add(cambio >= 0 ? 'bien' : 'alerta');
    } catch { valor.textContent = '—'; detalle.textContent = 'No se pudo comparar ahora'; }
  }

  // Las gráficas se dibujan al ancho real de la pantalla (letra legible en celular y computador)
  let ultimo = null;
  function dibujarGraficas() {
    if (!ultimo) return;
    const m = ultimo;
    const dibujos = {
      ventas: (W) => ventasPorDia(m, W),
      comparativo: (W) => acumulado(m, W),
      cajeros: (W) => barrasHorizontales((m.cajeros || []).map((c) => ({ nombre: c.cajero, valor: c.total, detalle: `${c.tickets} ventas · ticket ${pesos(c.tickets ? c.total / c.tickets : 0)}` })), { etiqueta: 'Ventas por cajero del mes' }, W),
      pagos: (W) => barrasHorizontales(pagosClaros(m).sort((a, b) => b.valor - a.valor), { etiqueta: 'Medios de pago del mes' }, W),
      horas: (W) => horasPico(m, W),
      semana: (W) => diasSemana(m, W),
    };
    for (const fig of [...graficasResumen.children, ...graficasVentas.children]) {
      const lienzo = fig.querySelector('.grafica-lienzo');
      const W = Math.round(lienzo.clientWidth);
      if (!W || fig.dataset.w === String(W)) continue; // oculta o ya dibujada a ese ancho
      fig.dataset.w = String(W);
      try { lienzo.replaceChildren(dibujos[fig.dataset.g](Math.max(300, W))); } catch { lienzo.replaceChildren(h('p', { class: 'nada' }, 'Sin datos suficientes.')); }
    }
  }
  let tRedim = null;
  window.addEventListener('resize', () => { clearTimeout(tRedim); tRedim = setTimeout(dibujarGraficas, 150); });

  function mostrarEstado(m, { actualizando = false, error = null } = {}) {
    const edad = m ? (m.guardadoEn ? (Date.now() - m.guardadoEn) / 1000 + (m.edadSeg || 0) : m.edadSeg) : null;
    estado.replaceChildren(
      h('span', { class: `punto ${error ? 'rojo' : actualizando ? 'girando' : 'verde'}`, 'aria-hidden': 'true' }),
      error ? error : actualizando ? `Actualizando con VectorPOS…${m ? ' (mostrando datos de ' + haceCuanto(edad) + ')' : ''}` : `Datos de VectorPOS · ${haceCuanto(edad)}`);
  }

  let sondeo = null;
  async function cargar(fresco = false) {
    clearTimeout(sondeo);
    botonActualizar.disabled = true;
    const previo = leerGuardado();
    mostrarEstado(previo, { actualizando: true });
    try {
      const m = await (await pedirBot(`/api/panel/metricas${fresco ? '?fresco=1' : ''}`)).json();
      pintar(m); guardar(m);
      mostrarEstado(m, { actualizando: m.actualizando });
      // El bot está trayendo datos nuevos: se vuelve a preguntar en 40 s
      if (m.actualizando || m.edadSeg > 600) sondeo = setTimeout(() => cargar(), 40000);
    } catch (err) {
      if (previo) mostrarEstado(previo, { error: `${err.message} Mostrando lo último guardado.` });
      else { mostrarEstado(null, { error: err.message }); kpis.replaceChildren(h('p', { class: 'error' }, err.message)); }
    } finally { botonActualizar.disabled = false; }
  }

  // ── Informes ──
  async function abrirInforme(op, nombre, fresco = false, intento = 0) {
    const cuerpo = h('div', { class: 'informe-cuerpo', 'aria-live': 'polite' },
      h('div', { class: 'cargando-informe' }, h('span', { class: 'punto girando', 'aria-hidden': 'true' }),
        h('span', {}, 'Consultando VectorPOS… un informe nuevo tarda entre 10 y 60 segundos.')));
    const pie = h('p', { class: 'informe-pie' });
    dialogo.replaceChildren(
      h('div', { class: 'informe-cabecera' },
        h('h2', { id: 'titulo-informe' }, nombre),
        h('button', { type: 'button', class: 'secundario chico', onclick: () => dialogo.close() }, 'Cerrar')),
      cuerpo, pie);
    if (!dialogo.open) dialogo.showModal();
    try {
      const r = await (await pedirBot(`/api/panel/informe/${op}${fresco && !intento ? '?fresco=1' : ''}`)).json();
      if (!dialogo.open) return;
      // Informe largo: Chu sigue leyendo VectorPOS por detrás; se vuelve a preguntar (hasta ~5 min)
      if (r.pendiente) {
        if (intento >= 30) throw new Error('VectorPOS está tardando mucho. Intenta en unos minutos.');
        cuerpo.querySelector('.cargando-informe span:last-child')?.replaceChildren('Chu sigue leyendo VectorPOS… los informes largos tardan unos 2 minutos la primera vez.');
        setTimeout(() => { if (dialogo.open) abrirInforme(op, nombre, fresco, intento + 1); }, 8000);
        return;
      }
      const hijos = [];
      if (r.documento) hijos.push(botonDescarga(r.documento));
      for (const img of r.imagenes || []) hijos.push(h('img', { class: 'grafica-img', src: `data:image/png;base64,${img.png}`, alt: nombre }), informeBonito(h, img.texto));
      for (const t of r.textos || []) hijos.push(informeBonito(h, t));
      cuerpo.replaceChildren(...(hijos.length ? hijos : [h('p', { class: 'nada' }, 'El informe llegó vacío.')]));
      // «Ventas de hoy» leyó la caja abierta: la tarjeta «Hoy» se pone al día con esa misma cifra
      if (op === '1') cargar();
      pie.replaceChildren(`Generado ${haceCuanto(r.edadSeg)}`,
        ...(r.edadSeg > 30 ? [' · ', h('button', { type: 'button', class: 'enlace', onclick: () => abrirInforme(op, nombre, true) }, 'Traer de nuevo')] : []));
    } catch (err) {
      cuerpo.replaceChildren(h('p', { class: 'error' }, err.message),
        h('button', { type: 'button', class: 'primario', onclick: () => abrirInforme(op, nombre) }, 'Reintentar'));
    }
  }

  function botonDescarga(d) {
    const descargar = () => {
      const bytes = Uint8Array.from(atob(d.base64), c => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: d.tipo || 'application/octet-stream' }));
      const a = h('a', { href: url, download: d.nombre || 'informe.xlsx' });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    };
    return h('button', { type: 'button', class: 'secundario chico descarga-informe', onclick: descargar }, `⬇️ Descargar Excel (${d.nombre || 'informe.xlsx'})`);
  }

  const vista = h('div', { class: 'reportes' },
    h('div', { class: 'rep-cabecera' },
      h('div', {}, h('h1', {}, 'Reportes'), estado),
      botonActualizar),
    pestanas,
    ...Object.values(paneles),
    dialogo);
  montarChu(h, vista);
  elegir(seccion);

  // Al instante: lo último guardado en este equipo; luego lo del bot
  const previo = leerGuardado();
  if (previo) { try { pintar(previo); } catch { /* datos viejos con otro formato */ } }
  else kpis.append(...Array.from({ length: 6 }, () => h('div', { class: 'kpi esqueleto-kpi' })));
  cargar();
  void avisar;
  return vista;
}
