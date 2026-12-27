/**
 * bot.js — Chu, asistente personal de ventas
 *
 * Modo: WEBHOOK cuando WEBHOOK_URL está definido (Render/Railway)
 *       POLLING en local / desarrollo
 *
 * Webhook elimina el 409 Conflict porque no hay polling competitivo.
 */

require('dotenv').config();

const TelegramBot = require('node-telegram-bot-api');
const express     = require('express');
const crypto      = require('crypto');
const agente      = require('./agente');
const autoprueba  = require('./autoprueba');
const reportes    = require('./reportes');
const historico   = require('./historico');
const voz         = require('./voz');
const db          = require('./database');
const monitor     = require('./monitor-pos');
const fs          = require('fs');

// ──────────────────────────────────────────────
// RATE LIMITING (en memoria, por chatId)
// ──────────────────────────────────────────────

const _rateLimitMap = new Map(); // chatId → { count, resetAt }
const RATE_LIMIT_MAX = 8;        // máx mensajes por ventana
const RATE_LIMIT_WINDOW = 30000; // ventana de 30 segundos

function _checkRateLimit(chatId) {
  const now = Date.now();
  const entry = _rateLimitMap.get(chatId);
  if (!entry || now > entry.resetAt) {
    _rateLimitMap.set(chatId, { count: 1, resetAt: now + RATE_LIMIT_WINDOW });
    return true; // permitido
  }
  entry.count += 1;
  if (entry.count > RATE_LIMIT_MAX) return false; // bloqueado
  return true;
}

// Limpiar entradas viejas cada 5 minutos para evitar memory leak
setInterval(() => {
  const now = Date.now();
  for (const [id, entry] of _rateLimitMap.entries()) {
    if (now > entry.resetAt) _rateLimitMap.delete(id);
  }
}, 300000);

// ──────────────────────────────────────────────
// VALIDACIONES
// ──────────────────────────────────────────────

const errores = [];
// IA: basta con Groq (gratis) o con Claude (de pago)
if (!process.env.GROQ_API_KEY && !process.env.ANTHROPIC_API_KEY) errores.push('GROQ_API_KEY (gratis) o ANTHROPIC_API_KEY');
// Base de datos: tu PostgreSQL (DATABASE_URL) o, si no hay, Supabase
if (!process.env.DATABASE_URL && !process.env.SUPABASE_URL) errores.push('DATABASE_URL (o SUPABASE_URL)');
if (!process.env.DATABASE_URL && process.env.SUPABASE_URL && !process.env.SUPABASE_KEY) errores.push('SUPABASE_KEY');
if (!process.env.VECTORPOS_USER)     errores.push('VECTORPOS_USER');
if (!process.env.VECTORPOS_PASS)     errores.push('VECTORPOS_PASS');
if (!process.env.TELEGRAM_TOKEN)     errores.push('TELEGRAM_TOKEN');
if (!process.env.TELEGRAM_ADMIN_ID)  errores.push('TELEGRAM_ADMIN_ID');

if (errores.length > 0) {
  console.error('❌ Faltan variables en .env:');
  errores.forEach(e => console.error(`   - ${e}`));
  process.exit(1);
}

const ADMIN_ID   = process.env.TELEGRAM_ADMIN_ID;

// Aviso al dueño por Telegram (si el Markdown falla, se manda sin formato)
// Telegram corta en 4.096 caracteres: los avisos largos (p. ej. la auditoría) salen en partes
async function avisarAdmin(t) {
  let ultimo;
  for (const parte of require('./partir-mensaje').partirMensaje(String(t))) {
    ultimo = await bot.sendMessage(ADMIN_ID, parte, { parse_mode: 'Markdown' })
      .catch(() => bot.sendMessage(ADMIN_ID, parte.replace(/[*_]/g, '')));
  }
  return ultimo;
}
const TOKEN      = process.env.TELEGRAM_TOKEN;
const PORT       = parseInt(process.env.PORT) || 3000;

// Render/Railway ponen el dominio público en estas variables
const RAILWAY_DOMAIN = process.env.WEBHOOK_URL || process.env.RAILWAY_PUBLIC_DOMAIN || '';
const USE_WEBHOOK    = !!RAILWAY_DOMAIN;

// Secret token para verificar que los updates vienen de Telegram
// Usar variable de entorno o generar uno fijo a partir del token (determinístico)
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET ||
  crypto.createHmac('sha256', 'chu-webhook-salt').update(TOKEN).digest('hex').slice(0, 32);

// Token sanitizado para logs (nunca mostrar el token real)
const TOKEN_SAFE = TOKEN ? TOKEN.slice(0, 6) + '***' + TOKEN.slice(-4) : '???';

// ──────────────────────────────────────────────
// CLIENTE TELEGRAM
// ──────────────────────────────────────────────

let bot;

if (USE_WEBHOOK) {
  // Modo webhook — Render: sin polling, sin 409
  bot = new TelegramBot(TOKEN, { webHook: false });
  console.log(`🔗 Modo: WEBHOOK → https://${RAILWAY_DOMAIN} (token: ${TOKEN_SAFE})`);
} else {
  // Modo polling — local / desarrollo
  bot = new TelegramBot(TOKEN, {
    polling: {
      interval: 300,
      autoStart: true,
      params: { timeout: 10, allowed_updates: ['message', 'callback_query'] },
    },
  });
  console.log('🔄 Modo: POLLING (local)');
}

// ──────────────────────────────────────────────
// MANEJO DE MENSAJES (igual en ambos modos)
// ──────────────────────────────────────────────

const _mensajesVistos = new Set();

bot.on('message', async (msg) => {
  const chatId  = msg.chat.id.toString();
  const esAdmin = chatId === ADMIN_ID;

  // ── Rate limiting (antes de cualquier otra validación) ──
  if (!_checkRateLimit(chatId)) {
    // Silencioso para no revelar info al atacante
    return;
  }

  // Telegram puede reenviar el mismo update (reintentos/redeploy): procesarlo una sola vez
  const claveMsg = `${chatId}:${msg.message_id}`;
  if (_mensajesVistos.has(claveMsg)) return;
  _mensajesVistos.add(claveMsg);
  if (_mensajesVistos.size > 500) _mensajesVistos.delete(_mensajesVistos.values().next().value);

  // ── Validar longitud del mensaje ──
  const textoRaw = msg.text?.trim() || '';
  if (textoRaw.length > 4000) return; // ignorar mensajes excesivamente largos

  // Verificar acceso
  if (!esAdmin) {
    const autorizado = await db.esUsuarioAutorizado(chatId);
    if (!autorizado) {
      if (msg.text === '/start' || msg.text === '/id') {
        await bot.sendMessage(chatId,
          `👋 Hola! Soy *Chu*, el asistente de la perfumería.\n\nPara acceder, comparte este ID con el administrador:\n\`${chatId}\``,
          { parse_mode: 'Markdown' }
        );
      } else {
        await bot.sendMessage(chatId,
          `⛔ No tienes acceso a Chu.\nComparte tu ID con el administrador: \`${chatId}\``,
          { parse_mode: 'Markdown' }
        );
      }
      return;
    }
  }

  let texto = textoRaw;

  // ── Fotos de facturas, recibos o transferencias: Chu las lee y siguen el camino de un texto ──
  // (compra, gasto o tu inversión; siempre con resumen y confirmación antes de guardar)
  if (!texto && (msg.photo?.length || /^image\//.test(msg.document?.mime_type || ''))) {
    if (!esAdmin) { await bot.sendMessage(chatId, '📷 Solo el administrador puede registrar facturas por foto.').catch(() => {}); return; }
    await bot.sendChatAction(chatId, 'typing').catch(() => {});
    const r = await require('./fotos').textoDeFoto(bot, msg, require('./monitor-pos').fechaHoy());
    if (!r || r.error) { await bot.sendMessage(chatId, r?.error || '📷 No pude leer la foto.').catch(() => {}); return; }
    texto = r.texto.slice(0, 4000);
    await bot.sendMessage(chatId, `📷 Leí la foto: «${texto}»`).catch(() => {});
  }

  // ── Notas de voz: se transcriben y siguen el mismo camino que un texto ──
  if (!texto && (msg.voice || msg.audio || msg.video_note)) {
    await bot.sendChatAction(chatId, 'typing').catch(() => {});
    const r = await voz.textoDeMensaje(bot, msg);
    if (r?.error) { await bot.sendMessage(chatId, r.error, { parse_mode: 'Markdown' }).catch(() => {}); return; }
    // Whisper pone mayúsculas y puntos ("Ventas de hoy."): se quitan para que los atajos funcionen
    texto = r.texto.replace(/^[¿¡\s]+|[.!?¿¡\s]+$/g, '').slice(0, 4000);
    await bot.sendMessage(chatId, `🎤 Entendí: «${texto}»`).catch(() => {});
  }
  if (!texto) return;

  // Mapear comandos "/" → palabras clave
  const SLASH_MAP = {
    '/menu': 'menú',     '/start': 'menú',
    '/hoy': 'hoy',       '/mes': 'mes',
    '/mesanterior': 'mes anterior',  '/semana': 'semana',
    '/general': 'reporte general',   '/cajeros': 'cajeros',
    '/horapico': 'hora pico',        '/caja': 'caja',
    '/productos': 'productos más vendidos',
    '/inventario': 'inventario',     '/esencias': 'esencias',
    '/envases': 'envases',           '/originales': 'originales',
    '/replicas': 'réplicas',         '/restock': 'restock',
    '/faltantes': 'faltantes',       '/balance': 'balance',
    '/gastos': 'gastos',             '/redes': 'redes',
    '/analisis': 'analisis',
    '/diagnostico': 'diagnostico',   '/reconectar': 'reconectar',
    '/reiniciar': 'reconectar',      '/autorizar': 'autorizar',
    '/desautorizar': 'desautorizar',
    '/graficas': 'graficas',         '/tablero': 'tablero',
    '/historico': 'historico',       '/memoria': 'qué sabes',
    '/revisar': '__autoprueba__',
    ...Object.fromEntries(require('./diccionario').COMANDOS.map(c => ['/' + c.command, c.frase])),
  };
  const cmdBase = texto.split('@')[0].toLowerCase();
  if (SLASH_MAP[cmdBase]) texto = SLASH_MAP[cmdBase];

  const nombre = msg.from?.first_name || chatId;
  console.log(`📩 [${new Date().toLocaleTimeString('es-CO')}] ${nombre}: ${texto.substring(0, 80)}`);

  // ── Comandos de sistema (admin only, sin pasar por agente) ──
  if (esAdmin && texto === 'historico') {
    await bot.sendChatAction(chatId, 'typing');
    await enviarMensaje(chatId, await historico.resumenEstado());
    return;
  }

  if (esAdmin && texto === '__autoprueba__') {
    lanzarAutoprueba(chatId);
    return;
  }

  if (esAdmin && texto === 'diagnostico') {
    await bot.sendChatAction(chatId, 'typing');
    const diag = await monitor.generarMensajeDiagnostico();
    await enviarMensaje(chatId, diag);
    return;
  }

  if (esAdmin && texto === 'reconectar') {
    await enviarMensaje(chatId, '🔧 Iniciando reparación...');
    const { ok, pasos } = await monitor.autoReparar('manual', { forzar: true });
    const resumen =
      `🔧 *Reparación completada*\n\n` +
      pasos.map(p => `• ${p}`).join('\n') + '\n\n' +
      (ok
        ? `✅ VectorPOS accesible. Ya puedes usar /mes o /hoy.`
        : `⚠️ VectorPOS sin respuesta. Puede haber un corte externo.\nIntenta en unos minutos.`);
    await enviarMensaje(chatId, resumen);
    return;
  }

  // /autorizar <id> — agregar usuario autorizado
  if (esAdmin && (texto.startsWith('autorizar ') || texto.startsWith('/autorizar '))) {
    const nuevoId = texto.replace(/^\/?autorizar\s+/, '').trim();
    if (!nuevoId || !/^\d+$/.test(nuevoId)) {
      await enviarMensaje(chatId, '⚠️ Uso: `/autorizar 1234567890`');
      return;
    }
    try {
      await db.agregarUsuario({ chatId: nuevoId, nombre: `usuario_${nuevoId}` });
      await enviarMensaje(chatId, `✅ Usuario \`${nuevoId}\` autorizado.\nYa puede escribirle al bot.`);
    } catch(e) {
      await enviarMensaje(chatId, `❌ Error al autorizar: ${e.message}`);
    }
    return;
  }

  // /desautorizar <id> — quitar usuario
  if (esAdmin && (texto.startsWith('desautorizar ') || texto.startsWith('/desautorizar '))) {
    const delId = texto.replace(/^\/?desautorizar\s+/, '').trim();
    if (!delId || !/^\d+$/.test(delId)) {
      await enviarMensaje(chatId, '⚠️ Uso: `/desautorizar 1234567890`');
      return;
    }
    try {
      await db.quitarUsuario(delId);
      await enviarMensaje(chatId, `✅ Usuario \`${delId}\` eliminado.`);
    } catch(e) {
      await enviarMensaje(chatId, `❌ Error: ${e.message}`);
    }
    return;
  }

  await responder(chatId, texto, esAdmin);
});

// Responde un texto (escrito, dictado o tocado en un botón del menú) con el agente
async function responder(chatId, texto, esAdmin) {
  // Comandos que consultan VectorPOS (pueden tardar en cold-start de Railway)
  const COMANDOS_POS = [
    'hoy', 'mes', 'mes anterior', 'semana', 'reporte general',
    'cajeros', 'hora pico', 'caja', 'productos más vendidos', 'analisis',
    // Inventario: también lanza Puppeteer
    'inventario', 'esencias', 'envases', 'originales', 'réplicas',
    'restock', 'faltantes', 'balance',
    'graficas', 'gráficas', 'grafica', 'gráfica', 'estadisticas', 'estadísticas', 'tablero', 'dashboard',
  ];
  const esComandoPOS = COMANDOS_POS.some(c => texto.toLowerCase() === c ||
    texto.toLowerCase().startsWith(c + ' ') || texto.toLowerCase().startsWith(c + ':'));

  // Para comandos POS: aviso inmediato + 3 min de timeout
  // Para el resto: solo typing + 95s de timeout
  if (esComandoPOS) {
    await bot.sendMessage(chatId, '⏳ Consultando VectorPOS...');
  } else {
    await bot.sendChatAction(chatId, 'typing');
  }

  // Renovar "escribiendo..." cada 4s (Telegram lo muestra 5s)
  const typingInterval = setInterval(() => {
    bot.sendChatAction(chatId, 'typing').catch(() => {});
  }, 4000);

  // Si pasa el tiempo límite NO se relanza la consulta: la misma tarea sigue
  // corriendo y su resultado se envía cuando llegue (relanzar amontona navegadores).
  const TIMEOUT_MS   = esComandoPOS ? 120000 : 60000;
  const MAX_ESPERA_MS = 8 * 60 * 1000;
  const tarea = agente.procesarMensaje(texto, esAdmin);
  let timer;
  const limite = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('__TIMEOUT_GLOBAL__')), TIMEOUT_MS); });

  try {
    const respuesta = await Promise.race([tarea, limite]);
    await enviarRespuesta(chatId, texto, respuesta);
  } catch (error) {
    if (error.message === '__TIMEOUT_GLOBAL__') {
      console.error(`⏱️  ${TIMEOUT_MS / 1000}s sin respuesta para:`, texto.substring(0, 50));
      await bot.sendMessage(chatId, esComandoPOS
        ? '⏳ VectorPOS está lento hoy. Sigo esperando y te mando el resultado apenas llegue.'
        : '⏳ Me estoy demorando más de lo normal. Te respondo apenas tenga el resultado.'
      ).catch(() => {});
      let timerTarde;
      Promise.race([tarea, new Promise((_, rej) => { timerTarde = setTimeout(() => rej(new Error('__TIMEOUT_FINAL__')), MAX_ESPERA_MS - TIMEOUT_MS); })])
        .then(r => enviarRespuesta(chatId, texto, r))
        .catch(e => {
          console.error('❌ Respuesta tardía falló:', e.message);
          return bot.sendMessage(chatId, esComandoPOS
            ? '❌ VectorPOS no respondió. Intenta de nuevo en unos minutos o usa /reconectar.'
            : '😅 No pude terminar esa consulta. Intenta de nuevo.');
        })
        .catch(() => {})
        .finally(() => clearTimeout(timerTarde));
    } else {
      console.error('❌ Error mensaje:', error.message);
      await bot.sendMessage(chatId, esComandoPOS
        ? '❌ No pude consultar VectorPOS. Intenta de nuevo en un minuto.'
        : '😅 Tuve un problema. Intenta de nuevo en un momento.'
      ).catch(() => {});
    }
  } finally {
    clearInterval(typingInterval);
    clearTimeout(timer);
  }
}

// El menú de siempre (saludo, «menú», /start, «ayuda») se cambia por el de botones
const esMenuEscrito = (r) => typeof r === 'string' && r.includes('✨ *SALMA PERFUM*') && r.includes('📈 *VENTAS*');

async function enviarRespuesta(chatId, texto, respuesta) {
  if (respuesta && typeof respuesta === 'object' && respuesta.tipo === 'archivo') {
    await bot.sendDocument(chatId, respuesta.path, {}, {
      filename: respuesta.nombre,
      contentType: respuesta.contentType || 'text/csv',
    });
    await enviarMensaje(chatId, respuesta.caption || '📎 Archivo enviado.');
    try { fs.unlinkSync(respuesta.path); } catch(e) {}
  } else if (respuesta && typeof respuesta === 'object' && respuesta.tipo === 'fotos') {
    for (const f of respuesta.fotos) {
      await bot.sendPhoto(chatId, f.buffer, { caption: f.caption, parse_mode: 'Markdown' },
        { filename: 'grafica.png', contentType: 'image/png' })
        .catch(() => bot.sendPhoto(chatId, f.buffer, { caption: (f.caption || '').replace(/[*_`]/g, '') },
          { filename: 'grafica.png', contentType: 'image/png' }));
    }
    if (respuesta.texto) await enviarMensaje(chatId, respuesta.texto);
  } else if (respuesta && typeof respuesta === 'object' && respuesta.tipo === 'paquete') {
    // Informe + gráficas + archivo (p. ej. el cuadre de inventario)
    await enviarMensaje(chatId, respuesta.texto);
    for (const f of respuesta.fotos || []) {
      await bot.sendPhoto(chatId, f.buffer, f.caption ? { caption: f.caption } : {}, { filename: 'grafica.png', contentType: 'image/png' }).catch(e => console.error('Foto:', e.message));
    }
    if (respuesta.documento) {
      const d = respuesta.documento;
      await bot.sendDocument(chatId, d.buffer, { caption: d.caption }, { filename: d.nombre, contentType: d.contentType }).catch(e => console.error('Documento:', e.message));
    }
} else if (respuesta && typeof respuesta === 'object' && respuesta.tipo === 'mensajes') {
    for (const parte of respuesta.partes) {
      await enviarMensaje(chatId, parte);
    }
  } else if (respuesta && typeof respuesta === 'object' && respuesta.tipo === 'confirmar') {
    // Resumen de lo que se va a registrar en VectorPOS, con botones (nada se guarda sin tocar «Registrar»)
    const reply_markup = { inline_keyboard: respuesta.acciones.map(a => [{ text: a.etiqueta, callback_data: `g:${a.id}:${a.decision}` }]) };
    await bot.sendMessage(chatId, respuesta.texto, { parse_mode: 'Markdown', reply_markup })
      .catch(() => bot.sendMessage(chatId, respuesta.texto.replace(/[*_`]/g, ''), { reply_markup }));
  } else if (respuesta && typeof respuesta === 'object' && respuesta.tipo === 'menu_redes') {
    await bot.sendMessage(chatId, respuesta.texto, {
      parse_mode: 'Markdown',
      reply_markup: respuesta.reply_markup,
    }).catch(() => bot.sendMessage(chatId, respuesta.texto));
  } else if (esMenuEscrito(respuesta)) {
    // Menú: siempre incluir barra del mes arriba
    const META = parseInt(process.env.META_MENSUAL) || 10000000;
    let barraMenu = '';
    try {
      const mesActual = monitor.fechaHoy().slice(0, 7);
      const raw = await db.leerConfig('mes_acumulado');
      const cached = raw ? JSON.parse(raw) : null;
      const t = (cached && cached.mes === mesActual) ? cached.total : 0;
      if (t > 0) {
        const pct = Math.min(100, Math.round((t / META) * 100));
        const ll  = Math.round(pct / 10);
        const bar = '🟢'.repeat(ll) + '⚪'.repeat(10 - ll);
        const emj = pct >= 80 ? '🟢' : pct >= 50 ? '🟡' : pct >= 25 ? '🟠' : '🔴';
        const dm  = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate();
        const dt  = new Date().getDate();
        barraMenu = `${emj} *Meta del mes:*\n${bar} ${pct}%\n💰 $${t.toLocaleString('es-CO')} / $${META.toLocaleString('es-CO')}\n⏳ Día ${dt} de ${dm}\n\n`;
      }
    } catch(_) {}
    const esAdminMenu = String(chatId) === String(ADMIN_ID);
    const m = require('./menu-botones').menuPrincipal({ esAdmin: esAdminMenu, encabezado: barraMenu });
    await bot.sendMessage(chatId, m.texto, { parse_mode: 'Markdown', reply_markup: m.reply_markup })
      .catch(() => enviarMensaje(chatId, barraMenu + respuesta));
  } else {
    await enviarMensaje(chatId, respuesta);
  }
}

bot.on('callback_query', async (callbackQuery) => {
  const datos = callbackQuery.data || '';
  if (datos.startsWith('g:')) {
    const [, id, decision] = datos.split(':');
    const chatId = callbackQuery.message?.chat?.id;
    const esAdmin = String(chatId) === String(ADMIN_ID);
    await bot.answerCallbackQuery(callbackQuery.id, { text: decision === 'si' ? 'Registrando en VectorPOS…' : '' }).catch(() => {});
    await bot.editMessageReplyMarkup({ inline_keyboard: [] }, { chat_id: chatId, message_id: callbackQuery.message.message_id }).catch(() => {});
    try {
      // Al registrar, el mensaje «⏳ Registrando…» se va editando con cada paso que Chu hace en VectorPOS
      let progreso = null, pintar = null;
      if (decision === 'si' && esAdmin) {
        const asistente = require('./asistente');
        const aviso = await bot.sendMessage(chatId, '⏳ Registrando en VectorPOS…').catch(() => null);
        const pend = require('./registros')._pendientes.get(id);
        progreso = asistente.crearTrabajo(pend?.tipo === 'venta' ? '🛒 Registrando la venta en la caja de VectorPOS' : pend?.tipo === 'compra' ? '📦 Registrando la compra en VectorPOS' : pend ? '🧾 Registrando el gasto en VectorPOS' : 'Registrando en VectorPOS');
        if (aviso) {
          let ultimoTexto = '';
          pintar = asistente.cadaTanto(async () => {
            const texto = asistente.pasosComoTexto(progreso);
            if (texto === ultimoTexto) return;
            ultimoTexto = texto;
            await bot.editMessageText(texto, { chat_id: chatId, message_id: aviso.message_id, parse_mode: 'Markdown' })
              .catch(() => bot.editMessageText(texto.replace(/[*_`]/g, ''), { chat_id: chatId, message_id: aviso.message_id }).catch(() => {}));
          });
          progreso.alCambiar(() => pintar());
        }
      }
      const r = await require('./registros').decidir(id, decision, { esAdmin, progreso });
      if (progreso) { progreso.terminar(r); await pintar?.(true); }
      await enviarRespuesta(chatId, '', r);
    } catch (e) {
      console.error('❌ Error registrando:', e.message);
      await bot.sendMessage(chatId, '❌ No pude terminar el registro. Revisa VectorPOS → Gastos antes de repetirlo.').catch(() => {});
    }
    return;
  }
  if (/^(ms:|mo:|mm$|mt$)/.test(datos)) {
    const MB = require('./menu-botones');
    const chatId = callbackQuery.message?.chat?.id;
    const esAdmin = String(chatId) === String(ADMIN_ID);
    if (!esAdmin && !(await db.esUsuarioAutorizado(String(chatId)).catch(() => false))) { await bot.answerCallbackQuery(callbackQuery.id).catch(() => {}); return; }
    const msgId = callbackQuery.message?.message_id;
    const pintar = (v) => v && bot.editMessageText(v.texto, { chat_id: chatId, message_id: msgId, parse_mode: 'Markdown', reply_markup: v.reply_markup }).catch(() => {});
    if (datos === 'mm') { await bot.answerCallbackQuery(callbackQuery.id).catch(() => {}); await pintar(MB.menuPrincipal({ esAdmin })); return; }
    if (datos === 'mt') { await bot.answerCallbackQuery(callbackQuery.id).catch(() => {}); await enviarMensaje(chatId, agente.mensajeBienvenida().replace(/^👋[^\n]*\n\n/, '')); return; }
    if (datos.startsWith('ms:')) { await bot.answerCallbackQuery(callbackQuery.id).catch(() => {}); await pintar(MB.menuSeccion(datos.slice(3), { esAdmin })); return; }
    const n = MB.opcionDeBoton(datos);
    if (!n || !MB.opcionPermitida(n, { esAdmin })) { await bot.answerCallbackQuery(callbackQuery.id, { text: '⛔ Eso solo lo ve el administrador.' }).catch(() => {}); return; }
    await bot.answerCallbackQuery(callbackQuery.id, { text: `${MB.nombreOpcion(n)}…` }).catch(() => {});
    await responder(String(chatId), n, esAdmin);
    return;
  }
  if (datos === 'c:abrir') {
    const chatId = callbackQuery.message?.chat?.id;
    await bot.answerCallbackQuery(callbackQuery.id, { text: 'Abriendo el conteo…' }).catch(() => {});
    await bot.editMessageReplyMarkup({ inline_keyboard: [] }, { chat_id: chatId, message_id: callbackQuery.message.message_id }).catch(() => {});
    if (String(chatId) !== String(ADMIN_ID)) return;
    try {
      const r = await require('./conteos-programa').abrirMensual({ db: require('./conteos-db'), leerInventario: o => require('./monitor-pos').consultarTodoInventario(o) });
      await avisarAdmin(r.texto);
    } catch (e) {
      console.error('🧮 Abrir conteo:', e.message);
      await bot.sendMessage(chatId, '❌ No pude abrir el conteo. Intenta de nuevo en un minuto.').catch(() => {});
    }
    return;
  }
  try {
    const manejado = await reportes.manejarCallbackContenido(bot, callbackQuery);
    if (!manejado) await bot.answerCallbackQuery(callbackQuery.id);
  } catch(e) {
    console.error('❌ Error callback_query:', e.message);
    await bot.answerCallbackQuery(callbackQuery.id).catch(() => {});
  }
});

bot.on('polling_error', (err) => {
  // Suprimir logs de 409 en modo polling local (son transitorios)
  if (err.code === 'ETELEGRAM' && err.message.includes('409')) return;
  console.error('❌ Polling error:', err.message);
});

// ──────────────────────────────────────────────
// ENVIAR MENSAJE (con fallback si falla Markdown)
// ──────────────────────────────────────────────

async function enviarMensaje(chatId, texto) {
  if (!texto) return;
  for (const parte of require('./partir-mensaje').partirMensaje(texto)) {
    try {
      await bot.sendMessage(chatId, parte, { parse_mode: 'Markdown' });
    } catch(e) {
      try {
        await bot.sendMessage(chatId, parte);
      } catch(e2) {
        console.error('Error enviando mensaje:', e2.message);
      }
    }
  }
}

// ──────────────────────────────────────────────
// INICIO
// ──────────────────────────────────────────────

async function iniciar() {
  console.log('\n🤖 Iniciando Chu...');
  console.log('───────────────────────────────────');
  console.log(`📱 Telegram: ${USE_WEBHOOK ? 'WEBHOOK' : 'POLLING'}`);
  console.log(`🧠 IA: ${require('./ia').MODELO} + Groq (respaldo y voz: ${process.env.GROQ_API_KEY ? 'sí' : 'falta GROQ_API_KEY'})`);
  require('./ia').modelosDisponibles().catch(e => console.error('⚠️ Groq: no pude listar modelos:', e?.status || '', e?.message));
  console.log(`🗄️  DB: ${db.PROVEEDOR}`);
  db.migrarDesdeSupabase().then(r => {
    if (!r) return;
    if (r.copiado) console.log(`🗄️  Copié de Supabase a tu PostgreSQL: ${r.config} config, ${r.ventas_pos} días POS, ${r.ventas} ventas, ${r.productos} productos`);
    else console.log(`🗄️  PostgreSQL propio OK (base ${r.db}: ${r.config} claves de config, ${r.ventas} ventas)`);
  }).catch(e => console.error('❌ PostgreSQL propio: no pude conectar —', e.message));
  console.log('💻 POS: VectorPOS');
  console.log(`👤 Admin ID: ${ADMIN_ID}`);
  console.log('───────────────────────────────────\n');

  if (USE_WEBHOOK) {
    // ── Servidor Express para recibir updates de Telegram ──
    const app = express();
    app.use(express.json());

    const WEBHOOK_PATH = `/webhook/${TOKEN}`;
    const WEBHOOK_URL  = `https://${RAILWAY_DOMAIN}${WEBHOOK_PATH}`;

    // Endpoint que Telegram llama con cada update
    app.post(WEBHOOK_PATH, (req, res) => {
      // Verificar secret_token enviado por Telegram en el header
      const incomingSecret = req.headers['x-telegram-bot-api-secret-token'];
      if (incomingSecret !== WEBHOOK_SECRET) {
        console.warn(`⚠️  Webhook: secret inválido desde ${req.ip}`);
        return res.sendStatus(401);
      }
      bot.processUpdate(req.body);
      res.sendStatus(200);
    });

    // Informes para la página web de clientes (solo administrador)
    require('./panel-api').montar(app, { agente, estadisticas: require('./estadisticas'), graficas: require('./graficas'), notificar: avisarAdmin });

    // Health check para Railway
    app.get('/', (req, res) => res.json({ status: 'ok', bot: 'Chu', mode: 'webhook' }));

    // API de estado para VANEGAS — datos reales del bot
    app.get('/api/status', async (req, res) => {
      try {
        const hoy = new Date().toISOString().slice(0, 10);
        const [ventasHoy, datosPOS] = await Promise.allSettled([
          db.obtenerVentas({ desde: hoy }),
          db.obtenerDatosPOS({ desde: hoy, hasta: hoy }),
        ]);

        const ventas = ventasHoy.status === 'fulfilled' ? ventasHoy.value : [];
        const pos    = datosPOS.status === 'fulfilled' ? datosPOS.value : [];

        const totalHoy   = ventas.reduce((s, v) => s + (v.total || 0), 0);
        const ticketsHoy = ventas.length;
        const posHoy     = pos[0] || null;

        res.json({
          status: 'ok',
          bot: 'Chu (Perfumeria)',
          uptime: Math.floor(process.uptime()),
          fecha: hoy,
          ventas_bot: { total: totalHoy, tickets: ticketsHoy },
          pos: posHoy ? {
            total_dia: posHoy.total_dia,
            transacciones: posHoy.num_transacciones,
          } : null,
          meta_mensual: process.env.META_MENSUAL || null,
        });
      } catch (e) {
        console.error('❌ /api/status error:', e.message);
        res.json({ status: 'ok', bot: 'Chu (Perfumeria)', uptime: Math.floor(process.uptime()) });
      }
    });

    app.listen(PORT, async () => {
      console.log(`🌐 Servidor webhook escuchando en puerto ${PORT}`);

      // Registrar webhook en Telegram (con secret_token para seguridad)
      try {
        await bot.setWebHook(WEBHOOK_URL, { secret_token: WEBHOOK_SECRET });
        // No loguear la URL completa (contiene el token)
        console.log(`✅ Webhook registrado (token: ${TOKEN_SAFE})`);
      } catch(e) {
        console.error('❌ Error registrando webhook:', e.message);
      }

      // Vigilante: si otra copia del bot (o alguien con el token) borra o cambia el
      // webhook, Telegram deja de mandar mensajes aquí. Cada 5 min lo reviso y lo repongo.
      const vigilarWebhook = async (primera = false) => {
        try {
          const info = await bot.getWebHookInfo();
          const ok = info.url === WEBHOOK_URL;
          const errorTg = info.last_error_message
            ? ` · último error de Telegram: "${info.last_error_message}" (${new Date(info.last_error_date * 1000).toISOString().slice(11, 19)} UTC)` : '';
          if (primera || !ok || errorTg) {
            console.log(`🔎 Webhook: ${ok ? 'OK' : info.url ? 'apunta a OTRA dirección' : 'BORRADO'} · pendientes: ${info.pending_update_count}${errorTg}`);
          }
          const errReciente = info.last_error_date && Date.now() / 1000 - info.last_error_date < 15 * 60;
          require('./salud').marcar('telegram', ok && !errReciente,
            !ok ? 'webhook perdido (lo repongo)' : errReciente ? `Telegram no pudo entregar un mensaje: ${info.last_error_message}` : `webhook OK · ${info.pending_update_count} pendientes`);
          if (!ok) {
            await bot.setWebHook(WEBHOOK_URL, { secret_token: WEBHOOK_SECRET });
            console.log('🔧 Webhook repuesto: los mensajes vuelven a llegar aquí');
          }
        } catch (e) { console.error('⚠️ No pude revisar el webhook:', e.message); }
      };
      setTimeout(() => vigilarWebhook(true), 15000);
      setInterval(vigilarWebhook, 5 * 60 * 1000);

      await postIniciar();
    });
  } else {
    // Modo polling — HTTP server para Railway health check + API status
    const app = require('express')();
    app.use(require('express').json());
    require('./panel-api').montar(app, { agente, estadisticas: require('./estadisticas'), graficas: require('./graficas'), notificar: avisarAdmin });
    app.get('/', (req, res) => res.json({ status: 'ok', bot: 'Chu', mode: 'polling' }));
    app.get('/api/status', async (req, res) => {
      try {
        const hoy = new Date().toISOString().slice(0, 10);
        const [ventasHoy, datosPOS] = await Promise.allSettled([
          db.obtenerVentas({ desde: hoy }),
          db.obtenerDatosPOS({ desde: hoy, hasta: hoy }),
        ]);
        const ventas = ventasHoy.status === 'fulfilled' ? ventasHoy.value : [];
        const pos    = datosPOS.status === 'fulfilled' ? datosPOS.value : [];
        const posHoy = pos[0] || null;
        res.json({
          status: 'ok', bot: 'Chu (Perfumeria)',
          uptime: Math.floor(process.uptime()), fecha: hoy,
          ventas_bot: { total: ventas.reduce((s, v) => s + (v.total || 0), 0), tickets: ventas.length },
          pos: posHoy ? { total_dia: posHoy.total_dia, transacciones: posHoy.num_transacciones } : null,
          meta_mensual: process.env.META_MENSUAL || null,
        });
      } catch (e) {
        console.error('❌ /api/status error:', e.message);
        res.json({ status: 'ok', bot: 'Chu (Perfumeria)', uptime: Math.floor(process.uptime()) });
      }
    });
    app.listen(PORT, () => console.log(`HTTP activo en puerto ${PORT} (modo polling)`));
    await postIniciar();
  }
}

// ── Autoprueba: Chu corre todos sus informes y reporta cuáles fallan ──
let _autopruebaCorriendo = false;
async function lanzarAutoprueba(chatId) {
  if (_autopruebaCorriendo) { await enviarMensaje(chatId, '🧪 Ya estoy revisando los informes, espera el resultado.'); return; }
  _autopruebaCorriendo = true;
  try {
    if (chatId) await enviarMensaje(chatId, `🧪 Voy a revisar *todos* los informes uno por uno (${autoprueba.OPCIONES.length}). Tarda varios minutos; te aviso al terminar.`);
    const { resumen } = await autoprueba.correr(agente.procesarMensaje,
      t => chatId && bot.sendMessage(chatId, t).catch(() => {}));
    if (chatId) await enviarMensaje(chatId, resumen);
  } catch (e) {
    console.error('🧪 Autoprueba falló:', e.message);
    if (chatId) await enviarMensaje(chatId, `🧪 La autoprueba se interrumpió: ${e.message}`);
  } finally { _autopruebaCorriendo = false; }
}

async function postIniciar() {
  require('./estadisticas').iniciarPrecalentado();
  // Recorrido de solo lectura por VectorPOS (una vez por valor de EXPLORAR)
  if (process.env.EXPLORAR) {
    setTimeout(async () => {
      try {
        const hecha = await db.leerConfig('exploracion_hecha');
        if (hecha === process.env.EXPLORAR) return;
        await db.guardarConfig('exploracion_hecha', process.env.EXPLORAR);
        const exp = require('./explorar-pos');
        // Revisión de ventas de un día: solo lee informes (va primero para no caer en /venta/ de abajo)
        const dia = process.env.EXPLORAR.match(/^revisar-ventas-(\d{4}-\d{2}-\d{2})/);
        const lt = process.env.EXPLORAR.match(/^lista-tickets-(\d{4}-\d{2}-\d{2})/);
        if (lt) {
          const r = await require('./diccionario').ejecutar({ id: 'tickets', arg: lt[1] }, { esAdmin: true });
          for (const p of (r?.partes || [String(r)])) console.log('🧾 ' + p.replace(/\n/g, '\n🧾 '));
          return;
        }
        // Valor real del inventario (solo lee VectorPOS y lo escribe en los registros)
        if (/^inventario-real/.test(process.env.EXPLORAR)) {
          const iv = require('./inventario-valor'), v = await require('./cuenta-pos').inventarioReal({ fresco: true });
          console.log('📦 ' + iv.textoInventarioValor(v, { max: 40 }).replace(/\n/g, '\n📦 '));
          const fuentes = v.productos.filter(p => p.saldo > 0).reduce((t, p) => ({ ...t, [p.fuente]: (t[p.fuente] || 0) + 1 }), {});
          console.log('📦 Revisión ' + JSON.stringify({ total: v.total, catalogo: v.totalCatalogo, conSaldo: v.conSaldo, productos: v.productos.length, fuentes, negativos: v.negativos.length, sinCosto: v.sinCosto.length, noCuadra: v.costoNoCuadra.length }));
          for (const p of v.productos.filter(x => x.saldo > 0).sort((a, b) => b.valor - a.valor).slice(0, 60)) console.log(`📦 · ${p.tipo} | ${p.nombre} | ${p.saldo} ${p.unidad} | compra ${p.fuente === 'compra' ? p.costo + ' (' + p.ultimaCompra + ')' : '-'} | catálogo ${p.costoCatalogo} | valor ${p.valor}`);
          return;
        }
        // Plata total (solo lee VectorPOS y la escribe en los registros, no le manda nada a nadie)
        if (/^plata-total/.test(process.env.EXPLORAR)) {
          const pt = require('./plata-total'), p = await require('./cuenta-pos').plataTotal({ fresco: true });
          console.log('💰 ' + pt.textoPlataTotal(p).replace(/\n/g, '\n💰 '));
          // Para revisar la cuenta: compras, inventario esperado contra el de hoy y plata por flujo (solo totales)
          const d = await require('./cuenta-pos').leerDatos(), h = d.v.h, b = d.v.b, num = x => Number(String(x || '').replace(/\./g, '').replace(',', '.')) || 0;
          const porMes = {};
          for (const m of d.v.movimientos) if (/^compra$/i.test(String(m[3] || '').trim())) { const k = String(m[6] || '').slice(0, 7); porMes[k] = Math.round((porMes[k] || 0) + num(m[2]) * num(m[8])); }
          const val = f => Math.round(b.productos.reduce((t, x) => t + f(x) * (x.costoUnidad || 0), 0));
          console.log('💰 Revisión ' + JSON.stringify({ stockInicial: h.valorAnterior, compras: h.valorCompras, costoVendido: h.costoVendido, faltante: h.totalFaltante, sobrante: h.totalSobrante,
            invHoy: val(x => Math.max(0, x.hoy)), invEsperado: val(x => Math.max(0, x.esperado)), invInicio: val(x => x.inicio), comprasValoradas: val(x => x.compras), vendidoValorado: val(x => x.vendido),
            flujo: p.ventas - p.gastos - h.valorCompras, comprasPorMes: porMes, resumen: d.v.resumen?.cifras || null }));
          return;
        }
        const tk = process.env.EXPLORAR.match(/^tickets-(\d{4}-\d{2}-\d{2})/);
        if (tk) { await exp.correrTickets(tk[1]); return; }
        if (dia) {
          const { browser: b, page: pg } = await monitor.crearSesionPOS({ background: true });
          let prods = [], gen = null;
          try {
            prods = await monitor.extraerVentasProducto(pg, dia[1], dia[1]);
            gen = await monitor.extraerVentasGenerales(pg, dia[1], dia[1]).catch(e => ({ error: e.message }));
          } finally { await b.close().catch(() => {}); }
          const mapa = await monitor.obtenerCategoriaProductos().catch(() => ({}));
          console.log(`🧾 Revisión ventas ${dia[1]}:\n` + require('./venta-nueva').resumenDia(prods, mapa, monitor.inferirCategoria));
          console.log(`🧾 Ventas generales ${dia[1]}: ${JSON.stringify(gen).slice(0, 800)}`);
          return;
        }
        if (/revisar-perdidas/i.test(process.env.EXPLORAR)) {
          const r = await require('./perdidas').revisar({ notificar: t => bot.sendMessage(ADMIN_ID, t, { parse_mode: 'Markdown' }).catch(() => bot.sendMessage(ADMIN_ID, t.replace(/[*_]/g, ''))) });
          console.log('🔎 Pérdidas: primera revisión', JSON.stringify({ primeraVez: r.cambios?.primeraVez, resumen: r.resumen, aviso: !!r.mensaje }));
        } else if (/perdidas/i.test(process.env.EXPLORAR)) await require('./perdidas-pos').probar();
        else if (/^saldo-real/i.test(process.env.EXPLORAR)) {
          const r = await exp.correrSaldoReal();
          if (r) avisarAdmin(r.ok ? `✅ *Prueba real del Registro de saldo hecha*\n${r.producto}: ${r.cantidad} (antes VectorPOS decía ${r.antes}).\nMíralo en VectorPOS → Registro de saldo.`
            : `❌ La prueba real del Registro de saldo falló: ${r.error}${r.clic ? '\n_Revisa VectorPOS → Registro de saldo antes de repetir._' : '\n_No se guardó nada._'}`);
        } else if (/^saldo/i.test(process.env.EXPLORAR)) await exp.correrSaldo();
        else if (/faltantes/i.test(process.env.EXPLORAR)) await exp.correrFaltantes();
        else if (/ajuste/i.test(process.env.EXPLORAR)) await exp.correrAjuste();
        else if (/simulacro/i.test(process.env.EXPLORAR)) await require('./ventas').simulacro();
        else if (/ensayo/i.test(process.env.EXPLORAR)) await exp.correrEnsayoVenta(); else if (/venta/i.test(process.env.EXPLORAR)) await exp.correrVenta(); else if (/filas/i.test(process.env.EXPLORAR)) await exp.correrCompraFilas(); else if (/compra/i.test(process.env.EXPLORAR)) await exp.correrCompra(); else if (/gasto/i.test(process.env.EXPLORAR)) await exp.correrGasto(); else if (/form/i.test(process.env.EXPLORAR)) await exp.correrFormularios();
        else if (/caja/i.test(process.env.EXPLORAR)) await exp.correrCaja();
        else {
          const mapa = await exp.correr();
          await db.guardarConfig('mapa_vectorpos', JSON.stringify(mapa)).catch(e => console.error('🧭 guardar mapa:', e.message));
        }
      } catch (e) { console.error('🧭 Recorrido VectorPOS:', e.message); }
    }, 60000);
  }

  // Autoprueba única por despliegue cuando cambia la variable AUTOPRUEBA
  if (process.env.AUTOPRUEBA) {
    setTimeout(async () => {
      try {
        const hecha = await db.leerConfig('autoprueba_hecha');
        if (hecha === process.env.AUTOPRUEBA) return;
        await db.guardarConfig('autoprueba_hecha', process.env.AUTOPRUEBA);
        await lanzarAutoprueba(process.env.AUTOPRUEBA_AVISAR === '1' ? ADMIN_ID : null);
      } catch (e) { console.error('🧪 Autoprueba al arrancar:', e.message); }
    }, 8 * 60000); // después del histórico y de dejar listas las cuentas (a los 4 min): así mide cada informe y no la fila
  }

  // Conectar notificador → monitor-pos puede enviar mensajes Y fotos al admin
  monitor.setNotificador(
    texto => bot.sendMessage(ADMIN_ID, texto, { parse_mode: 'Markdown' }),
    (rutaFoto, caption) => bot.sendPhoto(ADMIN_ID, rutaFoto, { caption })
      .then(() => { try { fs.unlinkSync(rutaFoto); } catch(_) {} })
  );

  // Pérdidas de inventario: cada noche revisa faltantes, anulaciones y conteos de VectorPOS
  require('./perdidas').iniciar({ notificar: avisarAdmin });
  require('./auditoria-pos').iniciar({ notificar: avisarAdmin });

  // Conteos de inventario: sorpresa semanal, vencimientos y recordatorio del conteo del mes
  require('./conteos-programa').programar({
    notificar: avisarAdmin,
    preguntar: (t, botones) => bot.sendMessage(ADMIN_ID, t, { reply_markup: { inline_keyboard: botones } }),
    leerInventario: o => require('./monitor-pos').consultarTodoInventario(o),
  });

  // Estado del bot y del servidor (pestaña «Estado» de la web) + avisos de caídas
  require('./salud').iniciar({ notificar: t => bot.sendMessage(ADMIN_ID, t, { parse_mode: 'Markdown' }) })
    .catch(e => console.error('🩺 Estado:', e.message));

  // Reportes automáticos
  reportes.iniciar(bot);
  historico.iniciar();

  // Registrar comandos "/"
  try {
    await bot.setMyCommands([
      { command: 'menu',         description: 'Ver menú principal' },
      ...require('./diccionario').COMANDOS.map(({ command, description }) => ({ command, description })),
      { command: 'hoy',          description: 'Ventas de hoy' },
      { command: 'mes',          description: 'Ventas de este mes' },
      { command: 'mesanterior',  description: 'Ventas del mes pasado' },
      { command: 'semana',       description: 'Ventas de esta semana' },
      { command: 'general',      description: 'Reporte general completo' },
      { command: 'cajeros',      description: 'Ranking cajeros del mes' },
      { command: 'horapico',     description: 'Ventas por hora pico' },
      { command: 'caja',         description: 'Movimiento de caja del mes' },
      { command: 'productos',    description: 'Productos más vendidos del mes' },
      { command: 'inventario',   description: 'Inventario general con alertas' },
      { command: 'esencias',     description: 'Inventario esencias' },
      { command: 'envases',      description: 'Inventario envases' },
      { command: 'originales',   description: 'Inventario originales' },
      { command: 'replicas',     description: 'Inventario réplicas 1.1' },
      { command: 'restock',      description: 'Qué falta + costo de reposición' },
      { command: 'faltantes',    description: 'Faltantes por categoría' },
      { command: 'balance',      description: 'Balance crítico de inventario' },
      { command: 'gastos',        description: 'Gastos del mes' },
      { command: 'graficas',      description: '📊 Gráficas del negocio (tablero, meta, cajeros...)' },
      { command: 'tablero',       description: '📊 Tablero: hoy, mes, proyección y meta' },
      { command: 'redes',         description: 'Checklist de redes sociales hoy' },
      { command: 'memoria',        description: '🧠 Lo que Chu sabe del negocio' },
      { command: 'historico',      description: '🗄️ Estado del histórico en PostgreSQL' },
      { command: 'diagnostico',    description: '🔍 Estado y diagnóstico del sistema' },
      { command: 'reconectar',    description: '🔧 Forzar reparación de VectorPOS' },
      { command: 'reiniciar',     description: '🔧 Reiniciar conexiones' },
      { command: 'autorizar',     description: '👤 Autorizar nuevo usuario: /autorizar ID' },
      { command: 'desautorizar',  description: '🚫 Quitar usuario: /desautorizar ID' },
    ]);
    console.log('✅ Comandos / registrados');
  } catch(e) {
    console.log('⚠️  Comandos no registrados:', e.message);
  }

  // Notificación de inicio — cooldown 10 min para evitar spam en reinicios rápidos
  const _INICIO_COOLDOWN_KEY = '/tmp/.chu_last_start';
  let _enviarBienvenida = true;
  try {
    const fs2 = require('fs');
    const ultimo = fs2.existsSync(_INICIO_COOLDOWN_KEY)
      ? parseInt(fs2.readFileSync(_INICIO_COOLDOWN_KEY, 'utf8')) : 0;
    if (Date.now() - ultimo < 10 * 60 * 1000) {
      _enviarBienvenida = false;
      console.log('ℹ️  Bienvenida suprimida (cooldown 10 min)');
    }
    fs2.writeFileSync(_INICIO_COOLDOWN_KEY, String(Date.now()));
  } catch(_) {}

  if (_enviarBienvenida) {
    try {
      const ahora   = new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota' });
      const modo    = USE_WEBHOOK ? 'Webhook' : 'Polling';
      const META    = parseInt(process.env.META_MENSUAL) || 10000000;

      // Barra del mes — leer acumulado guardado por VectorPOS (sin Chrome)
      let barraMsg = '';
      try {
        const mesActual = monitor.fechaHoy().slice(0, 7); // "2026-06"
        const raw = await db.leerConfig('mes_acumulado');
        const cached = raw ? JSON.parse(raw) : null;
        const totalMes = (cached && cached.mes === mesActual) ? cached.total : 0;
        if (totalMes > 0) {
          const pct    = Math.min(100, Math.round((totalMes / META) * 100));
          const llenas = Math.round(pct / 10);
          const barra  = '🟢'.repeat(llenas) + '⚪'.repeat(10 - llenas);
          const emoji  = pct >= 80 ? '🟢' : pct >= 50 ? '🟡' : pct >= 25 ? '🟠' : '🔴';
          const diasMes   = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate();
          const diasTrans = new Date().getDate();
          barraMsg = `\n${emoji} *Meta del mes:*\n${barra} ${pct}%\n` +
                     `💰 $${totalMes.toLocaleString('es-CO')} / $${META.toLocaleString('es-CO')}\n` +
                     `⏳ Día ${diasTrans} de ${diasMes} · _actualizado ${cached.fecha}_\n`;
        } else {
          barraMsg = `\n📊 *Meta del mes:* usa /mes para actualizar\n`;
        }
      } catch(_) {}

      await bot.sendMessage(ADMIN_ID,
        `🟢 *Chu está activo*\n\n🕐 ${ahora}\n⚙️ Modo: ${modo}\n` +
        barraMsg +
        `\n/diagnostico — Estado  /reiniciar — Reparar\n\n` +
        agente.mensajeBienvenida(),
        { parse_mode: 'Markdown' }
      );

      // Si no hay dato cacheado, consultar VectorPOS en segundo plano y enviar barra
      if (!barraMsg.includes('%')) {
        setTimeout(async () => {
          try {
            const datos = await monitor.monitorearVentasDiarias(); // guarda caché automáticamente
            if (datos && datos.totalMes > 0) {
              const t    = datos.totalMes;
              const pct  = Math.min(100, Math.round((t / META) * 100));
              const ll   = Math.round(pct / 10);
              const bar  = '🟢'.repeat(ll) + '⚪'.repeat(10 - ll);
              const emj  = pct >= 80 ? '🟢' : pct >= 50 ? '🟡' : pct >= 25 ? '🟠' : '🔴';
              const dm   = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate();
              const dt   = new Date().getDate();
              await bot.sendMessage(ADMIN_ID,
                `${emj} *Meta del mes:*\n${bar} ${pct}%\n` +
                `💰 $${t.toLocaleString('es-CO')} / $${META.toLocaleString('es-CO')}\n` +
                `⏳ Día ${dt} de ${dm}`,
                { parse_mode: 'Markdown' }
              );
            }
          } catch(_) {}
        }, 20000); // esperar 20s para que Chrome esté listo
      }
    } catch(e) {
      console.log('ℹ️  Sin mensaje de bienvenida:', e.message);
    }
  }

  // ── Pagos fijos: el 16 (quincena de Michell, arriendo y administración) y el último día del mes, 7 PM ──
  let _ultimaRevisionFijos = '';
  setInterval(async () => {
    try {
      const ahora = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Bogota' }));
      const dia = ahora.getDate(), ultimo = new Date(ahora.getFullYear(), ahora.getMonth() + 1, 0).getDate();
      const clave = monitor.fechaHoy();
      if (ahora.getHours() !== 19 || (dia !== 16 && dia !== ultimo) || _ultimaRevisionFijos === clave) return;
      _ultimaRevisionFijos = clave;
      const aviso = await require('./cuenta-pos').revisarFijos();
      console.log('💰 Pagos fijos revisados:', aviso ? 'hay pendientes' : 'todo anotado');
      if (aviso) await bot.sendMessage(ADMIN_ID, aviso, { parse_mode: 'Markdown' }).catch(() => bot.sendMessage(ADMIN_ID, aviso.replace(/[*_]/g, '')));
    } catch (e) { console.error('💰 Pagos fijos:', e.message); }
  }, 60 * 1000);

  // ── Reporte matutino diario a las 8 AM ──
  let _ultimoReporteDia = -1;
  setInterval(async () => {
    try {
      const hora   = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Bogota' }));
      const diaHoy = hora.getDate();
      if (hora.getHours() === 8 && hora.getMinutes() < 2 && diaHoy !== _ultimoReporteDia) {
        _ultimoReporteDia = diaHoy;
        const diag  = await monitor.generarMensajeDiagnostico();
        const fecha = hora.toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' });
        const META  = parseInt(process.env.META_MENSUAL) || 10000000;
        const inicioMes = monitor.fechaInicioMes();
        const hoyFecha  = monitor.fechaHoy();

        let barraMsg = '';
        try {
          const mesActual = monitor.fechaHoy().slice(0, 7);
          const raw = await db.leerConfig('mes_acumulado');
          const cached = raw ? JSON.parse(raw) : null;
          const totalMes = (cached && cached.mes === mesActual) ? cached.total : 0;
          const pct    = Math.min(100, Math.round((totalMes / META) * 100));
          const llenas = Math.round(pct / 10);
          const barra  = '🟢'.repeat(llenas) + '⚪'.repeat(10 - llenas);
          const emoji  = pct >= 80 ? '🟢' : pct >= 50 ? '🟡' : pct >= 25 ? '🟠' : '🔴';
          const diasMes = new Date(hora.getFullYear(), hora.getMonth() + 1, 0).getDate();
          barraMsg = totalMes > 0
            ? `\n${emoji} *Meta del mes:*\n${barra} ${pct}%\n💰 $${totalMes.toLocaleString('es-CO')} / $${META.toLocaleString('es-CO')}\n⏳ Día ${diaHoy} de ${diasMes}\n`
            : `\n📊 *Meta del mes:* usa /mes para actualizar\n`;
        } catch(_) {}

        await bot.sendMessage(ADMIN_ID,
          `☀️ *Buenos días — ${fecha}*\n${barraMsg}\n${diag}\n\n${agente.mensajeBienvenida()}`,
          { parse_mode: 'Markdown' }
        );
      }
    } catch(_) {}
  }, 60 * 1000);

  // Deja listas las cuentas y el cuadre (solo lectura) para que la página no espere 3 minutos tras un reinicio
  setTimeout(() => {
    require('./cuenta-pos').leerDatos()
      .then(() => console.log('🔄 Cuentas y cuadre listos para la página'))
      .catch(e => console.log('🔄 No pude dejar listas las cuentas —', e.message));
  }, 4 * 60 * 1000);

  console.log('✅ ¡Chu ACTIVO!');
}

// Exportar
module.exports = { bot, enviarMensaje, ADMIN_ID };

iniciar();

// ──────────────────────────────────────────────
// RESILIENCIA — capturar cualquier error no manejado
// ──────────────────────────────────────────────

process.on('uncaughtException', (err) => {
  console.error('❌ uncaughtException:', err.message);
  console.error(err.stack);
  try {
    bot.sendMessage(ADMIN_ID, `⚠️ *Error interno (bot sigue activo):*\n\`${err.message.substring(0, 200)}\``, { parse_mode: 'Markdown' }).catch(() => {});
  } catch(_) {}
});

process.on('unhandledRejection', (reason) => {
  const msg = reason instanceof Error ? reason.message : String(reason);
  console.error('❌ unhandledRejection:', msg);
  try {
    bot.sendMessage(ADMIN_ID, `⚠️ *Promesa rechazada (bot sigue activo):*\n\`${msg.substring(0, 200)}\``, { parse_mode: 'Markdown' }).catch(() => {});
  } catch(_) {}
});

process.on('SIGTERM', async () => {
  console.log('👋 Cerrando Chu (SIGTERM)...');
  await require('./salud').salida('Railway lo apagó para reiniciarlo o poner una versión nueva');
  if (!USE_WEBHOOK) bot.stopPolling();
  process.exit(0);
});

process.on('SIGINT', async () => {
  console.log('👋 Cerrando Chu (SIGINT)...');
  if (!USE_WEBHOOK) bot.stopPolling();
  process.exit(0);
});
