// Pestaña «Cuentas»: cuenta del mes, lo que falta por arreglar y el cuadre de inventario.
// Todo sale de VectorPOS a través de Chu (la primera lectura tarda ~2 minutos).
import { pedirBot, haceCuanto } from './chu-api.js';
import { resultadoMeses, cascadaPlata, animarCifras } from './graficas.js';
import { descargar } from './excel.js';
import { seccionInventario } from './cuadre.js';

const pesos = (n) => (n < 0 ? '−$' : '$') + Math.abs(Math.round(n || 0)).toLocaleString('es-CO');
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const nombreMes = (m) => `${MESES[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;
const ancho = (el) => Math.max(320, Math.min(720, (el?.clientWidth || 560) - 32));

let _datos = null; // se comparte entre secciones mientras la página está abierta

async function cargarCuentas(h, cuerpo, intento = 0) {
  if (_datos) return _datos;
  cuerpo.replaceChildren(h('p', { class: 'cargando-informe' }, h('span', { class: 'punto girando', 'aria-hidden': 'true' }),
    intento ? `Sigo leyendo VectorPOS: ventas, gastos e inventario… (${intento * 20 + 20} s)` : 'Leyendo VectorPOS: ventas, gastos e inventario. La primera vez tarda unos 2 minutos.'));
  const d = await (await pedirBot('/api/panel/cuentas')).json();
  if (d.cargando) {
    if (intento < 15) return cargarCuentas(h, cuerpo, intento + 1);
    throw new Error('VectorPOS está tardando demasiado. Intenta en unos minutos.');
  }
  // Copia vieja mientras Chu actualiza por detrás: al cambiar de sección se vuelve a preguntar
  if (!d.actualizando) _datos = d;
  return d;
}

export function vistaCuentas(h, avisar) {
  const secciones = [['plata', 'Tu plata'], ['mes', 'Cuenta del mes'], ['falta', 'Lo que falta'], ['inventario', 'Inventario']];
  let actual = sessionStorage.getItem('cuentas-seccion') || 'plata';
  const cuerpo = h('div', { class: 'panel-seccion', role: 'tabpanel' });
  const SUB = 'Lo que vendes, lo que gastas y lo que falta por arreglar · VectorPOS';
  const sub = h('p', { class: 'estado-datos' }, SUB);
  const botonExcel = h('button', { class: 'secundario chico boton-excel', type: 'button', onclick: bajarExcel }, 'Descargar Excel');
  const pestanas = h('div', { class: 'segmentos', role: 'tablist', 'aria-label': 'Secciones de cuentas' },
    secciones.map(([clave, nombre]) => h('button', {
      type: 'button', role: 'tab', class: 'segmento', 'aria-selected': String(clave === actual),
      onclick: (ev) => { actual = clave; sessionStorage.setItem('cuentas-seccion', clave); for (const b of pestanas.children) b.setAttribute('aria-selected', String(b === ev.currentTarget)); mostrar(); },
    }, nombre)));
  const vista = h('section', { class: 'reportes cuentas' },
    h('div', { class: 'rep-cabecera' }, h('div', {}, h('h1', {}, 'Cuentas'), sub), botonExcel),
    pestanas, cuerpo);

  async function bajarExcel() {
    botonExcel.disabled = true;
    try {
      const ruta = actual === 'inventario' ? '/api/panel/cuadre.xlsx' : '/api/panel/cuentas.xlsx';
      descargar(await (await pedirBot(ruta)).blob(), `${actual === 'inventario' ? 'cuadre' : 'cuentas'}-salma.xlsx`);
      avisar('Excel descargado');
    } catch (e) { avisar(e.message); } finally { botonExcel.disabled = false; }
  }

  async function mostrar() {
    if (actual === 'inventario') { cuerpo.replaceChildren(seccionInventario(h, avisar)); return; }
    try {
      const d = await cargarCuentas(h, cuerpo);
      sub.replaceChildren(SUB + (d.edadSeg > 60 ? ` · leído ${haceCuanto(d.edadSeg)}` : '') + (d.actualizando ? ' · actualizando…' : ''));
      cuerpo.replaceChildren(actual === 'plata' ? seccionPlata(h, d, cuerpo) : actual === 'mes' ? seccionMes(h, d, cuerpo) : seccionFalta(h, d));
      cuerpo.classList.add('animar');
      animarCifras(cuerpo);
      clearTimeout(cuerpo._animar);
      cuerpo._animar = setTimeout(() => cuerpo.classList.remove('animar'), 1500);
    } catch (e) {
      cuerpo.replaceChildren(h('p', { class: 'error', role: 'alert' }, e.message), h('button', { class: 'secundario chico', type: 'button', onclick: () => mostrar() }, 'Reintentar'));
    }
  }
  mostrar();
  return vista;
}

const kpi = (h, titulo, valor, detalle, clase = '') => h('div', { class: `kpi ${clase}` }, h('span', { class: 'kpi-titulo' }, titulo), h('span', { class: 'kpi-valor' }, valor), detalle ? h('span', { class: 'kpi-detalle' }, detalle) : null);
const fila = (h, a, b, clase = '') => h('div', { class: `fila ${clase}` }, h('span', {}, a), h('strong', {}, b));

function seccionMes(h, d, cont) {
  const meses = d.lista.filter((c) => c.mes >= '2025-12');
  let mes = meses[meses.length - 1].mes;
  const zona = h('div', { class: 'panel-seccion' });
  const selector = h('select', { 'aria-label': 'Mes', class: 'selector-mes', onchange: (ev) => { mes = ev.target.value; pintar(); } },
    [...meses].reverse().map((c) => h('option', { value: c.mes }, nombreMes(c.mes) + (c.cerrado ? '' : ' (en curso)'))));

  function pintar() {
    const c = d.lista.find((x) => x.mes === mes);
    const g = c.gastos;
    const bolsillo = d.lista.filter((x) => x.mes <= c.mes).reduce((t, x) => t + (x.plataTuya || 0), 0);
    zona.replaceChildren(...[
      h('div', { class: 'kpis' },
        kpi(h, 'Resultado real', pesos(c.resultadoReal), c.resultadoReal >= 0 ? `quedó${c.cerrado ? '' : ' hasta hoy'}` : `se perdió${c.cerrado ? '' : ' hasta hoy'}`, `kpi-destacado ${c.resultadoReal < 0 ? 'negativo' : 'positivo'}`),
        kpi(h, 'Ventas', pesos(c.ventas), c.cerrado ? `${c.diasMes} días` : `al día ${c.dias} · cierra en ≈ ${pesos(c.proyeccionVentas)}`),
        kpi(h, 'Margen', `${Math.round(c.pctMargen)}%`, `${pesos(c.margenBruto)} después del costo`),
        kpi(h, 'Gastos anotados', pesos(g.total), 'nómina, arriendo y otros'),
        kpi(h, 'Sin anotar', pesos(c.totalPendiente), c.totalPendiente ? 'pagos fijos que faltan' : 'todo anotado', c.totalPendiente ? 'kpi-alerta' : ''),
        kpi(h, 'Para no perder', pesos(c.equilibrio), `≈ ${pesos(c.equilibrioDia)} diarios`),
        kpi(h, 'De tu bolsillo', pesos(c.plataTuya), `este mes · ${pesos(bolsillo)} desde que abriste`, c.plataTuya ? 'kpi-alerta' : '')),
      h('h2', { class: 'subtitulo' }, `Cuenta de ${nombreMes(c.mes)}`),
      h('div', { class: 'filas' },
        fila(h, 'Ventas', pesos(c.ventas)),
        fila(h, 'Costo de lo vendido', pesos(-c.costoVendido)),
        fila(h, 'Margen', pesos(c.margenBruto), 'fila-total'),
        fila(h, `Michell (sueldo ${pesos(c.michellMes)}, cada 15 días)`, pesos(-g.michell)),
        fila(h, `Moisés · ${c.moises.dias} días como cajero (≈ ${pesos(c.moises.esperado)})`, pesos(-g.moises)),
        g.nominaOtro ? fila(h, 'Otra nómina', pesos(-g.nominaOtro)) : null,
        fila(h, `Arriendo y administración (${pesos(c.arriendo)} el 15)`, pesos(-g.arriendo)),
        fila(h, 'Otros gastos', pesos(-g.otros)),
        fila(h, c.faltanteNeto >= 0 ? 'Faltantes de inventario' : 'Sobrantes de inventario', pesos(-c.faltanteNeto)),
        fila(h, 'Con lo anotado', pesos(c.resultadoAnotado), 'fila-total'),
        ...c.pendientes.map((p) => fila(h, `Falta anotar: ${p.quien} (${p.detalle})`, pesos(-p.falta), 'fila-alerta')),
        ...(c.deTuBolsillo || []).filter((b) => b.tipo === 'gasto').map((b) => fila(h, `De tu bolsillo: ${b.quien} — ${b.concepto}`, pesos(-b.valor), 'fila-alerta')),
        fila(h, 'Resultado real', pesos(c.resultadoReal), `fila-total ${c.resultadoReal < 0 ? 'neg' : 'pos'}`)),
      (c.deTuBolsillo || []).length ? h('h2', { class: 'subtitulo' }, 'De tu bolsillo (no está en VectorPOS)') : null,
      (c.deTuBolsillo || []).length ? h('div', { class: 'filas' },
        ...c.deTuBolsillo.map((b) => fila(h, `${b.quien} — ${b.concepto}${b.tipo === 'compra' ? ' · mercancía, queda en inventario' : ''}`, pesos(b.valor))),
        fila(h, 'Plata tuya este mes', pesos(c.plataTuya), 'fila-total')) : null,
      (c.consejos || []).length ? h('section', { class: 'consejos' },
        h('h2', { class: 'subtitulo' }, 'Lo que te recomiendo'),
        h('ol', { class: 'lista-consejos' }, c.consejos.map((x) => h('li', { class: `consejo consejo-${x.clave}` }, x.texto)))) : null,
      c.avisos.length ? h('div', { class: 'filas' }, c.avisos.map((a) => h('div', { class: 'fila fila-corregir' }, h('span', {}, a)))) : null,
    ].filter(Boolean));
  }
  pintar();
  return h('div', { class: 'panel-seccion' },
    h('div', { class: 'periodo' }, h('label', { class: 'periodo-rango' }, 'Mes ', selector)),
    zona,
    h('figure', { class: 'grafica' }, h('figcaption', { class: 'grafica-titulo' }, 'Lo que quedó cada mes'),
      h('div', { class: 'grafica-lienzo' }, resultadoMeses(meses, ancho(cont))),
      h('p', { class: 'grafica-nota' }, 'Azul: quedó plata. Rojo: se perdió. Ya descuenta faltantes de inventario y pagos fijos sin anotar.')));
}

// Tu plata: todo lo que hay en la perfumería hoy (mercancía + plata), con lo que entró y salió (ver plata-total.js de Chu)
export function seccionPlata(h, d, cont) {
  const p = d.plata;
  if (!p || p.compras == null) return h('p', { class: 'grafica-nota' }, 'Chu todavía no tiene esta cuenta. Intenta de nuevo en un minuto.');
  const base = Math.max(1, p.mercancia + p.plata);
  const parte = (clase, valor, nombre) => h('div', { class: `reparto-parte ${clase}`, style: `flex-grow:${Math.max(0, valor) / base}`, title: `${nombre}: ${pesos(valor)}` });
  return h('div', { class: 'panel-seccion plata-total' },
    h('div', { class: 'plata-heroe' },
      h('span', { class: 'kpi-titulo' }, 'Hoy hay en la perfumería'),
      h('span', { class: 'plata-cifra' }, pesos(p.total)),
      h('span', { class: 'kpi-detalle' }, `desde ${nombreMes(p.desde || d.hoy.slice(0, 7))} · con lo anotado en VectorPOS`),
      h('div', { class: 'reparto', role: 'img', 'aria-label': `Mercancía ${pesos(p.mercancia)}, plata ${pesos(p.plata)}` },
        parte('mercancia', p.mercancia, 'Mercancía'), p.plata > 0 ? parte('plata', p.plata, 'Plata') : null),
      h('div', { class: 'reparto-leyenda' },
        h('span', {}, h('i', { class: 'muestra mercancia' }), `Mercancía ${pesos(p.mercancia)}`),
        h('span', {}, h('i', { class: 'muestra plata' }), `Plata guardada ${pesos(p.plata)}`))),
    h('div', { class: 'kpis' },
      kpi(h, 'En mercancía', pesos(p.mercancia), `al costo · ${p.productosConValor} productos`),
      kpi(h, 'Plata guardada', pesos(p.plata), p.falto ? `faltaron ${pesos(p.falto)}` : 'ventas − compras − gastos', p.falto ? 'kpi-alerta' : ''),
      kpi(h, 'Entró por ventas', pesos(p.ventas), 'desde que abriste'),
      kpi(h, 'Salió en compras', pesos(p.compras), 'mercancía anotada en VectorPOS'),
      kpi(h, 'Salió en gastos', pesos(p.gastos), 'nómina, arriendo y otros'),
      kpi(h, 'Tu inversión anotada', pesos(p.puesto), 'mercancía inicial + tu bolsillo')),
    h('h2', { class: 'subtitulo' }, 'Cómo se movió la plata'),
    h('figure', { class: 'grafica' }, h('div', { class: 'grafica-lienzo' }, cascadaPlata(p, ancho(cont)))),
    h('div', { class: 'filas' },
      fila(h, 'Entró por ventas', pesos(p.ventas)),
      fila(h, 'Salió en compras de mercancía', pesos(-p.compras)),
      fila(h, 'Salió en gastos', pesos(-p.gastos)),
      fila(h, p.flujo >= 0 ? 'Quedó' : 'Faltó (salió de tu bolsillo o no está anotado)', pesos(p.flujo), `fila-total ${p.flujo < 0 ? 'neg' : 'pos'}`)),
    h('h2', { class: 'subtitulo' }, 'Tu inversión'),
    h('div', { class: 'filas' },
      fila(h, 'Mercancía con la que abriste', pesos(p.stockInicial)),
      fila(h, `De tu bolsillo después (mercancía ${pesos(p.bolsillo.compras)} · gastos ${pesos(p.bolsillo.gastos)})`, pesos(p.bolsillo.total)),
      fila(h, 'Inversión anotada', pesos(p.puesto), 'fila-total'),
      fila(h, 'Resultado de las cuentas mes a mes', pesos(p.resultadoMeses), `fila-total ${p.resultadoMeses < 0 ? 'neg' : 'pos'}`)),
    p.confiable ? null : h('div', { class: 'filas' }, h('div', { class: 'fila fila-corregir' }, h('span', {}, `En ${p.mesesDudosos.join(', ')} hay costos mal puestos en VectorPOS: el resultado de esos meses es aproximado.`))),
    h('p', { class: 'grafica-nota' }, 'La plata se cuenta con lo que entró y salió, no con costos estimados. VectorPOS no sabe cuánto hay en el banco ni si sacaste plata para ti: la plata real puede ser distinta. Para anotar lo que pusiste, dile a Chu «puse 300 mil para envases».'));
}

function seccionFalta(h, d) {
  const p = d.pendientes;
  const total = p.grupos.reduce((t, g) => t + g.items.length, 0);
  const CORTO = { pagos: 'Pagos', corregir: 'Corregir en VectorPOS', contar: 'Por contar', merma: 'Merma alta' };
  const DETALLE = { pagos: 'sin anotar o de más', corregir: 'errores de registro', contar: 'productos sin contar', merma: 'esencias que se pierden' };
  const partir = (t) => { const m = String(t).match(/^(.+?)(?::\s| — )(.*)$/); return m ? [m[1], m[2]] : ['', t]; };
  return h('div', { class: 'panel-seccion falta' },
    h('div', { class: 'kpis kpis-4' }, p.grupos.map((g) => h('a', { href: `#falta-${g.clave}`, class: `kpi kpi-enlace ${g.items.length ? 'kpi-alerta' : ''}`, onclick: (ev) => { ev.preventDefault(); document.getElementById(`falta-${g.clave}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } },
      h('span', { class: 'kpi-titulo' }, CORTO[g.clave] || g.titulo), h('span', { class: 'kpi-valor' }, String(g.items.length)),
      h('span', { class: 'kpi-detalle' }, g.total ? pesos(g.total) : DETALLE[g.clave] || '')))),
    h('p', { class: 'grafica-nota' }, total ? `Hay ${total} cosas por arreglar para que las cuentas queden exactas. Empieza por los pagos.` : 'Todo está al día.'),
    p.grupos.map((g) => {
      const lista = h('div', { class: 'filas' });
      const pintar = (n) => {
        lista.replaceChildren(...(g.items.length ? g.items.slice(0, n).map((i) => { const [a, b] = partir(i.texto); return h('div', { class: 'fila fila-falta' }, h('span', {}, a ? h('strong', {}, a) : null, a ? ' · ' : '', b)); }) : [h('div', { class: 'fila' }, h('span', {}, 'Nada pendiente'))]));
        if (g.items.length > n) lista.append(h('button', { class: 'enlace mas', type: 'button', onclick: () => pintar(g.items.length) }, `Ver los ${g.items.length - n} que faltan`));
      };
      pintar(8);
      return h('section', { class: 'grupo-falta', id: `falta-${g.clave}` },
        h('h2', { class: 'subtitulo' }, g.titulo, g.total ? h('span', { class: 'total-grupo' }, ` · ${pesos(g.total)}`) : null),
        lista);
    }));
}
