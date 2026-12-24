// Ventas agrupadas por tipo de artículo (esencias con esencias, envases con envases…).
// El tipo sale de la categoría del producto en el inventario de VectorPOS, no del nombre:
// «PREPARACIÓN SINGLER…» no es un envase aunque diga «singler».

const TIPOS = [
  [/^(ESENCIAS|ADICIONAL)/, 'Esencias', 'gr', '💧'],
  [/^ENVASE/, 'Envases', 'uds', '🧴'],
  [/^(ORIGINALES|SPLASH|PERFUMES EN AEROSOL|AEROSOL)/, 'Originales', 'uds', '✨'],
  [/^REPLICA/, 'Réplicas 1.1', 'uds', '🔁'],
  [/^CREMA/, 'Cremas corporales', 'uds', '🧼'],
  [/^INSUMOS/, 'Insumos', 'gr', '🧪'],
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
  for (const g of lista) { g.valor = Math.round(g.valor * 100) / 100; g.productos.sort((a, b) => b.cantidad - a.cantidad || b.valor - a.valor); }
  return lista.sort((a, b) => b.valor - a.valor);
}

const unidad = (u, n) => (u === 'uds' && n === 1 ? 'ud' : u);
const PUESTO = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'];

/** Texto para Telegram y la página: cada tipo con su subtotal y sus artículos, del más vendido al menos. */
function textoPorTipo(grupos) {
  let t = '';
  for (const g of grupos) {
    t += `\n${g.icono} *${g.tipo.toUpperCase()} — ${pesos(g.valor)}* (${cant(g.cantidad)} ${unidad(g.unidad, g.cantidad)})\n`;
    g.productos.forEach((p, i) => { t += `${PUESTO[i] || `${i + 1}.`} *${p.nombre}*: ${cant(p.cantidad)} ${unidad(g.unidad, p.cantidad)} · ${pesos(p.valor)}\n`; });
  }
  const suma = grupos.reduce((s, g) => s + g.valor, 0);
  return t + `\n💰 *TOTAL: ${pesos(suma)}*\n`;
}

module.exports = { agruparPorTipo, textoPorTipo, tipoDe };
