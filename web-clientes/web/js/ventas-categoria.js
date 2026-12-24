// «Ventas de hoy» en la página: en vez del texto de Telegram, una vista con barras por categoría,
// una tarjeta por categoría con sus artículos y el total. Lee el mismo informe de Chu,
// así que la página y Telegram dicen exactamente lo mismo.

const MEDALLAS = { '🥇': 1, '🥈': 2, '🥉': 3 };
const numero = (s) => Number(String(s).replace(/[^\d]/g, '')) || 0;
const pesos = (n) => '$' + Math.round(n).toLocaleString('es-CO');

/** Parte el informe en: lo de antes, las categorías, el total y lo de después. null si no trae categorías. */
export function leerPorCategoria(texto) {
  const lineas = String(texto || '').split('\n');
  const ini = lineas.findIndex((l) => l.trim() === '*POR CATEGORÍA*');
  const fin = lineas.findIndex((l, i) => i > ini && /^💰 \*TOTAL: /.test(l.trim()));
  if (ini < 0 || fin < 0) return null;
  const grupos = [];
  let g = null;
  for (const cruda of lineas.slice(ini + 1, fin)) {
    const l = cruda.trim();
    let m = l.match(/^(\S+) \*([^*]+)\* · (\$[\d.]+) · (<?\d+%)$/u);
    if (m) {
      g = { icono: m[1], nombre: m[2].charAt(0) + m[2].slice(1).toLowerCase(), valor: numero(m[3]), pct: m[4], detalle: '', items: [] };
      grupos.push(g);
      continue;
    }
    if (!g) continue;
    m = l.match(/^_(.+)_$/);
    if (m && !g.detalle) { g.detalle = m[1]; continue; }
    m = l.match(/^(🥇|🥈|🥉|\d+\.) \*(.+)\* — (.+) · (\$[\d.]+)$/u);
    if (m) g.items.push({ puesto: MEDALLAS[m[1]] || parseInt(m[1], 10), nombre: m[2], cantidad: m[3], valor: numero(m[4]) });
  }
  // El nombre de la categoría tal como lo escribe el resumen («Réplicas 1.1», no «Réplicas 1.1» en minúsculas)
  for (const l of lineas.slice(ini + 1)) {
    const m = l.trim().match(/^[▰▱]{10} \S+ · (\S+) (.+) · \$[\d.]+$/u);
    if (!m) break;
    const x = grupos.find((y) => y.icono === m[1]);
    if (x) x.nombre = m[2];
  }
  return {
    antes: lineas.slice(0, ini).join('\n'),
    grupos,
    total: numero(lineas[fin]),
    despues: lineas.slice(fin + 1).join('\n'),
  };
}

/** Vista de las categorías (h = el creador de elementos de la página). */
export function vistaPorCategoria(h, r) {
  const ancho = (v, max) => `width:${max > 0 ? Math.max(2, (v / max) * 100) : 0}%`;
  const resumen = h('div', { class: 'vc-resumen' },
    h('h3', { class: 'vc-encabezado' }, 'Por categoría'),
    ...r.grupos.map((g) => h('div', { class: 'vc-fila' },
      h('span', { class: 'vc-nombre' }, h('span', { 'aria-hidden': 'true' }, g.icono), ' ', g.nombre),
      h('span', { class: 'vc-cifra' }, h('strong', {}, pesos(g.valor)), h('small', {}, g.pct)),
      h('span', { class: 'vc-barra', 'aria-hidden': 'true' }, h('i', { style: `width:${g.pct.startsWith('<') ? 1 : parseInt(g.pct, 10)}%` })))));
  const tarjetas = r.grupos.map((g, i) => {
    const max = Math.max(...g.items.map((x) => x.valor), 0);
    return h('details', { class: 'vc-grupo', ...(i === 0 ? { open: '' } : {}) },
      h('summary', {},
        h('span', { class: 'vc-icono', 'aria-hidden': 'true' }, g.icono),
        h('span', { class: 'vc-titulo' }, g.nombre, h('small', {}, g.detalle)),
        h('span', { class: 'vc-monto' }, pesos(g.valor), h('small', {}, `${g.pct} del día`))),
      h('ol', { class: 'vc-items' }, ...g.items.map((x) => h('li', {},
        h('span', { class: `vc-puesto${x.puesto <= 3 ? ` p${x.puesto}` : ''}` }, String(x.puesto)),
        h('span', { class: 'vc-art' }, x.nombre, h('small', {}, x.cantidad)),
        h('span', { class: 'vc-v' }, pesos(x.valor)),
        h('span', { class: 'vc-mini', 'aria-hidden': 'true' }, h('i', { style: ancho(x.valor, max) }))))));
  });
  return h('section', { class: 'vc' }, resumen, ...tarjetas,
    h('div', { class: 'vc-total' }, h('span', {}, 'Total vendido'), h('strong', {}, pesos(r.total))));
}
