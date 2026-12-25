// Pestaña «Cuadre»: hoy contra stock anterior + compras − ventas − defectuosos, desde la primera venta.
// Lee todo VectorPOS (la primera vez tarda ~2 minutos); la página vuelve a preguntar mientras tanto.
import { pedirBot } from './chu-api.js';
import { cuadreMeses, cuadreTipos, cuadreTop } from './graficas.js';
import { descargar } from './excel.js';

const pesos = (n) => (n < 0 ? '−$' : '$') + Math.abs(Math.round(n || 0)).toLocaleString('es-CO');
const num = (n) => (Math.round((n || 0) * 10) / 10).toLocaleString('es-CO');
const pct = (n) => String(n ?? 0).replace('.', ',') + '%';
const ancho = (el) => Math.max(320, Math.min(720, (el?.clientWidth || 560) - 32));

export function seccionInventario(h, avisar) {
  const cuerpo = h('div', { class: 'panel-seccion' });
  const estado = h('p', { class: 'estado-datos' }, h('span', { class: 'punto' }), 'Leyendo VectorPOS…');
  const botonExcel = h('button', { class: 'primario chico', type: 'button', disabled: true, onclick: bajarExcel }, 'Descargar Excel');
  const vista = h('div', { class: 'cuadre' },
    h('div', { class: 'rep-cabecera' },
      h('div', {}, h('h2', { class: 'subtitulo-seccion' }, 'Cuadre de inventario'), estado),
      botonExcel),
    cuerpo);
  let datos = null, filtro = 'Todos', buscar = '';

  async function cargar(intento = 0) {
    cuerpo.replaceChildren(h('p', { class: 'cargando-informe' }, h('span', { class: 'punto girando', 'aria-hidden': 'true' }),
      intento ? `Sigo leyendo todo VectorPOS desde la primera venta… (${intento * 20 + 20} s)` : 'Leyendo todo VectorPOS desde la primera venta. La primera vez tarda unos 2 minutos.'));
    try {
      const d = await (await pedirBot('/api/panel/cuadre')).json();
      if (d.cargando) { if (intento < 15) return cargar(intento + 1); throw new Error('VectorPOS está tardando demasiado. Intenta en unos minutos.'); }
      datos = d;
      estado.replaceChildren(h('span', { class: 'punto verde' }), `${d.periodo} · valores al costo`);
      botonExcel.disabled = false;
      pintar();
    } catch (e) {
      estado.replaceChildren(h('span', { class: 'punto' }), 'Sin datos');
      cuerpo.replaceChildren(h('p', { class: 'error', role: 'alert' }, e.message), h('button', { class: 'secundario chico', type: 'button', onclick: () => cargar() }, 'Reintentar'));
    }
  }

  async function bajarExcel() {
    botonExcel.disabled = true;
    try {
      const blob = await (await pedirBot('/api/panel/cuadre.xlsx')).blob();
      descargar(blob, `cuadre-salma-${datos?.hasta || 'hoy'}.xlsx`);
      avisar('Excel descargado');
    } catch (e) { avisar(e.message); } finally { botonExcel.disabled = false; }
  }

  const kpi = (titulo, valor, detalle, clase = '') => h('div', { class: `kpi ${clase}` }, h('span', { class: 'kpi-titulo' }, titulo), h('span', { class: 'kpi-valor' }, valor), detalle ? h('span', { class: 'kpi-detalle' }, detalle) : null);
  const grafica = (titulo, svg, nota) => h('figure', { class: 'grafica' }, h('figcaption', { class: 'grafica-titulo' }, titulo), h('div', { class: 'grafica-lienzo' }, svg), nota ? h('p', { class: 'grafica-nota' }, nota) : null);

  function tabla() {
    const filas = datos.productos
      .filter((p) => (filtro === 'Todos' || p.tipo === { Esencias: 'Esencia', Envases: 'Envase', Originales: 'Original' }[filtro]) && (!buscar || p.nombre.toLowerCase().includes(buscar)))
      .slice(0, 80);
    return h('div', { class: 'tabla-cuadre', role: 'region', 'aria-label': 'Producto por producto', tabindex: '0' },
      h('table', {},
        h('thead', {}, h('tr', {}, ['Producto', 'Inicio', 'Compras', 'Vendido', 'Hoy', 'Diferencia', 'Valor', 'Merma'].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, filas.map((p) => h('tr', {},
          h('th', { scope: 'row' }, p.nombre, h('small', {}, ` ${p.unidad}`)),
          h('td', {}, num(p.inicio)), h('td', {}, num(p.compras)), h('td', {}, num(p.vendido)), h('td', {}, num(p.hoy)),
          h('td', { class: p.ajuste < 0 ? 'neg' : p.ajuste > 0 ? 'pos' : '' }, (p.ajuste > 0 ? '+' : '') + num(p.ajuste)),
          h('td', { class: p.valor < 0 ? 'neg' : p.valor > 0 ? 'pos' : '' }, pesos(p.valor)),
          h('td', {}, p.merma == null ? '—' : pct(p.merma)))))),
      filas.length === 80 ? h('p', { class: 'grafica-nota' }, 'Se muestran 80. El Excel trae todos.') : null);
  }

  function pintar() {
    const k = datos.cifras;
    const W = ancho(cuerpo);
    const contTabla = h('div', {}, tabla());
    const chips = h('div', { class: 'chips-meses', role: 'group', 'aria-label': 'Tipo de producto' },
      ['Todos', 'Esencias', 'Envases', 'Originales'].map((t) => h('button', {
        class: 'chip-mes', type: 'button', 'aria-pressed': String(t === filtro),
        onclick: (ev) => { filtro = t; for (const b of chips.children) b.setAttribute('aria-pressed', String(b === ev.currentTarget)); contTabla.replaceChildren(tabla()); },
      }, t)));
    const caja = h('input', { type: 'search', placeholder: 'Buscar producto…', 'aria-label': 'Buscar producto', oninput: (ev) => { buscar = ev.target.value.trim().toLowerCase(); contTabla.replaceChildren(tabla()); } });
    cuerpo.replaceChildren(
      h('div', { class: 'kpis' },
        kpi('Pérdida neta', pesos(k.neto), `${pct(k.pctNeto)} del costo de lo vendido`, 'kpi-destacado'),
        kpi('Falta', pesos(k.falta), 'hoy contra lo que debería haber'),
        kpi('Sobra', pesos(k.sobra), 'más de lo esperado'),
        kpi('Merma de esencias', pct(k.mermaEsencias), 'de los gramos vendidos'),
        kpi('Stock anterior', pesos(k.stockAnterior), 'contado antes de la primera venta'),
        kpi('Compras', pesos(k.compras), `costo de lo vendido ${pesos(k.costoVendido)}`)),
      h('div', { class: 'graficas' },
        grafica('Conteos mes por mes', cuadreMeses(datos.meses, W), 'Hacia abajo, lo que faltó en los conteos del mes; hacia arriba, lo que sobró.'),
        grafica('Falta y sobra por tipo', cuadreTipos(datos.tipos, W), 'Rojo: lo que falta · Azul: lo que sobra. Hoy contra stock anterior + compras − ventas − defectuosos.'),
        grafica('Lo que más falta', cuadreTop(datos.top, W), 'En envases no hay merma: cada unidad vendida ya se descontó del inventario.')),
      h('h2', { class: 'subtitulo' }, 'Producto por producto'),
      h('div', { class: 'periodo' }, chips, caja), contTabla,
      datos.corregir.length ? h('h2', { class: 'subtitulo' }, 'Para corregir en VectorPOS') : null,
      datos.corregir.length ? h('div', { class: 'filas' }, datos.corregir.slice(0, 20).map((c) => h('div', { class: 'fila fila-corregir' }, h('strong', {}, c.producto), h('span', {}, `${c.tipo}${c.fecha ? ' · ' + c.fecha : ''}: ${c.detalle}`)))) : null,
      datos.bajas.length ? h('h2', { class: 'subtitulo' }, 'Defectuosos dados de baja') : null,
      datos.bajas.length ? h('div', { class: 'filas' }, datos.bajas.map((b) => h('div', { class: 'fila' }, h('span', {}, `${b.fecha} · ${b.nombre}`), h('span', {}, `${num(b.cantidad)} ${b.unidad} · ${pesos(b.valor)}`)))) : null,
    );
  }

  cargar();
  return vista;
}
