// Conexión con Chu (bot en Railway) y forma de mostrar sus respuestas.
import { leerPorCategoria, vistaPorCategoria } from './ventas-categoria.js';
import { token } from './api.js';
import { urlBot } from './config.js';

export async function pedirBot(ruta, { metodo = 'GET', cuerpo, tipo } = {}) {
  let res;
  const headers = { Authorization: `Bearer ${token()}` };
  if (cuerpo != null) headers['Content-Type'] = tipo || 'application/json';
  try {
    res = await fetch(urlBot() + ruta, {
      method: metodo, headers,
      body: cuerpo == null ? undefined : (tipo ? cuerpo : JSON.stringify(cuerpo)),
    });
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

export function haceCuanto(seg) {
  if (seg == null) return '';
  if (seg < 60) return 'hace un momento';
  const min = Math.round(seg / 60);
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  return `hace ${h} h`;
}

/** Agrega *negrita* y _cursiva_ de Telegram como nodos de texto (nunca HTML). */
function enLinea(h, el, linea) {
  const re = /\*([^*\n]+)\*|_([^_\n]+)_/g;
  let i = 0, m;
  while ((m = re.exec(linea))) {
    if (m.index > i) el.append(linea.slice(i, m.index));
    el.append(m[1] != null ? h('strong', {}, m[1]) : h('em', {}, m[2]));
    i = re.lastIndex;
  }
  if (i < linea.length) el.append(linea.slice(i));
  return el;
}

/**
 * Pinta un informe de Telegram de forma ordenada: títulos, filas «etiqueta → valor»,
 * barras de progreso y separadores. Todo como texto.
 */
export function informeBonito(h, texto) {
  // Ventas por categoría: vista propia con barras y tarjetas (mismo informe, mismas cifras)
  const porCategoria = leerPorCategoria(texto);
  if (porCategoria) {
    return h('div', { class: 'informe-texto' }, informeBonito(h, porCategoria.antes),
      vistaPorCategoria(h, porCategoria), informeBonito(h, porCategoria.despues));
  }
  const bloque = h('div', { class: 'informe-texto' });
  let lista = null;
  const cerrarLista = () => { lista = null; };
  for (const cruda of texto.split('\n')) {
    const linea = cruda.replace(/\s+$/, '');
    if (/Asistente de Chu/.test(linea)) continue;
    if (/^[─━—-]{6,}\s*$/.test(linea.trim())) { cerrarLista(); bloque.append(h('hr')); continue; }
    if (!linea.trim()) { cerrarLista(); bloque.append(h('div', { class: 'hueco' })); continue; }
    const limpio = linea.replace(/[*_]/g, '').trim();
    // Barra de progreso hecha con emojis (🟩⬜ / 🟢⚪)
    const barra = limpio.match(/^([🟩🟢🟨🟧🟥⬜⚪⬛\s]{4,})\s*([\d.,]+)\s*%/u);
    if (barra) {
      const pct = Math.min(100, parseFloat(barra[2].replace(',', '.')) || 0);
      cerrarLista();
      bloque.append(h('div', { class: 'progreso' }, h('span', { class: 'progreso-barra' }, h('span', { style: `width:${pct}%` })), h('strong', {}, `${barra[2]}%`)));
      continue;
    }
    // Título: línea toda en negrita o en mayúsculas
    const tieneValor = /:\s*\S/.test(limpio);
    if (!tieneValor && ((/^\s*\*[^*]+\*\s*$/.test(linea)) || (limpio.length < 60 && limpio === limpio.toUpperCase() && /\p{Lu}{3}/u.test(limpio)))) {
      cerrarLista();
      bloque.append(h('h3', { class: 'informe-titulo' }, limpio));
      continue;
    }
    // Fila «etiqueta: valor»
    // Si toda la línea viene en cursiva/negrita (_…_ o *…*), se quita esa envoltura antes de partirla
    // (también con un emoji delante: «💰 *Total: $565.000*»)
    const fila = linea.replace(/^(\s*)((?:\p{Extended_Pictographic}\uFE0F?\s*)?)([*_])([^*_]+)\3\s*$/u, '$1$2$4').match(/^(\s*)([^:]{1,48}?):\s+(.+)$/);
    if (fila && !/https?$/i.test(fila[2])) {
      if (!lista) { lista = h('dl', { class: 'filas' }); bloque.append(lista); }
      lista.append(h('div', { class: fila[1].length ? 'fila sub' : 'fila' },
        enLinea(h, h('dt'), fila[2].trim()), enLinea(h, h('dd'), fila[3].trim())));
      continue;
    }
    cerrarLista();
    bloque.append(enLinea(h, h('p', { class: /^\s{2,}/.test(linea) ? 'sub' : null }), linea.trim()));
  }
  return bloque;
}
