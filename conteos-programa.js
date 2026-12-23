// ════════════════════════════════════════════════════════════
// Conteos: lo que pasa solo (sorpresa semanal, vencimientos, recordatorio
// del conteo del mes) y lo que el dueño pide por chat.
// ════════════════════════════════════════════════════════════
const C = require('./conteos');

const CLAVE = 'conteo_sorpresa';
const DIA = 86400000, BOGOTA = 5 * 3600000;
const fechaCorta = d => new Date(d).toLocaleDateString('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'numeric' });
const horaCorta = d => new Date(d).toLocaleString('es-CO', { timeZone: 'America/Bogota', weekday: 'long', hour: 'numeric', minute: '2-digit' });

/** Lunes 00:00 (Bogotá) de la semana de `ahora`. */
function lunesDe(ahora) {
  const b = new Date(new Date(ahora).getTime() - BOGOTA);
  const atras = (b.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate() - atras) + BOGOTA);
}

/** Elige el momento de la sorpresa: esta semana si aún queda tiempo, si no la próxima. */
function elegirMomento(ahora, azar) {
  const lunes = lunesDe(ahora);
  for (let i = 0; i < 25; i++) {
    const p = C.proximaSorpresa(lunes, azar);
    if (p > ahora) return p;
  }
  return C.proximaSorpresa(new Date(lunes.getTime() + 7 * DIA), azar);
}

async function nuevaSemana({ cfg, ahora = new Date(), azar = Math.random }) {
  const en = elegirMomento(ahora, azar);
  await cfg.guardar({ en: en.toISOString(), hecha: false });
  console.log(`🎲 Conteo sorpresa programado: ${horaCorta(en)}`);
}

/** Cada 10 minutos: vence lo que pasó de plazo y crea la sorpresa si ya es la hora. */
async function tic({ db, cfg, leerInventario, notificar, ahora = new Date(), azar = Math.random }) {
  for (const v of await db.vencer()) {
    await notificar(`⏰ Nadie terminó el ${v.tipo === 'sorpresa' ? 'conteo sorpresa' : 'conteo del mes'} del ${fechaCorta(v.creado)}. Venció sin hacerse.`);
  }
  const plan = await cfg.leer();
  if (!plan?.en) return nuevaSemana({ cfg, ahora, azar });
  if (plan.hecha) return;
  if (!C.debeCrearSorpresa({ ahora, proxima: new Date(plan.en), abierto: !!(await db.conteoAbierto()) })) return;

  const items = C.elegirSorpresa(await leerInventario({ fresco: true }) || [], await db.historialSorpresas(4), azar);
  if (items.length < 3) { console.warn('🎲 Sorpresa: no pude leer el inventario; lo intento en 10 min'); return; }
  const vence = new Date(new Date(ahora).getTime() + DIA);
  const id = await db.crearConteo({ tipo: 'sorpresa', vence: vence.toISOString(), abiertoPor: 'Chu', items });
  await cfg.guardar({ ...plan, hecha: true, id });
  await notificar([`🎲 *Conteo sorpresa*: le pedí a los trabajadores contar ${items.length} productos ahora.`,
    `Lo ven en la web (pestaña Conteo). Vence el ${horaCorta(vence)}.`, '',
    ...items.map(p => `• ${p.nombre}`)].join('\n'));
}

/** Abre el conteo del mes (lo pide el dueño por chat o con el botón de Telegram). */
async function abrirMensual({ db, leerInventario, quien = 'Dueño' }) {
  if (await db.conteoAbierto()) return { texto: '🧮 Ya hay un conteo abierto. Que lo terminen (o cancélalo en la web) antes de abrir otro.' };
  const items = C.paraContar(await leerInventario({ fresco: true }) || []);
  if (!items.length) return { texto: '❌ No pude leer el inventario de VectorPOS. Intenta en un minuto.' };
  const vence = new Date(Date.now() + 3 * DIA);
  const id = await db.crearConteo({ tipo: 'mensual', vence: vence.toISOString(), abiertoPor: quien, items });
  return { id, texto: `🧮 Abrí el conteo del mes: ${items.length} productos (sin el alcohol ni insumos). Los trabajadores lo hacen en la web, pestaña *Conteo*, sin ver lo que dice VectorPOS. Vence el ${horaCorta(vence)}.` };
}

async function estadoConteo({ db }) {
  const c = await db.conteoAbierto();
  if (!c) {
    const [u] = (await db.listar?.({ limite: 1 })) || [];
    return { texto: `🧮 No hay conteo abierto.${u ? ` El último fue el ${fechaCorta(u.creado)} (${u.estado}).` : ''}` };
  }
  const l = await db.lineasParaContar(c.id);
  const hechos = l.filter(x => x.contado != null);
  const quienes = [...new Set(hechos.map(x => x.contado_por).filter(Boolean))];
  return { texto: `🧮 ${c.tipo === 'sorpresa' ? 'Conteo sorpresa' : 'Conteo del mes'}: van ${hechos.length} de ${l.length} productos.${quienes.length ? ` Contando: ${quienes.join(', ')}.` : ' Nadie ha empezado.'}${c.vence ? ` Vence el ${horaCorta(c.vence)}.` : ''}` };
}

/** Programa todo lo automático. */
function programar({ notificar, preguntar, db = require('./conteos-db'), leerInventario }) {
  const base = require('./database');
  const cfg = { leer: async () => JSON.parse(await base.leerConfig(CLAVE) || 'null'), guardar: v => base.guardarConfig(CLAVE, JSON.stringify(v)) };
  const cron = require('node-cron'), tz = { timezone: 'America/Bogota' };
  const seguro = (n, f) => () => f().catch(e => console.error(`🧮 Conteos (${n}):`, e.message));
  cron.schedule('*/10 * * * *', seguro('revisión', () => tic({ db, cfg, leerInventario, notificar })), tz);
  cron.schedule('5 0 * * 1', seguro('semana', () => nuevaSemana({ cfg })), tz);
  cron.schedule('0 9 1 * *', seguro('mensual', () => preguntar('🧮 Empezó el mes. ¿Abro el conteo de inventario del mes? Los trabajadores lo hacen en la web, sin ver lo que dice VectorPOS.', [[{ text: '🧮 Abrir conteo del mes', callback_data: 'c:abrir' }]])), tz);
  console.log('🧮 Conteos: sorpresa semanal y recordatorio del mes programados');
}

module.exports = { tic, nuevaSemana, abrirMensual, estadoConteo, programar, lunesDe, CLAVE };
