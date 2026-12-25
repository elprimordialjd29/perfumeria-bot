// Cuadre del mes: compras contra facturas, faltantes y sobrantes de los conteos, y saldos
// negativos. Solo cálculos con las filas de VectorPOS; la lectura está en cuadre-pos.js.
const { numeroCO } = require('./perdidas');

const c = (f, i) => String(f[i] ?? '').trim();
const fp = n => Math.round(n || 0).toLocaleString('es-CO');
const unidadDe = (medida) => (/gram|^gr|^ml/i.test(medida || '') ? 'gr' : 'uds');

/**
 * @param movimientos filas de «Movimientos Insumos»: Codigo|Nombre|Cantidad|Concepto|Detalle|Usuario|Fecha|Hora|costo|idSyA
 *   (en Compra el costo es por unidad; en lo demás es el costo de toda la línea)
 * @param facturas filas de «Facturas Compras»: idFactura|Proveedor|Valor|Consumo|Medio Pago|Fecha|…
 * @param comprasInsumo filas de «Insumo Compras»: Codigo|Producto|Valor|Cantidad|Medida
 * @param saldos filas de «Saldo por fecha» (hoy): codigo|nombre|categoria|medida|…|saldo(6)|…
 */
function armarCuadre({ movimientos = [], facturas = [], comprasInsumo = [], saldos = [] }) {
  const medida = new Map(saldos.map(s => [c(s, 0), c(s, 3)]));
  const suma = (lista, fn) => lista.reduce((t, x) => t + fn(x), 0);
  const filas = movimientos.filter(m => c(m, 1) && c(m, 3)).map(m => ({
    codigo: c(m, 0), nombre: c(m, 1), cantidad: numeroCO(m[2]), concepto: c(m, 3), fecha: c(m, 6), costo: numeroCO(m[8]),
  }));
  const de = (re) => filas.filter(f => re.test(f.concepto));

  const facturasTotal = Math.round(suma(facturas.filter(f => c(f, 1)), f => numeroCO(f[2])));
  const porProducto = Math.round(suma(comprasInsumo.filter(f => c(f, 1)), f => numeroCO(f[2])));
  const entradas = Math.round(suma(de(/^compra$/i), f => f.cantidad * f.costo));
  const cifras = [facturasTotal, porProducto, entradas];
  const cuadra = Math.max(...cifras) - Math.min(...cifras) <= Math.max(100, Math.max(...cifras) * 0.005);

  const agrupar = (lista) => {
    const m = new Map();
    for (const f of lista) {
      const x = m.get(f.codigo) || { nombre: f.nombre, cantidad: 0, valor: 0, fechas: new Set(), unidad: unidadDe(medida.get(f.codigo)) };
      x.cantidad += f.cantidad; x.valor += f.costo; x.fechas.add(f.fecha);
      m.set(f.codigo, x);
    }
    return [...m.values()].map(x => ({ ...x, valor: Math.round(x.valor), fechas: [...x.fechas].sort() })).sort((a, b) => b.valor - a.valor);
  };
  const faltantes = agrupar(de(/faltante/i));
  const sobrantes = agrupar(de(/sobrante/i));
  const contadosSet = new Set(de(/registro inventario/i).map(f => f.codigo));
  const vendidos = new Set(de(/vendido/i).map(f => f.codigo));

  return {
    compras: { facturas: facturasTotal, porProducto, entradas, cuadra, nFacturas: facturas.filter(f => c(f, 1)).length },
    costoVendido: Math.round(suma(de(/vendido/i), f => f.costo)),
    faltantes, sobrantes,
    totalFaltante: suma(faltantes, f => f.valor),
    totalSobrante: suma(sobrantes, f => f.valor),
    contados: contadosSet.size,
    vendidosSinContar: [...vendidos].filter(k => !contadosSet.has(k)).length,
    negativos: saldos.filter(s => numeroCO(s[6]) < 0).map(s => ({ nombre: c(s, 1), saldo: numeroCO(s[6]), unidad: unidadDe(c(s, 3)) })),
  };
}

const LINEA = '━━━━━━━━━━━━━━━━━━';

function textoCuadre(r, { desde, hasta }) {
  let t = `🧮 *CUADRE DEL MES*\n_${desde} → ${hasta} · ventas, compras e inventario de VectorPOS_\n\n`;
  const k = r.compras;
  t += `🛒 *Compras: $${fp(k.facturas)}* en ${k.nFacturas} ${k.nFacturas === 1 ? 'factura' : 'facturas'}\n`;
  t += k.cuadra
    ? `✅ Cuadran: lo que entró al inventario ($${fp(k.entradas)}) es lo mismo que dicen las facturas.\n`
    : `⚠️ *No cuadran:* facturas $${fp(k.facturas)} · por producto $${fp(k.porProducto)} · entró al inventario $${fp(k.entradas)}.\n`;
  t += `\n💸 *Costo de lo vendido: $${fp(r.costoVendido)}*\n`;

  const neto = r.totalFaltante - r.totalSobrante;
  t += `\n${LINEA}\n🔍 *CONTEOS DEL MES* · ${r.contados} ${r.contados === 1 ? 'producto contado' : 'productos contados'}\n`;
  t += `🔴 Faltó: *$${fp(r.totalFaltante)}* en ${r.faltantes.length} productos\n`;
  t += `🟢 Sobró: *$${fp(r.totalSobrante)}* en ${r.sobrantes.length} productos\n`;
  t += `📉 *Pérdida neta: $${fp(neto)}*`;
  if (r.costoVendido > 0) t += ` · ${Math.round((neto / r.costoVendido) * 100)}% del costo de lo vendido`;
  t += '\n';
  if (r.faltantes.length) {
    t += `\n*Lo que más faltó*\n`;
    r.faltantes.slice(0, 12).forEach((f, i) => { t += `${i + 1}. *${f.nombre}* — ${fp(f.cantidad)} ${f.unidad} · $${fp(f.valor)}\n`; });
    if (r.faltantes.length > 12) t += `_…y ${r.faltantes.length - 12} más_\n`;
  }
  if (r.sobrantes.length) {
    t += `\n*Lo que sobró*\n`;
    r.sobrantes.slice(0, 5).forEach(f => { t += `• *${f.nombre}* — ${fp(f.cantidad)} ${f.unidad} · $${fp(f.valor)}\n`; });
  }
  t += `\n${LINEA}\n`;
  if (r.negativos.length) {
    t += `❗ *Saldo negativo* (se vendió sin entrada registrada):\n`;
    r.negativos.slice(0, 8).forEach(n => { t += `• ${n.nombre}: ${fp(n.saldo)} ${n.unidad}\n`; });
  } else t += `✅ Ningún producto con saldo negativo.\n`;
  if (r.vendidosSinContar > 0) t += `👀 ${r.vendidosSinContar} productos se vendieron este mes y no se han contado: sus faltantes aún no se conocen.\n`;
  return t;
}

/** ¿Pide cuadrar ventas, compras e inventario? (el cuadre de caja va por otro lado) */
function esPreguntaCuadre(t) {
  const x = String(t || '').toLowerCase();
  if (/caja/.test(x)) return false;
  return /\bcuadr(e|a|an|en|ar)\b/.test(x) || /diferencias?\b.*(compras?|inventario|ventas?)/.test(x);
}

module.exports = { armarCuadre, textoCuadre, esPreguntaCuadre };
