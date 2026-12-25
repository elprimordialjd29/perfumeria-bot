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


/**
 * Costo de lo vendido por mes, corrigiendo líneas con costo absurdo: si el costo por unidad de una
 * venta es más de 10 veces el costo de compra mediano del producto, se usa el de compra.
 * (Ej.: ALCOHOL a $800 el gr en VectorPOS cuando se compra a $9.)
 */
function costosVendidos(movimientos = []) {
  const col = (f, i) => String(f[i] ?? '').trim();
  const compras = new Map();
  for (const m of movimientos) if (/^compra$/i.test(col(m, 3))) {
    const u = numeroCO(m[8]); if (u > 0) (compras.get(col(m, 1)) || compras.set(col(m, 1), []).get(col(m, 1))).push(u);
  }
  const mediana = (l) => { const a = [...l].sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; };
  const porMes = {}, corr = new Map();
  for (const m of movimientos) {
    if (!/vendido/i.test(col(m, 3))) continue;
    const mes = col(m, 6).slice(0, 7), nombre = col(m, 1), q = Math.abs(numeroCO(m[2])), costo = numeroCO(m[8]);
    let usado = costo;
    const lista = compras.get(nombre);
    if (lista && lista.length && q > 0) {
      const med = mediana(lista);
      if (costo / q > med * 10 && costo >= 10000) {
        usado = q * med;
        const k = `${nombre}|${mes}`, x = corr.get(k) || { nombre, mes, lineas: 0, antes: 0, despues: 0, unidadVectorPOS: Math.round(costo / q), unidadCompra: med };
        x.lineas++; x.antes += costo; x.despues += usado; corr.set(k, x);
      }
    }
    porMes[mes] = (porMes[mes] || 0) + usado;
  }
  return { porMes, correcciones: [...corr.values()].map(x => ({ ...x, antes: Math.round(x.antes), despues: Math.round(x.despues) })) };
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
 * Validación desde que hay ventas. VectorPOS calcula en cada conteo la diferencia entre lo que
 * debía haber (stock + compras − ventas) y lo contado, y la guarda como Faltante o Sobrante: esas
 * filas son el cruce de ventas contra stock. Lo contado antes de la primera venta es el stock anterior.
 * @param movimientos todas las filas de «Movimientos Insumos» · @param saldos «Saldo por fecha» de hoy
 * @param ventasProducto [{nombre, cantidad, valor}] del reporte de ventas del mismo período
 */
function armarHistoria({ movimientos = [], saldos = [], ventasProducto = [] }) {
  const filas = movimientos.filter(m => c(m, 0) && c(m, 3)).map(m => ({
    codigo: c(m, 0), nombre: c(m, 1), cantidad: numeroCO(m[2]), concepto: c(m, 3), fecha: c(m, 6), hora: c(m, 7), costo: numeroCO(m[8]),
  })).sort((x, y) => (x.fecha + x.hora).localeCompare(y.fecha + y.hora));
  const saldo = new Map(saldos.filter(x => c(x, 0)).map(x => [c(x, 0), x]));
  const es = (f, re) => re.test(f.concepto);
  const REG = /registro inventario/i, VEN = /vendido/i, COMPRA = /^compra$/i, DIF = /faltante|sobrante/i;
  const desde = filas.filter(f => es(f, VEN)).map(f => f.fecha)[0] || filas[0]?.fecha || null;
  const inv = filas.filter(f => saldo.has(f.codigo));
  const antes = inv.filter(f => f.fecha < desde), despues = inv.filter(f => f.fecha >= desde);

  // Stock anterior: el último conteo de cada producto antes de la primera venta
  const anterior = new Map();
  for (const f of antes) if (es(f, REG)) anterior.set(f.codigo, f.costo);
  // Costo normal por unidad de cada producto (compras y conteos), para detectar valores imposibles
  const costos = new Map();
  for (const f of inv) {
    const u = es(f, COMPRA) ? f.costo : es(f, REG) && f.cantidad > 0 ? f.costo / f.cantidad : 0;
    if (u > 0) costos.set(f.codigo, [...(costos.get(f.codigo) || []), { fecha: f.fecha, u }]);
  }
  /** Costo normal antes de esa fecha (mediana baja: un precio nuevo y alto no la mueve) */
  const costoNormal = (cod, fecha) => {
    const o = (costos.get(cod) || []).filter(x => x.fecha < fecha).map(x => x.u).sort((x, y) => x - y);
    return o.length ? o[Math.floor((o.length - 1) / 2)] : 0;
  };

  const unidad = (cod) => unidadDe(c(saldo.get(cod), 3));
  const porProducto = new Map(), porMes = new Map(), raros = [];
  let totalFaltante = 0, totalSobrante = 0;
  for (const f of despues.filter(x => es(x, DIF))) {
    const normal = costoNormal(f.codigo, f.fecha);
    if (normal > 0 && f.cantidad > 0 && f.costo >= 1000000 && f.costo / f.cantidad > normal * 10) { // un error de digitación, no una pérdida
      raros.push({ nombre: f.nombre, concepto: f.concepto, cantidad: f.cantidad, unidad: unidad(f.codigo), fecha: f.fecha, valor: Math.round(f.costo), valorReal: Math.round(f.cantidad * normal) });
      continue;
    }
    const falta = /faltante/i.test(f.concepto);
    const p = porProducto.get(f.codigo) || { nombre: f.nombre, unidad: unidad(f.codigo), cantidad: 0, valor: 0 };
    p.cantidad += falta ? f.cantidad : -f.cantidad; p.valor += falta ? f.costo : -f.costo;
    porProducto.set(f.codigo, p);
    const mes = porMes.get(f.fecha.slice(0, 7)) || { mes: f.fecha.slice(0, 7), faltante: 0, sobrante: 0 };
    if (falta) { mes.faltante += f.costo; totalFaltante += f.costo; } else { mes.sobrante += f.costo; totalSobrante += f.costo; }
    porMes.set(mes.mes, mes);
  }

  // Desde el último conteo de cada producto, las entradas y salidas deben llevar al saldo de hoy
  const ultimo = new Map();
  inv.forEach((f, i) => { if (es(f, REG)) ultimo.set(f.codigo, i); });
  const noCuadran = [];
  for (const [cod, i] of ultimo) {
    let esperado = inv[i].cantidad;
    for (const f of inv.slice(i + 1)) if (f.codigo === cod && !es(f, REG) && !es(f, DIF)) esperado += f.cantidad;
    esperado = Math.round(esperado * 100) / 100;
    const hoy = numeroCO(saldo.get(cod)[6]);
    if (Math.abs(esperado - hoy) >= 0.5) noCuadran.push({ nombre: inv[i].nombre, unidad: unidad(cod), esperado, saldoHoy: hoy });
  }

  const enInventario = new Set(saldos.map(x => normNombre(c(x, 1))));
  const vendidos = new Set(despues.filter(f => es(f, VEN)).map(f => f.codigo));
  return {
    desde,
    valorAnterior: Math.round([...anterior.values()].reduce((t, v) => t + v, 0)),
    valorCompras: Math.round(despues.filter(f => es(f, COMPRA)).reduce((t, f) => t + f.cantidad * f.costo, 0)),
    costoVendido: Math.round(filas.filter(f => f.fecha >= desde && es(f, VEN)).reduce((t, f) => t + f.costo, 0)),
    totalFaltante: Math.round(totalFaltante), totalSobrante: Math.round(totalSobrante),
    faltantes: [...porProducto.values()].filter(p => p.valor > 0).map(p => ({ ...p, cantidad: Math.round(p.cantidad * 10) / 10, valor: Math.round(p.valor) })).sort((x, y) => y.valor - x.valor),
    sobrantes: [...porProducto.values()].filter(p => p.valor < 0).map(p => ({ ...p, cantidad: Math.round(p.cantidad * 10) / 10, valor: Math.round(p.valor) })).sort((x, y) => x.valor - y.valor),
    porMes: [...porMes.values()].sort((x, y) => x.mes.localeCompare(y.mes)).map(x => ({ mes: x.mes, faltante: Math.round(x.faltante), sobrante: Math.round(x.sobrante) })),
    raros,
    conteosNegativos: inv.filter(f => es(f, REG) && f.cantidad < 0).map(f => ({ nombre: f.nombre, cantidad: f.cantidad, unidad: unidad(f.codigo), fecha: f.fecha })),
    noCuadran, revisados: ultimo.size,
    sinConteo: [...vendidos].filter(k => !ultimo.has(k)).length,
    ventasSinInventario: ventasProducto.filter(v => !ES_SERVICIO.test(String(v.nombre).trim()) && !enInventario.has(normNombre(v.nombre))),
  };
}

/**
 * Balance de cada producto desde que hay ventas: inicio + compras − vendido − bajas (defectuosos)
 * − faltantes + sobrantes ± traslados = saldo de hoy. El inicio es el último conteo antes de la
 * primera venta; si el producto llegó después, su primer conteo (esa diferencia es la carga, no
 * una pérdida). En las esencias la pérdida neta es la merma: % de los gramos vendidos.
 */
function balanceProductos({ movimientos = [], saldos = [], mermaMax = 3 }) {
  const filas = movimientos.filter(m => c(m, 0) && c(m, 3)).map(m => ({
    codigo: c(m, 0), nombre: c(m, 1), cantidad: numeroCO(m[2]), concepto: c(m, 3), fecha: c(m, 6), hora: c(m, 7), costo: numeroCO(m[8]),
  })).sort((x, y) => (x.fecha + x.hora).localeCompare(y.fecha + y.hora));
  const saldo = new Map(saldos.filter(x => c(x, 0)).map(x => [c(x, 0), x]));
  const desde = filas.find(f => /vendido/i.test(f.concepto))?.fecha || filas[0]?.fecha || '';
  const porCodigo = new Map();
  for (const f of filas) if (saldo.has(f.codigo)) porCodigo.set(f.codigo, [...(porCodigo.get(f.codigo) || []), f]);
  const r1 = n => Math.round(n * 10) / 10;
  const productos = [], bajas = [];
  for (const [cod, ms] of porCodigo) {
    const regs = ms.filter(f => /registro inventario/i.test(f.concepto));
    const inicioMov = regs.filter(f => f.fecha < desde).at(-1) || regs[0] || null;
    const marca = inicioMov ? inicioMov.fecha + inicioMov.hora : '';
    const p = { nombre: ms[0].nombre, unidad: unidadDe(c(saldo.get(cod), 3)), inicio: inicioMov ? inicioMov.cantidad : 0, compras: 0, vendido: 0, bajas: 0, perdida: 0, otros: 0 };
    for (const f of ms) {
      if (inicioMov && f.fecha + f.hora <= marca) continue; // antes del inicio, o la carga misma
      const k = f.concepto;
      if (/registro inventario/i.test(k)) continue;
      if (/^compra$/i.test(k)) p.compras += f.cantidad;
      else if (/vendido/i.test(k)) p.vendido -= f.cantidad;
      else if (/de baja/i.test(k)) { p.bajas -= f.cantidad; bajas.push({ nombre: f.nombre, cantidad: -f.cantidad, unidad: p.unidad, fecha: f.fecha, valor: Math.round(Math.abs(f.costo)) }); }
      else if (/faltante/i.test(k)) p.perdida += f.cantidad;
      else if (/sobrante/i.test(k)) p.perdida -= f.cantidad;
      else p.otros += f.cantidad;
    }
    for (const x of ['compras', 'vendido', 'bajas', 'perdida', 'otros']) p[x] = r1(p[x]);
    // Costo normal por unidad (mediana baja de compras y conteos: un precio raro no la mueve)
    const us = ms.map(f => (/^compra$/i.test(f.concepto) ? f.costo : /registro inventario/i.test(f.concepto) && f.cantidad > 0 ? f.costo / f.cantidad : 0)).filter(u => u > 0).sort((a, b) => a - b);
    p.costoUnidad = us.length ? us[Math.floor((us.length - 1) / 2)] : 0;
    p.hoy = numeroCO(saldo.get(cod)[6]);
    // Lo que hay hoy contra lo que debería haber sin contar los conteos: no depende del orden de las filas
    p.ajuste = r1(p.hoy - (p.inicio + p.compras - p.vendido - p.bajas + p.otros));
    p.valorAjuste = Math.round(p.ajuste * p.costoUnidad);
    p.esperado = r1(p.inicio + p.compras - p.vendido - p.bajas - p.perdida + p.otros);
    p.oculto = r1(p.hoy - p.esperado); // cambios de saldo en conteos que no anotaron faltante ni sobrante
    p.cuadra = Math.abs(p.oculto) < 0.5;
    p.merma = p.unidad === 'gr' && p.vendido > 0 ? Math.round((Math.max(0, -p.ajuste) / p.vendido) * 1000) / 10 : null;
    productos.push(p);
  }
  const falta = p => ({ ...p, perdida: r1(-p.ajuste), valorPerdida: -p.valorAjuste });
  const esencias = productos.filter(p => p.unidad === 'gr' && p.vendido > 0);
  const normales = esencias.filter(p => p.merma <= mermaMax);
  const gr = esencias.reduce((t, p) => t + p.vendido, 0);
  return {
    desde, mermaMax, productos,
    cuadran: productos.filter(p => p.cuadra).length,
    noCuadran: productos.filter(p => !p.cuadra),
    sinRegistrar: productos.filter(p => !p.cuadra).sort((a, b) => Math.abs(b.oculto * b.costoUnidad) - Math.abs(a.oculto * a.costoUnidad)),
    totalFalta: -productos.filter(p => p.valorAjuste < 0).reduce((t, p) => t + p.valorAjuste, 0),
    totalSobra: productos.filter(p => p.valorAjuste > 0).reduce((t, p) => t + p.valorAjuste, 0),
    mermaAlta: esencias.filter(p => p.merma > mermaMax).map(falta).sort((a, b) => b.valorPerdida - a.valorPerdida),
    mermaNormal: { productos: normales.length, gramos: r1(normales.reduce((t, p) => t + Math.max(0, -p.ajuste), 0)), vendidos: r1(normales.reduce((t, p) => t + p.vendido, 0)) },
    mermaTotal: gr ? Math.round((esencias.reduce((t, p) => t + Math.max(0, -p.ajuste), 0) / gr) * 1000) / 10 : 0,
    sobranEsencias: esencias.filter(p => p.ajuste > 0).length,
    porTipo: (() => {
      const t = { esencias: { falta: 0, sobra: 0 }, envases: { falta: 0, sobra: 0 }, originales: { falta: 0, sobra: 0 } };
      for (const p of productos) {
        const k = /original/i.test(p.nombre) ? 'originales' : p.unidad === 'gr' ? 'esencias' : 'envases';
        if (p.valorAjuste < 0) t[k].falta -= p.valorAjuste; else t[k].sobra += p.valorAjuste;
      }
      return t;
    })(),
    unidadesFaltantes: productos.filter(p => p.unidad === 'uds' && p.ajuste < 0).map(falta).sort((a, b) => b.valorPerdida - a.valorPerdida),
    bajas,
  };
}

function textoBalance(b) {
  const pct = n => String(n).replace('.', ',');
  const neto = b.totalFalta - b.totalSobra;
  let t = `⚖️ *PRODUCTO POR PRODUCTO*\n_hoy contra stock anterior + compras − ventas − defectuosos_\n`;
  t += `🔴 Falta: *$${fp(b.totalFalta)}* · 🟢 Sobra: *$${fp(b.totalSobra)}* · 📉 Neto: *$${fp(neto)}*\n`;
  if (b.porTipo) for (const [k, n] of [['esencias', '💧 Esencias'], ['envases', '🧴 Envases'], ['originales', '🎁 Originales']]) {
    const x = b.porTipo[k]; if (x.falta || x.sobra) t += `${n}: falta $${fp(x.falta)} · sobra $${fp(x.sobra)}\n`;
  }
  t += `\n💧 *Merma de esencias:* ${pct(b.mermaTotal)}% de los gramos vendidos\n`;
  t += `🟢 ${b.mermaNormal.productos} esencias con merma normal (hasta ${b.mermaMax}%)` + (b.sobranEsencias ? ` · ${b.sobranEsencias} tienen más de lo esperado` : '') + `\n`;
  if (b.mermaAlta.length) {
    t += `🔴 *${b.mermaAlta.length} esencias con merma alta:*\n`;
    b.mermaAlta.slice(0, 12).forEach((p, i) => { t += `${i + 1}. *${p.nombre}* — ${fp(p.perdida)} gr de ${fp(p.vendido)} vendidos (${pct(p.merma)}%) · $${fp(p.valorPerdida)}\n`; });
    if (b.mermaAlta.length > 12) t += `_…y ${b.mermaAlta.length - 12} más_\n`;
  }
  t += `\n🧴 *Envases (tapa plana, tapa bala, singler…), perfumeros y originales* — aquí no hay merma: cada unidad vendida ya se descontó\n`;
  if (b.unidadesFaltantes.length) b.unidadesFaltantes.slice(0, 10).forEach(p => { t += `• *${p.nombre}* — ${fp(p.perdida)} uds · $${fp(p.valorPerdida)}\n`; });
  else t += `✅ No falta ninguna unidad.\n`;
  if (b.bajas.length) {
    const tot = new Map();
    for (const x of b.bajas) { const y = tot.get(x.nombre) || { ...x, cantidad: 0, valor: 0 }; y.cantidad += x.cantidad; y.valor += x.valor; tot.set(x.nombre, y); }
    t += `\n🗑️ *Defectuosos dados de baja:* ` + [...tot.values()].map(x => `${x.nombre}: ${fp(x.cantidad)} ${x.unidad}`).join(' · ') + ` · $${fp([...tot.values()].reduce((s, x) => s + x.valor, 0))}\n`;
  }
  t += `\n🧾 *Conteos que cambiaron el saldo sin anotar la diferencia:* ${b.cuadran} de ${b.productos.length} productos están limpios.\n`;
  b.sinRegistrar.slice(0, 10).forEach(p => { t += `• ${p.nombre}: ${p.oculto > 0 ? '+' : ''}${fp(p.oculto)} ${p.unidad}\n`; });
  if (b.sinRegistrar.length > 10) t += `_…y ${b.sinRegistrar.length - 10} más_\n`;
  return t;
}

/** Una pérdida producto por producto, agrupada en envases, esencias y originales, con cantidad × costo = valor.
 *  items: { nombre, unidad, cantidad, valor } — positivo falta, negativo sobra. Suma exacto el neto. */
function textoPerdidaDetalle({ titulo, subtitulo = '', desde, items }) {
  const tipo = p => (p.unidad === 'gr' ? 'esencias' : /original/i.test(p.nombre) ? 'originales' : 'envases');
  const cant = n => Math.abs(n).toLocaleString('es-CO', { maximumFractionDigits: 1 });
  const unit = p => (p.cantidad ? Math.round(Math.abs(p.valor / p.cantidad)) : 0);
  const faltan = items.filter(p => p.valor > 0).sort((a, x) => x.valor - a.valor);
  const sobran = items.filter(p => p.valor < 0).sort((a, x) => a.valor - x.valor);
  const suma = l => l.reduce((t, p) => t + Math.abs(p.valor), 0);
  const falta = suma(faltan), sobra = suma(sobran);
  let t = `📉 *${titulo}*\n_desde ${desde}${subtitulo ? ` · ${subtitulo}` : ''} · valorado al costo_\n\n`;
  t += `🔴 Falta: *$${fp(falta)}* · 🟢 Sobra: *$${fp(sobra)}*\n📉 *Pérdida neta: $${fp(falta - sobra)}*\n`;
  t += `\n*Neto por tipo:*\n`;
  for (const [k, nombre] of [['esencias', '💧 Esencias'], ['envases', '🧴 Envases'], ['originales', '🎁 Originales']]) {
    const f = suma(faltan.filter(p => tipo(p) === k)), so = suma(sobran.filter(p => tipo(p) === k));
    if (f || so) t += `${nombre}: falta $${fp(f)} − sobra $${fp(so)} = *${f >= so ? `pierdes $${fp(f - so)}` : `sobran $${fp(so - f)}`}*\n`;
  }
  for (const [k, nombre] of [['envases', '🧴 *ENVASES*'], ['esencias', '💧 *ESENCIAS*'], ['originales', '🎁 *ORIGINALES*']]) {
    const l = faltan.filter(p => tipo(p) === k);
    if (!l.length) continue;
    t += `\n${nombre} — falta *$${fp(suma(l))}*\n`;
    l.forEach((p, i) => { t += `${i + 1}. ${p.nombre} — ${cant(p.cantidad)} ${p.unidad} × $${fp(unit(p))} = *$${fp(p.valor)}*\n`; });
  }
  if (sobran.length) {
    t += `\n🟢 *LO QUE SOBRA* (se resta de la pérdida) — *$${fp(sobra)}*\n`;
    sobran.forEach(p => { t += `• ${p.nombre} — +${cant(p.cantidad)} ${p.unidad} = $${fp(-p.valor)}\n`; });
  }
  return t;
}

/** El descuadre completo (hoy contra lo que debería haber), en la misma forma. */
const itemsDescuadre = b => b.productos.filter(p => p.valorAjuste).map(p => ({ nombre: p.nombre, unidad: p.unidad, cantidad: -p.ajuste, valor: -p.valorAjuste }));

const esPreguntaDescuadreDetalle = t => /descuadr\w*\s+(por\s+producto|discriminad|detallad|complet)|descuadr\w*.*\b(todos\s+los|cada)\s+(productos?|art[ií]culos?)|no\s+(cruza|cuadra)\w*.*\bproducto|productos?\s+(que\s+)?no\s+(cruza|cuadra)|(detalle|desglose)\s+del\s+descuadr|discrimina\w*\s+(el\s+)?descuadr/i.test(String(t || ''));

const esPreguntaPerdidaDetalle = t => {
  const x = String(t || '').toLowerCase();
  if (/conteo|descuadr/.test(x)) return false;
  return /(p[eé]rdida|faltante)s?\s+(de\s+inventario\s+)?(por|producto\s+por)\s+producto|discrimin|desglos|detalle\s+de\s+la\s+p[eé]rdida|de\s+d[oó]nde\s+sale\s+la\s+p[eé]rdida|qu[eé]\s+productos\s+faltan|qu[eé]\s+productos?\b.*\b(perd|pierd)\w*|(esencias?|envases?|productos?|originales?)\b.*\bse\s+pierden|cada\s+producto\s+(perdid|que\s+falt)/.test(x);
};

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const nombreMes = (m) => `${MESES[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;

function textoHistoria(h, { hasta, corto = false }) {
  const neto = h.totalFaltante - h.totalSobrante;
  let t = `🧮 *VALIDACIÓN DESDE QUE HAY VENTAS*\n_${h.desde} → ${hasta} · lo que debía haber contra lo que se contó_\n\n`;
  t += `📦 Stock anterior (contado antes de la primera venta): *$${fp(h.valorAnterior)}*\n`;
  t += `🛒 Compras: *$${fp(h.valorCompras)}*\n`;
  t += `💸 Costo de lo vendido: *$${fp(h.costoVendido)}*\n`;
  t += `\n${LINEA}\n🔍 *${corto ? 'FALTANTES Y SOBRANTES ANOTADOS EN LOS CONTEOS' : 'LO QUE ENCONTRARON LOS CONTEOS'}*\n`;
  t += `🔴 Faltó: *$${fp(h.totalFaltante)}*\n🟢 Sobró: *$${fp(h.totalSobrante)}*\n`;
  t += `📉 *Pérdida neta: $${fp(neto)}*`;
  if (h.costoVendido > 0) t += ` · ${(Math.round((neto / h.costoVendido) * 1000) / 10).toString().replace('.', ',')}% del costo de lo vendido`;
  t += '\n';
  if (h.porMes.length) {
    t += `\n*Mes por mes (neto)*\n`;
    for (const x of h.porMes) { const n = x.faltante - x.sobrante; t += `${n > 0 ? '🔴' : '🟢'} ${nombreMes(x.mes)}: ${n > 0 ? '' : '+'}$${fp(Math.abs(n))} ${n > 0 ? 'faltó' : 'sobró'}\n`; }
  }
  if (h.faltantes.length && !corto) {
    t += `\n*Lo que más falta (neto)*\n`;
    h.faltantes.slice(0, 15).forEach((p, i) => { t += `${i + 1}. *${p.nombre}* — ${fp(p.cantidad)} ${p.unidad} · $${fp(p.valor)}\n`; });
    if (h.faltantes.length > 15) t += `_…y ${h.faltantes.length - 15} más_\n`;
  }
  t += `\n${LINEA}\n🛠️ *PARA CORREGIR EN VECTORPOS*\n`;
  let algo = false;
  for (const x of h.raros) { algo = true; t += `• *${x.nombre}* (${x.fecha}): faltante de ${fp(x.cantidad)} ${x.unidad} valorado en $${fp(x.valor)}; a su costo normal serían $${fp(x.valorReal)}. No lo sumé.\n`; }
  for (const x of h.conteosNegativos) { algo = true; t += `• *${x.nombre}*: conteo digitado en negativo (${fp(x.cantidad)} ${x.unidad}) el ${x.fecha}.\n`; }
  for (const x of h.noCuadran.slice(0, 8)) { algo = true; t += `• *${x.nombre}*: desde su último conteo debería haber ${fp(x.esperado)} ${x.unidad} y VectorPOS dice ${fp(x.saldoHoy)}.\n`; }
  if (h.ventasSinInventario.length) { algo = true; t += `• Se venden y no existen en el inventario (no descuentan nada): ${h.ventasSinInventario.slice(0, 8).map(v => `${v.nombre} (${fp(v.cantidad)})`).join(', ')}${h.ventasSinInventario.length > 8 ? '…' : ''}\n`; }
  if (!algo) t += `✅ Nada que corregir.\n`;
  if (h.noCuadran.length === 0) t += `✅ En los ${h.revisados} productos, desde su último conteo las entradas y salidas llevan exacto al saldo de hoy.\n`;
  if (h.sinConteo > 0) t += `👀 ${h.sinConteo} productos vendidos nunca se han contado: sus faltantes aún no se conocen.\n`;
  return t;
}

/** Todo el cuadre en datos simples, para gráficas, la página web y el Excel. */
function resumenCuadre(h, b, { hasta }) {
  const neto = b.totalFalta - b.totalSobra;
  const corregir = [
    ...h.raros.map(x => ({ tipo: 'Valor imposible', producto: x.nombre, fecha: x.fecha, detalle: `Faltante de ${fp(x.cantidad)} ${x.unidad} valorado en $${fp(x.valor)}; a su costo normal serían $${fp(x.valorReal)}. No se sumó.` })),
    ...h.conteosNegativos.map(x => ({ tipo: 'Conteo en negativo', producto: x.nombre, fecha: x.fecha, detalle: `Se digitó ${fp(x.cantidad)} ${x.unidad}.` })),
    ...h.noCuadran.map(x => ({ tipo: 'Saldo no cuadra', producto: x.nombre, fecha: '', detalle: `Desde su último conteo debería haber ${fp(x.esperado)} ${x.unidad} y VectorPOS dice ${fp(x.saldoHoy)}.` })),
    ...h.ventasSinInventario.map(x => ({ tipo: 'Se vende sin inventario', producto: x.nombre, fecha: '', detalle: `${fp(x.cantidad)} vendidos que no descuentan nada del inventario.` })),
  ];
  return {
    periodo: `${h.desde} → ${hasta}`, desde: h.desde, hasta,
    cifras: {
      stockAnterior: h.valorAnterior, compras: h.valorCompras, costoVendido: h.costoVendido,
      falta: b.totalFalta, sobra: b.totalSobra, neto, pctNeto: h.costoVendido ? Math.round((neto / h.costoVendido) * 1000) / 10 : 0,
      mermaEsencias: b.mermaTotal, anotadoFalta: h.totalFaltante, anotadoSobra: h.totalSobrante,
    },
    meses: h.porMes.map(x => ({ mes: x.mes, etiqueta: `${MESES[+x.mes.slice(5, 7) - 1]} ${x.mes.slice(2, 4)}`, faltante: x.faltante, sobrante: x.sobrante, neto: x.faltante - x.sobrante })),
    tipos: [['esencias', 'Esencias'], ['envases', 'Envases'], ['originales', 'Originales']].map(([k, n]) => ({ tipo: n, falta: b.porTipo[k].falta, sobra: b.porTipo[k].sobra })),
    top: b.productos.filter(p => p.valorAjuste < 0 && !h.raros.some(x => x.nombre === p.nombre)).sort((x, y) => x.valorAjuste - y.valorAjuste).slice(0, 10)
      .map(p => ({ nombre: p.nombre, cantidad: Math.round(-p.ajuste * 10) / 10, unidad: p.unidad, valor: -p.valorAjuste, vendido: p.vendido, merma: p.merma })),
    productosCuadran: b.cuadran, productosTotal: b.productos.length, sinConteo: h.sinConteo,
    corregir,
  };
}

/** ¿Pide cuadrar ventas, compras e inventario? (el cuadre de caja va por otro lado) */
function esPreguntaCuadre(t) {
  const x = String(t || '').toLowerCase();
  if (/caja/.test(x)) return false;
  if (/conteo|f[ií]sico|cr[ií]tico/.test(x)) return false; // esos son las pérdidas de los conteos y el balance urgente
  const COSAS = '(esencias?|envases?|inventario|originales?|mercanc[ií]a)';
  return /\bcuadr(e|a|an|en|ar)\b/.test(x) || /descuadr/.test(x) || /(hace|hacen)?\s*falta\s+mercanc|(perd|pierd)\w*\s+(de\s+)?mercanc|mercanc[ií]a\s.*(perd|pierd)/.test(x) || /diferencias?\b.*(compras?|inventario|ventas?)/.test(x)
    || new RegExp(`(falt|sobr)(a|an|ante|antes|e)?\\s+(me\\s+)?(de|en)\\s+(el\\s+|la\\s+|las\\s+|los\\s+)?${COSAS}`).test(x)
    || new RegExp(`no\\s+cruza.*${COSAS}|${COSAS}.*no\\s+cruza`).test(x);
}

module.exports = { textoPerdidaDetalle, itemsDescuadre, esPreguntaPerdidaDetalle, esPreguntaDescuadreDetalle, costosVendidos, armarCuadre, textoCuadre, armarHistoria, textoHistoria, balanceProductos, textoBalance, resumenCuadre, esPreguntaCuadre };
