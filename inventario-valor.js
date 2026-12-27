// ════════════════════════════════════════════════════════════
// Valor real del inventario: lo que hay hoy en el local, producto por producto.
//
// Cada producto vale su saldo de hoy × lo que se pagó la última vez que se compró (compras en los
// movimientos de VectorPOS). Si nunca se compró en el período, el costo del catálogo de VectorPOS.
// Avisa lo que hay que revisar: catálogo con un costo que no cuadra con lo que se paga, productos
// sin ningún costo y saldos negativos (esos no suman). Solo cálculos, sin leer ni escribir nada.
// ════════════════════════════════════════════════════════════
const r = (n) => Math.round(Number(n) || 0);
const pesos = (n) => (n < 0 ? '−$' : '$') + Math.abs(r(n)).toLocaleString('es-CO');
// Costo por unidad: con un decimal si es menor de $100 (el alcohol cuesta $12,5 el ml y redondeado no cuadra)
const costoU = (n) => (Math.abs(n) < 100 && Math.round(n) !== n ? '$' + (Math.round(n * 10) / 10).toLocaleString('es-CO') : pesos(n));
const cant = (n) => (Math.round(n * 10) / 10).toLocaleString('es-CO');
const numeroCO = (s) => {
  s = String(s ?? '').trim();
  if (!s) return NaN;
  return Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : /^-?\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, '') : s);
};
const unidad = (medida) => (/gram|^gr?$/i.test(String(medida || '').trim()) ? 'gr' : 'und');
const MAS_DE = 2; // el catálogo no cuadra si está a más del doble (o menos de la mitad) de lo que se pagó

function tipoDe(categoria, nombre) {
  const c = `${categoria || ''} ${nombre || ''}`.toUpperCase();
  if (/ESENCIA/.test(c)) return 'Esencias';
  if (/ENVASE|TAPA|PERFUMERO|ATOMIZADOR|FRASCO/.test(c)) return 'Envases';
  if (/ORIGINAL/.test(c)) return 'Originales';
  if (/R[EÉ]PLICA|1\.1/.test(c)) return 'Réplicas';
  return 'Otros';
}

const normal = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

/** Código (y nombre, por si el código no viene) → { costo, fecha } de la compra más reciente con costo. */
function ultimoCostoCompra(movimientos = []) {
  const u = new Map();
  for (const m of movimientos) {
    if (!/^compra$/i.test(String(m[3] || '').trim())) continue;
    const cod = String(m[0] || '').trim(), costo = numeroCO(m[8]), clave = `${m[6] || ''} ${m[7] || ''}`;
    if (!cod || !(costo > 0)) continue;
    const prev = u.get(cod);
    if (!prev || clave >= prev.clave) u.set(cod, { costo, fecha: String(m[6] || ''), clave });
    const n = 'N:' + normal(m[1]), pn = u.get(n);
    if (normal(m[1]) && (!pn || clave >= pn.clave)) u.set(n, { costo, fecha: String(m[6] || ''), clave });
  }
  return u;
}

function valorarInventario({ inventario = [], movimientos = [] }) {
  const compras = ultimoCostoCompra(movimientos);
  const productos = inventario.map((p) => {
    const saldo = Number(p.saldo) || 0, cat = Number(p.costoUnidad) || 0;
    const compra = compras.get(String(p.codigo || '').trim()) || compras.get('N:' + normal(p.nombre));
    const costo = compra ? compra.costo : cat;
    const fuente = compra ? 'compra' : cat > 0 ? 'catalogo' : 'ninguno';
    return {
      nombre: p.nombre, codigo: p.codigo, tipo: tipoDe(p.categoria, p.nombre), unidad: unidad(p.medida), saldo,
      costo, fuente, costoCatalogo: cat, ultimaCompra: compra?.fecha || '',
      valor: saldo > 0 ? r(saldo * costo) : 0, valorCatalogo: saldo > 0 ? r(saldo * cat) : 0,
    };
  });
  const hoy = productos.filter((p) => p.saldo > 0);
  const porTipo = ['Esencias', 'Envases', 'Originales', 'Réplicas', 'Otros']
    .map((tipo) => { const l = hoy.filter((p) => p.tipo === tipo); return { tipo, productos: l.length, valor: l.reduce((t, p) => t + p.valor, 0) }; })
    .filter((x) => x.productos);
  return {
    productos, porTipo, conSaldo: hoy.length,
    total: hoy.reduce((t, p) => t + p.valor, 0),
    totalCatalogo: hoy.reduce((t, p) => t + p.valorCatalogo, 0),
    masValiosos: [...hoy].sort((a, b) => b.valor - a.valor).slice(0, 10),
    costoNoCuadra: hoy.filter((p) => p.fuente === 'compra' && p.costoCatalogo > 0 && (p.costoCatalogo > p.costo * MAS_DE || p.costoCatalogo * MAS_DE < p.costo))
      .sort((a, b) => Math.abs(b.valorCatalogo - b.valor) - Math.abs(a.valorCatalogo - a.valor)),
    sinCosto: hoy.filter((p) => p.fuente === 'ninguno'),
    negativos: productos.filter((p) => p.saldo < 0).sort((a, b) => a.saldo - b.saldo),
  };
}

function textoInventarioValor(v, { max = 12 } = {}) {
  const l = [
    '📦 *VALOR REAL DEL INVENTARIO*',
    '_Lo que hay hoy en el local × lo que se pagó la última vez que se compró_',
    '',
    `🏦 *TOTAL: ${pesos(v.total)}* _(${v.conSaldo} productos con saldo)_`,
    ...v.porTipo.map((x) => `   • ${x.tipo}: ${pesos(x.valor)} _(${x.productos})_`),
    '',
    '💎 *Lo que más vale*',
    ...v.masValiosos.slice(0, 10).map((p, i) => `${i + 1}. ${p.nombre}: ${cant(p.saldo)} ${p.unidad} × ${costoU(p.costo)} = *${pesos(p.valor)}*${p.fuente === 'catalogo' ? ' _(costo del catálogo)_' : ''}`),
  ];
  if (v.costoNoCuadra.length) {
    l.push('', `⚠️ *Costo del catálogo que no cuadra con lo que pagas* (${v.costoNoCuadra.length})`);
    l.push(...v.costoNoCuadra.slice(0, max).map((p) => `• ${p.nombre}: catálogo ${pesos(p.costoCatalogo)} y la última compra fue a ${pesos(p.costo)} por ${p.unidad}`));
    if (v.costoNoCuadra.length > max) l.push(`_…y ${v.costoNoCuadra.length - max} más_`);
  }
  if (v.sinCosto.length) l.push('', `❓ *Sin ningún costo* (no suman): ${v.sinCosto.slice(0, max).map((p) => `${p.nombre} (${cant(p.saldo)} ${p.unidad})`).join(', ')}${v.sinCosto.length > max ? '…' : ''}`);
  if (v.negativos.length) l.push('', `🔻 *Saldo negativo* (no suman, hay que contarlos): ${v.negativos.slice(0, max).map((p) => `${p.nombre} (${cant(p.saldo).replace('-', '−')} ${p.unidad})`).join(', ')}${v.negativos.length > max ? '…' : ''}`);
  l.push('', `_Con los costos del catálogo, VectorPOS dice ${pesos(v.totalCatalogo)}. El valor real usa lo que de verdad pagaste._`);
  return l.join('\n');
}

const sinTildes = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** «valor real del inventario», «cuánto vale el inventario / la mercancía», «inventario real». */
function esPreguntaInventarioReal(texto) {
  const t = sinTildes(texto);
  return /\bvalor\s+(?:real\s+)?del?\s+(?:inventario|mercancia)\b|\bcuant[oa]\s+vale\s+(?:el|mi|todo\s+el)\s+inventario|\bcuanto\s+vale\s+(?:la|mi|toda\s+la)\s+mercancia|\binventario\s+real\b|\binventario\s+valorizado\b/.test(t);
}

module.exports = { esPreguntaInventarioReal, valorarInventario, textoInventarioValor, ultimoCostoCompra, tipoDe };
