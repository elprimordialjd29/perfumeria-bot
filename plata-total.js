// ════════════════════════════════════════════════════════════
// «¿Cuánta plata hay en la perfumería?»: todo lo del negocio hoy, desde que abrió.
//
//   Mercancía hoy     = el inventario de hoy al costo (saldo de VectorPOS × costo por unidad)
//   Plata del negocio = lo que entró por ventas − lo que salió en compras − gastos (todo lo anotado en VectorPOS)
//                       Si da negativo, eso faltó y salió de tu bolsillo o de plata que no está anotada:
//                       la plata guardada queda en $0.
//   Total             = mercancía + plata
//
// Se cuenta con el dinero que entró y salió, no con costos estimados: así no lo mueven costos mal
// puestos. VectorPOS no sabe lo que hay en el banco ni si sacaste plata para ti. Solo cálculos.
// ════════════════════════════════════════════════════════════
const { totalBolsillo, nombreMes } = require('./cuenta-mes');

const r = (n) => Math.round(Number(n) || 0);
const pesos = (n) => (n < 0 ? '−$' : '$') + Math.abs(r(n)).toLocaleString('es-CO');
const conSigno = (n) => (n > 0 ? '+' : '') + pesos(n);

function armarPlataTotal({ lista = [], productos = [], h = {}, hoy = '', inventario = null }) {
  const meses = lista.filter((c) => c.ventas > 0 || c.resultadoReal || (c.deTuBolsillo || []).length);
  const suma = (f) => meses.reduce((t, c) => t + (Number(f(c)) || 0), 0);
  const bolsillo = totalBolsillo(meses);
  const stockInicial = r(h.valorAnterior);
  const ventas = r(suma((c) => c.ventas)), gastos = r(suma((c) => c.gastos?.total)), compras = r(h.valorCompras);
  const flujo = ventas - compras - gastos;
  const conValor = productos.filter((p) => p.hoy > 0 && p.costoUnidad > 0);
  // Valor real del inventario (inventario-valor.js: saldo × última compra) si Chu lo tiene; si no, el del cuadre
  const mercancia = inventario ? r(inventario.total) : r(conValor.reduce((t, p) => t + p.hoy * p.costoUnidad, 0));
  const plata = Math.max(0, flujo);
  const mesesDudosos = meses.filter((c) => c.costoSospechoso).map((c) => c.nombre || nombreMes(c.mes));
  return {
    desde: meses[0]?.mes || '', hoy,
    ventas, compras, gastos, flujo, plata, falto: Math.max(0, -flujo),
    mercancia, productosConValor: inventario ? inventario.conSaldo : conValor.length, total: mercancia + plata,
    stockInicial, bolsillo, puesto: stockInicial + bolsillo.total,
    resultadoMeses: r(suma((c) => c.resultadoReal)),
    mesesDudosos, confiable: mesesDudosos.length === 0,
  };
}

function textoPlataTotal(p) {
  const l = [
    '💰 *TODA LA PLATA DE LA PERFUMERÍA*',
    `_Desde ${p.desde ? nombreMes(p.desde) : 'que abriste'} hasta hoy · con lo anotado en VectorPOS_`,
    '',
    `🏦 *HOY HAY: ${pesos(p.total)}*`,
    `   ├ 📦 En mercancía (al costo): *${pesos(p.mercancia)}* _(${p.productosConValor} productos)_`,
    `   └ 💵 En plata guardada: *${pesos(p.plata)}*`,
    '',
    '🔄 *Cómo se movió la plata*',
    `   💰 Entró por ventas: ${pesos(p.ventas)}`,
    `   📦 Salió en compras de mercancía: ${pesos(-p.compras)}`,
    `   🧾 Salió en gastos: ${pesos(-p.gastos)}`,
    `   ${p.flujo >= 0 ? '✅ Quedó' : '🔻 Faltó'}: *${pesos(Math.abs(p.flujo))}*`,
  ];
  if (p.falto > 0) l.push(`_Las compras y los gastos fueron más que las ventas: esos ${pesos(p.falto)} salieron de tu bolsillo o de plata que no está anotada en VectorPOS. Por eso no queda plata guardada._`);
  l.push('',
    `💼 *Tu inversión anotada: ${pesos(p.puesto)}*`,
    `   ├ Mercancía con la que abriste: ${pesos(p.stockInicial)}`,
    `   └ De tu bolsillo después: ${pesos(p.bolsillo.total)} _(mercancía ${pesos(p.bolsillo.compras)} · gastos ${pesos(p.bolsillo.gastos)})_`,
    `📈 Resultado de las cuentas mes a mes: *${conSigno(p.resultadoMeses)}*`);
  if (!p.confiable) l.push('', `⚠️ En ${p.mesesDudosos.join(', ')} hay costos mal puestos en VectorPOS: el resultado de esos meses es aproximado.`);
  l.push('', '_VectorPOS no sabe cuánto hay en el banco ni si sacaste plata para ti: la plata real puede ser distinta. Para anotar lo que pusiste: «puse 300 mil para envases»._');
  return l.join('\n');
}

/** ¿Pregunta cuánta plata tiene en total (plata + mercancía)? */
const esPreguntaPlata = (t) => {
  const x = String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return /\bplata\s+total\b|\bmi\s+plata\b|cuant[oa]\s+(?:plata|dinero)\s+tengo|cuanto\s+(?:dinero\s+|plata\s+)?tengo\s+(?:en\s+(?:plata|dinero|total|mercancia)|de\s+plata)|cuanto\s+vale\s+(?:mi|el|todo\s+lo\s+de\s+mi)\s+negocio|valor\s+(?:total\s+)?del\s+negocio/.test(x);
};

module.exports = { armarPlataTotal, textoPlataTotal, esPreguntaPlata };
