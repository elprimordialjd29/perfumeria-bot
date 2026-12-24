// Ventas agrupadas por tipo de artículo (esencias con esencias, envases con envases…).
// El tipo sale de la categoría del producto en el inventario de VectorPOS, no del nombre:
// «PREPARACIÓN SINGLER…» no es un envase aunque diga «singler».

const TIPOS = [
  [/^(ESENCIAS|ADICIONAL)/, 'Esencias', 'gr', '💧'],
  [/^ENVASE/, 'Envases', 'uds', '🫙'],
  [/^(ORIGINALES|SPLASH|PERFUMES EN AEROSOL|AEROSOL)/, 'Originales', 'uds', '💎'],
  [/^REPLICA/, 'Réplicas 1.1', 'uds', '✨'],
  [/^CREMA/, 'Cremas corporales', 'uds', '🧴'],
  [/^INSUMOS/, 'Insumos', 'gr', '⚗️'],
];
const RECARGAS = { tipo: 'Recargas y preparaciones', unidad: 'uds', icono: '🔄' };
const OTROS = { tipo: 'Otros', unidad: 'uds', icono: '📦' };
// Lo que se cobra y no es un producto del inventario
const ES_SERVICIO = /^(prepr?araci[oó]n|prep\b|recarga)/i;

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
const pesos = (n) => '$' + Math.round(n).toLocaleString('es-CO');
const cant = (n) => (Number.isInteger(n) ? n : Math.round(n * 100) / 100).toLocaleString('es-CO');

function tipoDe(nombre, categoria) {
  if (categoria) {
    const t = TIPOS.find(([re]) => re.test(norm(categoria)));
    if (t) return { tipo: t[1], unidad: t[2], icono: t[3] };
  }
  const n = String(nombre).trim();
  if (!categoria && /^adicional gramo/i.test(n)) return tipoDe(n, 'ESENCIAS');
  if (!categoria && ES_SERVICIO.test(n)) return RECARGAS;
  return OTROS;
}

/** productos: [{nombre, cantidad, valor}] del informe de VectorPOS; inventario: [{nombre, categoria}]. */
function agruparPorTipo(productos, inventario = []) {
  const catDe = new Map(inventario.map((p) => [norm(p.nombre), p.categoria]));
  const grupos = new Map();
  for (const p of productos || []) {
    const { tipo, unidad, icono } = tipoDe(p.nombre, catDe.get(norm(p.nombre)));
    const g = grupos.get(tipo) || { tipo, unidad, icono, cantidad: 0, valor: 0, productos: [] };
    g.cantidad += Number(p.cantidad) || 0;
    g.valor += Number(p.valor) || 0;
    g.productos.push(p);
    grupos.set(tipo, g);
  }
  const lista = [...grupos.values()];
  for (const g of lista) { g.valor = Math.round(g.valor * 100) / 100; g.productos.sort((a, b) => b.valor - a.valor || b.cantidad - a.cantidad); }
  return lista.sort((a, b) => b.valor - a.valor);
}

const unidad = (u, n) => (u === 'uds' && n === 1 ? 'ud' : u);
const MEDALLA = ['🥇', '🥈', '🥉'];
const LINEA = '━━━━━━━━━━━━━━━━━━';
const pct = (v, total) => (total > 0 ? v / total * 100 : 0);
const pctTxt = (p) => (p > 0 && p < 1 ? '<1%' : `${Math.round(p)}%`);
const barra = (p) => { const n = Math.max(0, Math.min(10, Math.round(p / 10))); return '▰'.repeat(n) + '▱'.repeat(10 - n); };

/** Texto para Telegram y la página: resumen por categoría, el detalle de cada una y el total. */
function textoPorTipo(grupos) {
  const total = grupos.reduce((s, g) => s + g.valor, 0);
  let t = '\n*POR CATEGORÍA*\n';
  for (const g of grupos) t += `${barra(pct(g.valor, total))} ${pctTxt(pct(g.valor, total))} · ${g.icono} ${g.tipo} · ${pesos(g.valor)}\n`;
  for (const g of grupos) {
    const n = g.productos.length;
    t += `\n${LINEA}\n${g.icono} *${g.tipo.toUpperCase()}* · ${pesos(g.valor)} · ${pctTxt(pct(g.valor, total))}\n`;
    t += `_${cant(g.cantidad)} ${unidad(g.unidad, g.cantidad)} · ${n} ${n === 1 ? 'producto' : 'productos'}_\n`;
    g.productos.forEach((p, i) => { t += `${MEDALLA[i] || `${i + 1}.`} *${p.nombre}* — ${cant(p.cantidad)} ${unidad(g.unidad, p.cantidad)} · ${pesos(p.valor)}\n`; });
  }
  return t + `\n${LINEA}\n💰 *TOTAL: ${pesos(total)}*\n`;
}

module.exports = { agruparPorTipo, textoPorTipo, tipoDe };
