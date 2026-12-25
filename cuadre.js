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

const normNombre = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const ES_SERVICIO = /^(prep|preparaci|adicional|recarga|servicio|domicilio)/i;

/**
 * Validación desde que hay información: para cada producto, stock anterior (su primer conteo)
 * + compras − ventas − faltantes + sobrantes ± otros movimientos = stock de hoy en VectorPOS.
 * Y cada venta del reporte de ventas comparada con lo que descontó del inventario.
 * @param movimientos todas las filas de «Movimientos Insumos» desde el inicio
 * @param saldos «Saldo por fecha» de hoy · @param ventasProducto [{nombre, cantidad, valor}] del mismo período
 */
function armarHistoria({ movimientos = [], saldos = [], ventasProducto = [] }) {
  const filas = movimientos.filter(m => c(m, 0) && c(m, 3)).map(m => ({
    codigo: c(m, 0), nombre: c(m, 1), cantidad: numeroCO(m[2]), concepto: c(m, 3), detalle: c(m, 4), fecha: c(m, 6), hora: c(m, 7), costo: numeroCO(m[8]),
  })).sort((a, b) => (a.fecha + a.hora).localeCompare(b.fecha + b.hora));
  const enSaldos = new Map(saldos.filter(s => c(s, 0)).map(s => [c(s, 0), s]));
  const libro = new Map();
  let valorAnterior = 0, valorCompras = 0, costoVendido = 0;
  for (const f of filas) {
    if (/vendido/i.test(f.concepto)) costoVendido += f.costo;
    if (!enSaldos.has(f.codigo)) continue; // servicios y recetas: no son inventario
    let p = libro.get(f.codigo);
    if (!p) {
      p = { codigo: f.codigo, nombre: f.nombre, anterior: 0, compras: 0, vendido: 0, descontadoDirecto: 0, faltante: 0, sobrante: 0, otros: 0, valorFaltante: 0, valorSobrante: 0, ultimoConteo: null };
      libro.set(f.codigo, p);
      // El primer movimiento es su conteo inicial: ese es el stock anterior
      if (/registro inventario/i.test(f.concepto)) { p.anterior = f.cantidad; valorAnterior += f.costo; continue; }
    }
    if (/registro inventario/i.test(f.concepto)) p.ultimoConteo = f.fecha;
    else if (/^compra$/i.test(f.concepto)) { p.compras += f.cantidad; valorCompras += f.cantidad * f.costo; }
    else if (/vendido/i.test(f.concepto)) { p.vendido -= f.cantidad; if (!/^preparaci/i.test(f.detalle)) p.descontadoDirecto -= f.cantidad; }
    else if (/faltante/i.test(f.concepto)) { p.faltante += f.cantidad; p.valorFaltante += f.costo; }
    else if (/sobrante/i.test(f.concepto)) { p.sobrante += f.cantidad; p.valorSobrante += f.costo; }
    else p.otros += f.cantidad;
  }
  const r2 = n => Math.round(n * 100) / 100;
  const productos = [...libro.values()].map(p => {
    const s = enSaldos.get(p.codigo);
    const esperado = r2(p.anterior + p.compras - p.vendido - p.faltante + p.sobrante + p.otros);
    const saldoHoy = numeroCO(s[6]);
    const { descontadoDirecto, ...resto } = p;
    return {
      ...resto, unidad: unidadDe(c(s, 3)), vendido: r2(p.vendido), esperado, saldoHoy, cuadra: Math.abs(esperado - saldoHoy) < 0.5,
      valorFaltante: Math.round(p.valorFaltante), valorSobrante: Math.round(p.valorSobrante), _directo: r2(descontadoDirecto),
    };
  });
  const porNombre = new Map(productos.map(p => [normNombre(p.nombre), p]));
  const ventasSinDescontar = [], ventasSinInventario = [];
  for (const v of ventasProducto) {
    const p = porNombre.get(normNombre(v.nombre));
    if (!p) { if (!ES_SERVICIO.test(v.nombre.trim())) ventasSinInventario.push(v); continue; }
    if (Math.abs(v.cantidad - p._directo) > 0.5) ventasSinDescontar.push({ nombre: p.nombre, unidad: p.unidad, vendido: v.cantidad, descontado: p._directo });
  }
  productos.forEach(p => delete p._directo);
  const desde = filas[0]?.fecha || null;
  return {
    desde, productos,
    noCuadran: productos.filter(p => !p.cuadra),
    faltantes: productos.filter(p => p.valorFaltante - p.valorSobrante > 0).sort((a, b) => (b.valorFaltante - b.valorSobrante) - (a.valorFaltante - a.valorSobrante)),
    valorAnterior: Math.round(valorAnterior), valorCompras: Math.round(valorCompras), costoVendido: Math.round(costoVendido),
    totalFaltante: productos.reduce((t, p) => t + p.valorFaltante, 0),
    totalSobrante: productos.reduce((t, p) => t + p.valorSobrante, 0),
    nuncaContados: productos.filter(p => !p.ultimoConteo && p.vendido > 0).length,
    ventasSinDescontar: ventasSinDescontar.sort((a, b) => Math.abs(b.vendido - b.descontado) - Math.abs(a.vendido - a.descontado)),
    ventasSinInventario,
  };
}

function textoHistoria(h, { hasta }) {
  let t = `🧮 *VALIDACIÓN DESDE EL INICIO*\n_${h.desde} → ${hasta} · stock anterior + compras − ventas, contra los conteos_\n\n`;
  t += `📦 Stock anterior (primer conteo): *$${fp(h.valorAnterior)}*\n`;
  t += `🛒 Compras: *$${fp(h.valorCompras)}*\n`;
  t += `💸 Costo de lo vendido: *$${fp(h.costoVendido)}*\n\n`;
  t += h.noCuadran.length
    ? `⚠️ *${h.noCuadran.length} productos no cuadran* en el sistema (stock anterior + compras − ventas ± conteos ≠ stock de hoy):\n` +
      h.noCuadran.slice(0, 8).map(p => `• ${p.nombre}: debería haber ${fp(p.esperado)} ${p.unidad} y VectorPOS dice ${fp(p.saldoHoy)}`).join('\n') + '\n'
    : `✅ El sistema cuadra en los ${h.productos.length} productos: stock anterior + compras − ventas ± conteos = stock de hoy.\n`;

  const neto = h.totalFaltante - h.totalSobrante;
  t += `\n${LINEA}\n🔍 *LO QUE ENCONTRARON LOS CONTEOS*\n`;
  t += `🔴 Faltó: *$${fp(h.totalFaltante)}*\n🟢 Sobró: *$${fp(h.totalSobrante)}*\n📉 *Pérdida neta: $${fp(neto)}*`;
  if (h.costoVendido > 0) t += ` · ${Math.round((neto / h.costoVendido) * 100)}% del costo de lo vendido`;
  t += '\n';
  if (h.faltantes.length) {
    t += `\n*Lo que más falta (neto)*\n`;
    h.faltantes.slice(0, 15).forEach((p, i) => { t += `${i + 1}. *${p.nombre}* — ${fp(p.faltante - p.sobrante)} ${p.unidad} · $${fp(p.valorFaltante - p.valorSobrante)}\n`; });
    if (h.faltantes.length > 15) t += `_…y ${h.faltantes.length - 15} más_\n`;
  }
  t += `\n${LINEA}\n🧾 *VENTAS CONTRA INVENTARIO*\n`;
  if (h.ventasSinDescontar.length) {
    t += `⚠️ ${h.ventasSinDescontar.length} productos: lo que dice el reporte de ventas no es lo que salió del inventario:\n`;
    h.ventasSinDescontar.slice(0, 10).forEach(v => { t += `• *${v.nombre}*: vendió ${fp(v.vendido)} ${v.unidad}, descontó ${fp(v.descontado)}\n`; });
  } else t += `✅ Cada venta descontó su producto del inventario.\n`;
  if (h.ventasSinInventario.length) t += `❗ ${h.ventasSinInventario.length} productos vendidos que no existen en el inventario: ${h.ventasSinInventario.slice(0, 6).map(v => v.nombre).join(', ')}${h.ventasSinInventario.length > 6 ? '…' : ''}\n`;
  if (h.nuncaContados > 0) t += `\n👀 ${h.nuncaContados} productos se han vendido y nunca se han vuelto a contar: sus faltantes aún no se conocen.\n`;
  return t;
}

/** ¿Pide cuadrar ventas, compras e inventario? (el cuadre de caja va por otro lado) */
function esPreguntaCuadre(t) {
  const x = String(t || '').toLowerCase();
  if (/caja/.test(x)) return false;
  return /\bcuadr(e|a|an|en|ar)\b/.test(x) || /diferencias?\b.*(compras?|inventario|ventas?)/.test(x);
}

module.exports = { armarCuadre, textoCuadre, armarHistoria, textoHistoria, esPreguntaCuadre };
