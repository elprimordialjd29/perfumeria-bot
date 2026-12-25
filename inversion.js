// Tu inversión: la plata que el dueño pone de su bolsillo y que no está en VectorPOS
// (no se anota allá para no descuadrar la caja). Se registra hablándole a Chu
// («puse 500 mil para envases»), siempre con confirmación, y se guarda en la base
// (tabla config, clave «inversion_aportes»). La cuenta del mes la descuenta sola.
const { APORTES, nombreMes } = require('./cuenta-mes');

const CLAVE = 'inversion_aportes';
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const PERSONAS = [['Michell', /michel+e?/i], ['Moisés', /mois[eé]s/i]];
const pesos = n => '$' + Math.round(n).toLocaleString('es-CO');
const sinTildes = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Límites de palabra que entienden tildes (\b de JavaScript no ve la «í» como letra)
const A = '(?<![a-záéíóúñ])', Z = '(?![a-záéíóúñ])';
const palabra = (fuente, banderas = 'i') => new RegExp(A + fuente + Z, banderas);
const DEL_DUENO = palabra('(puse|invert[ií]|aport[eé]|pagu[eé]\\s+yo|yo\\s+pagu[eé]|lo\\s+pagu[eé]\\s+yo|de\\s+mi\\s+bolsillo|de\\s+mi\\s+plata|le\\s+di\\s+yo)');
const MERCANCIA = /mercanc|esencia|envase|frasco|insumo|compra|proveedor|alcohol|fijador|tapa|atomizador|caja|bolsa|empaque/i;

/** Monto en pesos: «500 mil», «1 millón 200 mil», «1,5 millones», «$2.215.320», «300k». */
function leerMonto(t) {
  const n = s => Number(String(s).replace(',', '.'));
  let m = t.match(/(\d+(?:[.,]\d+)?)\s*(?:millones|mill[oó]n|millon)(?:\s*(?:y\s*)?(\d+)\s*mil)?/i);
  if (m) return { valor: Math.round(n(m[1]) * 1e6 + (m[2] ? +m[2] * 1000 : 0)), texto: m[0] };
  m = t.match(/(\d+(?:[.,]\d+)?)\s*(?:mil\b|k\b)/i);
  if (m) return { valor: Math.round(n(m[1]) * 1000), texto: m[0] };
  m = t.match(/\$?\s*(\d{1,3}(?:\.\d{3})+|\d{4,})/);
  if (m) return { valor: Number(m[1].replace(/\./g, '')), texto: m[0] };
  return null;
}

function leerMes(t, hoy) {
  const m = sinTildes(t).match(/\b(?:en|de)\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)(?:\s+(?:de\s+|del\s+)?(\d{4}))?/);
  if (!m) return { mes: hoy.slice(0, 7), texto: '' };
  const num = MESES.indexOf(m[1]) + 1;
  let anio = m[2] ? +m[2] : +hoy.slice(0, 4);
  if (!m[2] && num > +hoy.slice(5, 7)) anio--;
  return { mes: `${anio}-${String(num).padStart(2, '0')}`, texto: m[0] };
}

/** «puse 500 mil de mi bolsillo para envases» → { mes, quien, concepto, valor, tipo } o null. */
function interpretarAporte(texto, hoy) {
  const t = String(texto || '').trim();
  if (!DEL_DUENO.test(t) || /\?|^\s*(cu[aá]nt|qu[eé]|c[oó]mo)\b/i.test(t)) return null;
  const monto = leerMonto(t);
  if (!monto || monto.valor < 1000) return null;
  if (/michel/i.test(t) && /sueldo|quincena|salario|n[oó]mina/i.test(t)) return { yaContado: true, valor: monto.valor };
  const { mes, texto: textoMes } = leerMes(t, hoy);
  let quien = '';
  let resto = t.replace(monto.texto, ' ');
  if (textoMes) resto = resto.replace(new RegExp(textoMes, 'i'), ' ');
  for (const [nombre, re] of PERSONAS) if (re.test(resto)) { quien = nombre; resto = resto.replace(new RegExp(`\\b(?:a\\s+)?${re.source}`, 'i'), ' '); }
  resto = resto
    .replace(/de\s+mi\s+(bolsillo|plata)/gi, ' ')
    .replace(palabra('(puse|invert[ií]|aport[eé]|met[ií]|saqu[eé]|pagu[eé]|di|yo|lo|le|les|hoy|ayer)', 'gi'), ' ')
    .replace(/[,.;$]/g, ' ').replace(/\s+/g, ' ').trim();
  while (/^(para|en|de|del|al|a|por|la|el|los|las|un|una)\b\s*/i.test(resto)) resto = resto.replace(/^(para|en|de|del|al|a|por|la|el|los|las|un|una)\b\s*/i, '');
  const concepto = resto.slice(0, 120) || 'Aporte';
  return { mes, quien, concepto, valor: monto.valor, tipo: MERCANCIA.test(concepto) ? 'compra' : 'gasto' };
}

const esPreguntaInversion = t => /cu[aá]nt[oa]s?\s+(?:plata\s+)?(?:he|hemos|llevo)\s+(?:invertido|puesto|metido|aportado)|\b(?:mi|la|tu)\s+inversi[oó]n\b|plata\s+(?:m[ií]a|que\s+he\s+puesto)/i.test(String(t || ''));
const esConfirmacion = t => new RegExp('^\\s*(s[ií]|sip|dale|listo|ok|okay|de una|claro|correcto|an[oó]t[ae]lo|gu[aá]rdalo|confirmo)' + Z, 'i').test(String(t || ''));
const esCancelacion = t => new RegExp('^\\s*(no|nop|cancela|cancelar|olv[ií]dalo|mejor no|d[eé]jalo)' + Z, 'i').test(String(t || ''));

const almacenDB = {
  leer: async () => { try { return JSON.parse(await require('./database').leerConfig(CLAVE) || '[]'); } catch { return []; } },
  escribir: lista => require('./database').guardarConfig(CLAVE, JSON.stringify(lista)),
};

/** Los aportes de base (los que ya conocía Chu) más los anotados por chat. */
async function listar({ almacen = almacenDB } = {}) {
  return [...APORTES.map(a => ({ ...a, base: true })), ...await almacen.leer()];
}

function lineaAporte(a) {
  return `${a.id ? `#${a.id} ` : ''}${a.quien ? a.quien + ' — ' : ''}${a.concepto} · ${pesos(a.valor)}${a.tipo === 'compra' ? ' _(mercancía)_' : ''}`;
}

/** Resumen de la inversión. sueldosPagados: el sueldo de Michell que faltó en VectorPOS y pagaste tú. */
function textoInversion({ aportes, sueldosPagados = null }) {
  const suma = l => l.reduce((t, a) => t + a.valor, 0);
  const compras = suma(aportes.filter(a => a.tipo === 'compra')), gastos = suma(aportes.filter(a => a.tipo !== 'compra'));
  const total = compras + gastos + (sueldosPagados || 0);
  const l = ['💼 *TU INVERSIÓN EN SALMA PERFUM*', '_Plata que pusiste de tu bolsillo (no está en VectorPOS)_', '', `Total: *${pesos(total)}*`,
    `• Mercancía (queda en inventario): ${pesos(compras)}`, `• Gastos que pagaste: ${pesos(gastos)}`];
  if (sueldosPagados) l.push(`• Sueldo de Michell que pagaste tú: ${pesos(sueldosPagados)}`);
  const meses = [...new Set(aportes.map(a => a.mes))].sort();
  if (meses.length) l.push('', '*Por mes*');
  for (const m of meses) {
    const delMes = aportes.filter(a => a.mes === m);
    l.push(`${nombreMes(m)} — ${pesos(suma(delMes))}`, ...delMes.map(a => '  • ' + lineaAporte(a)));
  }
  l.push('', '_Para anotar más: «puse 300 mil para envases». Para borrar: «borra la inversión 4»._');
  return l.join('\n');
}

const _pendientes = new Map();

/**
 * Atiende lo que tenga que ver con tu inversión. Devuelve el texto de respuesta,
 * o null si el mensaje no es de esto (y lo maneja el resto de Chu).
 */
async function atender(texto, { hoy, chat = 'admin', almacen = almacenDB, sueldosPagados = async () => null } = {}) {
  const t = String(texto || '').trim();
  const pend = _pendientes.get(chat);
  if (pend) {
    _pendientes.delete(chat);
    if (esConfirmacion(t)) {
      const lista = await almacen.leer();
      const id = lista.reduce((m, a) => Math.max(m, a.id || 0), 0) + 1;
      const nuevo = { id, ...pend, fecha: new Date().toISOString() };
      await almacen.escribir([...lista, nuevo]);
      const total = (await listar({ almacen })).reduce((s, a) => s + a.valor, 0);
      return `✅ Anotado como #${id}: ${lineaAporte(nuevo)} en ${nombreMes(nuevo.mes)}.\n\n${nuevo.tipo === 'compra' ? 'Es mercancía: queda en el inventario, no se resta como gasto.' : 'Lo resto del resultado de ese mes.'}\nLlevas ${pesos(total)} anotados de tu bolsillo (sin contar el sueldo de Michell).`;
    }
    if (esCancelacion(t)) return '👌 No anoté nada.';
  }
  const borrar = t.match(/borr(?:a|ar|e)\s+(?:la\s+)?inversi[oó]n\s+#?(\d+)/i);
  if (borrar) {
    const lista = await almacen.leer();
    const a = lista.find(x => x.id === +borrar[1]);
    if (!a) return `No encontré la inversión #${borrar[1]}. Escribe «mi inversión» para ver los números.`;
    await almacen.escribir(lista.filter(x => x !== a));
    return `🗑️ Borré la #${a.id}: ${lineaAporte(a)}.`;
  }
  if (esPreguntaInversion(t)) return textoInversion({ aportes: await listar({ almacen }), sueldosPagados: await sueldosPagados() });
  const a = interpretarAporte(t, hoy);
  if (!a) return null;
  if (a.yaContado) return `👍 El sueldo de Michell no hace falta anotarlo: cada mes miro cuánto se le pagó en VectorPOS y lo que falta lo cuento como plata tuya.\n\nSi es otra cosa (un aguinaldo o una bonificación), dímelo así: «le di de mi bolsillo ${pesos(a.valor).slice(1)} a Michell de aguinaldo».`;
  _pendientes.set(chat, a);
  return `💼 Voy a anotar en *tu inversión*:\n\n• ${a.quien ? a.quien + ' — ' : ''}${a.concepto}\n• ${pesos(a.valor)} · ${nombreMes(a.mes)}\n• ${a.tipo === 'compra' ? 'Mercancía (queda en inventario)' : 'Gasto (se resta del resultado del mes)'}\n\nNo lo anoto en VectorPOS para no descuadrar la caja.\n*¿Lo anoto?* (sí / no)`;
}

module.exports = { interpretarAporte, esPreguntaInversion, esConfirmacion, esCancelacion, listar, textoInversion, atender, leerMonto, CLAVE };
