// Pérdidas de inventario: lo que VectorPOS ya registra en los conteos (faltantes y sobrantes),
// las anulaciones de facturas y los registros de saldo. Aquí está la lógica pura: convertir las
// filas de las tablas en datos, compararlas con lo visto la noche anterior y armar los avisos.
// La lectura de VectorPOS está en perdidas-pos.js (solo lectura, con candado).

/** «253.151,49» → 253151.49 · «99.086» → 99086 · «12,5» → 12.5 */
function numeroCO(s) {
  const t = String(s ?? '').replace(/[^\d.,-]/g, '');
  if (!t) return 0;
  return Number(t.replace(/\./g, '').replace(',', '.')) || 0;
}

const celda = (f, i) => String(f[i] ?? '').trim();

/** Filas del detalle «Inconsistencias de inventario del día»: Codigo|Nombre|Cnt|Concepto|Costo|Usuario|Sucursal|Ver */
function parsearDetalle(fecha, filas) {
  return filas.filter(f => celda(f, 1)).map(f => ({
    fecha, codigo: celda(f, 0), nombre: celda(f, 1), cantidad: numeroCO(f[2]),
    concepto: /sobra/i.test(celda(f, 3)) ? 'Sobrante' : 'Faltante', costo: numeroCO(f[4]), usuario: celda(f, 5),
  }));
}

/** Fecha|Hora registro|Hora corrección|Mesa|Producto|Cantidad|Valor|Factura|Registrado por|Anulado por|Tipo|Motivo|… */
function parsearAnulaciones(filas) {
  return filas.filter(f => /^\d{4}-\d{2}-\d{2}/.test(celda(f, 0))).map(f => ({
    fecha: celda(f, 0), hora: celda(f, 2) || celda(f, 1), producto: celda(f, 4), cantidad: numeroCO(f[5]), valor: numeroCO(f[6]),
    factura: celda(f, 7), registro: celda(f, 8), anulo: celda(f, 9), tipo: celda(f, 10), motivo: celda(f, 11),
  }));
}

/** Fecha|Items|Sucursal|Ver|Modificar|Eliminar */
function parsearRegistros(filas) {
  return filas.filter(f => /^\d{4}-\d{2}-\d{2}/.test(celda(f, 0))).map(f => ({ fecha: celda(f, 0), items: numeroCO(f[1]) }));
}

const claveLinea = l => `${l.fecha}|${l.codigo}|${l.concepto}`;
const claveAnulacion = a => `${a.fecha}|${a.hora}|${a.factura}|${a.producto}`;

function armarEstado({ lineas = [], anulaciones = [], registros = [], leidoOk = true, desde = '' }) {
  return {
    at: Date.now(), leidoOk: !!leidoOk, desde,
    lineas: Object.fromEntries(lineas.map(l => [claveLinea(l), l])),
    anulaciones: Object.fromEntries(anulaciones.map(a => [claveAnulacion(a), a])),
    registros: Object.fromEntries(registros.map(r => [r.fecha, r])),
  };
}

// Lo de antes que todavía cae dentro del rango leído ahora (al cambiar de mes, lo viejo sale del rango)
const enRango = (fecha, actual) => !actual.desde || fecha >= actual.desde;
const cuantos = (obj, actual) => Object.values(obj || {}).filter(x => enRango(x.fecha, actual)).length;

/** ¿Se puede comparar? No, si la lectura falló o si una tabla que tenía datos vino vacía (error de sesión). */
function comparable(previo, actual) {
  if (!actual.leidoOk) return false;
  if (!previo) return true;
  for (const k of ['lineas', 'anulaciones', 'registros']) {
    if (cuantos(previo[k], actual) && !Object.keys(actual[k] || {}).length) return false;
  }
  return true;
}

function compararEstado(previo, actual) {
  const c = { primeraVez: !previo, faltantesNuevos: [], sobrantesNuevos: [], lineasCambiadas: [], lineasDesaparecidas: [], anulacionesNuevas: [], registrosBorrados: [], registrosCambiados: [] };
  if (!previo || !comparable(previo, actual)) return c;

  for (const [k, l] of Object.entries(actual.lineas)) {
    const antes = previo.lineas?.[k];
    if (!antes) (l.concepto === 'Sobrante' ? c.sobrantesNuevos : c.faltantesNuevos).push(l);
    else if (antes.cantidad !== l.cantidad || Math.round(antes.costo) !== Math.round(l.costo)) c.lineasCambiadas.push({ antes, ahora: l });
  }
  for (const [k, l] of Object.entries(previo.lineas || {})) if (enRango(l.fecha, actual) && !actual.lineas[k]) c.lineasDesaparecidas.push(l);
  for (const [k, a] of Object.entries(actual.anulaciones)) if (!previo.anulaciones?.[k]) c.anulacionesNuevas.push(a);
  for (const [f, r] of Object.entries(previo.registros || {})) {
    if (!enRango(f, actual)) continue;
    const ahora = actual.registros[f];
    if (!ahora) c.registrosBorrados.push(r);
    else if (ahora.items !== r.items) c.registrosCambiados.push({ antes: r, ahora });
  }
  return c;
}

function resumenMes(estado, mes) {
  const lineas = Object.values(estado?.lineas || {}).filter(l => l.fecha.startsWith(mes));
  const sumar = concepto => lineas.filter(l => l.concepto === concepto).reduce((s, l) => s + l.costo, 0);
  const peores = lineas.filter(l => l.concepto === 'Faltante').sort((a, b) => b.costo - a.costo).slice(0, 5)
    .map(l => ({ nombre: l.nombre, cantidad: l.cantidad, costo: Math.round(l.costo), fecha: l.fecha }));
  const anulaciones = Object.values(estado?.anulaciones || {}).filter(a => a.fecha.startsWith(mes));
  return {
    mes, faltante: Math.round(sumar('Faltante')), sobrante: Math.round(sumar('Sobrante')),
    conteos: new Set(lineas.map(l => l.fecha)).size, peores,
    anulacionesMes: anulaciones.length, valorAnulado: Math.round(anulaciones.reduce((s, a) => s + a.valor, 0)),
  };
}

// ── Mensajes ──
const pesos = n => '$' + Math.round(n).toLocaleString('es-CO');
function pesosVoz(n) {
  try { return require('./asistente').pesosHablados(n); } catch { return `${Math.round(n).toLocaleString('es-CO')} pesos`; }
}
const fechaCorta = f => { const [, m, d] = f.split('-'); return `${Number(d)}/${Number(m)}`; };
const NOMBRES_MES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const nombreMes = mes => NOMBRES_MES[Number(mes.slice(5, 7)) - 1] || mes;

function lineaTexto(l) { return `• ${l.nombre} — ${l.cantidad.toLocaleString('es-CO')} · ${pesos(l.costo)} _(conteo del ${fechaCorta(l.fecha)})_`; }

function mensajeCambios(c, r) {
  const acumulado = `Acumulado del mes (${nombreMes(r.mes)}): *${pesos(r.faltante)}* en faltantes, en ${r.conteos} ${r.conteos === 1 ? 'conteo' : 'conteos'}` + (r.sobrante ? ` · sobrantes ${pesos(r.sobrante)}` : '');
  if (c.primeraVez) {
    const l = [`📋 *Pérdidas de inventario — ${nombreMes(r.mes)}*`, '', acumulado];
    if (r.peores.length) l.push('', '*Lo que más falta:*', ...r.peores.map(p => `• ${p.nombre} — ${p.cantidad.toLocaleString('es-CO')} · ${pesos(p.costo)}`));
    if (r.anulacionesMes) l.push('', `Anulaciones del mes: ${r.anulacionesMes} (${pesos(r.valorAnulado)})`);
    l.push('', '_Desde hoy te aviso cada noche si aparece algo nuevo._');
    const voz = `En ${nombreMes(r.mes)} van ${pesosVoz(r.faltante)} en faltantes de inventario, en ${r.conteos} conteos.`;
    return { texto: l.join('\n'), voz };
  }
  const partes = [];
  const vozPartes = [];
  if (c.faltantesNuevos.length) {
    const total = c.faltantesNuevos.reduce((s, l) => s + l.costo, 0);
    partes.push(`🔴 *Faltantes nuevos (${pesos(total)}):*`, ...c.faltantesNuevos.slice(0, 15).map(lineaTexto), c.faltantesNuevos.length > 15 ? `…y ${c.faltantesNuevos.length - 15} más.` : '', '');
    vozPartes.push(`Hay faltantes nuevos por ${pesosVoz(total)}`);
  }
  if (c.lineasCambiadas.length) {
    partes.push('🟠 *Cambiaron líneas de un conteo ya hecho:*', ...c.lineasCambiadas.slice(0, 10).map(({ antes, ahora }) => `• ${ahora.nombre} (${fechaCorta(ahora.fecha)}): ${antes.cantidad} → ${ahora.cantidad} · ${pesos(antes.costo)} → ${pesos(ahora.costo)}`), '');
    vozPartes.push('alguien cambió un conteo ya hecho');
  }
  if (c.lineasDesaparecidas.length) {
    partes.push('🟠 *Desapareció un faltante de un conteo ya hecho* (alguien pudo «cuadrar» el conteo):', ...c.lineasDesaparecidas.slice(0, 10).map(l => `• ${l.nombre} — ${l.cantidad.toLocaleString('es-CO')} · ${pesos(l.costo)} _(conteo del ${fechaCorta(l.fecha)})_`), '');
    vozPartes.push('desapareció un faltante de un conteo ya hecho');
  }
  if (c.registrosBorrados.length) {
    partes.push('🟠 *Borraron un registro de saldo (conteo):*', ...c.registrosBorrados.map(r => `• Conteo del ${fechaCorta(r.fecha)} (${r.items} productos)`), '');
    vozPartes.push('borraron un conteo de inventario');
  }
  if (c.registrosCambiados.length) {
    partes.push('🟠 *Modificaron un registro de saldo:*', ...c.registrosCambiados.map(({ antes, ahora }) => `• Conteo del ${fechaCorta(ahora.fecha)}: ${antes.items} → ${ahora.items} productos`), '');
  }
  if (c.anulacionesNuevas.length) {
    const total = c.anulacionesNuevas.reduce((s, a) => s + a.valor, 0);
    partes.push(`🧾 *Anulaciones nuevas (${pesos(total)}):*`, ...c.anulacionesNuevas.slice(0, 12).map(a => `• ${fechaCorta(a.fecha)} ${a.hora.slice(0, 5)} · factura ${a.factura} · ${a.producto} ×${a.cantidad} · ${pesos(a.valor)} — registró ${a.registro}, anuló ${a.anulo}${a.motivo ? ` («${a.motivo}»)` : ''}`), '');
    vozPartes.push(`hubo anulaciones por ${pesosVoz(total)}`);
  }
  if (c.sobrantesNuevos.length) {
    partes.push('🟡 *Sobrantes nuevos (revisar compras o ventas mal registradas):*', ...c.sobrantesNuevos.slice(0, 10).map(lineaTexto), '');
  }
  if (!partes.length) return null;
  const texto = ['🔎 *Revisión de inventario*', '', ...partes, acumulado].join('\n').replace(/\n{3,}/g, '\n\n');
  const voz = (vozPartes.length ? `Atención: ${vozPartes.join('; ')}. ` : 'Hay sobrantes nuevos en el inventario. ')
    + `En ${nombreMes(r.mes)} van ${pesosVoz(r.faltante)} en faltantes.`;
  return { texto, voz: voz.replace(/[*_]/g, '') };
}

// ── Revisión nocturna ──
const CLAVE = 'perdidas_estado';
let _falloAvisado = null;
const db = () => require('./database');
const mesAnterior = hoy => { const [a, m] = hoy.split('-').map(Number); return m === 1 ? `${a - 1}-12-01` : `${a}-${String(m - 1).padStart(2, '0')}-01`; };
const sinDiagnostico = ({ bloqueados, ...e }) => e;

/** Lee VectorPOS, compara con lo guardado y avisa lo nuevo. Dependencias inyectables para las pruebas. */
async function revisar({
  leer = r => require('./perdidas-pos').leerPerdidas(r),
  cargar = async () => { try { return JSON.parse(await db().leerConfig(CLAVE) || 'null'); } catch { return null; } },
  guardar = e => db().guardarConfig(CLAVE, JSON.stringify(e)),
  notificar = async () => {},
  hoy = require('./monitor-pos').fechaHoy(),
} = {}) {
  const avisarFallo = async (motivo) => {
    console.warn('🔎 Pérdidas: no se revisó —', motivo);
    if (_falloAvisado !== hoy) { _falloAvisado = hoy; await notificar('⚠️ No pude revisar los faltantes de VectorPOS hoy. Lo intento de nuevo mañana.'); }
    return { cambios: null, resumen: null, mensaje: null };
  };
  const desde = mesAnterior(hoy);
  let actual;
  try { actual = { ...sinDiagnostico(await leer({ desde, hasta: hoy })), desde }; }
  catch (e) { return avisarFallo(e.message); }
  const previo = await cargar();
  if (!comparable(previo, actual)) return avisarFallo(actual.leidoOk ? 'una tabla vino vacía cuando antes tenía datos' : 'lectura incompleta');
  const cambios = compararEstado(previo, actual);
  const resumen = resumenMes(actual, hoy.slice(0, 7));
  const mensaje = mensajeCambios(cambios, resumen);
  // Primero el aviso: si no sale, no se guarda y mañana se vuelve a avisar
  if (mensaje) await notificar(mensaje.texto, mensaje.voz);
  await guardar(actual);
  return { cambios, resumen, mensaje };
}

/** Preguntas del chat sobre pérdidas (no roba el informe de «faltantes» ni «balance crítico / pérdidas potenciales»). */
function esPreguntaPerdidas(t) {
  const x = String(t || '');
  if (/cr[ií]tic|potencial/i.test(x)) return false;
  return /(^|[^a-záéíóúñ])(p[eé]rdidas?|perdid[ao]s?|perdiendo|robando|robos?|robaron|anulaci[oó]n(es)?|sobrantes?|faltantes?\s+(en\s+|de\s+|del\s+)?(los\s+|las\s+)?(conteos?|inventarios?\s+f[ií]sicos?))(?=[^a-záéíóúñ]|$)/i.test(x);
}

/** Programa la revisión cada noche a las 9:40 p. m. (Bogotá). */
function iniciar({ notificar }) {
  require('node-cron').schedule('40 21 * * *', () => {
    revisar({ notificar }).catch(e => console.error('🔎 Pérdidas: revisión nocturna —', e.message));
  }, { timezone: 'America/Bogota' });
  console.log('🔎 Pérdidas: revisión nocturna programada (9:40 p. m.)');
}

/** Resumen del mes desde lo guardado (para el chat, Telegram y la web). */
async function textoPerdidas({ hoy = require('./monitor-pos').fechaHoy() } = {}) {
  let e = null;
  try { e = JSON.parse(await db().leerConfig(CLAVE) || 'null'); } catch { /* sin estado */ }
  if (!e) return { texto: '🔎 Todavía no he revisado los faltantes de VectorPOS. La primera revisión es esta noche a las 9:40 p. m.', voz: 'Todavía no he revisado los faltantes. Lo hago esta noche.' };
  const r = resumenMes(e, hoy.slice(0, 7));
  const m = mensajeCambios({ primeraVez: true }, r);
  const hace = Math.round((Date.now() - e.at) / 3600000);
  return { texto: m.texto.replace('\n\n_Desde hoy te aviso cada noche si aparece algo nuevo._', '') + `\n\n_Revisado hace ${hace} h · cada noche te aviso lo nuevo._`, voz: m.voz, resumen: r };
}

module.exports = { esPreguntaPerdidas, comparable, revisar, iniciar, textoPerdidas, CLAVE, numeroCO, parsearDetalle, parsearAnulaciones, parsearRegistros, armarEstado, compararEstado, resumenMes, mensajeCambios, nombreMes };
