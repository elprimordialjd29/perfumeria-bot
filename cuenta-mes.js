// Cuenta del mes: ventas − costo de lo vendido − gastos − faltantes de inventario = lo que quedó.
// Compara los pagos fijos (Michell, Moisés, arriendo) con lo anotado en VectorPOS y dice
// cuánto hay que vender para no perder plata. Solo cálculos; la lectura está en cuenta-pos.js.

const fp = n => Math.round(Math.abs(n || 0)).toLocaleString('es-CO');
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

// Pagos fijos que contó el dueño: Michell cada 15 días, Moisés por día trabajado,
// arriendo y administración el 15 de cada mes (diciembre 2026: el local creció, dos espacios unidos
// que son un solo local pero se pagan a dos dueños distintos)
const FIJOS = {
  michell: [{ desde: '2025-01', valor: 1000000 }], // sueldo mensual por fechas (se paga cada 15 días)
  moisesDia: 60000,
  arriendo: [ // desde qué mes rige cada valor (arriendo + administración)
    { desde: '2025-01', valor: 600000 },
    { desde: '2026-02', valor: 627000 },
    { desde: '2026-12', valor: 1000000 + 237000 * 2 },
  ],
};

// Plata que el dueño puso de su bolsillo y que no está en VectorPOS (no se anota allá para no
// descuadrar la caja). tipo 'gasto' se resta del resultado; 'compra' es mercancía que quedó en
// inventario: es plata tuya pero no es gasto. El sueldo de Michell que falta en un mes cerrado
// también lo pagó el dueño y se suma solo.
const APORTES = [
  { mes: '2026-12', quien: 'Michell', concepto: 'Aguinaldo', valor: 500000, tipo: 'gasto' },
  { mes: '2026-12', quien: 'Moisés', concepto: 'Aguinaldo', valor: 500000, tipo: 'gasto' },
  { mes: '2026-12', quien: 'CALEÑO PROVEEDOR', concepto: 'Compra de esencias y envases (cotización del 19 nov, con $150.000 de envío)', valor: 2215320, tipo: 'compra' },
];

const vigente = (lista, mes) => { let v = lista[0].valor; for (const a of lista) if (mes >= a.desde) v = a.valor; return v; };
const arriendoDe = (mes) => vigente(FIJOS.arriendo, mes);
const michellDe = (mes) => vigente(FIJOS.michell, mes);

const diasDelMes = (mes) => new Date(+mes.slice(0, 4), +mes.slice(5, 7), 0).getDate();
const nombreMes = (mes) => `${MESES[+mes.slice(5, 7) - 1]} ${mes.slice(0, 4)}`;

function grupoGasto(g) {
  const k = String(g.concepto || '').toUpperCase(), quien = `${g.proveedor || ''} ${g.detalle || ''}`;
  if (/N[OÓ]MINA|SUELDO|SALARIO/.test(k)) return /michel/i.test(quien) ? 'michell' : /mois[eé]s/i.test(quien) ? 'moises' : 'nominaOtro';
  if (/ARRENDA|ARRIENDO|ADMINISTRACI/.test(k)) return 'arriendo';
  return 'otros';
}

/**
 * @param mes 'YYYY-MM' · hoy 'YYYY-MM-DD'
 * @param ventas ventas del mes · costoVendido costo de lo vendido (VectorPOS)
 * @param gastos [{fecha, concepto, valor, proveedor, detalle}] · diasMoises días como cajero
 * @param faltanteNeto faltantes − sobrantes de los conteos del mes (al costo)
 */
function armarCuentaMes({ mes, hoy, ventas = 0, costoVendido = 0, gastos = [], diasMoises = 0, faltanteNeto = 0, correcciones = [], aportes = APORTES }) {
  const diasMes = diasDelMes(mes);
  const cerrado = hoy.slice(0, 7) > mes;
  const dias = cerrado ? diasMes : Math.max(1, Math.min(diasMes, +hoy.slice(8, 10)));

  const g = { michell: 0, moises: 0, nominaOtro: 0, arriendo: 0, otros: 0, total: 0 };
  for (const x of gastos) {
    if (!String(x.fecha || '').startsWith(mes)) continue;
    const v = Number(x.valor) || 0;
    g[grupoGasto(x)] += v; g.total += v;
  }

  const margenBruto = ventas - costoVendido;
  const pctMargen = ventas > 0 ? (margenBruto / ventas) * 100 : 0;
  const resultadoAnotado = Math.round(margenBruto - g.total - faltanteNeto);

  const arriendo = arriendoDe(mes), michellMes = michellDe(mes);
  const moises = { dias: diasMoises, esperado: diasMoises * FIJOS.moisesDia, anotado: g.moises };
  const pendientes = [], avisos = [];
  const deTuBolsillo = aportes.filter(a => a.mes === mes).map(a => ({ quien: a.quien, concepto: a.concepto, valor: a.valor, tipo: a.tipo }));
  if (g.michell < michellMes) {
    if (cerrado) deTuBolsillo.unshift({ quien: 'Michell', concepto: `Sueldo que no está en VectorPOS (anotado $${fp(g.michell)} de $${fp(michellMes)})`, valor: michellMes - g.michell, tipo: 'gasto' });
    else pendientes.push({ quien: 'Michell', falta: michellMes - g.michell, detalle: `sueldo $${fp(michellMes)} · anotado $${fp(g.michell)}` });
  }
  for (const k of correcciones) avisos.push(`🔧 Costo corregido: ${k.nombre} estaba en VectorPOS a $${fp(k.unidadVectorPOS)} por unidad y se compra a $${fp(k.unidadCompra)}; en ${k.lineas} ventas el costo bajó de $${fp(k.antes)} a $${fp(k.despues)}. Arregla el costo del producto en VectorPOS.`);
  const costoSospechoso = ventas > 0 && costoVendido > ventas * 0.8;
  if (costoSospechoso) avisos.push(`📦 El costo de lo vendido ($${fp(costoVendido)}) es casi igual o mayor que las ventas ($${fp(ventas)}): hay costos mal puestos en los productos de VectorPOS ese mes. El resultado de este mes no es confiable.`);
  if (g.arriendo < arriendo) pendientes.push({ quien: 'Arriendo', falta: arriendo - g.arriendo, detalle: `arriendo y administración $${fp(arriendo)} · anotado $${fp(g.arriendo)}` });
  if (g.arriendo > arriendo * 1.2) avisos.push(`🏠 Arriendo anotado $${fp(g.arriendo)} y lo normal son $${fp(arriendo)}: revisa si quedó anotado dos veces o si es un pago adelantado.`);
  if (moises.esperado && moises.anotado < moises.esperado * 0.8) avisos.push(`👨 A Moisés le anotaron $${fp(moises.anotado)} y por ${moises.dias} días a $${fp(FIJOS.moisesDia)} serían $${fp(moises.esperado)}.`);
  const totalPendiente = pendientes.reduce((t, p) => t + p.falta, 0);
  const gastosBolsillo = deTuBolsillo.filter(b => b.tipo === 'gasto').reduce((t, b) => t + b.valor, 0);
  const plataTuya = deTuBolsillo.reduce((t, b) => t + b.valor, 0);

  const fijosMes = michellMes + Math.max(moises.esperado, moises.anotado) + arriendo + g.otros + g.nominaOtro;
  const equilibrio = pctMargen > 0 ? Math.round(fijosMes / (pctMargen / 100)) : 0;

  return {
    mes, nombre: nombreMes(mes), cerrado, dias, diasMes,
    ventas: Math.round(ventas), costoVendido: Math.round(costoVendido), margenBruto: Math.round(margenBruto), pctMargen,
    correcciones, gastos: g, faltanteNeto: Math.round(faltanteNeto), moises, arriendo, michellMes, costoSospechoso,
    pendientes, totalPendiente, avisos, deTuBolsillo, gastosBolsillo, plataTuya,
    resultadoAnotado, resultadoReal: resultadoAnotado - totalPendiente - gastosBolsillo,
    fijosMes, equilibrio, equilibrioDia: Math.round(equilibrio / diasMes),
    proyeccionVentas: cerrado ? Math.round(ventas) : Math.round(ventas / dias * diasMes),
  };
}

const signo = n => (n < 0 ? '−$' : '$') + fp(n);

function textoCuentaMes(c) {
  let t = `💰 *CUENTA DEL MES — ${c.nombre}*\n_${c.cerrado ? 'mes cerrado' : `al día ${c.dias} de ${c.diasMes}`} · valores de VectorPOS_\n\n`;
  t += `🛍️ Ventas: *$${fp(c.ventas)}*\n`;
  t += `📦 Costo de lo vendido: −$${fp(c.costoVendido)}\n`;
  t += `✨ Margen: *$${fp(c.margenBruto)}* (${Math.round(c.pctMargen)}% de las ventas)\n\n`;
  t += `💸 *Gastos anotados*\n`;
  t += `👩 Michell: $${fp(c.gastos.michell)} de $${fp(c.michellMes)}\n`;
  t += `👨 Moisés: $${fp(c.gastos.moises)}${c.moises.dias ? ` · ${c.moises.dias} días como cajero ≈ $${fp(c.moises.esperado)}` : ''}\n`;
  if (c.gastos.nominaOtro) t += `👥 Otra nómina: $${fp(c.gastos.nominaOtro)}\n`;
  t += `🏠 Arriendo y administración: $${fp(c.gastos.arriendo)} de $${fp(c.arriendo)}\n`;
  t += `🧾 Otros gastos: $${fp(c.gastos.otros)}\n`;
  t += `${c.faltanteNeto >= 0 ? '📉 Faltantes' : '📈 Sobrantes'} de inventario (conteos): ${c.faltanteNeto >= 0 ? '−' : '+'}$${fp(c.faltanteNeto)}\n\n`;
  t += `Con lo anotado: ${signo(c.resultadoAnotado)}\n`;
  if (c.pendientes.length) {
    t += `\n⚠️ *Falta por anotar o pagar*\n`;
    for (const p of c.pendientes) t += `• ${p.quien}: *$${fp(p.falta)}* (${p.detalle})\n`;
  }
  if (c.deTuBolsillo.length) {
    t += `\n💳 *De tu bolsillo (no está en VectorPOS)*\n`;
    for (const b of c.deTuBolsillo) t += `• ${b.quien} — ${b.concepto}: *$${fp(b.valor)}*${b.tipo === 'compra' ? ' _(mercancía: queda en inventario, no es gasto)_' : ''}\n`;
    t += `Plata tuya este mes: *$${fp(c.plataTuya)}*\n`;
  }
  t += `\n${c.resultadoReal >= 0 ? '🟢' : '🔴'} *Resultado real: ${signo(c.resultadoReal)}* ${c.resultadoReal >= 0 ? 'quedó' : 'se perdió'}${c.cerrado ? '' : ' hasta hoy'}\n`;
  if (c.equilibrio) {
    t += `\n🎯 *Para no perder plata* hay que vender *$${fp(c.equilibrio)}* al mes (≈ $${fp(c.equilibrioDia)} diarios).\n`;
    t += c.cerrado
      ? `Se vendieron $${fp(c.ventas)}: ${c.ventas >= c.equilibrio ? '✅ se cubrió' : `faltaron $${fp(c.equilibrio - c.ventas)}`}.\n`
      : `Al ritmo de hoy el mes cierra en $${fp(c.proyeccionVentas)}: ${c.proyeccionVentas >= c.equilibrio ? '✅ alcanza' : `faltarían $${fp(c.equilibrio - c.proyeccionVentas)}`}.\n`;
    t += `_Gastos fijos del mes: $${fp(c.fijosMes)} (Michell, Moisés, arriendo y otros)._\n`;
  }
  if (c.consejos && c.consejos.length) t += `\n🧠 *Lo que te recomiendo*\n${c.consejos.map((x, i) => `${i + 1}. ${x.texto}`).join('\n')}\n`;
  if (c.avisos.length) t += `\n${c.avisos.join('\n')}\n`;
  return t;
}

/** Aviso para el dueño si un pago fijo no está anotado a tiempo (día 16 y último día del mes). */
function alertaFijos(c, hoy) {
  const dia = +hoy.slice(8, 10), ultimo = c.diasMes;
  const faltas = [];
  if (dia === ultimo) {
    if (c.gastos.michell < c.michellMes) faltas.push(`👩 Michell: anotado $${fp(c.gastos.michell)} de $${fp(c.michellMes)}`);
    if (c.gastos.arriendo < c.arriendo) faltas.push(`🏠 Arriendo: anotado $${fp(c.gastos.arriendo)} de $${fp(c.arriendo)}`);
  } else if (dia >= 16) {
    if (c.gastos.michell < c.michellMes / 2) faltas.push(`👩 Michell: la quincena del 15 ($${fp(c.michellMes / 2)}) no está anotada (van $${fp(c.gastos.michell)})`);
    if (c.gastos.arriendo < c.arriendo) faltas.push(`🏠 Arriendo y administración del 15: anotado $${fp(c.gastos.arriendo)} de $${fp(c.arriendo)}`);
  }
  if (!faltas.length) return null;
  return `⏰ *Pagos fijos sin anotar en VectorPOS*\n${faltas.join('\n')}\n\n_Si ya se pagó, anótalo en Gastos para que la cuenta del mes quede exacta._`;
}

const RE_MES = new RegExp(`\\b(${MESES.join('|')})\\b`, 'i');

function esPreguntaCuenta(t) {
  const s = String(t || '').toLowerCase();
  if (/cuadr/.test(s)) return false;
  return /cuenta del? (mes|a[nñ]o)|cuenta de (este|el) mes|cuentas? del? (negocio|local)|\bcuenta de (enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b|(ganancias?|utilidad(es)?) (del?|en|de este) (mes|negocio|local|a[nñ]o|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)|cu[aá]nto (me |nos )?(qued[oó]|gan[eéaó]|ganamos)|punto de equilibrio|estado de resultados|para no perder|(ganando|perdiendo)\b.*\b(plata|dinero)|\b(plata|dinero)\b.*\b(ganando|perdiendo)/.test(s);
}

function esPreguntaPendientes(t) {
  const s = String(t || '').toLowerCase().replace(/[¿?¡!.]/g, '').trim();
  return /^(lo que falta|pendientes|auditor[ií]a)$/.test(s) || /qu[eé] falta por (arreglar|anotar|corregir)|qu[eé] hay que (arreglar|corregir)|lo que falta por (arreglar|anotar|corregir)|\baudit(a|ar|or[ií]a)\b.*(cuentas|negocio|todo)|pendientes del? (negocio|cuentas|contabilidad)/.test(s);
}

function mesDePregunta(t, hoy) {
  const s = String(t || '').toLowerCase(), actual = hoy.slice(0, 7);
  const anterior = (m) => { const y = +m.slice(0, 4), n = +m.slice(5, 7); return n === 1 ? `${y - 1}-12` : `${y}-${String(n - 1).padStart(2, '0')}`; };
  if (/mes pasado|mes anterior/.test(s)) return anterior(actual);
  const m = s.match(RE_MES);
  if (!m) return actual;
  const n = MESES.indexOf(m[1].toLowerCase()) + 1;
  let y = +actual.slice(0, 4);
  if (n > +actual.slice(5, 7)) y -= 1;
  return `${y}-${String(n).padStart(2, '0')}`;
}


/** Costo de lo vendido del mes (filas de Movimientos) y faltante neto de los conteos (sin valores imposibles). */
function datosDelMes({ movimientos = [], porMes = [], mes }) {
  const cv = require('./cuadre').costosVendidos(movimientos);
  const x = porMes.find(p => p.mes === mes);
  return {
    costoVendido: Math.round(cv.porMes[mes] || 0),
    correcciones: cv.correcciones.filter(c => c.mes === mes),
    faltanteNeto: x ? Math.round(x.faltante - x.sobrante) : 0,
  };
}

/**
 * Lista ordenada de todo lo que hay que arreglar para que las cuentas queden exactas.
 * @param cuentas resultados de armarCuentaMes · corregir resumen del cuadre
 * @param productos balance por producto (hoy, costoUnidad, merma) · ultimoConteo {nombre: fecha}
 */
function listaPendientes({ cuentas = [], corregir = [], productos = [], ultimoConteo = {}, hoy, diasSinContar = 90, mermaAlta = 10 }) {
  const dias = (f) => Math.round((new Date(hoy) - new Date(f)) / 864e5);
  const pagos = [];
  for (const c of cuentas) {
    for (const p of c.pendientes) pagos.push({ texto: `${c.nombre}${c.cerrado ? '' : ' (en curso)'}: ${p.quien} — faltan $${fp(p.falta)} (${p.detalle})`, valor: p.falta, mes: c.mes });
    for (const a of c.avisos) pagos.push({ texto: `${c.nombre}: ${a.replace(/^\S+\s/, '')}`, mes: c.mes });
  }
  const contar = productos
    .filter(p => p.hoy > 0 && (!ultimoConteo[p.nombre] || dias(ultimoConteo[p.nombre]) >= diasSinContar))
    .map(p => {
      const u = ultimoConteo[p.nombre], valor = Math.round(p.hoy * (p.costoUnidad || 0));
      return { nombre: p.nombre, valor, texto: `${p.nombre}: ${Math.round(p.hoy).toLocaleString('es-CO')} ${p.unidad} por $${fp(valor)} · ${u ? `último conteo hace ${dias(u)} días (${u})` : 'nunca contado'}` };
    })
    .sort((a, b) => b.valor - a.valor);
  const merma = productos
    .filter(p => p.unidad === 'gr' && p.merma != null && p.merma > mermaAlta)
    .sort((a, b) => b.merma - a.merma)
    .map(p => ({ nombre: p.nombre, texto: `${p.nombre}: se pierde el ${String(Math.round(p.merma * 10) / 10).replace('.', ',')}% de lo vendido` }));
  const suma = (l) => l.reduce((t, x) => t + (x.valor || 0), 0);
  return {
    hoy,
    grupos: [
      { clave: 'pagos', icono: '💸', titulo: 'Pagos sin anotar o anotados de más', total: suma(pagos), items: pagos },
      { clave: 'corregir', icono: '🛠️', titulo: 'Para corregir en VectorPOS', items: corregir.map(c => ({ texto: `${c.producto} — ${c.tipo}${c.fecha ? ` (${c.fecha})` : ''}: ${c.detalle}` })) },
      { clave: 'contar', icono: '🔢', titulo: `Contar: sin conteo en ${diasSinContar} días o nunca`, total: suma(contar), items: contar },
      { clave: 'merma', icono: '🧪', titulo: `Esencias con merma alta (más del ${mermaAlta}%)`, items: merma },
    ],
  };
}

function textoPendientes(p, { maxPorGrupo = 12 } = {}) {
  let t = `📋 *LO QUE FALTA POR ARREGLAR*\n_Para que las cuentas queden exactas · ${p.hoy}_\n`;
  for (const g of p.grupos) {
    t += `\n${g.icono} *${g.titulo}*${g.total ? ` — $${fp(g.total)}` : ''}\n`;
    if (!g.items.length) { t += '✅ Nada pendiente\n'; continue; }
    for (const i of g.items.slice(0, maxPorGrupo)) t += `• ${i.texto}\n`;
    if (g.items.length > maxPorGrupo) t += `_…y ${g.items.length - maxPorGrupo} más (en el Excel y en la página)._\n`;
  }
  return t;
}


/**
 * Asesor financiero: recomendaciones con cifras concretas, de mayor a menor plata en juego.
 * @param c cuenta del mes · anteriores cuentas de meses cerrados (para comparar el margen)
 */
function consejosFinancieros(c, anteriores = []) {
  const k = [], pct = (n) => `${Math.round(n)}%`;
  const base = c.cerrado ? c.ventas : c.proyeccionVentas;
  const margen = c.pctMargen / 100;
  if (c.equilibrio && base < c.equilibrio) {
    const falta = c.equilibrio - base, dia = Math.round(falta / c.diasMes);
    k.push({ clave: 'equilibrio', impacto: falta, texto: `Para no perder plata ${c.cerrado ? 'faltaron' : 'faltan'} $${fp(falta)} en ventas este mes: son $${fp(dia)} más por día. Con tu margen del ${pct(c.pctMargen)}, cada $100.000 que vendes de más te dejan $${fp(100000 * margen)}.` });
  }
  if (base > 0 && c.arriendo / base > 0.2) {
    const y = +c.mes.slice(0, 4), m = +c.mes.slice(5, 7);
    const anterior = arriendoDe(m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`);
    const extra = c.arriendo - anterior;
    let t = `El arriendo y la administración se llevan el ${pct(c.arriendo / base * 100)} de lo que vendes (lo sano es menos del 15-20%).`;
    if (extra > 0 && margen > 0) t += ` Desde que el local es más grande (dos espacios unidos que se pagan a dos dueños) pagas $${fp(extra)} más al mes: para cubrir ese aumento tienes que vender al menos $${fp(extra / margen)} más al mes.`;
    k.push({ clave: 'arriendo', impacto: Math.max(extra, c.arriendo - base * 0.2), texto: t });
  }
  if (c.ventas > 0 && c.faltanteNeto > c.ventas * 0.03) {
    k.push({ clave: 'faltantes', impacto: c.faltanteNeto, texto: `Los faltantes de inventario se comen el ${pct(c.faltanteNeto / c.ventas * 100)} de las ventas ($${fp(c.faltanteNeto)}). Cuenta cada semana las esencias más caras y revisa que cada venta quede registrada con su gramaje.` });
  }
  const buenos = anteriores.filter(a => a.cerrado && !a.costoSospechoso && a.ventas > 0 && a.mes < c.mes).slice(-3);
  if (buenos.length && !c.costoSospechoso) {
    const prom = buenos.reduce((t, a) => t + a.pctMargen, 0) / buenos.length, dif = c.pctMargen - prom;
    if (dif <= -5) k.push({ clave: 'margen', impacto: Math.round(-dif / 100 * c.ventas), texto: `Tu margen bajó: venías en ${pct(prom)} y este mes vas en ${pct(c.pctMargen)}. Eso son $${fp(-dif / 100 * c.ventas)} menos de ganancia. Revisa si subieron los costos de compra o si hubo descuentos, y ajusta precios.` });
    else if (dif >= 5) k.push({ clave: 'margen', impacto: 0, texto: `Buen trabajo: el margen subió de ${pct(prom)} a ${pct(c.pctMargen)}.` });
  }
  if (c.gastosBolsillo > 0) {
    k.push({ clave: 'bolsillo', impacto: c.gastosBolsillo, texto: `Este mes pusiste $${fp(c.gastosBolsillo)} de tu bolsillo para gastos: el negocio todavía no se paga solo. Chu lo lleva anotado como plata que el negocio te debe.` });
  }
  if (c.resultadoReal > 0) {
    k.push({ clave: 'bien', impacto: 0, texto: `Quedaron $${fp(c.resultadoReal)} (${pct(c.resultadoReal / Math.max(1, c.ventas) * 100)} de las ventas). Separa una parte como ahorro para los meses flojos antes de comprar más mercancía.` });
  }
  return k.sort((a, b) => b.impacto - a.impacto).slice(0, 5);
}

function totalBolsillo(cuentas) {
  const items = cuentas.flatMap(c => c.deTuBolsillo || []);
  const suma = (l) => l.reduce((t, b) => t + b.valor, 0);
  return { total: suma(items), gastos: suma(items.filter(b => b.tipo === 'gasto')), compras: suma(items.filter(b => b.tipo === 'compra')) };
}

module.exports = { consejosFinancieros, totalBolsillo, APORTES, michellDe, esPreguntaPendientes, datosDelMes, listaPendientes, textoPendientes, armarCuentaMes, textoCuentaMes, alertaFijos, arriendoDe, esPreguntaCuenta, mesDePregunta, FIJOS, nombreMes };
