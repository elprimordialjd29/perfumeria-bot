// ════════════════════════════════════════════════════════════
// «¿Cuánto tengo en plata?»: todo lo tuyo en el negocio desde que abrió.
//
//   Lo que has puesto  = mercancía con la que abriste + lo que pusiste de tu bolsillo
//   Lo que ha dejado   = resultado real de cada mes (ventas − costo − gastos − faltantes − lo pagado de tu bolsillo)
//   TOTAL que tienes   = lo puesto + lo que ha dejado
//   ├ en mercancía     = inventario de hoy al costo
//   └ en plata         = el resto (caja, banco y Nequi)
//
// La plata sale por diferencia: así no importa quién pagó cada compra. Si el dueño sacó plata
// para él, la plata real es menos (eso VectorPOS no lo sabe). Solo cálculos, sin leer nada.
// ════════════════════════════════════════════════════════════
const { totalBolsillo, nombreMes } = require('./cuenta-mes');

const r = (n) => Math.round(Number(n) || 0);
const pesos = (n) => (n < 0 ? '−$' : '$') + Math.abs(r(n)).toLocaleString('es-CO');
const conSigno = (n) => (n > 0 ? '+' : '') + pesos(n);

function armarPlataTotal({ lista = [], productos = [], h = {}, hoy = '' }) {
  const meses = lista.filter((c) => c.ventas > 0 || c.resultadoReal || (c.deTuBolsillo || []).length);
  const suma = (f) => meses.reduce((t, c) => t + (Number(f(c)) || 0), 0);
  const bolsillo = totalBolsillo(meses);
  const stockInicial = r(h.valorAnterior);
  const puesto = stockInicial + bolsillo.total;
  const ganancia = r(suma((c) => c.resultadoReal));
  const total = puesto + ganancia;
  const conValor = productos.filter((p) => p.hoy > 0 && p.costoUnidad > 0);
  const mercancia = r(conValor.reduce((t, p) => t + p.hoy * p.costoUnidad, 0));
  const mesesDudosos = meses.filter((c) => c.costoSospechoso).map((c) => c.nombre || nombreMes(c.mes));
  return {
    desde: meses[0]?.mes || '', hoy,
    ventas: r(suma((c) => c.ventas)), costoVendido: r(suma((c) => c.costoVendido)), gastos: r(suma((c) => c.gastos?.total)),
    stockInicial, bolsillo, puesto, ganancia, total,
    mercancia, productosConValor: conValor.length, plata: total - mercancia,
    rendimiento: puesto > 0 ? Math.round(((total - puesto) / puesto) * 1000) / 10 : 0,
    mesesDudosos, confiable: mesesDudosos.length === 0,
  };
}

function textoPlataTotal(p) {
  const pct = `${p.rendimiento > 0 ? '+' : p.rendimiento < 0 ? '−' : ''}${String(Math.abs(p.rendimiento)).replace('.', ',')}%`;
  const l = [
    '💰 *TU PLATA EN SALMA PERFUM*',
    `_Desde ${p.desde ? nombreMes(p.desde) : 'que abriste'} hasta hoy · con las cifras de VectorPOS_`,
    '',
    `🏦 *TOTAL QUE TIENES: ${pesos(p.total)}*`,
    `   ├ 📦 En mercancía (al costo): ${pesos(p.mercancia)} _(${p.productosConValor} productos)_`,
    `   └ 💵 En plata (caja, banco y Nequi): ${pesos(p.plata)}`,
    '',
    `💼 *Lo que has puesto: ${pesos(p.puesto)}*`,
    `   ├ Mercancía con la que abriste: ${pesos(p.stockInicial)}`,
    `   └ De tu bolsillo después: ${pesos(p.bolsillo.total)} _(mercancía ${pesos(p.bolsillo.compras)} · gastos ${pesos(p.bolsillo.gastos)})_`,
    '',
    `📈 Lo que ha dejado el negocio: *${conSigno(p.ganancia)}*`,
    `   _Ventas ${pesos(p.ventas)} − costo de lo vendido ${pesos(p.costoVendido)} − gastos ${pesos(p.gastos)} − faltantes y lo que pagaste tú_`,
    `${p.ganancia >= 0 ? '✅' : '🔻'} Vas *${pct} sobre lo que pusiste*`,
  ];
  if (p.plata < 0) l.push('', `⚠️ La plata da negativa: falta anotar plata que pusiste de tu bolsillo, o hay costos mal puestos en VectorPOS. Escribe *mi inversión* para revisar lo anotado.`);
  if (!p.confiable) l.push('', `⚠️ En ${p.mesesDudosos.join(', ')} hay costos mal puestos en VectorPOS: estas cifras son aproximadas.`);
  l.push('', '_Si sacaste plata para ti, la plata real es menos: VectorPOS no lo sabe. Para anotar lo que pusiste: «puse 300 mil para envases»._');
  return l.join('\n');
}

/** ¿Pregunta cuánta plata tiene en total (plata + mercancía)? */
const esPreguntaPlata = (t) => {
  const x = String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return /\bplata\s+total\b|\bmi\s+plata\b|cuant[oa]\s+(?:plata|dinero)\s+tengo|cuanto\s+(?:dinero\s+|plata\s+)?tengo\s+(?:en\s+(?:plata|dinero|total|mercancia)|de\s+plata)|cuanto\s+vale\s+(?:mi|el|todo\s+lo\s+de\s+mi)\s+negocio|valor\s+(?:total\s+)?del\s+negocio/.test(x);
};

module.exports = { armarPlataTotal, textoPlataTotal, esPreguntaPlata };
