/**
 * reportes.js — Reportes automáticos
 * Envía a Telegram + Email simultáneamente
 */

const cron = require('node-cron');
const db = require('./database');
const monitor = require('./monitor-pos');
const { enviarEmail } = require('./email');

let telegramBot = null;
let adminId = null;

// Muestra cantidad con unidad correcta según categoría del producto
// (categoría real del catálogo; si el «gramo» sale carísimo es un original y va por unidad)
function formatCantidadProducto(p) {
  const vn = require('./venta-nueva');
  const q = { nombre: p.producto || p.nombre || '', cantidad: p.unidades || p.cantidad || 0, valor: p.valor || 0 };
  return vn.cantidadTexto(q.cantidad, vn.unidadDe(q, monitor.mapaCategoriasEnMemoria(), (n) => monitor.inferirCategoria(n, p.medida || '')));
}

function iniciar(bot) {
  telegramBot = bot;
  adminId = process.env.TELEGRAM_ADMIN_ID;

  // ── Reporte matutino: 7:30 AM todos los días ──
  cron.schedule('30 7 * * *', async () => {
    console.log('🌅 Enviando reporte matutino 7:30 AM...');
    await enviarReporteMatutino();
  }, { timezone: 'America/Bogota' });

  // ── Reporte semanal: lunes 8:00 AM ──
  cron.schedule('0 8 * * 1', async () => {
    console.log('📨 Enviando reporte semanal...');
    await enviarReporteSemanal();
  }, { timezone: 'America/Bogota' });

  // ── Detector de cierres y apertura: cada 10 minutos ──
  cron.schedule('*/10 * * * *', async () => {
    await detectarNuevoCierre();
    await detectarApertura();
  }, { timezone: 'America/Bogota' });

  // ── Alerta de nuevas ventas: cada 15 minutos ──
  cron.schedule('*/15 * * * *', async () => {
    await detectarNuevaVenta();
  }, { timezone: 'America/Bogota' });

  // ── Reporte de mediodía: 12:00 PM ──
  cron.schedule('0 12 * * *', async () => {
    console.log('🌞 Enviando reporte mediodía...');
    await enviarReporteMediodia();
  }, { timezone: 'America/Bogota' });

  // ── Plan semanal de contenido: domingo 8:00 PM ──
  cron.schedule('0 20 * * 0', async () => {
    console.log('📋 Enviando plan de contenido semanal...');
    await enviarPlanContenidoSemanal();
  }, { timezone: 'America/Bogota' });

  // ── Recordatorio WhatsApp: 8:00 AM todos los días ──
  cron.schedule('0 8 * * *', async () => {
    await enviarRecordatorioContenido('whatsapp');
  }, { timezone: 'America/Bogota' });

  // ── Recordatorio Instagram: 8:30 AM lun/mié/vie/dom ──
  cron.schedule('30 8 * * 0,1,3,5', async () => {
    await enviarRecordatorioContenido('instagram');
  }, { timezone: 'America/Bogota' });

  // ── Recordatorio TikTok: 8:30 AM mar/jue/sáb ──
  cron.schedule('30 8 * * 2,4,6', async () => {
    await enviarRecordatorioContenido('tiktok');
  }, { timezone: 'America/Bogota' });

  // ── Balance crítico de inventario: 6:00 PM diario ──
  cron.schedule('0 18 * * *', async () => {
    console.log('⚡ Verificando balance crítico de inventario...');
    await verificarBalanceCritico();
  }, { timezone: 'America/Bogota' });

  console.log('✅ Reportes automáticos activados:');
  console.log('   🌅 Matutino (ayer + mes + inventario): 7:30 AM diario');
  console.log('   🌞 Mediodía: 12:00 PM diario');
  console.log('   📅 Semanal: lunes 8:00 AM');
  console.log('   🏧 Detector cierres/apertura: cada 10 min');
  console.log('   📋 Plan contenido: domingo 8:00 PM');
  console.log('   📱 Recordatorio WhatsApp: 8:00 AM diario');
  console.log('   📸 Recordatorio Instagram: 8:30 AM lun/mié/vie/dom');
  console.log('   🎵 Recordatorio TikTok: 8:30 AM mar/jue/sáb');
  console.log('   ⚡ Balance crítico inventario: 6:00 PM diario');
}

// ──────────────────────────────────────────────
// BALANCE CRÍTICO — alerta automática 6 PM
// ──────────────────────────────────────────────

async function verificarBalanceCritico() {
  try {
    const msg = await monitor.reporteBalanceCritico({ soloSiHayCriticos: true });
    if (!msg) {
      console.log('✅ Balance inventario OK — sin críticos a las 6 PM');
      return;
    }
    await notificar('⚡ Alerta inventario crítico', msg);
  } catch(e) {
    console.error('Error verificarBalanceCritico:', e.message);
  }
}

// ──────────────────────────────────────────────
// NOTIFICAR — Telegram + Email simultáneo
// ──────────────────────────────────────────────

async function notificar(asunto, mensaje) {
  const promesas = [];

  // Telegram — admin + todos los usuarios autorizados
  if (telegramBot) {
    const usuarios = await db.listarUsuarios().catch(() => []);
    const ids = new Set();
    if (adminId) ids.add(String(adminId));
    usuarios.forEach(u => ids.add(String(u.chatId)));

    for (const id of ids) {
      promesas.push(
        telegramBot.sendMessage(id, mensaje, { parse_mode: 'Markdown' })
          .catch(() => telegramBot.sendMessage(id, mensaje).catch(() => {}))
      );
    }
  }

  // Email
  promesas.push(enviarEmail(asunto, mensaje));

  await Promise.allSettled(promesas);
  console.log(`✅ Notificación enviada: ${asunto}`);
}

// ──────────────────────────────────────────────
// REPORTE MATUTINO — 7:30 AM
// Ventas ayer + avance del mes + inventario bajo
// ──────────────────────────────────────────────

async function enviarReporteMatutino() {
  try {
    const hoy   = new Date(Date.now() - 5 * 60 * 60 * 1000); // UTC-5 Colombia
    const ayer  = new Date(hoy); ayer.setUTCDate(hoy.getUTCDate() - 1);
    const fAyer = ayer.toISOString().split('T')[0];
    const meta  = parseInt(process.env.META_MENSUAL) || 10000000;
    const labelAyer = ayer.toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
    const diasEnMes = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() + 1, 0)).getUTCDate();
    const diasRestantes = Math.max(1, diasEnMes - hoy.getUTCDate() + 1); // incluye hoy
    const metaDiaria = await metaDelDiaHoy(meta, diasEnMes);
    const medallas = ['🥇', '🥈', '🥉'];

    // ── 1. Ventas de ayer (cajeros + productos) ──
    const { browser: b1, page: p1 } = await monitor.crearSesionPOS({ background: true });
    const cajerosAyer   = await monitor.extraerVentasCajero(p1, fAyer, fAyer);
    const productosAyer = await monitor.extraerVentasProducto(p1, fAyer, fAyer);
    await b1.close();

    const totalAyer   = cajerosAyer.reduce((s, c) => s + c.total,   0);
    const ticketsAyer = cajerosAyer.reduce((s, c) => s + c.tickets, 0);

    // ── 2. Avance del mes (función validada) ──
    const datosMes = await monitor.monitorearVentasDiarias();
    const totalMes  = datosMes?.totalMes  || 0;
    const cajerosMes = datosMes?.cajerosMes || [];
    const faltaMeta = Math.max(0, meta - totalMes);
    const pctMeta   = ((totalMes / meta) * 100).toFixed(1);
    const promNecesario = Math.round(faltaMeta / diasRestantes);
    const barra = Math.min(Math.round(Number(pctMeta) / 10), 10);
    const progreso = '🟩'.repeat(barra) + '⬜'.repeat(10 - barra);

    const encabezado = `🌅 *BUENOS DÍAS — ${hoy.toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).toUpperCase()}*`;

    // Mensaje 1: ayer + mes
    let msg1 = `${encabezado}\n\n`;
    msg1 += `📅 *VENTAS DE AYER (${labelAyer.toUpperCase()})*\n`;
    msg1 += `💰 Total: *$${totalAyer.toLocaleString('es-CO')}* | 🎫 ${ticketsAyer} tickets\n`;
    if (totalAyer > 0 && ticketsAyer > 0) {
      msg1 += `💵 Promedio ticket: $${Math.round(totalAyer / ticketsAyer).toLocaleString('es-CO')}\n`;
    }
    if (cajerosAyer.length > 0) {
      msg1 += `👥 Cajeros:\n`;
      cajerosAyer.forEach((c, i) => {
        msg1 += `   ${medallas[i] || `${i+1}.`} *${c.cajero}*: $${c.total.toLocaleString('es-CO')} (${c.tickets} tkt)\n`;
      });
    } else {
      msg1 += `_Sin ventas registradas ayer_\n`;
    }

    // Top productos de ayer (sin preparaciones)
    const prodFiltrados = (productosAyer || []).filter(p =>
      !( p.producto || p.nombre || '').toLowerCase().match(/(preparac|recarga)/i)
    );
    if (prodFiltrados.length > 0) {
      msg1 += `\n📦 *Productos vendidos ayer:*\n`;
      prodFiltrados.slice(0, 10).forEach((p, i) => {
        msg1 += `${i + 1}. *${p.producto || p.nombre}*: ${formatCantidadProducto(p)}\n`;
      });
    }

    const dMeta = await detalleHoy(meta, diasEnMes);
    if (dMeta.cerrado != null) msg1 += textoMetaHoy(dMeta, 0);
    else {
    msg1 += `\n📊 *AVANCE DEL MES*\n`;
    msg1 += `${progreso} ${pctMeta}%\n`;
    msg1 += `💰 Vendido: *$${totalMes.toLocaleString('es-CO')}* / $${meta.toLocaleString('es-CO')}\n`;
    if (faltaMeta > 0) {
      msg1 += `📉 Falta: *$${faltaMeta.toLocaleString('es-CO')}*\n`;
      msg1 += `📌 Necesario por día: $${promNecesario.toLocaleString('es-CO')} · Meta de hoy: $${metaDiaria.toLocaleString('es-CO')}\n`;
      msg1 += `📆 Días restantes: ${diasRestantes}\n`;
    } else {
      msg1 += `🏆 *¡META DEL MES CUMPLIDA!*\n`;
    }
    }
    if (cajerosMes.length > 0) {
      const totalGen = cajerosMes.reduce((s,c) => s + c.total, 0);
      msg1 += `\n👥 *Ranking del mes:*\n`;
      cajerosMes.forEach((c, i) => {
        const pct = totalGen > 0 ? ((c.total / totalGen)*100).toFixed(0) : 0;
        msg1 += `   ${medallas[i] || `${i+1}.`} *${c.cajero}*: $${c.total.toLocaleString('es-CO')} (${pct}%)\n`;
      });
    }

    await notificar('🌅 Reporte Matutino', msg1);

    // ── 3. Inventario completo — organizado por M/F/U ──
    try {
      const todoInv = await monitor.consultarTodoInventario();
      const resultado = monitor.generarMensajeAlertasCompleto(todoInv);

      // generarMensajeAlertasCompleto puede retornar string o {tipo:'mensajes',partes:[...]}
      const partes = resultado?.tipo === 'mensajes'
        ? resultado.partes
        : [typeof resultado === 'string' ? resultado : '❌ Sin datos de inventario'];

      for (const parte of partes) {
        await notificar('📦 Inventario', parte);
      }
    } catch(e) {
      console.error('Error inventario matutino:', e.message);
    }

  } catch(e) {
    console.error('Error reporte matutino:', e.message);
  }
}

// ──────────────────────────────────────────────
// REPORTE DIARIO
// ──────────────────────────────────────────────

async function enviarReporteDiario() {
  try {
    const datosPOS = await monitor.monitorearVentasDiarias();
    const fecha = new Date().toLocaleDateString('es-CO', {
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
    });

    let msg = `🌺 *REPORTE DIARIO*\n_${fecha}_\n\n`;
    msg += monitor.generarMensajeMeta(datosPOS);
    msg += `\n\n─────────────────\n🤖 _Reporte automático — Chu_`;

    await notificar('📊 Reporte Diario', msg);
  } catch(e) {
    console.error('Error reporte diario:', e.message);
  }
}

// ──────────────────────────────────────────────
// REPORTE SEMANAL
// ──────────────────────────────────────────────

async function enviarReporteSemanal() {
  try {
    const hoy = new Date();
    const lunes = new Date(hoy);
    lunes.setDate(hoy.getDate() - hoy.getDay() + 1);
    const desde = lunes.toISOString().split('T')[0];
    const hasta = monitor.fechaHoy();

    const { browser, page } = await monitor.crearSesionPOS({ background: true });
    const ventas = await monitor.extraerVentasGenerales(page, desde, hasta);
    const cajeros = await monitor.extraerVentasCajero(page, desde, hasta);
    await browser.close();

    const total = ventas.reduce((s, v) => s + v.totalVentas, 0);
    const tickets = ventas.reduce((s, v) => s + v.tickets, 0);
    const medallas = ['🥇', '🥈', '🥉'];

    const fechaI = lunes.toLocaleDateString('es-CO', { day: 'numeric', month: 'long' });
    const fechaF = hoy.toLocaleDateString('es-CO', { day: 'numeric', month: 'long' });

    let msg = `📊 *REPORTE SEMANAL*\n_${fechaI} — ${fechaF}_\n\n`;
    msg += `💰 *Total: $${total.toLocaleString('es-CO')}*\n`;
    msg += `🎫 Tickets: ${tickets}\n\n`;

    if (cajeros.length > 0) {
      msg += `👥 *RANKING CAJEROS:*\n`;
      cajeros.forEach((c, i) => {
        const pct = total > 0 ? ((c.total / total) * 100).toFixed(0) : 0;
        msg += `${medallas[i] || `${i + 1}.`} *${c.cajero}*: $${c.total.toLocaleString('es-CO')} (${pct}%)\n`;
      });
    }

    const diasRestantes = calcularDiasRestantes();
    const promNecesario = Math.max(0, (monitor.META_MENSUAL - total) / diasRestantes);
    msg += `\n🎯 Meta/día necesaria: $${Math.round(promNecesario).toLocaleString('es-CO')}\n`;
    msg += `─────────────────\n🤖 _Reporte automático — Chu_`;

    await notificar('📊 Reporte Semanal', msg);
  } catch(e) {
    console.error('Error reporte semanal:', e.message);
  }
}

function calcularDiasRestantes() {
  const hoy = new Date();
  const ultimoDia = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0).getDate();
  return Math.max(1, ultimoDia - hoy.getDate() + 1); // incluye hoy
}

// ──────────────────────────────────────────────
// DETECTOR DE CIERRE DE CAJA
// Revisa cada 10 min si hay un nuevo cierre. Si lo hay, envía reporte.
// ──────────────────────────────────────────────

async function detectarNuevoCierre() {
  try {
    const hoy = monitor.fechaHoy();
    const fp  = (v) => Math.round(v).toLocaleString('es-CO');

    // Leer último cierre conocido desde config
    const cfg = await db.obtenerConfig();
    let ultimoTurnoConocido = cfg?.ultimo_cierre || '';

    // Obtener cierres de hoy
    const { browser, page } = await monitor.crearSesionPOS({ background: true });
    const cierres = await monitor.extraerCierresCaja(page, hoy, hoy);

    if (!cierres.length) { await browser.close(); return; }

    // El turno más reciente del día
    const ultimoCierre = cierres[cierres.length - 1];
    const turnoId = `${ultimoCierre.fecha}|${ultimoCierre.turnos}`;

    if (turnoId === ultimoTurnoConocido) { await browser.close(); return; } // sin cambios

    // ── Nuevo cierre detectado ── obtener datos del día
    const cajeros   = await monitor.extraerVentasCajero(page, hoy, hoy);
    const productos = await monitor.extraerVentasProducto(page, hoy, hoy);
    await browser.close();

    // Guardar nuevo estado en config
    await db.actualizarConfig({ ultimo_cierre: turnoId });

    // ── Construir mensaje ──
    const totalDia    = cajeros.reduce((s, c) => s + c.total, 0);
    const ticketsDia  = cajeros.reduce((s, c) => s + c.tickets, 0);
    const efectivoDia = cajeros.reduce((s, c) => s + (c.efectivo || 0), 0);
    const bancoDia    = cajeros.reduce((s, c) => s + (c.bancolombia || 0), 0);
    const nequiDia    = cajeros.reduce((s, c) => s + (c.nequi || 0), 0);

    const meta       = parseInt(process.env.META_MENSUAL) || 10000000;
    const diasEnMes  = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate();
    const metaDiaria = await metaDelDiaHoy(meta, diasEnMes);
    const faltaDia   = Math.max(0, metaDiaria - totalDia);
    const pct        = Math.min(100, Math.round((totalDia / metaDiaria) * 100));
    const barra      = Math.min(Math.round(pct / 10), 10);
    const progreso   = '🟩'.repeat(barra) + '⬜'.repeat(10 - barra);

    // Extraer nombre del cajero del turno
    const cajeroNombre = ultimoCierre.turnos?.split(' ').slice(-2).join(' ') || 'Cajero';

    let msg = `🏧 *CIERRE DE CAJA — ${hoy}*\n`;
    msg += `👤 *${cajeroNombre}*\n\n`;

    msg += `💰 *Vendido hoy: $${fp(totalDia)}*\n`;
    msg += `🎫 Tickets: ${ticketsDia}\n`;
    if (efectivoDia > 0) msg += `💵 Efectivo: $${fp(efectivoDia)}\n`;
    if (bancoDia > 0)    msg += `🏦 Bancolombia: $${fp(bancoDia)}\n`;
    if (nequiDia > 0)    msg += `📱 Nequi: $${fp(nequiDia)}\n`;

    msg += textoMetaHoy(await detalleHoy(meta, diasEnMes), totalDia, { cerrado: true });

    // Top 5 productos vendidos
    if (productos.length > 0) {
      msg += `\n📦 *Top productos hoy:*\n`;
      productos.slice(0, 5).forEach((p, i) => {
        const medallas = ['🥇','🥈','🥉','4️⃣','5️⃣'];
        msg += `${medallas[i]} *${p.producto || p.nombre}*: ${formatCantidadProducto(p)}\n`;
      });
    }

    msg += `\n─────────────────\n🤖 _Asistente de Chu Vanegas_`;

    await notificar('🏧 Cierre de Caja', msg);
    console.log(`🏧 Cierre detectado y notificado: ${cajeroNombre}`);

  } catch(e) {
    console.error('Error detector cierre:', e.message);
  }
}

// ──────────────────────────────────────────────
// DETECTOR DE APERTURA
// Detecta la primera venta del día y notifica quién abrió y a qué hora
// ──────────────────────────────────────────────

async function detectarApertura() {
  try {
    const hoy = monitor.fechaHoy();
    const fp  = (v) => Math.round(v).toLocaleString('es-CO');

    // Verificar si ya notificamos apertura hoy
    const cfg = await db.obtenerConfig();
    if (cfg?.ultima_apertura_fecha === hoy) return; // ya notificado hoy

    const { browser, page } = await monitor.crearSesionPOS({ background: true });
    const cajeros  = await monitor.extraerVentasCajero(page, hoy, hoy);
    const porHora  = await monitor.extraerVentasPorHora(page, hoy, hoy);
    const productos = await monitor.extraerVentasProducto(page, hoy, hoy);
    await browser.close();

    const activos = cajeros.filter(c => c.tickets > 0);
    if (!activos.length) return; // aún no hay ventas hoy

    // Hora de apertura = primera hora con ventas
    const primeraHora = porHora.find(h => h.total > 0);
    const horaApertura = primeraHora
      ? `${String(primeraHora.hora).padStart(2, '0')}:00`
      : 'N/A';

    // Guardar que ya notificamos apertura hoy
    await db.actualizarConfig({ ultima_apertura_fecha: hoy });

    const totalActual  = activos.reduce((s, c) => s + c.total, 0);
    const ticketsTotal = activos.reduce((s, c) => s + c.tickets, 0);
    const meta         = parseInt(process.env.META_MENSUAL) || 10000000;
    const diasEnMes    = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate();
    const metaDiaria   = await metaDelDiaHoy(meta, diasEnMes);

    let msg = `🔓 *APERTURA DE CAJA — ${hoy}*\n\n`;
    activos.forEach(c => {
      msg += `👤 *${c.cajero}* abrió a las *${horaApertura}*\n`;
    });

    if (totalActual > 0) {
      msg += `\n📊 *Avance actual:*\n`;
      msg += `💰 Vendido: $${fp(totalActual)} | 🎫 ${ticketsTotal} tickets\n`;
      msg += textoMetaCorta(await detalleHoy(meta, diasEnMes), totalActual);
    }

    // Primera venta del día (producto más vendido por ahora)
    if (productos.length > 0) {
      msg += `\n🛍️ *Primera venta del día:*\n`;
      msg += `🥇 *${productos[0].producto || productos[0].nombre}*\n`;
    }

    msg += `\n─────────────────\n🤖 _Asistente de Chu Vanegas_`;
    await notificar('🔓 Apertura de Caja', msg);
    console.log(`🔓 Apertura detectada y notificada: ${activos.map(c => c.cajero).join(', ')}`);

  } catch(e) {
    console.error('Error detector apertura:', e.message);
  }
}

// ──────────────────────────────────────────────
// DETECTOR DE NUEVA VENTA
// Cada 5 min revisa si hay nuevas ventas y notifica
// ──────────────────────────────────────────────

// Meta del día: la misma del panel y de «caja de hoy» (lo que faltaba al cierre de ayer ÷ días que quedan)
const metaDelDiaHoy = (meta, diasEnMes) => require('./metricas').metaDelDia(require('./estadisticas'), { meta, diasEnMes });
// La meta de hoy por partes (normal del día + atrasado) y el mes completo, para explicarla clara en cada mensaje
const detalleHoy = (meta, diasEnMes) => require('./metricas').detalleMetaHoy(require('./estadisticas'), { meta, diasEnMes });
const { textoMetaHoy, textoMetaCorta } = require('./metricas');

async function detectarNuevaVenta() {
  try {
    const hoy = monitor.fechaHoy();
    const fp  = (v) => Math.round(v).toLocaleString('es-CO');

    const cfg = await db.obtenerConfig();
    // Reset diario: si la fecha guardada no es hoy, el acumulado es de otro día → reiniciar a 0
    const ultimaFecha         = cfg?.ultima_fecha_ventas || '';
    const ultimoTotalConocido = ultimaFecha === hoy
      ? parseFloat(cfg?.ultimo_total_ventas || '0')
      : 0;

    const { browser, page } = await monitor.crearSesionPOS({ background: true });
    let cajeros = [], productos = [], tickets = null;
    try {
      cajeros  = await monitor.extraerVentasCajero(page, hoy, hoy);
      // Tickets uno por uno (número, hora, quién y cada producto); si VectorPOS no los da, se sigue con el total
      try { tickets = await monitor.extraerTickets(page, hoy, hoy); } catch (e) { console.log('🧾 Tickets no disponibles:', e.message); }
      productos = await monitor.extraerVentasProducto(page, hoy, hoy);
    } finally { await browser.close().catch(() => {}); }

    if (tickets?.length) return await avisarTickets({ tickets, cajeros, productos, hoy, ultimoTotalConocido });

    const esSrv = (n) => { const s=(n||'').trim().toLowerCase(); return /^preparac|^prep\b/.test(s) || /^recarga(\s+\d|\s*$)/.test(s); };
    const esConsumible = (n) => /^alcohol\b/i.test((n||'').trim()); // alcohol = consumible, no producto
    // productos (ventas/producto) incluye TODO: productos + preparaciones + alcohol → total real
    // cajeros excluye servicios (da valor menor al real)
    const totalTodosProds = productos.reduce((s, p) => s + (p.valor || 0), 0);
    const totalCajeros    = cajeros.reduce((s, c) => s + c.total, 0);
    const totalActual     = totalTodosProds > 0 ? totalTodosProds : totalCajeros;

    console.log(`🛍️ Detector venta: actual=$${totalActual} vs último=$${ultimoTotalConocido} (fecha: ${ultimaFecha}→${hoy})`);

    if (totalActual <= ultimoTotalConocido) return; // sin cambios

    // Calcular cuánto es la nueva venta
    const nuevaVenta = totalActual - ultimoTotalConocido;

    // Deduplicación: si ya notificamos este mismo total en los últimos 5 min, omitir
    try {
      const rawDedup = await db.leerConfig('ultima_notif_venta');
      if (rawDedup) {
        const dedup = JSON.parse(rawDedup);
        const hace5min = Date.now() - 5 * 60 * 1000;
        if (dedup.total === totalActual && dedup.ts > hace5min) {
          console.log(`🔕 Notificación venta duplicada suprimida (total=$${totalActual})`);
          return;
        }
      }
    } catch(_) {}

    // Marcar como notificado ANTES de enviar para evitar que otra instancia lo haga también
    await db.guardarConfig('ultima_notif_venta', JSON.stringify({ total: totalActual, ts: Date.now(), fecha: hoy }));

    // Foto de los productos del día: el próximo aviso muestra solo lo que entró en esa venta
    const vn = require('./venta-nueva');
    let fotoAntes = null;
    try {
      const raw = await db.leerConfig('foto_productos_ventas');
      const guardada = raw ? JSON.parse(raw) : null;
      if (guardada?.fecha === hoy) fotoAntes = guardada.foto;
      else if (ultimoTotalConocido === 0) fotoAntes = {}; // primera venta del día: todo es nuevo
    } catch (_) {}
    await db.guardarConfig('foto_productos_ventas', JSON.stringify({ fecha: hoy, foto: vn.fotoProductos(productos) }));

    await db.actualizarConfig({
      ultimo_total_ventas: String(totalActual),
      ultima_fecha_ventas: hoy,
    });

    // Solo notificar si la diferencia es significativa (> $1.000)
    if (nuevaVenta < 1000) return;

    const efectivo = cajeros.reduce((s, c) => s + (c.efectivo    || 0), 0);
    const banco    = cajeros.reduce((s, c) => s + (c.bancolombia || 0), 0);
    const nequi    = cajeros.reduce((s, c) => s + (c.nequi       || 0), 0);

    const meta       = parseInt(process.env.META_MENSUAL) || 10000000;
    const diasEnMes  = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate();
    const metaDiaria = await metaDelDiaHoy(meta, diasEnMes);
    const pct        = Math.min(100, Math.round((totalActual / metaDiaria) * 100));
    const barra      = Math.min(Math.round(pct / 10), 10);
    const progreso   = '🟩'.repeat(barra) + '⬜'.repeat(10 - barra);

    // Lo que entró en esta venta (o, si no se sabe, lo más vendido del día) con su medida real
    const esProducto = (p) => !esSrv(p.nombre) && !esConsumible(p.nombre);
    const deEstaVenta = vn.productosDeEstaVenta(fotoAntes, productos);
    const vendidos = (deEstaVenta || productos).filter(esProducto);
    const mapaCateg = await monitor.obtenerCategoriaProductos().catch(() => ({}));
    const hora = new Date().toLocaleTimeString('es-CO', { timeZone: 'America/Bogota', hour: 'numeric', minute: '2-digit' });

    // 1) Qué se vendió (agrupado y con subtotales)  2) cómo va el día
    let msg = `🛍️ *NUEVA VENTA · $${fp(nuevaVenta)}*\n_${hoy} · ${hora}_\n\n`;
    if (vendidos.length > 0) {
      if (!deEstaVenta) msg += `_Todavía no sé qué entró en esta venta; esto es lo vendido hoy:_\n\n`;
      msg += vn.ventaOrganizada(vendidos, mapaCateg, monitor.inferirCategoria) + '\n';
    }
    msg += `\n📊 *Hoy llevas $${fp(totalActual)}*${ultimoTotalConocido > 0 ? ` (antes $${fp(ultimoTotalConocido)})` : ''}\n`;
    const pagos = [efectivo > 0 && `💵 Efectivo $${fp(efectivo)}`, banco > 0 && `🏦 Transferencia $${fp(banco)}`, nequi > 0 && `📱 Nequi $${fp(nequi)}`].filter(Boolean);
    if (pagos.length) msg += pagos.join(' · ') + '\n';
    msg += textoMetaCorta(await detalleHoy(meta, diasEnMes), totalActual);
    msg += `\n─────────────────\n🤖 _Asistente de Chu Vanegas_`;
    await notificar('🛍️ Nueva Venta', msg);
  } catch(e) {
    console.error('Error detector nueva venta:', e.message);
  }
}

// Un mensaje por ticket nuevo: número, hora, quién vendió y cada producto con su medida.
// Al final del último, cómo va el día. Lo avisado se marca ANTES de enviar (sin repetidos).
async function avisarTickets({ tickets, cajeros, productos, hoy, ultimoTotalConocido }) {
  const tk = require('./tickets');
  const fp = (v) => Math.round(v || 0).toLocaleString('es-CO');
  const totalActual = tickets.filter(t => !t.anulada).reduce((s, t) => s + t.total, 0);
  let ultimo = null;
  try { const g = JSON.parse((await db.leerConfig('ultimo_ticket_avisado')) || 'null'); if (g?.fecha === hoy) ultimo = g.numero; } catch (_) {}
  const nuevos = tk.ticketsNuevos(tickets, { ultimo, totalAvisado: ultimoTotalConocido });
  console.log(`🧾 Tickets hoy: ${tickets.length} · nuevos: ${nuevos.map(t => t.numero).join(', ') || 'ninguno'} · total $${totalActual}`);

  await db.guardarConfig('ultimo_ticket_avisado', JSON.stringify({ fecha: hoy, numero: Math.max(ultimo || 0, ...tickets.map(t => t.numero)) }));
  await db.guardarConfig('foto_productos_ventas', JSON.stringify({ fecha: hoy, foto: require('./venta-nueva').fotoProductos(productos) }));
  await db.actualizarConfig({ ultimo_total_ventas: String(totalActual), ultima_fecha_ventas: hoy });
  if (!nuevos.length) return;

  const meta = parseInt(process.env.META_MENSUAL) || 10000000;
  const diasEnMes = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate();
  const metaDetalle = await detalleHoy(meta, diasEnMes);
  const sum = (k) => cajeros.reduce((s, c) => s + (c[k] || 0), 0);
  const pagos = [sum('efectivo') > 0 && `💵 Efectivo $${fp(sum('efectivo'))}`, sum('bancolombia') > 0 && `🏦 Transferencia $${fp(sum('bancolombia'))}`, sum('nequi') > 0 && `📱 Nequi $${fp(sum('nequi'))}`].filter(Boolean).join(' · ');

  const MAX = 6; // si se juntaron muchos (por ejemplo, tras un reinicio), solo los últimos
  const lista = nuevos.slice(-MAX);
  for (let i = 0; i < lista.length; i++) {
    const t = lista[i], ultimoDeLista = i === lista.length - 1;
    // Los medios de pago son del día completo: van en el último aviso, que es donde ya cuadran
    let msg = tk.textoAvisoTicket(t, tickets, { fecha: hoy, meta: metaDetalle, pagos: ultimoDeLista ? pagos : '' });
    if (i === 0 && nuevos.length > MAX) msg = `_(y ${nuevos.length - MAX} ventas antes de esta; pídeme «tickets de hoy» para verlas todas)_\n\n` + msg;
    msg += `\n─────────────────\n🤖 _Asistente de Chu Vanegas_`;
    await notificar(t.anulada ? '❌ Ticket anulado' : '🛍️ Nueva venta', msg);
  }
}

// ──────────────────────────────────────────────
// REPORTE DE MEDIODÍA — 12:00 PM
// Resumen de la mañana: vendido, cajero activo, meta del día
// ──────────────────────────────────────────────

async function enviarReporteMediodia() {
  try {
    const hoy = monitor.fechaHoy();
    const fp  = (v) => Math.round(v).toLocaleString('es-CO');
    const meta       = parseInt(process.env.META_MENSUAL) || 10000000;
    const diasEnMes  = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate();
    const metaDiaria = await metaDelDiaHoy(meta, diasEnMes);

    const { browser, page } = await monitor.crearSesionPOS({ background: true });
    const cajeros   = await monitor.extraerVentasCajero(page, hoy, hoy);
    const porHora   = await monitor.extraerVentasPorHora(page, hoy, hoy);
    const productos = await monitor.extraerVentasProducto(page, hoy, hoy);
    await browser.close();

    const activos      = cajeros.filter(c => c.tickets > 0);
    const totalCajeros = activos.reduce((s, c) => s + c.total, 0);
    // Fallback: si cajeros no tiene datos aún, usar suma de productos
    const totalProds   = productos.filter(p => !( p.producto || p.nombre || '').toLowerCase().match(/(preparac|recarga)/i))
                                   .reduce((s, p) => s + (p.valor || 0), 0);
    const totalHoy    = totalCajeros > 0 ? totalCajeros : totalProds;
    const ticketsHoy  = activos.reduce((s, c) => s + c.tickets, 0);
    const efectivoHoy = activos.reduce((s, c) => s + (c.efectivo || 0), 0);
    const bancoHoy    = activos.reduce((s, c) => s + (c.bancolombia || 0), 0);
    const nequiHoy    = activos.reduce((s, c) => s + (c.nequi || 0), 0);
    const faltaDia    = Math.max(0, metaDiaria - totalHoy);
    const pct         = Math.min(100, Math.round((totalHoy / metaDiaria) * 100));
    const barra       = Math.min(Math.round(pct / 10), 10);
    const progreso    = '🟩'.repeat(barra) + '⬜'.repeat(10 - barra);

    // Hora pico de la mañana
    const horaPico = porHora.length > 0
      ? porHora.reduce((max, h) => h.total > max.total ? h : max, porHora[0])
      : null;

    let msg = `🌞 *MEDIODÍA — ${hoy}*\n\n`;

    if (totalHoy === 0) {
      msg += `_Sin ventas registradas esta mañana_\n`;
    } else {
      if (activos.length > 0) {
        activos.forEach(c => {
          msg += `👤 *${c.cajero}* | 🎫 ${c.tickets} tickets\n`;
        });
        msg += `\n`;
      }
      msg += `💰 *Vendido esta mañana: $${fp(totalHoy)}*\n`;
      if (efectivoHoy > 0) msg += `   💵 Efectivo: $${fp(efectivoHoy)}\n`;
      if (bancoHoy > 0)    msg += `   🏦 Bancolombia: $${fp(bancoHoy)}\n`;
      if (nequiHoy > 0)    msg += `   📱 Nequi: $${fp(nequiHoy)}\n`;
      if (ticketsHoy > 0)  msg += `   💳 Ticket promedio: $${fp(totalHoy / ticketsHoy)}\n`;

      if (horaPico && horaPico.total > 0) {
        msg += `\n⚡ Hora pico: *${String(horaPico.hora).padStart(2,'0')}:00* — $${fp(horaPico.total)}\n`;
      }

      msg += textoMetaHoy(await detalleHoy(meta, diasEnMes), totalHoy);
    }

    // Top 3 productos de la mañana (con valor)
    const prodFiltrados = productos.filter(p => !( p.producto || p.nombre || '').toLowerCase().match(/(preparac|recarga)/i));
    if (prodFiltrados.length > 0) {
      msg += `\n📦 *Top productos esta mañana:*\n`;
      const medallas = ['🥇','🥈','🥉'];
      prodFiltrados.slice(0, 3).forEach((p, i) => {
        const nombre = p.producto || p.nombre || '';
        const val = (p.valor || 0) > 0 ? ` — $${fp(p.valor)}` : '';
        msg += `${medallas[i]} *${nombre}*: ${formatCantidadProducto(p)}${val}\n`;
      });
    }

    msg += `\n─────────────────\n🤖 _Asistente de Chu Vanegas_`;
    await notificar('🌞 Reporte Mediodía', msg);
  } catch(e) {
    console.error('Error reporte mediodía:', e.message);
  }
}

// ──────────────────────────────────────────────
// CONTENIDO REDES SOCIALES
// ──────────────────────────────────────────────

async function notificarAdmin(texto, opciones = {}) {
  if (!telegramBot || !adminId) return;
  try {
    await telegramBot.sendMessage(adminId, texto, { parse_mode: 'Markdown', ...opciones });
  } catch(e) {
    try { await telegramBot.sendMessage(adminId, texto, opciones); } catch(e2) {}
  }
}

async function enviarPlanContenidoSemanal() {
  try {
    const contenido = require('./contenido');
    const hoy = new Date();
    // Calcular lunes de la próxima semana
    const diasHastaLunes = (8 - hoy.getDay()) % 7 || 7;
    const lunes = new Date(hoy); lunes.setDate(hoy.getDate() + diasHastaLunes);

    const MESES = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
    const semanaLabel = `${lunes.getDate()} ${MESES[lunes.getMonth()]}`;

    let msg = `📋 *PLAN DE CONTENIDO — Semana del ${semanaLabel}*\n`;
    msg += `_SALMA PERFUM_\n`;
    msg += `─────────────────────\n\n`;

    const fmtLunes = lunes.toISOString().split('T')[0];
    const calendarioSemana = contenido.getCalendarioSemana(fmtLunes);
    const letraSemana = contenido.getLetraSemana(fmtLunes);

    msg += `_Semana ${letraSemana} — rotación automática_\n\n`;

    const orden = ['lunes','martes','miercoles','jueves','viernes','sabado','domingo'];
    for (const diaKey of orden) {
      const cal = calendarioSemana[diaKey];
      const nombre = contenido.getNombreDia(diaKey);
      msg += `*${nombre}*\n`;
      msg += `📌 _${cal.tema}_\n`;
      msg += `   📱 WhatsApp ✅ requerido\n`;
      if (cal.instagram) msg += `   📸 Instagram — ${cal.instagram.tipo}\n`;
      if (cal.tiktok)    msg += `   🎵 TikTok — ${cal.tiktok.tipo}\n`;
      msg += `\n`;
    }

    msg += `─────────────────────\n`;
    msg += `💡 _Cada mañana recibirás el recordatorio con el copy listo para publicar._\n`;
    msg += `✅ _Marca como publicado con el botón en cada recordatorio._`;

    await notificarAdmin(msg);
  } catch(e) {
    console.error('Error plan contenido semanal:', e.message);
  }
}

async function enviarRecordatorioContenido(red) {
  try {
    const contenido = require('./contenido');
    const hoy = new Date().toISOString().split('T')[0];
    const diaKey = contenido.getDiaKey(hoy);
    const cal = contenido.getContenidoHoy();

    if (!cal || !cal[red]) return; // no toca esta red hoy

    // Si ya fue publicado, no recordar
    const estado = await db.obtenerEstadoContenido(hoy);
    if (estado[red]?.done) return;

    const nombreDia = contenido.getNombreDia(diaKey);
    const MESES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
    const d = new Date();
    const fechaLabel = `${nombreDia} ${d.getDate()} de ${MESES[d.getMonth()]}`;

    const emojis = { whatsapp: '📱', instagram: '📸', tiktok: '🎵' };
    const redLabel = red.charAt(0).toUpperCase() + red.slice(1);
    const emoji = emojis[red];

    let msg = `${emoji} *RECORDATORIO — ${redLabel.toUpperCase()}*\n`;
    msg += `📅 ${fechaLabel}\n`;
    msg += `📌 _${cal.tema}_\n\n`;

    if (red === 'whatsapp') {
      msg += `*Copia y pega este estado:*\n`;
      msg += `─────────────────\n`;
      msg += `${cal.whatsapp}\n`;
      msg += `─────────────────`;
    } else {
      const info = cal[red];
      msg += `*Tipo:* ${info.tipo}\n`;
      msg += `*Idea:* ${info.idea}\n\n`;
      msg += `*Copy sugerido:*\n`;
      msg += `─────────────────\n`;
      msg += `${info.copy}\n`;
      msg += `─────────────────`;
    }

    const keyboard = {
      inline_keyboard: [[{
        text: `✅ Ya lo publiqué en ${redLabel}`,
        callback_data: `cnt_ok_${red}_${hoy}`,
      }]]
    };

    await notificarAdmin(msg, { reply_markup: keyboard });
  } catch(e) {
    console.error(`Error recordatorio contenido ${red}:`, e.message);
  }
}

async function manejarCallbackContenido(bot, callbackQuery) {
  const data = callbackQuery.data;

  // ── Botones de plan de redes ──
  const redesBotones = ['redes_plan_actual','redes_plan_proxima','redes_plan_ia','redes_captacion','redes_difusion','redes_stories','redes_tiktok'];
  if (redesBotones.includes(data)) {
    const textos = {
      redes_plan_ia:     '🔄 Generando plan creativo con IA...',
      redes_captacion:   '🎯 Generando campaña de captación...',
      redes_difusion:    '📢 Generando mensajes de difusión...',
      redes_stories:     '📲 Generando guión de stories...',
      redes_tiktok:      '🎵 Generando ideas TikTok viral...',
    };
    await bot.answerCallbackQuery(callbackQuery.id, { text: textos[data] || '⏳ Generando...' });
    const chatId = callbackQuery.message.chat.id;
    const agente = require('./agente');
    try {
      let respuesta;
      if (data === 'redes_plan_ia') {
        respuesta = await agente.planContenidoIA();
      } else if (data === 'redes_captacion') {
        respuesta = await agente.planCaptacionClientes();
      } else if (data === 'redes_difusion') {
        respuesta = await agente.mensajesDifusion();
      } else if (data === 'redes_stories') {
        respuesta = await agente.guionStories();
      } else if (data === 'redes_tiktok') {
        respuesta = await agente.ideasViralTikTok();
      } else {
        const offset = data === 'redes_plan_proxima' ? 7 : 0;
        respuesta = await agente.planContenidoSemana(offset);
      }
      if (respuesta && typeof respuesta === 'object' && respuesta.tipo === 'mensajes') {
        for (const parte of respuesta.partes) {
          await bot.sendMessage(chatId, parte, { parse_mode: 'Markdown' })
            .catch(() => bot.sendMessage(chatId, parte));
        }
      } else {
        const texto = typeof respuesta === 'string' ? respuesta : String(respuesta);
        await bot.sendMessage(chatId, texto, { parse_mode: 'Markdown' })
          .catch(() => bot.sendMessage(chatId, texto));
      }
    } catch(e) {
      console.error('Error plan redes callback:', e.message);
      await bot.sendMessage(chatId, '❌ No pude generar el contenido. Intenta de nuevo.');
    }
    return true;
  }

  if (!data.startsWith('cnt_ok_')) return false;

  const parts = data.replace('cnt_ok_', '').split('_');
  // formato: red_YYYY-MM-DD  (red puede ser 'whatsapp', 'instagram', 'tiktok')
  const fecha = parts.slice(-3).join('-'); // YYYY-MM-DD
  const red   = parts.slice(0, -3).join('_');

  await db.marcarContenidoPublicado(fecha, red);

  const redLabel = red.charAt(0).toUpperCase() + red.slice(1);
  const hora = new Date().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', hour12: true });

  // Editar el mensaje original para mostrar el checkmark
  try {
    const msgId  = callbackQuery.message.message_id;
    const chatId = callbackQuery.message.chat.id;
    const textoOriginal = callbackQuery.message.text || '';
    const nuevoTexto = textoOriginal.replace(/─────────────────$/, '─────────────────') +
      `\n\n✅ *Publicado en ${redLabel}* a las ${hora}`;
    await bot.editMessageText(nuevoTexto, {
      chat_id: chatId, message_id: msgId, parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: [] },
    });
  } catch(e) {}

  await bot.answerCallbackQuery(callbackQuery.id, {
    text: `✅ ${redLabel} marcado como publicado`,
  });

  return true;
}

module.exports = {
  iniciar, notificar, detectarNuevaVenta,
  enviarReporteDiario, enviarReporteSemanal,
  enviarPlanContenidoSemanal, enviarRecordatorioContenido, manejarCallbackContenido,
};
