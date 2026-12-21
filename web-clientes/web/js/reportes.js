// Pestaña «Reportes» (solo administrador): los mismos informes que da Chu en Telegram,
// leídos del bot en Railway con la misma sesión de esta página.
import { token } from './api.js';
import { urlBot } from './config.js';

const GRUPOS = [
  ['Ventas', [['1', 'Hoy'], ['2', 'Mes'], ['4', 'Últimos 7 días'], ['3', 'Mes anterior'], ['6', 'Reporte general'],
    ['8', 'Ranking cajeros'], ['7', 'Quién trabajó hoy'], ['9', 'Por hora'], ['10', 'Medios de pago hoy'], ['14', 'Más vendidos']]],
  ['Caja', [['11', 'Caja de hoy'], ['12', 'Caja 7 días'], ['13', 'Caja del mes']]],
  ['Inventario', [['21', 'Qué comprar (restock)'], ['25', 'Faltantes'], ['26', 'Balance crítico'], ['15', 'Ventas vs inventario'],
    ['16', 'Inventario completo'], ['17', 'Esencias'], ['28', 'Esencias M'], ['29', 'Esencias F'], ['30', 'Esencias U'],
    ['18', 'Envases'], ['19', 'Originales']]],
  ['Gastos y redes', [['22', 'Gastos del mes'], ['23', 'Checklist redes hoy'], ['24', 'Plan redes semana']]],
];
const GRAFICAS = [['tablero', 'Tablero del mes'], ['ventas', 'Ventas por día'], ['comparativo', 'Este mes vs anterior'],
  ['cajeros', 'Cajeros'], ['pagos', 'Medios de pago'], ['horas', 'Horas pico'], ['semana', 'Días de la semana']];

const pesos = (n) => '$' + Math.round(n || 0).toLocaleString('es-CO');

async function pedirBot(ruta) {
  let res;
  try {
    res = await fetch(urlBot() + ruta, { headers: { Authorization: `Bearer ${token()}` } });
  } catch {
    throw new Error('No hay conexión con Chu. Revisa tu internet e intenta de nuevo.');
  }
  if (res.status === 401) window.dispatchEvent(new Event('sesion-vencida'));
  if (!res.ok) {
    const d = await res.json().catch(() => ({}));
    throw new Error(d.error ?? `Chu respondió con un error (${res.status})`);
  }
  return res;
}

/** Pinta el texto de Telegram (*negrita*, _cursiva_) como nodos de texto: nunca como HTML. */
function textoTelegram(h, texto) {
  const bloque = h('div', { class: 'informe-texto' });
  for (const linea of texto.split('\n')) {
    if (/Asistente de Chu/.test(linea)) continue;
    if (/^[─━—-]{6,}\s*$/.test(linea.trim())) { bloque.append(h('hr')); continue; }
    if (!linea.trim()) { bloque.append(h('div', { class: 'hueco' })); continue; }
    const p = h('p');
    const re = /\*([^*\n]+)\*|_([^_\n]+)_/g;
    let i = 0, m;
    while ((m = re.exec(linea))) {
      if (m.index > i) p.append(linea.slice(i, m.index));
      p.append(m[1] != null ? h('strong', {}, m[1]) : h('em', {}, m[2]));
      i = re.lastIndex;
    }
    if (i < linea.length) p.append(linea.slice(i));
    bloque.append(p);
  }
  return bloque;
}

function imagenPng(h, base64, alt) {
  return h('img', { class: 'grafica-img', src: `data:image/png;base64,${base64}`, alt, loading: 'lazy' });
}

export async function vistaReportes(h, avisar) {
  const kpis = h('div', { class: 'kpis', 'aria-busy': 'true' }, h('p', { class: 'nada' }, 'Cargando cifras del mes… (la primera vez tarda hasta un minuto)'));
  const graficas = h('div', { class: 'graficas' });
  const dialogo = h('dialog', { class: 'dialogo-informe', 'aria-labelledby': 'titulo-informe' });
  dialogo.addEventListener('close', () => dialogo.replaceChildren());

  async function cargarCifras(fresco = false) {
    kpis.setAttribute('aria-busy', 'true');
    try {
      const m = await (await pedirBot(`/api/panel/metricas${fresco ? '?fresco=1' : ''}`)).json();
      const necesario = Math.max(0, (m.metaMensual - m.totalMes) / Math.max(1, m.diasMes - m.diaActual + 1));
      const pct = Math.min(100, m.pctMeta);
      const tile = (titulo, valor, detalle, extra) => h('div', { class: 'kpi' },
        h('span', { class: 'kpi-titulo' }, titulo), h('strong', { class: 'kpi-valor' }, valor),
        detalle ? h('span', { class: 'kpi-detalle' }, detalle) : null, extra);
      kpis.replaceChildren(
        tile('Hoy', pesos(m.totalHoy), `${m.ticketsHoy} ${m.ticketsHoy === 1 ? 'venta' : 'ventas'}`),
        tile(`Mes de ${m.nombreMesActual}`, pesos(m.totalMes), `${m.pctMeta}% de la meta de ${pesos(m.metaMensual)}`,
          h('div', { class: 'barra-meta', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct), 'aria-label': 'Avance de la meta' },
            h('span', { style: `width:${pct}%` }))),
        tile('Proyección al cierre', pesos(m.proyeccion), m.proyeccion >= m.metaMensual ? 'Alcanza la meta' : 'No alcanza la meta a este ritmo'),
        tile('Necesario por día', pesos(necesario), `${m.diasMes - m.diaActual + 1} días quedan, contando hoy`),
        tile('Ticket promedio', pesos(m.ticketPromedio), `${m.ticketsMes} ventas en el mes`),
        tile('Mes anterior a la fecha', pesos(m.antMismaFecha), `${m.variacionMismaFecha >= 0 ? '+' : ''}${m.variacionMismaFecha}% · ${m.nombreMesAnt} cerró en ${pesos(m.totalMesAnt)}`),
      );
      if (m.cajeros?.length) {
        const total = m.cajeros.reduce((s, c) => s + c.total, 0) || 1;
        kpis.append(h('div', { class: 'kpi ancho' }, h('span', { class: 'kpi-titulo' }, 'Cajeros del mes'),
          h('ol', { class: 'ranking' }, m.cajeros.map((c) => h('li', {},
            h('span', {}, c.cajero), h('strong', {}, pesos(c.total)),
            h('small', {}, `${Math.round((c.total / total) * 100)}% · ${c.tickets} ventas`))))));
      }
      kpis.append(h('p', { class: 'actualizado' }, `Datos de VectorPOS · ${m.generadoTexto}`,
        h('button', { type: 'button', class: 'secundario chico', onclick: () => cargarCifras(true) }, 'Actualizar')));
    } catch (err) {
      kpis.replaceChildren(h('p', { class: 'error' }, err.message),
        h('button', { type: 'button', class: 'secundario chico', onclick: () => cargarCifras() }, 'Reintentar'));
    } finally {
      kpis.removeAttribute('aria-busy');
    }
  }

  async function cargarGrafica(tipo, titulo, figura) {
    try {
      const res = await pedirBot(`/api/panel/grafica/${tipo}`);
      const url = URL.createObjectURL(await res.blob());
      const analisis = decodeURIComponent(res.headers.get('X-Analisis') || '');
      figura.replaceChildren(h('img', { class: 'grafica-img', src: url, alt: titulo }),
        analisis ? h('figcaption', {}, textoTelegram(h, analisis.split('\n').slice(1).join('\n'))) : null);
    } catch (err) {
      figura.replaceChildren(h('p', { class: 'error' }, `${titulo}: ${err.message}`));
    }
  }

  async function abrirInforme(op, nombre) {
    const cuerpo = h('div', { class: 'informe-cuerpo', 'aria-live': 'polite' },
      h('p', { class: 'cargando' }, 'Consultando VectorPOS… puede tardar hasta un minuto.'));
    dialogo.replaceChildren(
      h('div', { class: 'informe-cabecera' },
        h('h2', { id: 'titulo-informe' }, nombre),
        h('button', { type: 'button', class: 'secundario chico', onclick: () => dialogo.close() }, 'Cerrar')),
      cuerpo);
    if (!dialogo.open) dialogo.showModal();
    try {
      const r = await (await pedirBot(`/api/panel/informe/${op}`)).json();
      if (!dialogo.open) return;
      const hijos = [];
      for (const img of r.imagenes || []) hijos.push(imagenPng(h, img.png, nombre), textoTelegram(h, img.texto));
      for (const t of r.textos || []) hijos.push(textoTelegram(h, t));
      cuerpo.replaceChildren(...(hijos.length ? hijos : [h('p', { class: 'nada' }, 'El informe llegó vacío.')]));
    } catch (err) {
      cuerpo.replaceChildren(h('p', { class: 'error' }, err.message),
        h('button', { type: 'button', class: 'primario', onclick: () => abrirInforme(op, nombre) }, 'Reintentar'));
    }
  }

  const informes = h('div', { class: 'informes' }, GRUPOS.map(([grupo, items]) => h('section', { class: 'grupo-informes' },
    h('h2', {}, grupo),
    h('div', { class: 'botones-informe' }, items.map(([op, nombre]) =>
      h('button', { type: 'button', class: 'informe-boton', onclick: () => abrirInforme(op, nombre) }, nombre))))));

  for (const [tipo, titulo] of GRAFICAS) {
    const figura = h('figure', { class: 'grafica' }, h('p', { class: 'cargando' }, `${titulo}…`));
    graficas.append(figura);
  }

  const vista = h('div', { class: 'reportes' },
    h('div', { class: 'cabecera' }, h('h1', {}, 'Reportes')),
    kpis,
    h('h2', { class: 'subtitulo' }, 'Informes'),
    h('p', { class: 'nota' }, 'Los mismos de Chu en Telegram, con cifras de VectorPOS al momento.'),
    informes,
    h('h2', { class: 'subtitulo' }, 'Gráficas'),
    graficas,
    dialogo);

  // Primero las cifras (una sola consulta a VectorPOS); las gráficas usan esos mismos datos.
  cargarCifras().then(() => {
    [...graficas.children].forEach((fig, i) => cargarGrafica(GRAFICAS[i][0], GRAFICAS[i][1], fig));
  });
  void avisar;
  return vista;
}
