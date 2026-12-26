// Aviso de «NUEVA VENTA»: qué se vendió en esta venta y en qué medida.
// - La unidad sale de la categoría real de VectorPOS (catálogo), no del nombre:
//   «ASAD LATTAFA» es un original y va por unidad aunque el nombre no lo diga.
// - Un gramo de esencia cuesta unos cientos de pesos: si «1 gr» vale $195.000, es una unidad.
// - Para saber qué entró en ESTA venta se compara con la foto anterior de los productos del día.
const { limpiarNombre } = require('./lectura-pos');

const PRECIO_MAX_GRAMO = 5000; // ninguna esencia vale más de esto por gramo

function unidadDe(p, mapa = {}, inferir = () => '') {
  const nombre = String(p.nombre || '');
  const cat = String(mapa[limpiarNombre(nombre).toLowerCase()] || inferir(nombre) || '').toUpperCase();
  let esencia = cat ? cat.startsWith('ESENCIA') : true;
  if (esencia && p.cantidad > 0 && p.valor / p.cantidad > PRECIO_MAX_GRAMO) esencia = false;
  return esencia ? 'gr' : 'und';
}

function cantidadTexto(cantidad, unidad) {
  const n = Math.round(cantidad * 100) / 100;
  if (unidad === 'gr') return `${n.toLocaleString('es-CO')} gr`;
  return `${n.toLocaleString('es-CO')} ${n === 1 ? 'unidad' : 'unidades'}`;
}

/** { nombre: { cantidad, valor } } para guardar y comparar en el próximo aviso */
function fotoProductos(productos) {
  const foto = {};
  for (const p of productos || []) foto[p.nombre] = { cantidad: p.cantidad || 0, valor: p.valor || 0 };
  return foto;
}

/** Lo que subió desde la foto anterior; null si no hay foto (no se sabe qué es nuevo). */
function productosDeEstaVenta(antes, ahora) {
  if (!antes) return null;
  const nuevos = [];
  for (const p of ahora || []) {
    const a = antes[p.nombre] || { cantidad: 0, valor: 0 };
    const cantidad = (p.cantidad || 0) - a.cantidad, valor = (p.valor || 0) - a.valor;
    if (cantidad > 0 || valor > 0) nuevos.push({ nombre: p.nombre, cantidad: Math.max(cantidad, 0), valor: Math.max(valor, 0) });
  }
  return nuevos.sort((x, y) => y.valor - x.valor);
}

/** Revisión de un día: una línea por producto (categoría real, medida y valor) y el total. */
function resumenDia(productos, mapa = {}, inferir = () => '') {
  const fp = (v) => Math.round(v || 0).toLocaleString('es-CO');
  const lineas = (productos || []).map((p) => {
    const cat = String(mapa[limpiarNombre(p.nombre).toLowerCase()] || inferir(p.nombre) || 'SIN CATEGORÍA').toUpperCase();
    return `${p.nombre} · ${cat} · ${cantidadTexto(p.cantidad, unidadDe(p, mapa, inferir))} · $${fp(p.valor)}`;
  });
  const total = (productos || []).reduce((s, p) => s + (p.valor || 0), 0);
  return [...lineas, `Total productos: $${fp(total)}`].join('\n');
}

// Grupos del aviso, en este orden. La categoría viene del catálogo de VectorPOS.
const GRUPOS = [
  { clave: 'originales', titulo: '✨ *Originales*', es: (c, u) => c.startsWith('ORIGINAL') || (!c && u === 'und') },
  { clave: 'replicas', titulo: '💎 *Réplicas 1.1*', es: (c) => c.startsWith('REPLICA') || c.startsWith('RÉPLICA') },
  { clave: 'esencias', titulo: '🧪 *Esencias*', es: (c, u) => u === 'gr' },
  { clave: 'envases', titulo: '🫙 *Envases y tapas*', es: (c) => c.startsWith('ENVASE') || c.includes('TAPA') },
  { clave: 'otros', titulo: '📦 *Otros*', es: () => true },
];

/** Texto para Telegram: productos agrupados (originales, esencias, envases…) con subtotal por grupo. */
function ventaOrganizada(productos, mapa = {}, inferir = () => '') {
  const fp = (v) => Math.round(v || 0).toLocaleString('es-CO');
  const grupos = GRUPOS.map((g) => ({ ...g, items: [] }));
  for (const p of productos || []) {
    const cat = String(mapa[limpiarNombre(p.nombre).toLowerCase()] || inferir(p.nombre) || '').toUpperCase();
    const uni = unidadDe(p, mapa, inferir);
    grupos.find((g) => g.es(cat, uni)).items.push({ ...p, uni });
  }
  const bloques = [];
  for (const g of grupos) {
    if (!g.items.length) continue;
    g.items.sort((a, b) => (b.valor || 0) - (a.valor || 0));
    const sub = g.items.reduce((s, p) => s + (p.valor || 0), 0);
    const cant = g.items.reduce((s, p) => s + (p.cantidad || 0), 0);
    const medida = g.clave === 'esencias' ? ` (${cantidadTexto(cant, 'gr')})` : g.items.length > 1 ? ` (${cantidadTexto(cant, 'und')})` : '';
    bloques.push([`${g.titulo}${medida} — $${fp(sub)}`,
      ...g.items.map((p) => `• ${p.nombre}: ${cantidadTexto(p.cantidad, p.uni)}${p.valor > 0 ? ` — $${fp(p.valor)}` : ''}`)].join('\n'));
  }
  return bloques.join('\n\n');
}

module.exports = { unidadDe, cantidadTexto, fotoProductos, productosDeEstaVenta, resumenDia, ventaOrganizada, PRECIO_MAX_GRAMO };
