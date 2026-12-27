/**
 * autoprueba.js — Chu revisa TODOS sus informes y dice cuáles fallan.
 *
 * - Desde Telegram (admin): /revisar
 * - En Railway: variable AUTOPRUEBA=<cualquier valor nuevo> → corre una vez al arrancar
 *   (guarda el valor en config para no repetirse en cada reinicio).
 *
 * Ejecuta cada opción del menú tal como si el dueño la pidiera, mide el tiempo,
 * detecta errores ("❌", "No pude", excepciones, respuestas vacías) y deja en el log
 * el comienzo de cada informe para poder revisar las cifras.
 */
const OPCIONES = [
  ['1',  'Ventas hoy'],            ['2',  'Ventas del mes'],       ['3',  'Mes anterior'],
  ['4',  'Semana'],                ['6',  'Reporte general'],
  ['7',  'Quién trabajó'],         ['8',  'Ranking cajeros'],      ['9',  'Ventas por hora'],
  ['10', 'Medios de pago hoy'],
  ['11', 'Caja hoy'],              ['12', 'Caja semana'],          ['13', 'Caja mes'],
  ['14', 'Top vendidos'],          ['15', 'Ventas vs inventario'],
  ['16', 'Inventario completo'],   ['17', 'Esencias'],             ['28', 'Esencias M'],
  ['29', 'Esencias F'],            ['30', 'Esencias U'],           ['18', 'Envases'],
  ['19', 'Originales'],            ['20', 'Réplicas 1.1'],         ['21', 'Restock'],
  ['25', 'Faltantes'],             ['26', 'Balance crítico'],      ['22', 'Gastos del mes'],
  ['23', 'Checklist redes hoy'],   ['24', 'Plan semana redes'],    ['32', 'Plan actual'],
  ['40', 'Gráfica tablero'],       ['41', 'Gráfica ventas vs meta'], ['42', 'Gráfica mes vs anterior'],
  ['43', 'Gráfica cajeros'],       ['44', 'Gráfica medios de pago'], ['45', 'Gráfica horas pico'],
  ['46', 'Gráfica días semana'],   ['37', 'Todas las gráficas'],   ['27', 'Análisis completo'],
  ['V',  'Ver requerimientos'],
  // Contador y auditor (diccionario.js)
  ['50', '¿Cómo voy?'],            ['51', 'Cuenta del mes'],       ['52', 'Pendientes'],
  ['53', 'Mi inversión'],          ['54', 'Auditoría'],            ['55', 'Auditoría completa'],
  ['56', 'Cuadre'],                ['57', 'Pérdida por producto'], ['58', 'Descuadre por producto'],
  ['59', 'Pérdidas en conteos'],   ['60', 'Diccionario'],          ['61', 'Tickets de hoy'],
  ['62', 'Plata total'],           ['63', 'Valor del inventario'],
];

// Señales de que el informe salió mal. «NaN» va con mayúsculas exactas y como palabra suelta
// («fiNANzas» no es un número roto); «Error:» solo con dos puntos, porque los informes citan
// notas reales de VectorPOS como «Motivo: error de conexión».
const MALO = /❌|no pude|\bundefined\b|\[object Object\]|timeout|\berror:/i;
const NAN = /\bNaN\b/;

/** Devuelve el pedazo de texto que parece un fallo, o null si el informe se ve bien. */
function pareceMalo(txt) {
  for (const re of [MALO, NAN]) {
    const m = String(txt || '').match(new RegExp(`.{0,60}(${re.source}).{0,60}`, re.flags));
    if (m) return m[0].replace(/\s+/g, ' ');
  }
  return null;
}

const LINEAS_LOG = 60; // para revisar cada informe línea por línea en el log

/** ¿Alguna gráfica del informe no es un PNG de verdad? Devuelve el motivo o null. */
function imagenRota(r) {
  if (!r || (r.tipo !== 'fotos' && r.tipo !== 'paquete')) return null;
  for (const f of r.fotos || []) {
    const b = f?.buffer;
    if (!b || b.length < 1000 || Buffer.from(b).subarray(1, 4).toString() !== 'PNG') return 'gráfica dañada o vacía';
  }
  return null;
}

function textoDe(r) {
  if (r == null) return '';
  if (typeof r === 'string') return r;
  if (r.tipo === 'mensajes') return r.partes.join('\n');
  if (r.tipo === 'paquete') return `[${r.fotos?.length || 0} gráfica(s) + Excel] ${r.texto || ''}`;
  if (r.tipo === 'fotos') return `[${r.fotos?.length || 0} gráfica(s)] ${r.texto || ''} ${(r.fotos || []).map(f => f.caption || '').join(' | ')}`;
  if (r.tipo === 'menu_redes') return r.texto || '';
  if (r.tipo === 'archivo') return `[archivo ${r.nombre}]`;
  return JSON.stringify(r).slice(0, 500);
}

/**
 * @param {Function} procesar  agente.procesarMensaje
 * @param {Function} [progreso] callback(texto) para avisar avances
 */
async function correr(procesar, progreso) {
  const resultados = [];
  const inicio = Date.now();
  console.log(`\n🧪 AUTOPRUEBA: revisando ${OPCIONES.length} informes...`);
  for (const [op, nombre] of OPCIONES) {
    const t0 = Date.now();
    let r, err = null;
    try {
      r = await Promise.race([
        procesar(op, true),
        new Promise((_, rej) => setTimeout(() => rej(new Error('más de 3 min sin respuesta')), 180000)),
      ]);
    } catch (e) { err = e.message; }
    const seg = Math.round((Date.now() - t0) / 1000);
    const txt = textoDe(r);
    if (r?.tipo === 'archivo' && r.path) { try { require('fs').unlinkSync(r.path); } catch (_) {} }
    let estado = '✅';
    let motivo = '';
    if (err) { estado = '❌'; motivo = err; }
    else if (!txt.trim()) { estado = '❌'; motivo = 'respuesta vacía'; }
    else if (r?.tipo === 'fotos' && !(r.fotos?.length)) { estado = '❌'; motivo = 'sin gráficas'; }
    else if (imagenRota(r)) { estado = '❌'; motivo = imagenRota(r); }
    else if (pareceMalo(txt)) { estado = '⚠️'; motivo = pareceMalo(txt); }
    else if (seg > 90) { estado = '🐢'; motivo = `lento (${seg} s)`; }
    resultados.push({ op, nombre, estado, seg, motivo });
    console.log(`🧪 ${estado} [${op}] ${nombre} — ${seg}s${motivo ? ' — ' + motivo : ''}`);
    // Comienzo del informe para revisar cifras (sin markdown, en pocas líneas)
    const lineas = txt.replace(/[*_`]/g, '').split('\n').filter(Boolean);
    console.log('🧪   ' + lineas.slice(0, LINEAS_LOG).join(' ⏎ ').slice(0, 4000) + (lineas.length > LINEAS_LOG ? ` ⏎ …(${lineas.length - LINEAS_LOG} líneas más)` : ''));
    if (progreso && resultados.length % 10 === 0) progreso(`🧪 Revisados ${resultados.length}/${OPCIONES.length}...`);
  }
  const ok = resultados.filter(x => x.estado === '✅').length;
  const min = Math.round((Date.now() - inicio) / 60000);
  let resumen = `🧪 *Autoprueba de informes* — ${ok}/${resultados.length} OK (${min} min)\n\n`;
  const malos = resultados.filter(x => x.estado !== '✅');
  if (!malos.length) resumen += '✅ Todos los informes funcionan.\n';
  else malos.forEach(x => { resumen += `${x.estado} ${x.op}·${x.nombre}: ${x.motivo}\n`; });
  console.log(resumen.replace(/[*_]/g, ''));
  return { resultados, resumen };
}

module.exports = { correr, OPCIONES, pareceMalo, imagenRota };
