// diccionario.js — Todo lo que Chu entiende como contador, auditor e inventarista.
// Un solo lugar para tres cosas: reconocer las frases de siempre (sin gastar IA), enseñarle a la IA
// cada función para que entienda cualquier otra forma de preguntar, y mostrarle al dueño el diccionario.
//   frases: lo que Chu reconoce directo (cada una se prueba en test/diccionario.test.js)
//   otras:  otras formas de decirlo; las entiende la IA y responde con la etiqueta
'use strict';

const ENTRADAS = [
  // ── CUENTAS Y FINANZAS ──
  { id: 'como_voy', grupo: 'cuentas', tag: '[COMO_VOY]', titulo: '¿Cómo voy?',
    frases: ['cómo voy', 'cómo vamos hoy', 'cómo va el día'],
    otras: ['cómo va la venta', 'voy bien hoy?', 'resumen rápido del día'],
    responde: 'metas del día y del mes, lo que se acaba y lo más vendido' },
  { id: 'cuenta', grupo: 'cuentas', tag: '[CUENTA_MES]', arg: 'YYYY-MM', titulo: 'La cuenta del mes',
    frases: ['cuenta del mes', 'cuenta de noviembre', 'cuánto me quedó', 'cuánto gané', 'ganancias del mes', 'punto de equilibrio', 'estado de resultados', 'cuánto tengo que vender para no perder', 'estoy ganando o perdiendo plata?', 'estoy perdiendo dinero'],
    otras: ['cómo quedó el negocio en octubre', 'cuánto fue la utilidad', 'me está dando plata la tienda?', 'balance financiero del mes'],
    responde: 'ventas, costo, margen, gastos fijos, lo que pusiste de tu bolsillo, resultado real y cuánto vender para no perder' },
  { id: 'pendientes', grupo: 'cuentas', tag: '[PENDIENTES]', titulo: 'Lo que falta por anotar',
    frases: ['pendientes', 'lo que falta', 'qué falta por anotar', 'qué hay que corregir', 'pendientes del negocio'],
    otras: ['qué me falta registrar', 'qué gastos no he anotado', 'falta pagar algo?', 'ya se anotó el sueldo de Michell?'],
    responde: 'sueldos, arriendo y pagos fijos que faltan en VectorPOS, mes por mes' },
  { id: 'plata', grupo: 'cuentas', tag: '[PLATA_TOTAL]', titulo: 'Tu plata total',
    frases: ['plata total', 'cuánto tengo en plata total', 'cuánta plata tengo', 'cuánto tengo en mercancía', 'cuánto vale mi negocio'],
    otras: ['cuánto tengo en plata de mi inversión o mercancía', 'cuánto dinero tengo en total', 'cuánto vale todo lo que tengo en la tienda'],
    responde: 'todo lo tuyo desde que abriste: cuánto hay en mercancía y en plata, lo que has puesto y lo que ha dejado el negocio' },
  { id: 'inventario_real', grupo: 'cuentas', tag: '[INVENTARIO_REAL]', titulo: 'Valor real del inventario',
    frases: ['valor real del inventario', 'cuánto vale el inventario', 'cuánto vale la mercancía', 'inventario real'],
    otras: ['cuánta plata hay en mercancía en el local', 'cuánto vale lo que hay en la tienda hoy'],
    responde: 'lo que hay hoy en el local producto por producto, a lo que pagaste la última vez, y lo que hay que revisar en VectorPOS' },
  { id: 'inversion', grupo: 'cuentas', tag: '[MI_INVERSION]', titulo: 'Tu inversión',
    frases: ['mi inversión', 'cuánto he invertido', 'cuánta plata he puesto'],
    otras: ['cuánto le he metido al negocio', 'cuánto dinero mío hay en la tienda', 'muéstrame mis aportes'],
    responde: 'toda la plata que has puesto de tu bolsillo: mercancía, gastos, sueldos y por mes' },

  // ── AUDITORÍA ──
  { id: 'auditoria', grupo: 'auditoria', tag: '[AUDITORIA]', titulo: 'Auditoría',
    frases: ['auditoría', 'audita todo', 'qué no cuadra', 'hay algo raro', 'anomalías', 'qué está mal', 'errores del sistema', 'revisa todo'],
    otras: ['hay facturas anuladas raras?', 'alguien está anulando ventas?', 'hay gastos repetidos?', 'qué cosas extrañas ves en el pos', 'quién anuló facturas'],
    responde: 'lo que no cuadra en VectorPOS (ventas contra pagos, anulaciones, descuentos, cierres, gastos repetidos, inventario), cada cosa con su solución' },
  { id: 'auditoria_completa', grupo: 'auditoria', tag: '[AUDITORIA_COMPLETA]', titulo: 'Auditoría completa',
    frases: ['auditoría completa', 'toda la auditoría', 'la lista entera de lo que no cuadra'],
    otras: ['muéstrame todos los hallazgos', 'todas las anomalías sin resumir'],
    responde: 'la misma auditoría con todos los hallazgos, sin recortar' },

  // ── INVENTARIO Y PÉRDIDAS ──
  { id: 'cuadre', grupo: 'inventario', tag: '[CUADRE]', titulo: 'Cuadre de inventario',
    frases: ['cuadre', 'cuadre de inventario', 'descuadre', 'cuánto falta en esencias', 'faltante de envases', 'qué no cruza en el inventario', 'las ventas cuadran', 'diferencias entre compras e inventario', 'se está perdiendo mercancía?', 'me hace falta mercancía?'],
    otras: ['está completo el inventario?', 'cuadra lo que compré con lo que vendí?', 'tengo menos mercancía de la que debería?'],
    responde: 'ventas, compras e inventario desde la primera venta: lo que falta y sobra por tipo, merma de esencias, envases faltantes, gráficas y Excel' },
  { id: 'perdida', grupo: 'inventario', tag: '[PERDIDA_PRODUCTO]', titulo: 'Pérdida producto por producto',
    frases: ['pérdida por producto', 'discrimina la pérdida', 'detalle de la pérdida', 'de dónde sale la pérdida', 'qué productos faltan', 'pérdida discriminada', 'en qué productos estoy perdiendo', 'cuáles esencias se pierden más'],
    otras: ['cuánta plata se perdió en envases', 'cuánto valen las esencias que faltaron en los conteos', 'dame el valor de cada producto perdido'],
    responde: 'lo que faltó y sobró en los conteos, producto por producto (envases, esencias, originales) con cantidad × costo = valor, neto por tipo y Excel' },
  { id: 'descuadre', grupo: 'inventario', tag: '[DESCUADRE_PRODUCTO]', titulo: 'Descuadre producto por producto',
    frases: ['descuadre por producto', 'detalle del descuadre', 'descuadre discriminado', 'todo lo que no cruza producto por producto', 'el descuadre completo con valores', 'qué productos no cuadran contra lo que debería haber', 'el descuadre con todos los productos'],
    otras: ['muéstrame cada producto que no cruza', 'el descuadre de cada artículo', 'lo que no cuadra de cada producto con valor'],
    responde: 'todo lo que no cruza (también lo cambiado en conteos sin anotar la diferencia), producto por producto con su valor' },
  { id: 'perdidas_conteos', grupo: 'inventario', tag: '[PERDIDAS_CONTEOS]', titulo: 'Pérdidas en los conteos',
    frases: ['pérdidas', 'faltantes en los conteos', 'nos están robando', 'sobrantes'],
    otras: ['cuánto se ha perdido en los conteos', 'qué salió mal en el último conteo', 'hay robos?'],
    responde: 'faltantes y sobrantes de cada conteo físico, mes por mes, y las anulaciones' },
  { id: 'conteo_estado', grupo: 'inventario', tag: '[CONTEO_ESTADO]', titulo: 'Cómo va el conteo',
    frases: ['cómo va el conteo', 'estado del conteo', 'quién está contando'],
    otras: ['ya terminaron de contar?', 'cuánto falta del conteo', 'avance del inventario físico'],
    responde: 'cuántos productos van contados y quién está contando' },

  // ── VENTAS ──
  { id: 'tickets', grupo: 'ventas', tag: '[TICKETS]', arg: 'YYYY-MM-DD', titulo: 'Ventas ticket por ticket',
    frases: ['tickets de hoy', 'tickets de ayer', 'ventas ticket por ticket', 'qué se vendió en cada ticket', 'factura por factura', 'ventas discriminadas'],
    otras: ['muéstrame cada venta con sus productos', 'qué compró cada cliente hoy', 'detalle de cada venta del día'],
    responde: 'cada ticket del día con su hora, quién vendió y cada producto (originales por unidad, esencias en gramos, envases), anulados y si no cuadra' },

  // ── AYUDA ──
  { id: 'diccionario', grupo: 'ayuda', tag: '[DICCIONARIO]', titulo: 'Este diccionario',
    frases: ['diccionario', 'qué te puedo preguntar', 'lista de preguntas'],
    otras: ['qué cosas sabes hacer de contabilidad', 'qué preguntas me respondes', 'cómo te pido los reportes'],
    responde: 'esta lista' },
];

// Lo que Chu ya hacía y también va en el diccionario (lo manejan las rutas de siempre del agente)
const BASICAS = [
  { grupo: 'cuentas', titulo: 'Anotar plata de tu bolsillo', frases: ['puse 500 mil de mi bolsillo para envases', 'pagué yo la luz, 180 mil'], responde: 'te muestra el resumen y lo guarda en tu inversión cuando dices «sí» (no toca VectorPOS)' },
  { grupo: 'cuentas', titulo: 'Borrar un aporte', frases: ['borra la inversión 3'], responde: 'quita ese registro de tu inversión' },
  { grupo: 'cuentas', titulo: 'Preguntas libres de plata', frases: ['¿me conviene subir precios?', '¿en qué gasto de más?'], responde: 'te responde con tus cifras reales de los últimos meses' },
  { grupo: 'inventario', titulo: 'Inventario', frases: ['inventario', 'inventario de esencias', 'inventario de envases'], responde: 'existencias por categoría y lo que está bajo' },
  { grupo: 'inventario', titulo: 'Lo que se acabó / se va a acabar', frases: ['restock', 'qué se acabó', 'qué se va a acabar'], responde: 'productos en cero y los que se agotan pronto' },
  { grupo: 'inventario', titulo: 'Un producto', frases: ['cuánto queda de tapa plana 50ml', 'cuánto se vendió de singler color ayer'], responde: 'vendido y existencia de ese producto' },
  { grupo: 'inventario', titulo: 'Abrir conteo', frases: ['abre el conteo'], responde: 'abre el conteo mensual para que el equipo cuente' },
  { grupo: 'ventas', titulo: 'Ventas', frases: ['ventas de hoy', 'ventas del mes', 'ventas de la semana', 'ventas del mes pasado'], responde: 'total, tickets, medios de pago y lo más vendido' },
  { grupo: 'ventas', titulo: 'Cajeros', frases: ['cuánto vendió Michell hoy', 'ranking de cajeros'], responde: 'ventas por persona' },
  { grupo: 'ventas', titulo: 'Caja y gastos', frases: ['caja de hoy', 'cierres del mes', 'gastos'], responde: 'movimiento de caja, cierres y gastos anotados' },
  { grupo: 'ventas', titulo: 'Horas y productos', frases: ['hora pico', 'productos más vendidos'], responde: 'a qué hora se vende más y qué sale más' },
  { grupo: 'ventas', titulo: 'Registrar en VectorPOS', frases: ['se pagó el arriendo, 1 millón', 'compré 20 envases singler a 1.400'], responde: 'te muestra el resumen y solo guarda cuando tocas «Registrar»' },
  { grupo: 'otros', titulo: 'Fotos y voz', frases: ['(foto de una factura)', '(nota de voz)'], responde: 'lee la factura o la nota y la trata como si la escribieras' },
  { grupo: 'otros', titulo: 'Memoria', frases: ['aprende que el arriendo se paga el 15', 'qué sabes', 'olvida 3'], responde: 'guarda, muestra y borra datos del negocio' },
];

const GRUPOS = [
  ['cuentas', '💰 CUENTAS Y FINANZAS'], ['auditoria', '🕵️ AUDITORÍA'], ['inventario', '📦 INVENTARIO Y PÉRDIDAS'],
  ['ventas', '📈 VENTAS Y CAJA'], ['otros', '📷 FOTOS, VOZ Y MEMORIA'], ['ayuda', '📖 AYUDA'],
];

const esDiccionario = t => /diccionario|qu[eé]\s+(te|le)\s+puedo\s+preguntar|lista\s+de\s+(preguntas|comandos)|qu[eé]\s+preguntas\s+(entiendes|respondes|sabes)|c[oó]mo\s+te\s+pregunto/i.test(t);

/** La ruta sin IA, en el mismo orden en que el agente las revisa. Devuelve { id, arg } o null. */
function rutaDirecta(texto) {
  const t = String(texto || '').trim();
  if (!t) return null;
  if (esDiccionario(t)) return { id: 'diccionario', arg: '' };
  if (require('./tickets').esPreguntaTickets(t)) return { id: 'tickets', arg: '' };
  if (require('./auditoria').esPreguntaAuditoria(t)) return { id: /complet|toda|entera|sin resumir|todos los hallazgos/i.test(t) ? 'auditoria_completa' : 'auditoria', arg: '' };
  if (require('./inventario-valor').esPreguntaInventarioReal(t)) return { id: 'inventario_real', arg: '' };
  if (require('./plata-total').esPreguntaPlata(t)) return { id: 'plata', arg: '' }; // antes que inversión: «plata de mi inversión o mercancía»
  if (require('./inversion').esPreguntaInversion(t) && !/borr|elimin|quit/i.test(t)) return { id: 'inversion', arg: '' }; // borrar lo hace inversion.atender
  if (require('./asistente').pideBriefing(t)) return { id: 'como_voy', arg: '' };
  if (require('./conteos').pedidoConteo(t) === 'estado') return { id: 'conteo_estado', arg: '' };
  const cm = require('./cuenta-mes');
  if (cm.esPreguntaPendientes(t)) return { id: 'pendientes', arg: '' };
  if (cm.esPreguntaCuenta(t)) return { id: 'cuenta', arg: '' };
  const C = require('./cuadre');
  if (C.esPreguntaDescuadreDetalle(t)) return { id: 'descuadre', arg: '' };
  if (C.esPreguntaPerdidaDetalle(t)) return { id: 'perdida', arg: '' };
  if (C.esPreguntaCuadre(t)) return { id: 'cuadre', arg: '' };
  if (require('./perdidas').esPreguntaPerdidas(t)) return { id: 'perdidas_conteos', arg: '' };
  return null;
}

const POR_TAG = new Map(ENTRADAS.map(e => [e.tag.slice(1, -1), e.id]));
const RE_TAG = new RegExp(`^\\s*\\[?(${[...POR_TAG.keys()].sort((a, b) => b.length - a.length).join('|')})(?::([^\\]\\s]*))?\\]?(?=[\\s.!]|$)`);

/** La etiqueta que puso la IA, si es de este diccionario. */
function leerTag(raw, { admin = false } = {}) {
  const m = String(raw || '').match(RE_TAG);
  if (m) return { id: POR_TAG.get(m[1]), arg: m[2] || '' };
  // El informe viejo de faltantes no cuenta el stock anterior: al dueño le damos el cuadre exacto
  if (admin && /^\s*\[?FALTANTES\]?(?=[\s.!]|$)/.test(String(raw || ''))) return { id: 'cuadre', arg: '' };
  return null;
}

/** Las instrucciones para la IA: cada función con su etiqueta y formas de preguntar. */
function accionesParaIA() {
  let t = '━━━ CONTADOR, AUDITOR E INVENTARIO ━━━\nCuando la pregunta sea de una de estas cosas, responde SOLO con la etiqueta (nada más). Si no estás seguro, pregunta.\n';
  for (const e of ENTRADAS) {
    const tag = e.arg ? `${e.tag.slice(0, -1)}:${e.arg}]` : e.tag;
    t += `${tag} → ${e.responde}. Ej: "${[...e.frases.slice(0, 2), ...e.otras].join('" / "')}"\n`;
  }
  t += 'Estas etiquetas van antes que [FALTANTES], [VENTAS_INVENTARIO] y [RESTOCK] cuando pregunten por lo que faltó, cuánto vale lo perdido o lo que no cruza; [RESTOCK] es solo lo que está en cero para volver a comprar. Si preguntan si el inventario está completo, si cuadra o si falta mercancía → [CUADRE], no [VENTAS_INVENTARIO].\n';
  t += 'En [CUENTA_MES:YYYY-MM] pon el mes que pidió (sin mes = el actual). Para «puse X de mi bolsillo» o «pagué yo X» NO uses etiqueta: Chu ya lo maneja.\n';
  return t;
}

function textoDiccionario() {
  let t = '📖 *DICCIONARIO DE CHU*\n_Escríbelo o dilo con nota de voz, como te salga: si no es igual, igual te entiendo._\n';
  for (const [g, nombre] of GRUPOS) {
    const items = [...ENTRADAS.filter(e => e.grupo === g), ...BASICAS.filter(e => e.grupo === g)];
    if (!items.length) continue;
    t += `\n*${nombre}*\n`;
    for (const e of items) t += `• *${e.titulo}*: «${e.frases.slice(0, 3).join('», «')}»\n   _→ ${e.responde}_\n`;
  }
  t += '\n_Nada se guarda en VectorPOS sin que tú confirmes._';
  return t;
}

const SOLO_ADMIN = new Set(['plata', 'inventario_real', 'tickets', 'cuenta', 'pendientes', 'inversion', 'auditoria', 'auditoria_completa', 'cuadre', 'perdida', 'descuadre', 'perdidas_conteos', 'conteo_estado']);

/** Texto + gráfica en un paquete (Telegram y web). Si la gráfica falla, va solo el texto. */
async function conGrafica(texto, dibujar, caption = '') {
  try {
    return { tipo: 'paquete', texto, fotos: [{ buffer: await dibujar(), caption }] };
  } catch (e) {
    console.warn('⚠️ No pude dibujar la gráfica:', e.message);
    return texto;
  }
}

/** Responde una función del diccionario. texto: la pregunta original (para el mes de la cuenta). */
async function ejecutar({ id, arg }, { esAdmin = false, texto = '' } = {}) {
  if (SOLO_ADMIN.has(id) && !esAdmin) return '⛔ Eso solo lo ve el administrador.';
  const falla = e => `❌ No pude leer VectorPOS: ${e.message}. Intenta en un minuto.`;
  const hoy = () => require('./monitor-pos').fechaHoy();
  try {
    switch (id) {
      case 'diccionario': return textoDiccionario();
      case 'tickets': {
        const tk = require('./tickets'), monitor = require('./monitor-pos');
        const fecha = /^\d{4}-\d{2}-\d{2}$/.test(arg) ? arg : tk.diaDePregunta(texto, hoy());
        const { browser, page } = await monitor.crearSesionPOS();
        try { return tk.textoTickets(await monitor.extraerTickets(page, fecha, fecha), fecha); }
        finally { await browser.close().catch(() => {}); }
      }
      case 'como_voy': return await require('./asistente').respuestaBriefing();
      case 'cuenta': {
        const mes = /^\d{4}-\d{2}$/.test(arg) ? arg : require('./cuenta-mes').mesDePregunta(texto, hoy());
        return await require('./cuenta-pos').paqueteCuenta(mes);
      }
      case 'pendientes': return await require('./cuenta-pos').textoPendientes();
      case 'plata': {
        const p = await require('./cuenta-pos').plataTotal();
        return conGrafica(require('./plata-total').textoPlataTotal(p), () => require('./graficas').dibujarPlata(p));
      }
      case 'inventario_real': {
        const v = await require('./cuenta-pos').inventarioReal();
        return conGrafica(require('./inventario-valor').textoInventarioValor(v), () => require('./graficas').dibujarInventario(v));
      }
      case 'inversion': return await require('./inversion').atender('mi inversión', { hoy: hoy(), sueldosPagados: () => require('./cuenta-pos').sueldosPagados() });
      case 'auditoria': case 'auditoria_completa': return await require('./auditoria-pos').auditarAhora({ completa: id === 'auditoria_completa' });
      case 'cuadre': {
        const cp = require('./cuadre-pos');
        if (/\bmes\b|este mes/i.test(texto)) return (await cp.cuadreDelMes()).texto;
        return await cp.paqueteCuadre();
      }
      case 'perdida': return await require('./cuadre-pos').paquetePerdida();
      case 'descuadre': return await require('./cuadre-pos').paquetePerdida({ descuadre: true });
      case 'perdidas_conteos': return (await require('./perdidas').textoPerdidas()).texto;
      case 'conteo_estado': return (await require('./conteos-programa').estadoConteo({ db: require('./conteos-db') })).texto;
    }
  } catch (e) { return falla(e); }
  return null;
}

// ── Menús de Telegram ──
// Comandos «/» (van a la lista de Telegram) y números del menú, sacados de este mismo diccionario
const COMANDOS = [
  { command: 'comovoy', id: 'como_voy', frase: 'cómo voy', description: '📊 ¿Cómo voy? Metas del día y del mes' },
  { command: 'cuenta', id: 'cuenta', frase: 'cuenta del mes', description: '💰 Cuenta del mes: ganancia real y equilibrio' },
  { command: 'pendientes', id: 'pendientes', frase: 'pendientes', description: '📝 Lo que falta por anotar en VectorPOS' },
  { command: 'mercancia', id: 'inventario_real', frase: 'valor real del inventario', description: '📦 Valor real del inventario de hoy' },
  { command: 'plata', id: 'plata', frase: 'plata total', description: '🏦 Tu plata total: mercancía, plata y lo que has puesto' },
  { command: 'inversion', id: 'inversion', frase: 'mi inversión', description: '💼 Tu inversión: lo que has puesto de tu bolsillo' },
  { command: 'auditoria', id: 'auditoria', frase: 'auditoría', description: '🕵️ Auditoría: lo que no cuadra y su solución' },
  { command: 'cuadre', id: 'cuadre', frase: 'cuadre', description: '⚖️ Cuadre de inventario con gráficas y Excel' },
  { command: 'perdida', id: 'perdida', frase: 'pérdida por producto', description: '📉 Pérdida producto por producto' },
  { command: 'descuadre', id: 'descuadre', frase: 'descuadre por producto', description: '🔍 Todo lo que no cruza, producto por producto' },
  { command: 'perdidas', id: 'perdidas_conteos', frase: 'pérdidas', description: '🔎 Faltantes y sobrantes de los conteos' },
  { command: 'tickets', id: 'tickets', frase: 'tickets de hoy', description: '🧾 Ventas de hoy ticket por ticket' },
  { command: 'diccionario', id: 'diccionario', frase: 'diccionario', description: '📖 Todo lo que le puedes preguntar a Chu' },
];
const MENU = { '50': 'como_voy', '51': 'cuenta', '52': 'pendientes', '53': 'inversion', '54': 'auditoria', '55': 'auditoria_completa', '56': 'cuadre', '57': 'perdida', '58': 'descuadre', '59': 'perdidas_conteos', '60': 'diccionario', '61': 'tickets', '62': 'plata', '63': 'inventario_real' };
const tagDeMenu = n => (ENTRADAS.find(e => e.id === MENU[n]) || {}).tag || null;
function textoMenu() {
  const n = id => Object.keys(MENU).find(k => MENU[k] === id);
  return `💼 *CONTADOR Y AUDITOR*\n` +
    `${n('como_voy')}·¿Cómo voy?  ${n('cuenta')}·Cuenta del mes  ${n('pendientes')}·Pendientes  ${n('inversion')}·Mi inversión  ${n('plata')}·🏦 Plata total  ${n('inventario_real')}·📦 Valor del inventario\n` +
    `${n('auditoria')}·🕵️ Auditoría  ${n('auditoria_completa')}·Auditoría completa\n` +
    `${n('cuadre')}·⚖️ Cuadre  ${n('perdida')}·📉 Pérdida por producto  ${n('descuadre')}·Descuadre por producto\n` +
    `${n('perdidas_conteos')}·Pérdidas en conteos  ${n('tickets')}·🧾 Tickets de hoy  ${n('diccionario')}·📖 Diccionario\n\n`;
}

module.exports = { COMANDOS, MENU, tagDeMenu, textoMenu, ENTRADAS, BASICAS, rutaDirecta, leerTag, accionesParaIA, textoDiccionario, ejecutar, esDiccionario };
