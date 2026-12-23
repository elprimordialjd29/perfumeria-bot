// «Chu te avisa»: cuánto falta para la meta del día y del mes, qué se está acabando
// y qué es lo que más se vende. Va arriba en Reportes y es el saludo del chat.
import { pedirBot, haceCuanto } from './chu-api.js';
import { hablar, vozDisponible } from './voz.js';

const pesos = (n) => '$' + Math.round(n || 0).toLocaleString('es-CO');
const CLAVE = 'chu_alertas_v1';

let enCurso = null, ultimo = null;
/** Pide las alertas al bot (dos pedidos seguidos comparten la misma consulta, 60 s). */
export function pedirAlertas({ fresco = false } = {}) {
  if (!fresco && ultimo && Date.now() - ultimo.ts < 60000) return Promise.resolve(ultimo.datos);
  if (enCurso) return enCurso;
  // Si Chu no contesta en 30 s, se avisa en vez de quedarse cargando
  const tarde = new Promise((_, no) => setTimeout(() => no(new Error('Chu está tardando en responder.')), 30000));
  enCurso = Promise.race([pedirBot('/api/panel/alertas').then((r) => r.json()), tarde]).then((d) => {
    ultimo = { ts: Date.now(), datos: d };
    try { localStorage.setItem(CLAVE, JSON.stringify({ ...d, guardadoEn: Date.now() })); } catch { /* nada */ }
    return d;
  }).finally(() => { enCurso = null; });
  return enCurso;
}
export function alertasGuardadas() {
  try { return JSON.parse(localStorage.getItem(CLAVE) || 'null'); } catch { return null; }
}

const ETIQUETA = { Agotado: 'Agotado', Crítico: 'Crítico', Bajo: 'Bajo' };
const CLASE = { Agotado: 'agotado', Crítico: 'critico', Bajo: 'bajo' };

export function tarjetaAlertas(h) {
  const cuerpo = h('div', { class: 'aviso-cuerpo' }, h('div', { class: 'esqueleto aviso-esqueleto' }));
  const pie = h('p', { class: 'aviso-pie' }, h('span', { class: 'punto girando', 'aria-hidden': 'true' }), 'Revisando metas, inventario y lo más vendido…');
  const escuchar = h('button', { type: 'button', class: 'secundario chico', hidden: !vozDisponible(), 'aria-label': 'Escuchar el resumen' }, '🔊 Escúchalo');
  const tarjeta = h('section', { class: 'tarjeta-aviso', 'aria-labelledby': 'titulo-aviso' },
    h('div', { class: 'aviso-cabecera' },
      h('h2', { id: 'titulo-aviso' }, h('span', { class: 'orbe', 'aria-hidden': 'true' }), 'Chu te avisa'),
      escuchar),
    cuerpo, pie);

  let datos = null, sondeo = null;
  escuchar.addEventListener('click', () => { if (datos?.voz) hablar(datos.voz); });

  function medidor(titulo, valor, meta, pct, extra, marca) {
    const ancho = Math.max(0, Math.min(100, pct));
    return h('div', { class: 'medidor' },
      h('div', { class: 'medidor-fila' }, h('span', { class: 'medidor-titulo' }, titulo), h('strong', {}, `${pct}%`)),
      h('div', { class: 'barra-meta', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(ancho), 'aria-label': titulo },
        h('span', { style: `width:${ancho}%` }), marca != null ? h('i', { style: `left:${Math.min(100, marca)}%`, title: 'Donde deberías ir hoy' }) : null),
      h('p', { class: 'medidor-detalle' }, `${pesos(valor)} de ${pesos(meta)}`, extra ? h('br') : null, extra || null));
  }

  function pintar(d) {
    datos = d;
    const m = d.meta;
    const hoyExtra = m.faltaHoy > 0 ? h('span', { class: 'falta' }, `Faltan ${pesos(m.faltaHoy)}`) : h('span', { class: 'cumplida' }, '✓ Meta del día cumplida');
    const mesExtra = m.faltaMes > 0
      ? h('span', { class: m.alcanza ? '' : 'falta' }, `Faltan ${pesos(m.faltaMes)} → ${pesos(m.necesarioDia)} por día (${m.diasQuedan} ${m.diasQuedan === 1 ? 'día' : 'días'})`)
      : h('span', { class: 'cumplida' }, '✓ Meta del mes cumplida');

    const bloques = [h('div', { class: 'medidores' },
      medidor('Meta de hoy', m.hoy, m.metaDiaria, m.pctHoy, hoyExtra),
      medidor(`Meta de ${m.mes}`, m.totalMes, m.metaMensual, m.pctMes, mesExtra, m.deberiaIr))];

    const agot = d.agotandose || [];
    if (agot.length) {
      bloques.push(h('div', { class: 'aviso-bloque' },
        h('h3', {}, 'Se están acabando', h('span', { class: 'cuenta' }, String(d.totalAgotandose))),
        h('ul', { class: 'lista-aviso' }, agot.slice(0, 6).map((p) => h('li', {},
          h('span', { class: `pildora ${CLASE[p.estado]}` }, ETIQUETA[p.estado]),
          h('span', { class: 'nombre' }, p.nombre, p.seVende ? h('span', { class: 'fuego', title: 'Se vende mucho este mes' }, ' 🔥') : null),
          h('span', { class: 'cifra' }, p.saldo <= 0 ? '0' : `${p.saldo.toLocaleString('es-CO')} ${p.medida}`)))),
        d.totalAgotandose > 6 || d.costoReponer ? h('p', { class: 'aviso-nota' },
          [d.totalAgotandose > 6 ? `…y ${d.totalAgotandose - 6} más.` : '', d.costoReponer ? ` Reponer todo cuesta unos ${pesos(d.costoReponer)}.` : ''].join('').trim()) : null));
    } else if (d.edad?.inventarioSeg != null) {
      bloques.push(h('div', { class: 'aviso-bloque' }, h('h3', {}, 'Inventario'), h('p', { class: 'aviso-nota' }, 'Sin alertas: nada se está acabando. 👌')));
    }

    const pe = d.perdidas;
    if (pe && (pe.faltante > 0 || pe.conteos > 0 || pe.anulacionesMes > 0)) {
      bloques.push(h('div', { class: 'aviso-bloque' },
        h('h3', {}, 'Pérdidas de inventario'),
        pe.faltante > 0
          ? h('p', { class: 'medidor-detalle' }, h('span', { class: 'falta' }, `Faltan ${pesos(pe.faltante)}`), ` en ${pe.conteos} ${pe.conteos === 1 ? 'conteo' : 'conteos'} este mes`)
          : h('p', { class: 'aviso-nota' }, 'Sin faltantes en los conteos de este mes 👌'),
        (pe.peores || []).length ? h('ul', { class: 'lista-aviso' }, pe.peores.slice(0, 3).map((p) => h('li', {},
          h('span', { class: 'nombre' }, p.nombre),
          h('span', { class: 'cifra' }, `${p.cantidad.toLocaleString('es-CO')} · ${pesos(p.costo)}`)))) : null,
        pe.anulacionesMes ? h('p', { class: 'aviso-nota' }, `Anulaciones del mes: ${pe.anulacionesMes} (${pesos(pe.valorAnulado || 0)}).`) : null));
    }

    const top = d.masVendidos || [];
    if (top.length) {
      bloques.push(h('div', { class: 'aviso-bloque' },
        h('h3', {}, `Lo más vendido en ${m.mes}`),
        h('ol', { class: 'lista-aviso top' }, top.map((p, i) => h('li', {},
          h('span', { class: 'puesto' }, String(i + 1)),
          h('span', { class: 'nombre' }, p.nombre),
          h('span', { class: 'cifra' }, pesos(p.valor)))))));
    }
    cuerpo.replaceChildren(...bloques);
    const partes = [`Ventas ${haceCuanto(d.edad?.ventasSeg)}`];
    if (d.edad?.inventarioSeg != null) partes.push(`inventario ${haceCuanto(d.edad.inventarioSeg)}`);
    pie.replaceChildren(...(d.actualizando ? [h('span', { class: 'punto girando', 'aria-hidden': 'true' }), 'Actualizando inventario y ventas por producto con VectorPOS… · '] : []), partes.join(' · '));
  }

  async function cargar(fresco = false) {
    clearTimeout(sondeo);
    try {
      const d = await pedirAlertas({ fresco });
      pintar(d);
      // Inventario o lo más vendido todavía no llegan (VectorPOS tarda ~1 min): se vuelve a preguntar
      if (d.actualizando || d.edad?.topSeg == null || d.edad?.inventarioSeg == null) sondeo = setTimeout(() => { if (tarjeta.isConnected) cargar(true); }, d.actualizando ? 10000 : 30000);
    } catch (err) {
      if (!datos) cuerpo.replaceChildren(h('p', { class: 'aviso-nota' }, err.message));
      pie.textContent = `${err.message} Reintento en 20 s.`;
      sondeo = setTimeout(() => { if (tarjeta.isConnected) cargar(true); }, 20000);
    }
  }

  const guardado = alertasGuardadas();
  if (guardado?.meta) { try { pintar(guardado); } catch { /* formato viejo */ } }
  cargar();
  return tarjeta;
}
