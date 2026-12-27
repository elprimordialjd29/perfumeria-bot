/**
 * monitor-pos.js - Monitor de VectorPOS con Puppeteer
 *
 * Extrae ventas diarias, acumulado del mes y ranking por cajero.
 * Usa Puppeteer (navegador real) porque el login de VectorPOS
 * requiere JavaScript del cliente.
 */

const puppeteer  = require('puppeteer');
const http       = require('https');
const { exec }   = require('child_process');
const db         = require('./database');

const BASE = 'https://pos.vectorpos.com.co';

// ──────────────────────────────────────────────
// AUTO-REPARACIÓN — matar procesos Chrome zombie
// ──────────────────────────────────────────────
function _matarChromesZombie() {
  return new Promise(resolve => {
    // Matar todos los procesos chromium/chrome y limpiar archivos temporales
    const cmd = process.platform === 'linux'
      ? 'pkill -9 -f "chromium|chrome" 2>/dev/null; rm -f /tmp/.org.chromium.Chromium.* /tmp/puppeteer* 2>/dev/null; true'
      : 'taskkill /F /IM chrome.exe /IM chromium.exe 2>nul & exit 0';
    exec(cmd, { timeout: 8000 }, () => resolve());
  });
}

// Test de conectividad HTTP simple (sin Puppeteer)
function _testConectividadVectorPOS() {
  return new Promise(resolve => {
    const req = http.get(BASE + '/index.php?r=site/login', { timeout: 8000 }, res => {
      resolve({ ok: true, status: res.statusCode });
      res.destroy();
    });
    req.on('error', e => resolve({ ok: false, error: e.message }));
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, error: 'timeout' }); });
  });
}

// Rutina completa de auto-reparación
async function autoReparar(motivo = '', { forzar = false } = {}) {
  console.log(`🔧 Auto-reparación iniciada${motivo ? ': ' + motivo : ''}...`);
  const pasos = [];

  // Matar Chrome con una consulta en curso la tumba a medias.
  // Solo el watchdog de bloqueo o /reconectar (forzar) pueden hacerlo.
  if (_browserSlots > 0 && !forzar) {
    pasos.push('⏭️ Navegador en uso por otra consulta — no se reinicia');
  } else {
    await _matarChromesZombie();
    pasos.push('🔪 Chrome zombie eliminados + temporales limpios');

    const slotsAntes = _browserSlots;
    const colaAntes  = _browserQueue.length;
    _browserSlots = 0;
    _browserAdquiridoEn = null;
    _browserQueue.length = 0;
    pasos.push(`♻️ Semáforo reseteado (slots: ${slotsAntes}→0, cola: ${colaAntes}→0)`);

    await new Promise(r => setTimeout(r, 3000));
    pasos.push('⏱️ Memoria liberada (3s)');
  }

  // 4. Probar conectividad a VectorPOS
  const conn = await _testConectividadVectorPOS();
  pasos.push(conn.ok
    ? `🌐 VectorPOS accesible (HTTP ${conn.status})`
    : `⚠️ VectorPOS no responde: ${conn.error}`);

  console.log('✅ Auto-reparación completada:', pasos.join(' | '));
  return { ok: conn.ok, pasos };
}

// ──────────────────────────────────────────────
// NOTIFICADOR — bot.js inyecta esta función al iniciar
// monitor-pos puede enviar mensajes al admin sin dep. circular
// ──────────────────────────────────────────────
let _notificador     = null;
let _notificadorFoto = null;

function setNotificador(fnTexto, fnFoto) {
  _notificador     = fnTexto;
  _notificadorFoto = fnFoto || null;
}
function _notificar(msg) {
  if (_notificador) _notificador(msg).catch(e => console.error('Notificador error:', e.message));
}

// ──────────────────────────────────────────────
// WATCHDOG — prueba Chrome cada 5 min y repara si falla
// Si no puede reparar, reinicia el proceso automáticamente
// ──────────────────────────────────────────────
let _watchdogFallos = 0;
const _MAX_WATCHDOG_FALLOS = 3;

async function _watchdogChrome() {
  if (_enRecuperacionRecursos) return; // ya hay recuperación en curso
  if (_browserSlots > 0) return;       // hay una consulta usando Chrome: está vivo, no tocarlo
  // Tomar el turno durante la prueba para que ninguna consulta arranque Chrome a la vez
  _browserSlots++;
  _browserAdquiridoEn = Date.now();
  let browser = null;
  try {
    await _matarChromesZombie();
    browser = await puppeteer.launch({
      headless: true, args: [
        '--no-sandbox', '--disable-setuid-sandbox', '--disable-gpu',
        '--disable-dev-shm-usage', '--no-zygote', '--single-process',
        '--disable-extensions', '--mute-audio',
      ],
      protocolTimeout: 30000, timeout: 25000,
    });
    await browser.close();
    if (_watchdogFallos > 0) {
      console.log('✅ Watchdog: Chrome recuperado');
      _notificarError('recuperado', '✅ VectorPOS de nuevo disponible.');
    }
    _watchdogFallos = 0;
  } catch(e) {
    if (browser) try { await browser.close(); } catch(_) {}
    _watchdogFallos++;
    console.warn(`⚠️ Watchdog Chrome fallo ${_watchdogFallos}/${_MAX_WATCHDOG_FALLOS}: ${e.message}`);
    if (_watchdogFallos >= _MAX_WATCHDOG_FALLOS) {
      console.error('🔁 Watchdog: reiniciando proceso...');
      _notificarError('reinicio', '🔁 Reiniciando el bot (Chrome no responde). Vuelvo en ~30 seg.');
      setTimeout(() => process.exit(1), 3000);
    }
  } finally {
    _releaseBrowser();
  }
}

setInterval(_watchdogChrome, 5 * 60 * 1000); // cada 5 minutos

// ──────────────────────────────────────────────
// LIMPIEZA PREVENTIVA cada 30 min
// Mata zombies Chrome antes de que acumulen y agoten PIDs
// ──────────────────────────────────────────────
setInterval(async () => {
  if (_browserSlots > 0) return; // no matar una consulta en curso
  try {
    await _matarChromesZombie();
    console.log('🧹 Limpieza preventiva Chrome (30 min)');
  } catch(_) {}
}, 30 * 60 * 1000);

// ──────────────────────────────────────────────
// REINICIO PREVENTIVO DIARIO a las 3 AM (Colombia)
// Reinicia antes de que Chrome colapse por acumulación de recursos
// ──────────────────────────────────────────────
setInterval(() => {
  const hora = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Bogota' }));
  if (hora.getHours() === 3 && hora.getMinutes() < 2) {
    console.log('🌙 Reinicio preventivo diario 3 AM...');
    setTimeout(() => process.exit(0), 3000);
  }
}, 60 * 1000);

// ──────────────────────────────────────────────
// SEMÁFORO — máximo 1 Chromium a la vez en Railway
// Evita "Cannot fork" / "Resource temporarily unavailable"
// ──────────────────────────────────────────────
let _browserSlots = 0;
const _MAX_BROWSERS = 1;
const _browserQueue = [];
let _browserAdquiridoEn = null;   // timestamp de la última adquisición
let _ultimoError = null;          // último error registrado para diagnóstico
let _ultimoLoginOk = null;        // último ingreso correcto a VectorPOS (pestaña Estado)
let _enRecuperacionRecursos = false; // evita iniciar múltiples bucles de recuperación
let _fallosChromeSeguidos = 0;    // contador de "Cannot fork" consecutivos
const _MAX_FALLOS_ANTES_REINICIO = 3; // reiniciar tras 3 fallos seguidos rápidos

// Debounce de notificaciones de error: máx 1 notificación por tipo cada 30 min
const _ultimaNotifError = {};
const NOTIF_ERROR_COOLDOWN_MS = 4 * 60 * 60 * 1000; // 4 horas
function _notificarError(tipo, mensaje) {
  const ahora = Date.now();
  if (_ultimaNotifError[tipo] && ahora - _ultimaNotifError[tipo] < NOTIF_ERROR_COOLDOWN_MS) {
    console.log(`🔕 Notificación [${tipo}] suprimida (cooldown 4h)`);
    return;
  }
  _ultimaNotifError[tipo] = ahora;
  _notificar(mensaje);
}

// 3 min: con un solo Chromium, rendirse a los 90 s solo mandaba la consulta al final de la cola otra vez
function _acquireBrowser(timeoutMs = 180000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const idx = _browserQueue.indexOf(tryAcquire);
      if (idx >= 0) _browserQueue.splice(idx, 1);
      reject(new Error(`Timeout esperando browser disponible (${Math.round(timeoutMs / 1000)}s)`));
    }, timeoutMs);

    const tryAcquire = () => {
      if (_browserSlots < _MAX_BROWSERS) {
        clearTimeout(timer);
        _browserSlots++;
        _browserAdquiridoEn = Date.now();
        resolve();
      } else {
        _browserQueue.push(tryAcquire);
      }
    };
    tryAcquire();
  });
}

function _releaseBrowser() {
  _browserSlots = Math.max(0, _browserSlots - 1);
  if (_browserSlots === 0) _browserAdquiridoEn = null;
  if (_browserQueue.length > 0) {
    const next = _browserQueue.shift();
    next();
  }
}

// ── WATCHDOG: detecta bloqueo y ejecuta auto-reparación completa ──
const WATCHDOG_TIMEOUT_MS = 240000; // 4 minutos sin liberar = bloqueado
setInterval(async () => {
  if (_browserSlots > 0 && _browserAdquiridoEn) {
    const bloqueadoMs = Date.now() - _browserAdquiridoEn;
    if (bloqueadoMs > WATCHDOG_TIMEOUT_MS) {
      const minutos = Math.round(bloqueadoMs / 60000);
      console.warn(`⚠️  WATCHDOG: Chromium bloqueado ${minutos}min — iniciando auto-reparación`);
      const { ok } = await autoReparar(`watchdog ${minutos}min`, { forzar: true });
      _notificarError('watchdog',
        ok ? `🔧 Sistema auto-reparado (${minutos} min bloqueado). VectorPOS accesible.`
           : `⚠️ VectorPOS no responde tras auto-reparación. Puede haber un corte externo.`
      );
    }
  }
}, 60000); // revisar cada minuto

// --single-process solo en Linux (Railway/Docker). En Windows causa "frame detached"
const PUPPETEER_ARGS = [
  '--no-sandbox', '--disable-setuid-sandbox',
  '--disable-gpu', '--disable-dev-shm-usage',
  '--disable-software-rasterizer',
  '--disable-extensions',
  '--disable-background-networking',
  '--disable-default-apps',
  '--mute-audio',
  '--no-first-run',
    '--disable-sync',
  '--disable-translate',
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--disable-domain-reliability',
  '--disable-component-update',
  '--disable-print-preview',
  '--disable-speech-api',
  '--hide-scrollbars',
  '--metrics-recording-only',
  '--safebrowsing-disable-auto-update',
  '--disk-cache-size=1',
  '--media-cache-size=1',
  '--js-flags=--max-old-space-size=256',
  ...(process.platform === 'linux' ? [
    '--no-zygote',
    '--single-process',
    '--disable-features=IsolateOrigins,site-per-process,ProcessPerSiteUpToMainFrameThreshold',
    '--renderer-process-limit=1',
  ] : []),
];

async function lanzarBrowser() {
  await _acquireBrowser();
  // Limpiar procesos zombie antes de cada launch para evitar "Cannot fork"
  await _matarChromesZombie();
  await new Promise(r => setTimeout(r, 500));

  const intentar = async () => puppeteer.launch({
    headless: true,
    args: PUPPETEER_ARGS,
    protocolTimeout: 120000,
    timeout: 60000,
  });

  try {
    let browser;
    try {
      browser = await intentar();
    } catch (e1) {
      // Reintento con limpieza extra si falla (Cannot fork, etc.)
      console.warn('⚠️ lanzarBrowser intento 1 falló:', e1.message, '— limpiando y reintentando...');
      await _matarChromesZombie();
      await new Promise(r => setTimeout(r, 2000));
      browser = await intentar();
    }
    _fallosChromeSeguidos = 0; // lanzó exitosamente → resetear contador
    // close() idempotente: cerrar dos veces no debe liberar el turno de otra consulta.
    // Red de seguridad: si quien lo abrió falla sin cerrarlo, se cierra solo a los 3 min.
    const _close = browser.close.bind(browser);
    let cerrado = false;
    const vidaMax = setTimeout(() => {
      console.warn('⏱️ Navegador abierto >3 min sin cerrarse — cerrándolo para liberar el turno');
      browser.close().catch(() => {});
    }, VIDA_MAX_BROWSER_MS);
    browser.close = async () => {
      if (cerrado) return;
      cerrado = true;
      clearTimeout(vidaMax);
      try { await _close(); } finally { _releaseBrowser(); }
    };
    return browser;
  } catch(e) {
    _releaseBrowser();
    throw e;
  }
}
const VIDA_MAX_BROWSER_MS = 3 * 60 * 1000;
const ID_SYA = process.env.VECTORPOS_ID || 'A21431100100001';
const META_MENSUAL = parseInt(process.env.META_MENSUAL) || 10000000;

// ──────────────────────────────────────────────
// FORMATO DE FECHAS
// ──────────────────────────────────────────────

function fechaEnColombia(offsetDias = 0) {
  // Colombia = UTC-5, siempre (no tiene horario de verano)
  const ahora = new Date();
  const colombia = new Date(ahora.getTime() - 5 * 60 * 60 * 1000 + offsetDias * 86400000);
  return colombia.toISOString().split('T')[0];
}

function fechaHoy() {
  return fechaEnColombia(0);
}

function fechaInicioMes() {
  const hoy = fechaEnColombia(0);
  return hoy.substring(0, 8) + '01'; // YYYY-MM-01
}

/** Convierte "1.553.000" (formato colombiano) → 1553000 */
function parsearMonto(str) {
  if (!str || str.trim() === '' || str.trim() === '-') return 0;
  const limpio = str.replace(/\./g, '').replace(',', '.').replace(/[^0-9.]/g, '');
  const num = parseFloat(limpio);
  return isNaN(num) ? 0 : num;
}

/**
 * Parsea valores numéricos que vienen del JSON de VectorPOS.
 * Pueden ser number (8277.79) o string en formato colombiano ("8.277,79").
 * NO elimina el punto si es el separador decimal estándar.
 */
/**
 * Costo que viene del catálogo JSON de VectorPOS: es un número crudo, el punto es DECIMAL.
 * Ej: "156.996" = $156,996 por gramo (NO 156.996 pesos). Antes se leía como miles y
 * el restock de algunas esencias salía 1000 veces más caro.
 */
function parsearCostoJSON(val) {
  if (!val && val !== 0) return 0;
  if (typeof val === 'number') return val;
  const s = String(val).trim();
  if (/^\d+(\.\d+)?$/.test(s)) return parseFloat(s);
  return parsearMontoJSON(s);
}

function parsearMontoJSON(val) {
  if (!val && val !== 0) return 0;
  if (typeof val === 'number') return val;
  const s = String(val).trim();
  if (!s || s === '-') return 0;
  // Formato colombiano con coma decimal → "8.277,79" o "18.945,00"
  if (s.includes(',')) return parsearMonto(s);
  // Sin coma: detectar si el punto es separador de miles colombiano.
  // Regla: un solo punto con exactamente 3 dígitos después → miles.
  // "18.945" → 18945   "8.277" → 8277   "18.94" → 18.94 (2 dec, no miles)
  const partes = s.split('.');
  if (partes.length === 2 && partes[1].length === 3 && /^\d+$/.test(partes[0]) && /^\d+$/.test(partes[1])) {
    return parseInt(partes[0] + partes[1], 10);
  }
  // Formato estándar con punto decimal → "8277.79"
  const num = parseFloat(s.replace(/[^0-9.]/g, ''));
  return isNaN(num) ? 0 : num;
}

// ──────────────────────────────────────────────
// LOGIN CON PUPPETEER
// ──────────────────────────────────────────────

// background:true → falla rápido sin reintentos ni notificaciones (crons de fondo)
// background:false → reintenta con auto-reparación y notifica si no puede (peticiones usuario)
async function crearSesionPOS(opciones = {}) {
  return await crearBrowserLogueado(0, opciones);
}

async function crearBrowserLogueado(intentos = 0, opciones = {}) {
  const { background = false } = opciones;
  const user = process.env.VECTORPOS_USER;
  const pass = process.env.VECTORPOS_PASS;

  if (!user || !pass) {
    throw new Error('Faltan VECTORPOS_USER y VECTORPOS_PASS en el .env');
  }

  // lanzarBrowser() DENTRO del try para que los errores de puppeteer.launch()
  // (e.g. "Network.enable timed out") pasen por el catch y activen auto-reparación
  let browser = null;
  try {
    browser = await lanzarBrowser();
    const page = await browser.newPage();
    await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36');
    await page.setViewport({ width: 1280, height: 800 });

    await page.goto(BASE + '/index.php?r=site/login', {
      waitUntil: 'domcontentloaded',
      timeout: 20000,
    });
    await new Promise(r => setTimeout(r, 800));

    await page.type('#txtUser', user, { delay: 20 });
    await page.type('#txtPw', pass, { delay: 20 });

    await Promise.all([
      page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 20000 }),
      page.click('input[type="submit"]'),
    ]);

    if (page.url().includes('login')) {
      await browser.close();
      throw new Error('Credenciales inválidas de VectorPOS');
    }

    _ultimoLoginOk = new Date().toISOString();
    require('./salud').marcar('vectorpos', true, 'ingreso correcto');
    return { browser, page };
  } catch (e) {
    // Cerrar browser solo si llegó a lanzarse
    if (browser) { try { await browser.close(); } catch(_) {} }

    // ── Clasificar el error ──
    const msg = e.message || '';
    let tipo = 'desconocido';
    if (/esperando browser/i.test(msg))                         tipo = 'ocupado';
    else if (msg.includes('Credenciales'))                           tipo = 'credenciales';
    else if (/net::|ERR_NAME_NOT_RESOLVED/i.test(msg))         tipo = 'red';
    else if (/ERR_CONNECTION_REFUSED/i.test(msg))              tipo = 'servidor_caido';
    else if (/Network\.enable|Protocol.*timed out/i.test(msg)) tipo = 'protocolo';
    else if (/timeout|Navigation/i.test(msg))                  tipo = 'timeout';
    else if (/spawn|ENOMEM|Cannot fork/i.test(msg))            tipo = 'recursos';

    _ultimoError = { tipo, mensaje: msg, fecha: new Date().toISOString(), intentos };
    if (tipo !== 'ocupado') require('./salud').marcar('vectorpos', false, `${tipo}: ${msg.slice(0, 160)}`);
    console.error(`❌ VectorPOS [${tipo}] intento ${intentos + 1}:`, msg);

    // ── Tabla de auto-reparación por tipo de error ──
    // Errores definitivos → no reintentar
    const DEFINITIVOS = ['ocupado', 'credenciales', 'red', 'servidor_caido'];
    // Reintentos máximos y espera (backoff acumulativo)
    const REINTENTOS = { recursos: 4, protocolo: 3, timeout: 2, desconocido: 1 };
    const ESPERA_MS  = { recursos: 12000, protocolo: 8000, timeout: 6000, desconocido: 4000 };

    // Tareas de fondo: fallan rápido sin reintentos ni spam
    // Solo limpian Chrome zombie para no dejar residuos y lanzan el error
    if (background) {
      if (!DEFINITIVOS.includes(tipo)) await autoReparar(`bg-silencioso:${tipo}`);
      console.log(`🔕 [bg] Error ${tipo} ignorado silenciosamente — próximo ciclo reintentará`);
      throw e;
    }

    const maxReintentos = REINTENTOS[tipo] || 0;
    const esperaBase    = ESPERA_MS[tipo]  || 4000;

    if (!DEFINITIVOS.includes(tipo) && intentos < maxReintentos) {
      const espera = esperaBase * (intentos + 1); // backoff: 12s, 24s, 36s, 48s...
      console.log(`🔧 [${tipo}] Auto-reparando... reintento ${intentos + 1}/${maxReintentos} en ${espera / 1000}s`);
      await autoReparar(`${tipo} — intento ${intentos + 1}`);
      await new Promise(r => setTimeout(r, espera));
      return crearBrowserLogueado(intentos + 1, opciones); // reintento automático
    }

    // ── Todos los reintentos agotados → notificar UNA vez con cooldown ──
    if (tipo === 'credenciales') {
      _notificarError('credenciales',
        '🔑 *Error VectorPOS:* Credenciales inválidas.\nRevisa VECTORPOS_USER y VECTORPOS_PASS en Render → Environment.');
    } else if (tipo === 'servidor_caido') {
      _notificarError('servidor_caido',
        '🔴 *VectorPOS no responde.* Puede estar caído.\nVerifica en https://pos.vectorpos.com.co');
    } else if (tipo === 'recursos') {
      _fallosChromeSeguidos++;
      console.warn(`⚠️ Fallos Chrome seguidos: ${_fallosChromeSeguidos}/${_MAX_FALLOS_ANTES_REINICIO}`);
      if (_fallosChromeSeguidos >= _MAX_FALLOS_ANTES_REINICIO) {
        // Demasiados fallos rápidos → reiniciar inmediatamente
        console.error('🔁 Demasiados fallos de Chrome — reiniciando proceso ahora...');
        try {
          _notificarError('reinicio', '🔁 Reiniciando el bot (Chrome sin recursos). Vuelvo en ~30 seg.');
        } catch(_) {}
        setTimeout(() => process.exit(1), 3000);
        return;
      }
      _notificarError('recursos',
        `💾 *Sin recursos* — Chromium no pudo iniciar después de ${maxReintentos} intentos.\n⏳ Iniciando recuperación automática cada 2 minutos...`);
      _iniciarRecuperacionRecursos(); // bucle autónomo hasta recuperarse
    } else if (tipo === 'protocolo') {
      _notificarError('protocolo',
        `⚙️ *Timeout de protocolo CDP* después de ${maxReintentos} reintentos.\nUsa /reconectar o espera unos minutos.`);
    } else if (tipo === 'timeout') {
      _notificarError('timeout',
        `⏱️ *Timeout de conexión* a VectorPOS después de ${maxReintentos} reintentos.\nEl sistema se recuperará solo en el próximo intento.`);
    }

    throw e;
  }
}

// ──────────────────────────────────────────────
// RECUPERACIÓN AUTÓNOMA DE RECURSOS (Cannot fork)
// Se activa cuando se agotan todos los reintentos.
// Intenta cada 2 minutos hasta 10 min. Si no lo logra, reinicia el proceso.
// ──────────────────────────────────────────────
function _iniciarRecuperacionRecursos() {
  if (_enRecuperacionRecursos) return; // ya hay un bucle corriendo
  _enRecuperacionRecursos = true;
  console.log('🔄 Iniciando bucle de recuperación autónoma de recursos...');

  const INTERVALO_MS  = 2 * 60 * 1000; // cada 2 minutos
  const MAX_INTENTOS  = 5;             // hasta 10 minutos, luego reinicia
  let intentoRec = 0;

  const ciclo = setInterval(async () => {
    intentoRec++;
    console.log(`🔄 Recuperación recursos: intento ${intentoRec}/${MAX_INTENTOS}`);

    await autoReparar(`recuperacion-autonoma-${intentoRec}`);
    await new Promise(r => setTimeout(r, 2000)); // dar tiempo al SO

    // Probar lanzar Chrome
    let browser = null;
    try {
      await _matarChromesZombie();
      await new Promise(r => setTimeout(r, 1000));
      browser = await puppeteer.launch({
        headless: true, args: PUPPETEER_ARGS,
        protocolTimeout: 60000, timeout: 45000,
      });
      await browser.close();

      // Éxito → notificar y detener bucle
      clearInterval(ciclo);
      _enRecuperacionRecursos = false;
      console.log('✅ Recuperación autónoma exitosa — Chrome vuelve a funcionar');
      _notificarError('recuperado', '✅ VectorPOS de nuevo disponible.');
    } catch(e) {
      if (browser) try { await browser.close(); } catch(_) {}
      console.warn(`⚠️ Recuperación intento ${intentoRec} fallida:`, e.message);

      if (intentoRec >= MAX_INTENTOS) {
        clearInterval(ciclo);
        _enRecuperacionRecursos = false;
        console.error('🔁 Recuperación agotada — reiniciando proceso para limpiar recursos...');
        try {
          _notificarError('reinicio', '🔁 Reiniciando el bot (Chrome no se recuperó en 10 min). Vuelvo en ~30 seg.');
        } catch(_) {}
        // Esperar que el mensaje llegue, luego salir
        setTimeout(() => process.exit(1), 3000);
      }
    }
  }, INTERVALO_MS);
}

// ──────────────────────────────────────────────
// EXTRAER VENTAS GENERALES (por día)
// ──────────────────────────────────────────────

async function extraerVentasGenerales(page, fechaInicial, fechaFinal) {
  const url = `${BASE}/index.php?r=ventas%2Fgeneral&idSyA=${ID_SYA}&fechaInicial=${fechaInicial}&fechaFinal=${fechaFinal}&tipo=dia`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForFunction(() => document.querySelectorAll('table tr').length > 2, { timeout: 12000 }).catch(() => {});
  await new Promise(r => setTimeout(r, 800));

  const filas = await page.evaluate(() => {
    const rows = [];
    const tabla = document.querySelector('table');
    if (!tabla) return rows;
    tabla.querySelectorAll('tr').forEach(row => {
      const cells = [...row.querySelectorAll('td,th')].map(c => c.innerText.trim().replace(/\s+/g, ' '));
      rows.push(cells);
    });
    return rows;
  });

  return require('./lectura-pos').filasVentasGenerales(filas);
}

// ──────────────────────────────────────────────
// EXTRAER VENTAS POR CAJERO
// ──────────────────────────────────────────────

async function extraerVentasCajero(page, fechaInicial, fechaFinal) {
  const url = `${BASE}/index.php?r=ventas%2Fcajero&idSyA=${ID_SYA}&fechaInicial=${fechaInicial}&fechaFinal=${fechaFinal}`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForFunction(() => document.querySelectorAll('table tr').length > 2, { timeout: 12000 }).catch(() => {});
  await new Promise(r => setTimeout(r, 800));

  const filas = await page.evaluate(() => {
    const rows = [];
    const tabla = document.querySelector('table');
    if (!tabla) return rows;
    tabla.querySelectorAll('tr').forEach(row => {
      const cells = [...row.querySelectorAll('td,th')].map(c => c.innerText.trim().replace(/\s+/g, ' '));
      rows.push(cells);
    });
    return rows;
  });

  // Detectar índices de columnas desde la fila de cabecera
  let colCajero   = 0;
  let colTickets  = 2;
  let colEfectivo = 3;
  let colBanc     = 4;
  let colNequi    = 5;
  let colTotal    = -1; // -1 = usar última columna

  for (const fila of filas) {
    if (fila[0] === 'Cajero' || fila[0] === 'cajero') {
      const h = fila.map(c => c.toLowerCase());
      const iTickets  = h.findIndex(c => c.includes('ticket') || c.includes('trans') || c.includes('fact'));
      const iEfectivo = h.findIndex(c => c.includes('efectivo'));
      const iBanc     = h.findIndex(c => c.includes('banc') || c.includes('colombia'));
      const iNequi    = h.findIndex(c => c.includes('nequi'));
      const iTotal    = h.lastIndexOf('total');  // la ÚLTIMA columna "Total"
      if (iTickets  > 0) colTickets  = iTickets;
      if (iEfectivo > 0) colEfectivo = iEfectivo;
      if (iBanc     > 0) colBanc     = iBanc;
      if (iNequi    > 0) colNequi    = iNequi;
      colTotal = iTotal > 0 ? iTotal : fila.length - 1;
      break;
    }
  }

  // Si no se detectó la cabecera, usar la última columna como total
  const usarUltimaCol = colTotal < 0;

  const cajeros = [];
  for (const fila of filas) {
    if (!fila[0] || fila[0] === 'Cajero' || fila[0] === 'cajero' || fila[0] === 'Total') continue;
    const iTotal = usarUltimaCol ? fila.length - 1 : colTotal;

    cajeros.push({
      cajero:      fila[colCajero] || '',
      tickets:     parseInt(fila[colTickets]) || 0,
      efectivo:    parsearMonto(fila[colEfectivo]),
      bancolombia: parsearMonto(fila[colBanc]),
      nequi:       parsearMonto(fila[colNequi]),
      total:       parsearMonto(fila[iTotal]),
    });
  }

  // Agrupar por cajero (puede haber múltiples filas por cajero)
  const porCajero = {};
  for (const c of cajeros) {
    if (!c.cajero) continue;
    if (!porCajero[c.cajero]) {
      porCajero[c.cajero] = { cajero: c.cajero, tickets: 0, efectivo: 0, bancolombia: 0, nequi: 0, total: 0 };
    }
    porCajero[c.cajero].tickets     += c.tickets;
    porCajero[c.cajero].efectivo    += c.efectivo;
    porCajero[c.cajero].bancolombia += c.bancolombia;
    porCajero[c.cajero].nequi       += c.nequi;
    porCajero[c.cajero].total       += c.total;
  }

  const agrupados = Object.values(porCajero);
  for (const c of agrupados) {
    // Si total = 0 pero hay medios de pago, recalcular
    if (c.total === 0 && (c.efectivo + c.bancolombia + c.nequi) > 0) {
      c.total = c.efectivo + c.bancolombia + c.nequi;
    }
    // Si nequi ≈ total y efectivo+bancolombia ya cubre el total,
    // significa que nequi capturó la columna del total por error → corregir
    if (c.nequi > 0 && Math.abs(c.nequi - c.total) < 1 && (c.efectivo + c.bancolombia) > 0) {
      c.nequi = Math.max(0, c.total - c.efectivo - c.bancolombia);
    }
  }

  return agrupados.sort((a, b) => b.total - a.total);
}

// ──────────────────────────────────────────────
// MONITOREO PRINCIPAL
// ──────────────────────────────────────────────

// El último resultado del mes se guarda unos minutos: los reportes que lo piden
// seguido (general, panel web, gráficas) lo reutilizan en vez de abrir otro navegador,
// y si ya hay una lectura en curso esperan esa misma.
let _mesCache = null;      // { at, datos }
let _mesEnCurso = null;    // promesa de la lectura actual

async function monitorearVentasDiarias() {
  if (_mesEnCurso) return _mesEnCurso;
  _mesEnCurso = _leerVentasDiarias()
    .then(d => { if (d) _mesCache = { at: Date.now(), datos: d }; return d; })
    .finally(() => { _mesEnCurso = null; });
  return _mesEnCurso;
}

/** Igual que monitorearVentasDiarias, pero acepta una lectura de hace menos de maxEdadMs */
async function ventasDiariasRecientes(maxEdadMs = 5 * 60 * 1000) {
  if (_mesCache && Date.now() - _mesCache.at < maxEdadMs) {
    console.log(`📊 Ventas del mes desde memoria (hace ${Math.round((Date.now() - _mesCache.at) / 1000)} s)`);
    return _mesCache.datos;
  }
  return monitorearVentasDiarias();
}

async function _leerVentasDiarias() {
  console.log('\n🔍 Iniciando monitoreo VectorPOS...');
  const hoy = fechaHoy();
  const inicioMes = fechaInicioMes();

  let browser = null;
  try {
    const { browser: b, page } = await crearBrowserLogueado();
    browser = b;

    // Datos de hoy — usamos cajeros como fuente principal (ventas/general
    // puede retornar vacío para rangos cortos por formato de fecha en VectorPOS)
    const cajerosHoy = await extraerVentasCajero(page, hoy, hoy);
    let totalHoy     = cajerosHoy.reduce((s, c) => s + c.total,   0);
    const ticketsHoy = cajerosHoy.reduce((s, c) => s + c.tickets, 0);
    // Con la caja abierta, "por cajero" y "ventas generales" todavía no muestran lo de hoy;
    // "venta por producto" sí lo muestra en vivo.
    let hoyEnVivo = false;
    if (totalHoy === 0) {
      const prodHoy = await extraerVentasProducto(page, hoy, hoy).catch(() => []);
      const t = prodHoy.reduce((s, p) => s + (p.valor || 0), 0);
      if (t > 0) { totalHoy = Math.round(t); hoyEnVivo = true; }
    }
    console.log(`✅ Hoy: $${totalHoy.toLocaleString('es-CO')} | ${ticketsHoy} tickets${hoyEnVivo ? ' (caja abierta: por producto)' : ''}`);

    // Guardar en Supabase
    if (totalHoy > 0) {
      await db.guardarDatosPOS({
        fecha: hoy,
        total_dia: totalHoy,
        num_transacciones: ticketsHoy,
        raw_data: { cajerosHoy },
      });
    }

    // Acumulado del mes
    const ventasMes = await extraerVentasGenerales(page, inicioMes, hoy);
    const hoyEnMes = ventasMes.filter(v => v.fecha === hoy).reduce((s, v) => s + v.totalVentas, 0);
    // Si el mes aún no trae lo de hoy (caja abierta), se suma lo vendido hoy
    const totalMes = ventasMes.reduce((s, v) => s + v.totalVentas, 0) + (hoyEnMes === 0 ? totalHoy : 0);
    console.log(`📅 Mes acumulado: $${totalMes.toLocaleString('es-CO')}`);

    // Guardar acumulado del mes en config para que el inicio lo muestre sin Chrome
    if (totalMes > 0) {
      try {
        await db.guardarConfig('mes_acumulado', JSON.stringify({
          total: totalMes,
          mes: hoy.slice(0, 7), // ej: "2026-06"
          fecha: hoy,
        }));
      } catch(_) {}
    }

    // Cajeros del mes
    const cajerosMes = await extraerVentasCajero(page, inicioMes, hoy);
    console.log(`👥 Cajeros: ${cajerosMes.length} encontrados`);

    await browser.close();
    browser = null;

    return {
      hoy: { fecha: hoy, total: totalHoy, tickets: ticketsHoy, enVivo: hoyEnVivo },
      totalMes,
      cajerosMes,
      meta: META_MENSUAL,
      porcentajeMeta: Math.min(100, ((totalMes / META_MENSUAL) * 100)).toFixed(1),
      faltan: Math.max(0, META_MENSUAL - totalMes),
      diasTranscurridos: new Date().getDate(),
      diasRestantes: calcularDiasRestantes(),
      promedioNecesario: calcularPromedioNecesario(totalMes),
      promedioAlcanzado: totalMes / new Date().getDate(),
    };

  } catch (e) {
    console.error('❌ Error en monitoreo VectorPOS:', e.message);
    if (browser) try { await browser.close(); } catch(_) {}
    return null;
  }
}

// ──────────────────────────────────────────────
// GENERAR MENSAJE WHATSAPP
// ──────────────────────────────────────────────

function generarMensajeMeta(datos) {
  if (!datos) {
    return '⚠️ No se pudo conectar a VectorPOS. Verifica las credenciales en el .env';
  }

  const { hoy, totalMes, cajerosMes, meta, porcentajeMeta, faltan, diasTranscurridos, diasRestantes, promedioNecesario, promedioAlcanzado } = datos;

  // Barra de progreso
  const pct = Math.round(parseFloat(porcentajeMeta));
  const barraLlena = Math.round(pct / 10);
  const barra = '🟢'.repeat(barraLlena) + '⚪'.repeat(10 - barraLlena);

  let emoji = pct >= 80 ? '🟢' : pct >= 50 ? '🟡' : pct >= 25 ? '🟠' : '🔴';

  // Ranking cajeros: VectorPOS reparte por cajero al cerrar la caja, así que el % va sobre lo ya repartido
  const medallas = ['🥇', '🥈', '🥉'];
  const baseCajeros = cajerosMes.reduce((t, c) => t + c.total, 0);
  const rankingCajeros = cajerosMes.map((c, i) => {
    const m = medallas[i] || `${i + 1}.`;
    const pctMes = baseCajeros > 0 ? ((c.total / baseCajeros) * 100).toFixed(0) : 0;
    return `${m} *${c.cajero}*\n   💰 $${c.total.toLocaleString('es-CO')} (${pctMes}%) | 🎫 ${c.tickets} tickets`;
  }).join('\n\n');
  // Promedio de los días ya cerrados: el día de hoy va a medias y bajaría el promedio
  const abierto = hoy.enVivo && diasTranscurridos > 1;
  const promedioCerrado = abierto ? (totalMes - hoy.total) / (diasTranscurridos - 1) : promedioAlcanzado;
  const sinRepartir = Math.max(0, totalMes - baseCajeros);
  const notaCajeros = cajerosMes.length && sinRepartir > 0 && hoy.enVivo
    ? `\n_Los ${'$' + sinRepartir.toLocaleString('es-CO')} de hoy se reparten por cajero al cerrar la caja._` : '';

  return `${emoji} *VENTAS VECTORPOS - ${hoy.fecha}*

💵 *Hoy:* $${hoy.total.toLocaleString('es-CO')} ${hoy.enVivo ? '(caja abierta)' : `(${hoy.tickets} tickets)`}

📊 *Mes (${diasTranscurridos} días):*
${barra} ${porcentajeMeta}%
💰 $${totalMes.toLocaleString('es-CO')} / $${meta.toLocaleString('es-CO')}
📉 Promedio/día: $${Math.round(promedioCerrado).toLocaleString('es-CO')}${abierto ? ` (${diasTranscurridos - 1} días cerrados)` : ''}
🎯 Meta/día necesaria: $${Math.round(promedioNecesario).toLocaleString('es-CO')}
⏳ Faltan: $${faltan.toLocaleString('es-CO')} en ${diasRestantes} días

👥 *RANKING CAJEROS DEL MES:*
${rankingCajeros || '(sin datos)'}${notaCajeros}

─────────────────
🤖 _Asistente de Chu Vanegas_`;
}

// ──────────────────────────────────────────────
// UTILIDADES
// ──────────────────────────────────────────────

function calcularDiasRestantes() {
  const hoy = new Date();
  const ultimoDia = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0).getDate();
  return Math.max(1, ultimoDia - hoy.getDate() + 1); // incluye hoy (el día sigue vendiendo)
}

function calcularPromedioNecesario(totalActual) {
  const restantes = calcularDiasRestantes();
  return Math.max(0, (META_MENSUAL - totalActual) / restantes);
}

// ──────────────────────────────────────────────
// VENTAS POR PRODUCTO (participación)
// ──────────────────────────────────────────────

async function extraerVentasProducto(page, fechaInicial, fechaFinal) {
  const url = `${BASE}/index.php?r=ventas%2FproductoParticipacion&idSyA=${ID_SYA}&fechaInicial=${fechaInicial}&fechaFinal=${fechaFinal}`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForFunction(() => document.querySelectorAll('table tr').length > 2, { timeout: 12000 }).catch(() => {});
  await new Promise(r => setTimeout(r, 800));

  const filas = await page.evaluate(() => {
    const rows = [];
    document.querySelectorAll('table tr').forEach(tr => {
      const cells = [...tr.querySelectorAll('td,th')].map(c => c.innerText.trim().replace(/\s+/g, ' '));
      if (cells.length > 0) rows.push(cells);
    });
    return rows;
  });

  return require('./lectura-pos').filasVentasProducto(filas);
}

// ──────────────────────────────────────────────
// ALERTAS DE INVENTARIO
// ──────────────────────────────────────────────

// app.vectorpos.com.co = SPA launcher (solo links de ayuda/YouTube, sin inventario real)
// master.vectorpos.com.co = sistema Yii2 real (mismo patrón que pos.vectorpos.com.co)
const APP_BASE        = 'https://app.vectorpos.com.co';

// ── Umbrales de alerta por categoría ──
// ESENCIAS (M/F/U) → óptimo >300g, crítico ≤200g
// REPLICA 1.1 / ORIGINALES → solo alertar si saldo = 0
// ENVASE → NO alerta general; solo productos específicos (ver UMBRALES_PRODUCTO)
// INSUMOS VARIOS (alcohol) → alerta < 500, SIN restock
// CREMA CORPORAL → alerta < 10
const UMBRALES = {
  'ESENCIAS M':      { alerta: 300, critico: 200, medida: 'gr', restock: true  },
  'ESENCIAS F':      { alerta: 300, critico: 200, medida: 'gr', restock: true  },
  'ESENCIAS U':      { alerta: 300, critico: 200, medida: 'gr', restock: true  },
  'ESENCIAS':        { alerta: 300, critico: 200, medida: 'gr', restock: true  }, // catch-all cuando no hay M/F/U
  'REPLICA 1.1':     { alerta: 1,   critico: 1,   medida: 'u',  restock: true  },
  'ORIGINALES':      { alerta: 1,   critico: 1,   medida: 'u',  restock: true  },
  'ENVASE':          { alerta: 50,  critico: 10,  medida: 'u',  restock: true  },
  'INSUMOS VARIOS':  { alerta: 500, critico: 100, medida: 'u',  restock: false },
  'CREMA CORPORAL':  { alerta: 10,  critico: 3,   medida: 'u',  restock: true  },
};

// ── Umbrales por producto específico (tienen prioridad sobre la categoría) ──
// Solo estos productos de ENVASE generan alertas
const UMBRALES_PRODUCTO = {
  'singler color 30ml': { alerta: 100, critico: 100, medida: 'u', restock: true },
};

// Alcohol: se compra por GALÓN (3.785 ml ≈ 2.990 g de alcohol).
// Mínimo a tener: ALCOHOL_MIN_GALONES (por defecto 1 galón).
const ML_POR_GALON = 3785;
const GR_POR_GALON = 2990;
function _umbralAlcohol(medida) {
  const m = (medida || '').toLowerCase();
  const porGalon = /^(gr|g\b|gramo)/.test(m) ? GR_POR_GALON : /^ml|mililit/.test(m) ? ML_POR_GALON : 1;
  const min = parseFloat(process.env.ALCOHOL_MIN_GALONES) || 1;
  return { alerta: Math.round(min * porGalon), critico: Math.round(min * porGalon / 2), medida: m || 'u',
           restock: true, compraPor: porGalon, unidadCompra: 'galón', unidadCompraPlural: 'galones' };
}

/**
 * Cuánto comprar de un producto y cuánto cuesta, en la unidad en que se compra.
 * Devuelve null si no aplica (sin costo, sin restock o ya está sobre el mínimo).
 */
function calcularReposicion(p) {
  const u = _getUmbral(p.nombre, p.medida, p.categoria);
  if (u.restock === false || !(p.costoUnidad > 0)) return null;
  const falta = Math.max(0, u.alerta - p.saldo);
  if (falta <= 0) return null;
  if (u.compraPor > 1) {
    const n = Math.ceil(falta / u.compraPor);
    const costo = Math.round(n * u.compraPor * p.costoUnidad);
    return { cantidad: n, costo, texto: `Comprar ${n} ${n === 1 ? u.unidadCompra : u.unidadCompraPlural}` };
  }
  return { cantidad: falta, costo: Math.round(falta * p.costoUnidad), texto: `Reponer ${falta}` };
}

const LIMITE_GRAMOS   = 300; // default gramos
const LIMITE_UNIDADES = 15;  // default unidades

/**
 * Retorna el umbral {alerta, critico} correcto para un producto.
 * Primero busca por nombre específico, luego por categoría.
 */
function _getUmbral(nombre, medida, categoria) {
  const nombreN = (nombre || '').toLowerCase();
  const cat     = (categoria || _inferirCategoria(nombre, medida)).toUpperCase().trim();

  // 1. Producto específico
  if (/\balcohol\b/.test(nombreN)) return _umbralAlcohol(medida);
  const prodKey = Object.keys(UMBRALES_PRODUCTO).find(k => nombreN.includes(k));
  if (prodKey) return UMBRALES_PRODUCTO[prodKey];

  // 2. Categoría
  const umbralCat = Object.entries(UMBRALES).find(([k]) => cat.includes(k));
  if (umbralCat) return umbralCat[1];

  // 3. Default por medida
  const esGramos = (medida || '').toLowerCase().match(/^(gr|g|ml)/);
  return { alerta: esGramos ? LIMITE_GRAMOS : LIMITE_UNIDADES, critico: esGramos ? 200 : 5 };
}

/**
 * Retorna emoji + texto de nivel según saldo real vs umbrales del producto.
 */
function getNivelAlerta(nombre, medida, saldo, categoria) {
  const cat = categoria || _inferirCategoria(nombre, medida);
  const nivel = require('./nivel-stock').nivelStock(saldo, _getUmbral(nombre, medida, categoria), cat);
  return { AGOTADO: '🚨 AGOTADO', 'CRÍTICO': '🔴 CRÍTICO', BAJO: '🟠 BAJO', OK: '🟢 OK' }[nivel];
}

/** Formatea un monto en pesos colombianos (enteros, sin decimales) */
function formatPesos(val) {
  return Math.round(val).toLocaleString('es-CO');
}


// Último diagnóstico de inventario — se llena cuando retorna 0 productos
let _ultimoDiagInventario = null;

// Catálogo capturado en la misma sesión que los saldos (evita abrir 2º browser)
let _ultimoCatalogoCapturado = null;

/** Retorna el último diagnóstico de inventario (para enviarlo al admin por Telegram) */
function obtenerDiagInventario() { return _ultimoDiagInventario; }

async function _obtenerSaldosBrutos() {
  // Timeout global: cierra el browser Y libera el semáforo si tarda >70s
  let _timeoutTimer = null;
  let _browserRef   = null;       // referencia para poder cerrar desde afuera

  const _timeoutPromise = new Promise((_, rej) => {
    _timeoutTimer = setTimeout(async () => {
      console.warn('⏱  Timeout inventario 120s — cerrando browser forzosamente');
      if (_browserRef) {
        try { await _browserRef.close(); } catch(_) {}
        _browserRef = null;
      }
      rej(new Error('Timeout inventario (120s)'));
    }, 120000);
  });

  // Wrapper que expone la referencia del browser
  const _implConRef = async () => {
    const result = await _obtenerSaldosBrutosImpl((b) => { _browserRef = b; });
    clearTimeout(_timeoutTimer);
    _browserRef = null;
    return result;
  };

  return Promise.race([_implConRef(), _timeoutPromise]);
}

async function _obtenerSaldosBrutosImpl(onBrowserReady) {
  _ultimoDiagInventario = null;
  const diag = [];
  let browser = null;
  try {
    browser = await lanzarBrowser();
    if (onBrowserReady) onBrowserReady(browser); // exponer ref para timeout externo
    const page = await browser.newPage();
    await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36');
    await page.setViewport({ width: 1280, height: 800 });

    // ── Interceptor XHR — activo solo después de click en "Cargar Lista" ──
    let saldosData = null;
    let _capturarXHR = false;
    let _mejorXHR    = null;  // guarda el array de saldos más grande
    let _catalogoXHR = null;  // guarda el array de productos con Categoria
    const xhrCapturadas = [];
    page.on('response', async res => {
      if (!_capturarXHR) return;
      const url = res.url();
      const ct  = res.headers()['content-type'] || '';
      // Capturar JSON, texto plano y otros (VectorPOS puede responder como text/html o text/plain)
      const esCapturableContentType = ct.includes('json') || ct.includes('text') || ct.includes('octet');
      if (!esCapturableContentType) return;
      xhrCapturadas.push(url.replace(APP_BASE, ''));
      try {
        const text = await res.text();
        // Intentar parsear como JSON
        let d = null;
        try { d = JSON.parse(text); } catch(_) {}
        const arr = d?.datos || d?.data || d?.rows || d?.items ||
                    d?.productos || d?.saldos || (Array.isArray(d) ? d : null);
        if (!arr?.length) return;
        const first = arr[0];
        const hasNombre = !!(first?.Nombre || first?.nombre || first?.NombreProducto || first?.name);
        const hasSaldo  = first?.['Saldo Actual'] !== undefined || first?.saldo !== undefined ||
                          first?.SaldoActual !== undefined || first?.stock !== undefined ||
                          first?.Cantidad !== undefined || first?.cantidad !== undefined;
        if (hasNombre) {
          console.log(`📡 XHR candidato: ${url.replace(APP_BASE,'')} (${arr.length} items, saldo=${hasSaldo})`);
          // SIEMPRE guardar el más grande — el primer XHR suele ser un widget
          // de "stock crítico" (2 items). La lista completa llega después.
          if (hasSaldo && arr.length > (_mejorXHR?.length || 0)) {
            console.log(`  ↳ Nuevo mejor XHR: ${arr.length} items (anterior: ${_mejorXHR?.length || 0})`);
            _mejorXHR = arr;
          } else if (!_mejorXHR && hasNombre) {
            _mejorXHR = arr; // cualquier cosa con nombre como fallback
          }
          // Detectar catálogo: cualquier XHR que tenga campo Categoria
          const hasCategoria = !!(first?.Categoria || first?.categoria ||
                                  first?.CATEGORIA || first?.Categoría);
          if (hasCategoria && arr.length > (_catalogoXHR?.length || 0)) {
            console.log(`  📦 Catálogo XHR: ${arr.length} items con Categoria`);
            _catalogoXHR = arr;
            // Log campos únicos de Area para entender M/F/U
            const areas = [...new Set(arr.map(p => p.Area || ''))].filter(Boolean).slice(0, 15);
            if (areas.length) console.log(`  📋 Áreas únicas catálogo: ${areas.join(' | ')}`);
            // Log muestra de esencias con su Area
            const muestraEs = arr.filter(p => (p.Categoria||'').startsWith('ESENCIAS')).slice(0, 5);
            muestraEs.forEach(p => console.log(`  🧪 "${p.Nombre}" Cat:"${p.Categoria}" Area:"${p.Area||''}" Med:"${p.Medida||''}"`));
          }
          // NO asignar saldosData aquí — esperar a que lleguen todos los XHR
          // y tomar el más grande al final de la espera
        }
      } catch(e) {}
    });

    // ── Login en app.vectorpos.com.co ──
    console.log('📌 Login en app.vectorpos.com.co...');
    await _loginApp(page, process.env.VECTORPOS_USER, process.env.VECTORPOS_PASS);
    const urlPostLogin = page.url();
    console.log(`📌 URL post-login: ${urlPostLogin}`);
    await new Promise(r => setTimeout(r, 3000));

    // ── 1. Eliminar popup/tour del DOM a la fuerza ──
    console.log('📌 Eliminando popups de bienvenida...');
    await page.evaluate(() => {
      // Opción nuclear: ocultar y eliminar TODOS los overlays/popups/tours
      const palabrasClave = ['modal','overlay','tour','intro','popup','backdrop',
                             'tooltip','popover','joyride','shepherd','welcome','bienvenid'];
      palabrasClave.forEach(cls => {
        document.querySelectorAll(`[class*="${cls}"], [id*="${cls}"]`).forEach(el => {
          if (el === document.body || el === document.documentElement) return;
          el.remove();
        });
      });
      // Restaurar scroll bloqueado por modales
      document.body.style.overflow   = 'auto';
      document.body.style.paddingRight = '0';
      document.documentElement.style.overflow = 'auto';
      document.body.classList.remove('modal-open','has-overlay','overflow-hidden');

      // Intentar también botones de cierre por si acaso
      [...document.querySelectorAll('button, a, span')].forEach(el => {
        const t = (el.innerText || el.textContent || '').trim();
        if (/^(×|✕|✖|x)$/i.test(t) || el.getAttribute('aria-label') === 'Close') el.click();
      });
    });
    // Escape key también
    await page.keyboard.press('Escape');
    await new Promise(r => setTimeout(r, 1000));

    // ── 2. Navegar a Inventario desde el menú principal ──
    console.log('📌 Buscando menú Inventario...');
    _capturarXHR = true; // activar captura ANTES de navegar

    const clickedInv = await page.evaluate((findClick) => {
      return eval(findClick)(['Inventario', 'inventario', 'INVENTARIO']);
    }, _JS_FIND_AND_CLICK);
    console.log(`📌 Click Inventario: ${clickedInv || 'no encontrado'}`);
    await new Promise(r => setTimeout(r, 3000));

    // ── 3. Buscar "Consultar saldos" o "Saldos" dentro del submenú ──
    const clickedSaldos = await page.evaluate((findClick) => {
      return eval(findClick)([
        'Consultar saldos', 'Consultar Saldos', 'Saldos', 'saldos',
        'Kardex', 'kardex', 'Stock', 'Existencias',
      ]);
    }, _JS_FIND_AND_CLICK);
    console.log(`📌 Click Saldos: ${clickedSaldos || 'no encontrado'}`);
    if (clickedSaldos) await new Promise(r => setTimeout(r, 3000));

    // ── 4. Seleccionar "Todos" en dropdown ──
    await page.evaluate(() => {
      document.querySelectorAll('select').forEach(sel => {
        const todos = [...sel.options].find(o => /todos|all|consolidado/i.test(o.text));
        if (todos) {
          sel.value = todos.value;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          sel.dispatchEvent(new Event('input',  { bubbles: true }));
        }
      });
    });
    await new Promise(r => setTimeout(r, 800));

    // ── 5. Click "Cargar Lista" — múltiples estrategias para SPAs ──
    // Primero loguear botones visibles para Railway (debug de click fallido)
    const btnDebug = await page.evaluate(() => {
      return [...document.querySelectorAll('button, input[type="button"], input[type="submit"], a.btn, [role="button"]')]
        .map(b => `"${(b.innerText||b.value||b.id||'').replace(/\s+/g,' ').trim().substring(0,25)}" id="${b.id||''}"`)
        .join(' | ');
    });
    console.log(`📌 [INV] Botones en DOM: ${btnDebug || '(ninguno)'}`);

    const clickResult = await page.evaluate(() => {
      const allBtns = [...document.querySelectorAll('button, input[type="button"], input[type="submit"], a.btn, [role="button"]')];

      // PRIO 1: por ID (patrón VectorPOS conocido)
      const byId = document.querySelector(
        '#btnCargar, #btnBuscar, #btnConsultar, #btnVer, ' +
        '[id*="Cargar"], [id*="cargar"], [id*="Buscar"], [id*="buscar"]'
      );
      if (byId) {
        byId.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        byId.click();
        return `id:${byId.id || byId.tagName}`;
      }

      // PRIO 2: texto que contenga 'carg', 'buscar', 'ver saldo', 'filtrar'
      const byText = allBtns.find(el => {
        const t = (el.innerText || el.value || el.textContent || '')
                   .replace(/\s+/g,' ').trim().toLowerCase();
        return t.includes('carg') || t.includes('buscar lista') || t.includes('ver saldo') ||
               t.includes('filtrar') || t === 'buscar';
      });
      if (byText) {
        byText.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        byText.dispatchEvent(new MouseEvent('mouseup',   { bubbles: true, cancelable: true }));
        byText.dispatchEvent(new MouseEvent('click',     { bubbles: true, cancelable: true }));
        byText.click();
        return `text:"${(byText.innerText||byText.value||'').replace(/\s+/g,' ').trim().substring(0,30)}"`;
      }

      // PRIO 3: botón primary/success que no sea cancel/cerrar
      const primary = allBtns.find(el => {
        const cls = el.className || '';
        return /btn-primary|btn-success|btn-info/.test(cls) &&
               !/(cancel|cerrar|close|back|volver|nuevo|agregar|add)/i.test(el.innerText || '');
      });
      if (primary) {
        primary.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        primary.click();
        return `primary:"${(primary.innerText||'').replace(/\s+/g,' ').trim().substring(0,30)}"`;
      }

      // PRIO 4: CUALQUIER botón visible (a veces el único botón es "Cargar")
      const visible = allBtns.find(el => {
        const s = window.getComputedStyle(el);
        return s.display !== 'none' && s.visibility !== 'hidden' && el.offsetParent !== null;
      });
      if (visible) {
        visible.click();
        return `any:"${(visible.innerText||visible.value||'').replace(/\s+/g,' ').trim().substring(0,30)}"`;
      }
      return null;
    });
    console.log(`📌 Click CargarLista: ${clickResult || 'no encontrado'}`);

    // Fallback: Puppeteer native click si el evaluate no encontró nada
    if (!clickResult) {
      try {
        // Intentar selector directo
        const sel = await page.$('#btnCargar, #btnBuscar, button');
        if (sel) {
          await sel.click();
          console.log('📌 Puppeteer native click ejecutado');
        }
      } catch(e) {
        console.log('📌 Puppeteer click fallback falló:', e.message);
      }
    }

    // ── 6. Esperar que la tabla se llene (waitForFunction + timeout fijo) ──
    try {
      await page.waitForFunction(
        () => document.querySelectorAll('table tbody tr').length > 5,
        { timeout: 15000, polling: 800 }
      );
      console.log('✅ Tabla DOM lista');
    } catch(e) {
      console.log('⚠️ Tabla no apareció en 15s — esperando XHR adicional...');
      await new Promise(r => setTimeout(r, 5000));
    }

    // ── 7. Tomar datos: primero DOM (más confiable), XHR como secundario ──
    console.log(`📌 XHR acumulado: ${_mejorXHR?.length || 0} items`);
    const rowsDom = await _leerTablaInventario(page);
    console.log(`📊 Tabla DOM: ${rowsDom.length} filas`);

    if (rowsDom.length > 5) {
      saldosData = rowsDom;
      console.log(`✅ Usando tabla DOM: ${rowsDom.length} productos`);
    } else if (_mejorXHR?.length > 5) {
      saldosData = _mejorXHR;
      console.log(`✅ Usando XHR: ${_mejorXHR.length} productos`);
    } else if (rowsDom.length > 0) {
      saldosData = rowsDom;
    }

    // ── 8. Navegar a "Productos" en la misma sesión para obtener categorías ──
    if (saldosData && saldosData.length > 5 && !_catalogoXHR) {
      try {
        console.log('📦 Buscando catálogo → navegando a Productos...');
        // Click en "Productos" del submenú de Inventario
        const clickedProd = await page.evaluate((findClick) => {
          return eval(findClick)(['Productos', 'productos', 'Lista Productos', 'Artículos', 'Articulos']);
        }, _JS_FIND_AND_CLICK);
        console.log(`📌 Click Productos: ${clickedProd || 'no encontrado'}`);

        if (clickedProd) {
          await new Promise(r => setTimeout(r, 1500));

          // Click Cargar Lista — mismas prioridades que saldos
          const cargarProd = await page.evaluate(() => {
            const byId = document.querySelector(
              '#btnCargar, #btnBuscar, [id*="Cargar"], [id*="cargar"]'
            );
            if (byId) { byId.dispatchEvent(new MouseEvent('click',{bubbles:true})); byId.click(); return `id:${byId.id}`; }
            const btn = [...document.querySelectorAll('button,[role="button"],a.btn')]
              .find(b => (b.innerText||b.value||'').replace(/\s+/g,' ').trim().toLowerCase().includes('carg'));
            if (btn) { btn.dispatchEvent(new MouseEvent('click',{bubbles:true})); btn.click(); return `text:"${(btn.innerText||'').trim().substring(0,20)}"`; }
            return null;
          });
          console.log(`📌 Click CargarProductos: ${cargarProd || 'no encontrado'}`);

          // Esperar XHR con Categoria (hasta 12s, pero sale apenas llega: suele ser inmediato)
          for (let t = 0; t < 24 && !(_catalogoXHR?.length > 5); t++) await new Promise(r => setTimeout(r, 500));
          if (_catalogoXHR?.length > 5) await new Promise(r => setTimeout(r, 1000)); // por si llega otra página
          console.log(`📦 Catálogo capturado: ${_catalogoXHR?.length || 0} productos con Categoria`);
          if (_catalogoXHR?.[0]) console.log('📋 Campos catálogo:', Object.keys(_catalogoXHR[0]).join(', '));
        }
      } catch(e) {
        console.log('⚠️ Catálogo Productos fallido (no crítico):', e.message);
      }
    }

    // Guardar catálogo en variable de módulo para consultarTodoInventario
    _ultimoCatalogoCapturado = _catalogoXHR || null;

    // Screenshot del estado actual (para diagnóstico si hay pocos productos)
    try {
      const buf1 = await page.screenshot({ fullPage: false });
      const p1   = `/tmp/inv_state_${Date.now()}.png`;
      require('fs').writeFileSync(p1, buf1);
      if (typeof _notificadorFoto === 'function') {
        _notificadorFoto(p1, `📦 Estado inventario: ${_mejorXHR?.length || 0} XHR items | ${page.url().replace(APP_BASE,'')}`).catch(() => {});
      }
    } catch(_) {}

    // Si aún no hay datos: diagnóstico del menú visible
    if (!saldosData || saldosData.length < 5) {
      const menuTexto = await page.evaluate(() =>
        [...document.querySelectorAll('nav a, .sidebar a, .menu a, [class*="menu"] a, [class*="nav"] a, li a, .navbar a')]
          .map(a => a.innerText.trim()).filter(t => t.length > 1 && t.length < 40).slice(0, 30)
      );
      if (menuTexto.length) diag.push(`*Menú visible:*\n\`${menuTexto.join(' | ').substring(0, 400)}\``);
    }

    let saldos = Array.isArray(saldosData) ? saldosData : [];
    console.log(`📊 Inventario final: ${saldos.length} productos`);
    if (saldos[0]) console.log('📋 Campos:', Object.keys(saldos[0]).join(', '));

    if (saldos.length < 10) {
      const diagTxt = `⚠️ *Inventario: ${saldos.length} productos*\n` +
        `XHR acumulado: ${_mejorXHR?.length || 0} items\n${diag.join('\n')}`;
      _ultimoDiagInventario = diagTxt;
      _notificarError('inv_diag', diagTxt);
    } else {
      _ultimoDiagInventario = null;
    }

    await browser.close();
    browser = null;
    return saldos.length ? saldos : [];

  } catch (e) {
    console.error('❌ Error _obtenerSaldosBrutos:', e.message);
    _ultimoDiagInventario = `🔍 *DIAGNÓSTICO INVENTARIO*\n\nError: \`${e.message}\``;
    if (browser) await browser.close().catch(() => {});
    return null;
  }
}

/** Lee la tabla de inventario de la página actual (columnas dinámicas por cabecera) */
async function _leerTablaInventario(page) {
  return await page.evaluate(() => {
    const rows = [];
    // Buscar cabeceras para mapear columnas
    const thEls = document.querySelectorAll('table thead th, table tr th');
    const headers = [...thEls].map(th => th.innerText.trim().toLowerCase());

    const iNombre = headers.findIndex(h => /nombre|producto|articulo/i.test(h));
    const iSaldo  = headers.findIndex(h => /saldo.actual|saldo$/i.test(h));
    const iMedida = headers.findIndex(h => /medida|unidad/i.test(h));
    const iCosto  = headers.findIndex(h => /costo.unidad|costo$/i.test(h));

    document.querySelectorAll('table tbody tr').forEach(tr => {
      const cells = [...tr.querySelectorAll('td')].map(td => td.innerText.trim());
      if (cells.length < 2) return;
      const nombre = cells[iNombre >= 0 ? iNombre : 0] || '';
      if (!nombre || /^\d+$/.test(nombre) || nombre.length < 2) return;
      rows.push({
        Nombre:        nombre,
        'Saldo Actual': cells[iSaldo  >= 0 ? iSaldo  : 1] || '0',
        Medida:        cells[iMedida >= 0 ? iMedida : 2] || '',
        'Costo Unidad': cells[iCosto  >= 0 ? iCosto  : 3] || '',
      });
    });
    return rows;
  });
}

/**
 * Obtiene el catálogo completo de productos (Nombre, Categoría, Costo)
 * desde pos.vectorpos.com.co usando el login probado.
 * Si no hay catálogo, `consultarTodoInventario` usa _inferirCategoria como fallback.
 */
async function _obtenerCatalogoProductos() {
  let browser = null;
  try {
    const sesion = await crearBrowserLogueado();
    browser = sesion.browser;
    const page  = sesion.page;

    let catalogoData = null;
    page.on('response', async res => {
      if (catalogoData) return;
      const url = res.url();
      const ct  = res.headers()['content-type'] || '';
      if (!ct.includes('json')) return;
      if ((url.includes('producto') || url.includes('articulo') || url.includes('item') ||
           url.includes('kardex') || url.includes('inventario')) &&
          (url.includes('lista') || url.includes('index') || url.includes('get') || url.includes('all') || url.includes('saldo'))) {
        try {
          const text = await res.text();
          const d = JSON.parse(text);
          const arr = d?.datos || d?.data || d?.items || (Array.isArray(d) ? d : null);
          if (arr?.length > 10 && (arr[0]?.Nombre || arr[0]?.nombre)) {
            console.log(`📦 Catálogo XHR: ${url.replace(BASE,'')} (${arr.length} items)`);
            if (arr[0]) console.log('📋 Campos catálogo:', Object.keys(arr[0]).join(', '));
            catalogoData = arr;
          }
        } catch(e) {}
      }
    });

    // Probar rutas de catálogo/productos en pos
    const rutasCatalogo = [
      `${BASE}/index.php?r=producto/index`,
      `${BASE}/index.php?r=producto/listar`,
      `${BASE}/index.php?r=articulo/index`,
      `${BASE}/index.php?r=inventario/index`,
      `${BASE}/index.php?r=kardex/index`,
    ];

    for (const url of rutasCatalogo) {
      if (catalogoData) break;
      console.log(`📦 Catálogo → ${url.replace(BASE,'')}`);
      try {
        await page.goto(url, { waitUntil: 'networkidle2', timeout: 15000 });
        await new Promise(r => setTimeout(r, 3000));
        // Intentar click en "Cargar"
        await page.evaluate(() => {
          const btn = document.querySelector('#btnCargar,#btnBuscar,#btnConsultar') ||
            [...document.querySelectorAll('button')].find(b => /cargar|buscar/i.test(b.innerText));
          if (btn) btn.click();
        });
        await new Promise(r => setTimeout(r, 2000));
      } catch(e) { /* ignorar */ }
    }

    await browser.close();
    browser = null;
    return catalogoData;
  } catch(e) {
    console.error('❌ Error catálogo productos:', e.message);
    if (browser) await browser.close().catch(() => {});
    return null;
  }
}

/**
 * Infiere la categoría de un producto a partir de su nombre y medida,
 * cuando el catálogo del POS no provee esa información.
 * - Si medida es gr/g/ml → ESENCIAS
 * - Si medida es u/und/unidad → ORIGINALES (botella entera, no fraccionada)
 * - Palabras clave específicas tienen prioridad sobre la medida
 */
/**
 * Normaliza categorías específicas de VectorPOS que no coinciden
 * con nuestras categorías internas. Llamar DESPUÉS de obtener la
 * categoría del catálogo.
 */
function _normalizarCategoriaVectorPOS(cat) {
  const c = (cat || '').toUpperCase().trim();
  // Esencias adicionales → ESENCIAS (fragrancias medidas en gramos)
  if (c === 'ADICIONAL' || c === 'ADICIONALES') return 'ESENCIAS';
  // Splash → ORIGINALES (producto terminado, unidades)
  if (c === 'SPLASH') return 'ORIGINALES';
  // Aerosoles → ORIGINALES (perfumes terminados en aerosol)
  if (c === 'PERFUMES EN AEROSOL' || c === 'AEROSOL') return 'ORIGINALES';
  return cat; // sin cambios para ESENCIAS M/F/U, ENVASE, REPLICA 1.1, etc.
}

function _inferirCategoria(nombre, medida = '') {
  const n = nombre.toLowerCase();
  const m = medida.toLowerCase().trim();

  // 1. Palabras clave explícitas (prioridad máxima)
  if (n.includes('original')) return 'ORIGINALES';
  if (n.includes(' 1.1') || n.endsWith('1.1')) return 'REPLICA 1.1';
  if (['crema','locion','loción','mantequilla','corporal','body'].some(k => n.includes(k))) return 'CREMA CORPORAL';
  if (['alcohol','gramera','insumo','tapón','tapon'].some(k => n.includes(k))) return 'INSUMOS VARIOS';
  const kwEnvase = [
    'envase','tapa plana','tapa bala','singler','beirut','bomba','cartier','frasco',
    'botella','perfumero','maletín','maletin','star w','venecia','roma ',
    'paris ','london','empire','oval','redondo','cuadrado','roll on',
    'rollon','atomizador','dispensador',
  ];
  if (kwEnvase.some(kw => n.includes(kw))) return 'ENVASE';

  // 2. Usar medida para distinguir esencias (gr/ml) de unidades (originales)
  if (m === 'gr' || m === 'g' || m === 'ml' || m.startsWith('gr') || m.startsWith('ml')) return 'ESENCIAS';
  if (m === 'u' || m === 'und' || m === 'unidad' || m === 'unidades' || m.startsWith('u')) return 'ORIGINALES';

  return 'ESENCIAS'; // default
}

/**
 * Obtiene mapa {nombreNormalizado → categoria} desde el catálogo VectorPOS.
 * Usado para cruzar productos vendidos con su categoría real (ESENCIAS M/F/U, etc.)
 */
// Las categorías casi no cambian: el mapa se guarda 1 hora para no abrir el navegador cada vez.
let _mapaCategCache = null;   // { at, mapa } — lo llena la lectura del inventario (que sí trae el catálogo)
const MAPA_CATEG_MS = 12 * 3600_000; // las categorías casi nunca cambian
/** { 'nombre en minúscula': 'CATEGORÍA' } de todo el catálogo de VectorPOS */
async function obtenerCategoriaProductos() {
  if (_mapaCategCache && Date.now() - _mapaCategCache.at < MAPA_CATEG_MS) return _mapaCategCache.mapa;
  await consultarTodoInventario({ fresco: true }).catch(() => null);
  return _mapaCategCache?.mapa || {};
}
/** El catálogo que ya está en memoria (sin abrir VectorPOS); {} si todavía no se ha leído */
function mapaCategoriasEnMemoria() { return _mapaCategCache?.mapa || {}; }
function _guardarMapaCategorias(catalogo) {
  const mapa = require('./lectura-pos').mapaCategorias(catalogo);
  if (Object.keys(mapa).length) {
    _mapaCategCache = { at: Date.now(), mapa };
    console.log(`🗂️  Mapa categorías: ${Object.keys(mapa).length} productos`);
  }
}

/** Retorna TODOS los productos del inventario cruzando saldos + catálogo */
// El inventario de VectorPOS tarda 30-70 s en leerse. Se guarda unos minutos para que
// varias preguntas seguidas respondan al instante, y si ya hay una lectura en curso,
// las demás esperan esa misma en vez de abrir otro navegador.
const INV_CACHE_MS = (parseInt(process.env.INVENTARIO_CACHE_MIN, 10) || 10) * 60 * 1000;
let _invCache = null;        // { at, datos }
let _invEnCurso = null;      // promesa de la lectura actual

async function consultarTodoInventario({ fresco = false } = {}) {
  if (!fresco && _invCache && Date.now() - _invCache.at < INV_CACHE_MS) {
    console.log(`📦 Inventario desde memoria (hace ${Math.round((Date.now() - _invCache.at) / 1000)} s)`);
    return _invCache.datos;
  }
  if (_invEnCurso) return _invEnCurso;
  _invEnCurso = _leerInventarioCompleto()
    .then(d => { if (d && d.length) _invCache = { at: Date.now(), datos: d }; return d; })
    .catch(e => {
      // Si VectorPOS falla pero hay una lectura reciente (< 1 h), se usa esa
      if (_invCache && Date.now() - _invCache.at < 3600_000) {
        console.warn(`⚠️ Inventario: ${e.message} — uso la lectura de hace ${Math.round((Date.now() - _invCache.at) / 60000)} min`);
        return _invCache.datos;
      }
      throw e;
    })
    .finally(() => { _invEnCurso = null; });
  return _invEnCurso;
}

/** Hora de la última lectura de inventario (para avisar en los reportes) */
function edadInventario() { return _invCache ? Date.now() - _invCache.at : null; }

async function _leerInventarioCompleto() {
  console.log('\n📦 Consultando inventario completo...');

  // Ejecutar SECUENCIALMENTE para no bloquear el semáforo del browser
  // _obtenerSaldosBrutos navega también a "Productos" y deja el catálogo en
  // _ultimoCatalogoCapturado, evitando abrir un 2º browser para el catálogo.
  _ultimoCatalogoCapturado = null; // limpiar antes de la llamada
  const saldos = await _obtenerSaldosBrutos();
  if (!saldos) return null;

  // Usar catálogo capturado en la misma sesión; solo abrir 2º browser si falló
  const catalogo = _ultimoCatalogoCapturado || await _obtenerCatalogoProductos();
  _ultimoCatalogoCapturado = null; // resetear tras uso
  _guardarMapaCategorias(catalogo);

  // Filtrar productos de servicio (no son inventario físico)
  const esServicio = n => {
    const nl = (n || '').toLowerCase();
    return /adicional\s*gramo|adicional\s+\$|^recarga\s|^prepr?arac|^prep\s|^servicio\s|aerosol perfume/i.test(nl) ||
           (nl.includes('adicional') && nl.includes('gramo')) ||
           /\$[\d.,]+/.test(n); // nombre contiene precio como "$1.000"
  };
  const saldosFiltrados = saldos.filter(p => !esServicio(p.Nombre || p.nombre || ''));
  console.log(`✅ ${saldosFiltrados.length} saldos (de ${saldos.length}, filtrados ${saldos.length - saldosFiltrados.length} servicios) | catálogo: ${catalogo?.length || 0} productos`);

  // Construir mapa de catálogo por nombre normalizado
  // NOTA: Los nombres del catálogo pueden traer HTML embebido (e.g. "<span class='d-none'>")
  // → strip HTML antes de usar como clave para que el lookup funcione correctamente
  const _stripHtml = require('./lectura-pos').limpiarNombre;

  const mapacat = {};
  if (catalogo) {
    catalogo.forEach(p => {
      const nombreRaw = (p.Nombre || p.nombre || p.NOMBRE || '').trim();
      if (!nombreRaw) return;
      const nombre = _stripHtml(nombreRaw);
      if (!nombre) return;
      const key = nombre.toLowerCase();
      mapacat[key] = {
        categoria:   p.Categoria  || p.categoria  || p.Categoría  || p.CATEGORIA  || '',
        medida:      p.Medida     || p.medida     || p.MEDIDA     || '',
        costoUnidad: parsearCostoJSON(p.Costo ?? p['Costo Unidad'] ?? p['Costo Unitario'] ?? p.costo ?? 0),
      };
    });
  }

  return saldosFiltrados.map(p => {
    const nombre = (p.Nombre || p.nombre || '').trim();
    const key    = nombre.toLowerCase();
    const cat    = mapacat[key] || {};

    // Costo unidad: priorizar catálogo, fallback saldo
    const costoUnidad = cat.costoUnidad ||
      parsearMontoJSON(p['Costo Unidad'] ?? p['Costo Unitario'] ?? p['Costo'] ?? 0);
    // Usar parsearMontoJSON para manejar "18.945" (miles colombiano) correctamente
    const saldo = parsearMontoJSON(p['Saldo Actual'] ?? p.saldo ?? 0);

    return {
      nombre,
      saldo,
      medida:      cat.medida    || p.Medida || '',
      categoria:   _normalizarCategoriaVectorPOS(cat.categoria || _inferirCategoria(nombre, cat.medida || p.Medida || '')),
      codigo:      p.Codigo || '',
      costoUnidad,
      costoTotal:  costoUnidad > 0 ? costoUnidad * saldo :
                   parsearMontoJSON(p['Costo Total'] ?? p['Valor Total'] ?? 0),
    };
  });
}

async function consultarAlertasInventario() {
  console.log('\n📦 Consultando alertas inventario...');
  const inv = await consultarTodoInventario();
  if (!inv) return null;
  console.log(`✅ ${inv.length} productos cargados`);

  const alertas = inv.filter(p => {
    const nombreN = (p.nombre || '').toLowerCase();
    const cat     = (p.categoria || '').toUpperCase().trim();

    // 1. Producto específico tiene prioridad
    const prodKey = Object.keys(UMBRALES_PRODUCTO).find(k => nombreN.includes(k));
    if (prodKey) return p.saldo <= UMBRALES_PRODUCTO[prodKey].alerta;

    // 2. Categoría general (incluye ENVASE con sus umbrales normales)
    const umbral = Object.entries(UMBRALES).find(([k]) => cat.includes(k));
    const limite = umbral ? umbral[1].alerta :
      (p.medida?.toLowerCase().includes('gr') || p.medida?.toLowerCase().includes('ml')) ? LIMITE_GRAMOS : LIMITE_UNIDADES;
    return p.saldo < limite;
  }).map(p => ({
    nombre: p.nombre, saldo: p.saldo, medida: p.medida,
    categoria: p.categoria, costoUnidad: p.costoUnidad || 0,
  })).sort((a, b) => {
    if (a.saldo === 0 && b.saldo > 0) return -1;
    if (b.saldo === 0 && a.saldo > 0) return 1;
    return a.saldo - b.saldo;
  });

  // Separar por tipo para compatibilidad con código existente
  const alertasGramos   = alertas.filter(p => p.medida?.toLowerCase().includes('gr') || p.medida?.toLowerCase().includes('ml'));
  const alertasUnidades = alertas.filter(p => !p.medida?.toLowerCase().includes('gr') && !p.medida?.toLowerCase().includes('ml'));

  console.log(`⚠️ Alertas gramos: ${alertasGramos.length} | unidades: ${alertasUnidades.length}`);
  return { alertasGramos, alertasUnidades, alertas, total: inv.length };
}

// Palabras clave por categoría para filtrar por nombre cuando no hay categoría asignada
const KEYWORDS_CATEGORIA = {
  'ENVASE': [
    'envase', 'tapa plana', 'tapa bala', 'singler', 'beirut', 'bomba', 'cartier',
    'frasco', 'botella', 'perfumero', 'maletín', 'maletin', 'star w', 'venecia',
    'roma ', 'paris ', 'london', 'empire', 'oval', 'redondo', 'cuadrado',
    'roll on', 'rollon', 'atomizador', 'spray', 'dispensador',
  ],
  'INSUMOS VARIOS': [
    'alcohol', 'gramera', 'insumo', 'tapón', 'tapon', 'sello', 'etiqueta',
    'caja', 'bolsa', 'papel', 'cinta', 'precinto', 'tubo', 'pipeta',
  ],
  'CREMA CORPORAL': ['crema', 'loción', 'locion', 'mantequilla', 'corporal', 'body'],
  // Esencias: cuando no hay categoría, todo lo que NO sea envase/insumo/crema/original es esencia
  'ESENCIAS M':  ['_ESENCIA_'],
  'ESENCIAS F':  ['_ESENCIA_'],
  'ESENCIAS U':  ['_ESENCIA_'],
  'ESENCIAS':    ['_ESENCIA_'],
  'REPLICA 1.1': ['1.1', ' 1.1'],
  'ORIGINALES':  ['original'],
};

// Palabras clave que identifican envases/insumos/cremas (para excluirlos del match de esencias)
const _NO_ESENCIA = [
  'envase', 'tapa plana', 'tapa bala', 'singler', 'beirut', 'bomba', 'cartier', 'frasco', 'botella',
  'perfumero', 'maletín', 'maletin', 'star w', 'venecia', 'roma ', 'paris ', 'london',
  'roll on', 'rollon', 'atomizador', 'spray', 'dispensador',
  'alcohol', 'gramera', 'crema', 'locion', 'loción', 'mantequilla',
  'corporal', 'caja', 'bolsa', 'etiqueta', 'original',
];

function _esEsencia(nombre) {
  const n = nombre.toLowerCase();
  return !_NO_ESENCIA.some(kw => n.includes(kw));
}

/** Filtra inventario por categoría específica */
async function consultarInventarioPorCategoria(categoria) {
  const inv = await consultarTodoInventario();
  if (!inv) return null;
  const catN = categoria.toUpperCase().trim();

  const conCategoria = inv.filter(p => p.categoria).length;
  console.log(`🔍 Filtrar por "${catN}" | ${inv.length} productos | ${conCategoria} con categoría`);

  const resultado = inv.filter(p => {
    const cat = (p.categoria || '').toUpperCase().trim();
    const nombre = p.nombre.toLowerCase();

    // ── Con categoría asignada: match directo ──
    if (cat) {
      if (catN === 'ESENCIAS') return cat.startsWith('ESENCIAS');
      return cat === catN || cat.startsWith(catN);
    }

    // ── Sin categoría: fallback por nombre ──
    if (catN === 'ESENCIAS') return _esEsencia(p.nombre);
    if (catN === 'ESENCIAS M' || catN === 'ESENCIAS F' || catN === 'ESENCIAS U') return _esEsencia(p.nombre);
    if (catN === 'REPLICA 1.1') return nombre.includes('1.1');
    if (catN === 'ORIGINALES') return nombre.includes('original');
    if (catN === 'CREMA CORPORAL') return ['crema','locion','loción','mantequilla','corporal','body'].some(k => nombre.includes(k));
    if (catN === 'INSUMOS VARIOS') return ['alcohol','gramera','insumo','tapón','tapon','caja','bolsa'].some(k => nombre.includes(k));
    if (catN === 'ENVASE') {
      return KEYWORDS_CATEGORIA['ENVASE'].some(kw => nombre.includes(kw.trim()));
    }
    return false;
  });

  console.log(`✅ ${resultado.length} productos encontrados en "${catN}"`);
  return resultado.sort((a, b) => a.saldo - b.saldo);
}

function generarMensajeAlertas(resultado) {
  if (!resultado) {
    return '❌ No pude conectar al inventario de VectorPOS.';
  }

  const { alertasGramos, alertasUnidades, total } = resultado;

  if (alertasGramos.length === 0 && alertasUnidades.length === 0) {
    return `✅ *INVENTARIO OK*\n\nTodos los productos están sobre los límites mínimos.\n_(${total} productos revisados)_`;
  }

  const todas = [...(resultado.alertas || [
    ...(alertasGramos || []),
    ...(alertasUnidades || []),
  ])];

  let msg = `⚠️ *ALERTAS DE INVENTARIO*\n_(${total} productos revisados)_\n`;

  // Agrupar por categoría
  const ORDEN_CATS = [
    { key: 'ESENCIAS M',     emoji: '🧪', label: 'ESENCIAS M (masculinas)', exacto: true  },
    { key: 'ESENCIAS F',     emoji: '🌸', label: 'ESENCIAS F (femeninas)',  exacto: true  },
    { key: 'ESENCIAS U',     emoji: '🌿', label: 'ESENCIAS U (unisex)',     exacto: true  },
    { key: 'ESENCIAS',       emoji: '🧪', label: 'ESENCIAS',               exacto: false }, // catch-all sin M/F/U
    { key: 'ENVASE',         emoji: '🧴', label: 'ENVASES',                exacto: false },
    { key: 'ORIGINALES',     emoji: '✨', label: 'ORIGINALES',             exacto: false },
    { key: 'REPLICA 1.1',    emoji: '🔁', label: 'RÉPLICAS 1.1',          exacto: false },
    { key: 'CREMA CORPORAL', emoji: '🧴', label: 'CREMAS CORPORALES',      exacto: false },
    { key: 'INSUMOS VARIOS', emoji: '🔧', label: 'INSUMOS VARIOS',         exacto: false },
  ];

  for (const cat of ORDEN_CATS) {
    const prods = todas.filter(p => {
      const c = (p.categoria || _inferirCategoria(p.nombre, p.medida)).toUpperCase();
      if (cat.exacto) {
        // Coincidencia exacta para distinguir ESENCIAS M/F/U entre sí
        return c === cat.key;
      }
      if (cat.key === 'ESENCIAS') {
        // Catch-all: solo esencias SIN letra (M/F/U)
        return c.startsWith('ESENCIAS') && !/^ESENCIAS [MFU]$/.test(c);
      }
      return c.includes(cat.key);
    });
    if (prods.length === 0) continue;

    msg += `\n${cat.emoji} *${cat.label}*\n`;
    prods.forEach(p => {
      const unidad = (p.medida || '').toLowerCase().match(/^(gr|g|ml)/) ? `${p.saldo}g` : `${p.saldo} u`;
      msg += `${getNivelAlerta(p.nombre, p.medida, p.saldo, p.categoria)} *${p.nombre}*: ${unidad}\n`;
    });
  }

  // Productos sin categoría reconocida
  const conocidas = ORDEN_CATS.map(c => c.key);
  const otros = todas.filter(p => {
    const c = (p.categoria || _inferirCategoria(p.nombre, p.medida)).toUpperCase();
    // Excluir cualquier variante de ESENCIAS (M, F, U, o sin letra)
    if (c.startsWith('ESENCIAS')) return false;
    return !conocidas.some(k => c.includes(k));
  });
  if (otros.length > 0) {
    msg += `\n📦 *OTROS*\n`;
    otros.forEach(p => {
      const unidad = (p.medida || '').toLowerCase().match(/^(gr|g|ml)/) ? `${p.saldo}g` : `${p.saldo} u`;
      msg += `${getNivelAlerta(p.nombre, p.medida, p.saldo, p.categoria)} *${p.nombre}*: ${unidad}\n`;
    });
  }

  msg += `\n─────────────────\n🤖 _Alerta automática VectorPOS_`;
  return msg;
}

/**
 * Versión completa del inventario para el comando /inventario:
 * - ESENCIAS: muestra bajas + conteo de las OK
 * - ORIGINALES, ENVASES, RÉPLICAS: muestra TODOS (OK + bajos)
 * Recibe el array completo de `consultarTodoInventario()`
 */
function generarMensajeAlertasCompleto(todoInventario) {
  if (!todoInventario?.length) return '❌ No pude conectar al inventario de VectorPOS.';

  const fp = formatPesos;
  const getU = (p) => (p.medida || '').toLowerCase().match(/^(gr|g|ml)/) ? `${p.saldo}g` : `${p.saldo} u`;

  const SECCIONES = [
    { key: 'ESENCIAS M',     emoji: '🧪', label: 'ESENCIAS M — masculinas', todoOK: true, exacto: true  },
    { key: 'ESENCIAS F',     emoji: '🌸', label: 'ESENCIAS F — femeninas',  todoOK: true, exacto: true  },
    { key: 'ESENCIAS U',     emoji: '🌿', label: 'ESENCIAS U — unisex',     todoOK: true, exacto: true  },
    { key: 'ESENCIAS',       emoji: '🧪', label: 'ESENCIAS',                todoOK: true, exacto: false },
    { key: 'ENVASE',         emoji: '🧴', label: 'ENVASES',                 todoOK: true, exacto: false },
    { key: 'ORIGINALES',     emoji: '✨', label: 'ORIGINALES',              todoOK: true, exacto: false },
    { key: 'REPLICA 1.1',    emoji: '🔁', label: 'RÉPLICAS 1.1',           todoOK: true, exacto: false },
    { key: 'CREMA CORPORAL', emoji: '🧴', label: 'CREMAS',                  todoOK: true, exacto: false },
    { key: 'INSUMOS VARIOS', emoji: '🔧', label: 'INSUMOS VARIOS',          todoOK: true, exacto: false },
  ];

  let msg = `📦 *INVENTARIO — ${todoInventario.length} productos*\n`;
  const partes = [];

  for (const sec of SECCIONES) {
    const prods = todoInventario.filter(p => {
      const c = (p.categoria || '').toUpperCase();
      if (sec.exacto) return c === sec.key;
      if (sec.key === 'ESENCIAS') return c.startsWith('ESENCIAS') && !/^ESENCIAS [MFU]$/.test(c);
      return c.includes(sec.key);
    });
    if (!prods.length) continue;

    const umbral = Object.entries(UMBRALES).find(([k]) => sec.key.includes(k) || k.includes(sec.key));
    const lim = umbral ? umbral[1].alerta : (sec.key.startsWith('ESENCIAS') ? 300 : 15);

    const bajos  = prods.filter(p => p.saldo < lim).sort((a, b) => a.saldo - b.saldo);
    const ok     = prods.filter(p => p.saldo >= lim).sort((a, b) => b.saldo - a.saldo);

    let bloque = `\n${sec.emoji} *${sec.label}* _(${prods.length} productos)_\n`;

    // Siempre mostrar los bajos/agotados
    bajos.forEach(p => {
      bloque += `${getNivelAlerta(p.nombre, p.medida, p.saldo, p.categoria)} *${p.nombre}*: ${getU(p)}\n`;
    });

    if (sec.todoOK) {
      // Para categorías pequeñas: mostrar TODOS los OK
      if (ok.length) {
        bloque += ok.length > 0 ? `\n✅ *EN STOCK (${ok.length}):*\n` : '';
        ok.forEach(p => { bloque += `🟢 *${p.nombre}*: ${getU(p)}\n`; });
      }
    } else {
      // Para ESENCIAS e INSUMOS: solo conteo de los OK
      if (ok.length) bloque += `\n✅ *${ok.length} ${sec.label.toLowerCase()} sobre mínimo*\n`;
      if (!bajos.length) bloque += `✅ _Todas las ${sec.label.toLowerCase()} sobre mínimo_\n`;
    }

    // Partir el mensaje si supera 3500 chars
    if ((msg + bloque).length > 3500) {
      partes.push(msg);
      msg = `📦 _(continuación)_\n`;
    }
    msg += bloque;
  }

  msg += `\n─────────────────\n🤖 _Inventario VectorPOS_`;
  partes.push(msg);
  if (partes.length === 1) return partes[0];
  return { tipo: 'mensajes', partes };
}

// ──────────────────────────────────────────────
// GASTOS / EGRESOS
// ──────────────────────────────────────────────

async function extraerGastos(page, fechaInicial, fechaFinal) {
  // Columnas reales de compras/gastos en VectorPOS:
  // [0] NombreProducto | [1] Valor | [2] Detalle | [3] Proveedor
  // [4] Documento | [5] Medio Pago | [6] Fecha
  const url = `${BASE}/index.php?r=compras%2Fgastos&idSyA=${ID_SYA}&fechaInicial=${fechaInicial}&fechaFinal=${fechaFinal}`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
  // La tabla llega después de cargar la página: sin esperar, a veces se leía vacía y los gastos salían en $0
  await page.waitForFunction(() => document.querySelectorAll('table tbody tr td').length > 1, { timeout: 12000 }).catch(() => {});
  await new Promise(r => setTimeout(r, 800));

  const filas = await page.evaluate(() => {
    const rows = [];
    document.querySelectorAll('table tr').forEach(tr => {
      const cells = [...tr.querySelectorAll('td,th')].map(c => c.innerText.trim().replace(/\s+/g, ' '));
      if (cells.length > 0) rows.push(cells);
    });
    return rows;
  });

  if (filas[0]) console.log('📋 Columnas gastos:', filas[0].join(' | '));

  const gastos = require('./lectura-pos').filasGastos(filas);
  console.log(`💸 ${gastos.length} gastos. Ejemplo:`, JSON.stringify(gastos[0]));
  return gastos;
}

// ──────────────────────────────────────────────
// CIERRES DE CAJA
// ──────────────────────────────────────────────

async function extraerCierresCaja(page, fechaInicial, fechaFinal) {
  const url = `${BASE}/index.php?r=ventas%2Fcierres&idSyA=${ID_SYA}&fechaInicial=${fechaInicial}&fechaFinal=${fechaFinal}`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });

  const filas = await page.evaluate(() => {
    const rows = [];
    document.querySelectorAll('table tr').forEach(tr => {
      const cells = [...tr.querySelectorAll('td,th')].map(c => c.innerText.trim().replace(/\s+/g, ' '));
      if (cells.length > 0) rows.push(cells);
    });
    return rows;
  });

  const cierres = [];
  for (const fila of filas) {
    if (!fila[0] || fila[0] === 'Fecha' || fila[0] === 'Total') continue;
    if (!fila[0].match(/^\d{4}-\d{2}-\d{2}$/)) continue;
    cierres.push({
      fecha: fila[0],
      turnos: fila[1] || '',
      sucursal: fila[2] || '',
    });
  }
  return cierres;
}

// ──────────────────────────────────────────────
// VENTAS POR HORA
// ──────────────────────────────────────────────

// Filas por día de la tabla de VectorPOS: [{ fecha, hora, total }]
async function extraerVentasPorHoraDia(page, fechaInicial, fechaFinal) {
  const url = `${BASE}/index.php?r=ventas%2Fhora&idSyA=${ID_SYA}&fechaInicial=${fechaInicial}&fechaFinal=${fechaFinal}`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForFunction(() => document.querySelectorAll('table tr').length > 1, { timeout: 8000 }).catch(() => {});

  const filas = await page.evaluate(() => {
    const rows = [];
    document.querySelectorAll('table tr').forEach(tr => {
      const cells = [...tr.querySelectorAll('td,th')].map(c => c.innerText.trim().replace(/\s+/g, ' '));
      if (cells.length > 0) rows.push(cells);
    });
    return rows;
  });

  let horasHeader = []; // ["Dia","Total","Hora_5","Hora_6",...,"Hora_23"]
  const salida = [];
  for (const fila of filas) {
    // Encabezado: "Dia | Total | Hora_5 …" (antes) o "Por fecha | 05:00 - 05:59 | …" (ahora)
    if (/^(d[ií]a|fecha|por fecha)$/i.test(fila[0] || '')) {
      horasHeader = fila;
      continue;
    }
    if (!fila[0] || !fila[0].match(/^\d{4}-\d{2}-\d{2}/)) continue;
    for (let i = 1; i < horasHeader.length; i++) {
      const enc = horasHeader[i] || '';
      const m = enc.match(/^Hora_(\d+)$/i) || enc.match(/^(\d{1,2}):\d{2}/);
      if (!m) continue; // columnas como "Total"
      const hora = parseInt(m[1], 10);
      const total = parsearMonto(fila[i]);
      salida.push({ fecha: fila[0].slice(0, 10), hora, total });
    }
  }
  if (!salida.length) {
    const titulo = await page.title().catch(() => '');
    console.log(`⏰ Ventas por hora sin filas (${fechaInicial}→${fechaFinal}) · página "${titulo}" · ${filas.length} filas: ` +
      filas.slice(0, 4).map(f => f.slice(0, 8).join('|')).join(' ⏎ ').slice(0, 600));
  }
  return salida;
}

async function extraerVentasPorHora(page, fechaInicial, fechaFinal) {
  const porHora = {};
  for (const r of await extraerVentasPorHoraDia(page, fechaInicial, fechaFinal)) {
    porHora[r.hora] = (porHora[r.hora] || 0) + r.total;
  }
  return Object.entries(porHora)
    .map(([hora, total]) => ({ hora: parseInt(hora, 10), total }))
    .sort((a, b) => a.hora - b.hora);
}

// ──────────────────────────────────────────────
// HISTÓRICO DE FACTURAS (app.vectorpos.com.co)
// Permite cruzar productos con sus recargas/preparaciones exactas y descuentos
// ──────────────────────────────────────────────

// ── Helper compartido: busca elemento por texto exacto usando TreeWalker ──────
// (más confiable que innerText en SPAs con iconos de fuente)
const _JS_FIND_AND_CLICK = `
(function findAndClick(textos) {
  for (const texto of textos) {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (node.textContent.trim().toLowerCase() === texto.toLowerCase()) {
        // Subir hasta encontrar un elemento clickeable
        let el = node.parentElement;
        for (let i = 0; i < 6 && el; i++) {
          const tag = el.tagName;
          const cur = window.getComputedStyle(el).cursor;
          if (tag === 'A' || tag === 'BUTTON' || cur === 'pointer' || el.onclick) {
            el.click();
            return texto;
          }
          el = el.parentElement;
        }
        node.parentElement && node.parentElement.click();
        return texto;
      }
    }
  }
  return null;
})
`;

// ── Helper: leer el modal de detalle de una factura ───────────────────────────
async function _leerModalFactura(page) {
  // Esperar a que aparezca el modal (buscamos "Factura N°" en el DOM)
  try {
    await page.waitForFunction(
      () => [...document.querySelectorAll('div,section,article')]
        .some(el => /factura\s*n[°º]/i.test(el.innerText?.substring(0, 200) || '')),
      { timeout: 5000 }
    );
  } catch(e) { /* si no apareció en 5s, intentamos igual */ }

  return await page.evaluate(() => {
    // Buscar el contenedor que tiene "Factura N°" Y celdas de tabla
    const container = [...document.querySelectorAll('div,section,article')]
      .find(el => {
        const t = el.innerText?.substring(0, 300) || '';
        return /factura\s*n[°º]/i.test(t) && el.querySelectorAll('td').length >= 3;
      }) ||
      document.querySelector('.modal.show') ||
      [...document.querySelectorAll('.modal')].find(m => {
        const s = window.getComputedStyle(m);
        return s.display !== 'none' && s.visibility !== 'hidden';
      });

    if (!container) return null;
    const text = container.innerText || '';

    // Items: filas con patrón Cnt(número) | Nombre(texto) | Valor($X.XXX)
    const items = [];
    container.querySelectorAll('table tr').forEach(tr => {
      const cells = [...tr.querySelectorAll('td')]
        .map(td => td.innerText.trim().replace(/\s+/g, ' '));
      if (cells.length >= 3 && /^\d+$/.test(cells[0]) && cells[1].length > 1 &&
          !cells[0].includes(' ')) {
        items.push({
          cantidad: parseInt(cells[0]) || 1,
          nombre:   cells[1],
          valor:    parseInt(cells[2].replace(/\./g, '').replace(/[^0-9]/g, '')) || 0,
        });
      }
    });

    const exNum = (pat) => {
      const m = text.match(pat);
      return m ? parseInt(m[1].replace(/\./g, '').replace(/[^0-9]/g, '')) || 0 : 0;
    };
    const subTotal  = exNum(/sub\s*total[^\d]*([\d.]+)/i);
    const descModal = exNum(/descuento[^\d]*([\d.]+)/i);
    const totalModal= exNum(/\btotal\b[^\d]*([\d.]+)/i);
    const ef = exNum(/ventas\s+efectivo[^\d]*([\d.]+)/i) || exNum(/efectivo[^\d]*([\d.]+)/i);
    const bc = exNum(/bancolombia[^\d]*([\d.]+)/i);
    const nq = exNum(/nequi[^\d]*([\d.]+)/i);

    return items.length > 0 ? {
      items, subTotal, descuento: descModal, totalModal,
      efectivo: ef, bancolombia: bc, nequi: nq,
      medioPago: ef > 0 ? 'Efectivo' : bc > 0 ? 'Bancolombia' : nq > 0 ? 'Nequi' : 'Otro',
    } : null;
  });
}

async function _cerrarModalFactura(page) {
  await page.evaluate((findAndClick) => {
    // 1. Botón "Cerrar" por texto
    eval(findAndClick)(['Cerrar', 'cerrar', 'Close', 'close']);
  }, _JS_FIND_AND_CLICK);
  await new Promise(r => setTimeout(r, 200));
  // 2. Si sigue abierto, usar data-dismiss / close / backdrop
  await page.evaluate(() => {
    const closeBtn = document.querySelector(
      'button[data-dismiss="modal"], .modal-header .close, [aria-label="Close"], .btn-close'
    );
    if (closeBtn) { closeBtn.click(); return; }
    const backdrop = document.querySelector('.modal-backdrop');
    if (backdrop) backdrop.click();
  });
  await new Promise(r => setTimeout(r, 600));
}

// ── Helper: login en app.vectorpos.com.co ─────────────────────────────────────
async function _loginApp(page, user, pass) {
  // Misma ruta que pos.vectorpos.com.co
  const loginUrl = `${APP_BASE}/index.php?r=site/login`;
  console.log(`🔑 _loginApp → ${loginUrl}`);
  await page.goto(loginUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await new Promise(r => setTimeout(r, 1000));

  const url1 = page.url();
  console.log(`🔑 URL tras goto: ${url1}`);

  // Detectar campos disponibles
  const campos = await page.evaluate(() => ({
    txtEmail:  !!document.querySelector('#txtEmail'),
    txtClave:  !!document.querySelector('#txtClave'),
    txtUser:   !!document.querySelector('#txtUser'),
    txtPw:     !!document.querySelector('#txtPw'),
    btnEntrar: !!document.querySelector('#btnEntrar'),
    submit:    !!document.querySelector('input[type="submit"]'),
  }));
  console.log('🔑 Campos login:', JSON.stringify(campos));

  if (campos.txtEmail) {
    await page.type('#txtEmail', user, { delay: 30 });
  } else if (campos.txtUser) {
    await page.type('#txtUser', user, { delay: 40 });
  } else {
    console.log('⚠️ _loginApp: no se encontró campo usuario');
  }

  if (campos.txtClave) {
    await page.type('#txtClave', pass, { delay: 30 });
  } else if (campos.txtPw) {
    await page.type('#txtPw', pass, { delay: 40 });
  } else {
    console.log('⚠️ _loginApp: no se encontró campo password');
  }

  const clickSelector = campos.btnEntrar ? '#btnEntrar' : 'input[type="submit"]';
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {}),
    page.click(clickSelector),
  ]);
  await new Promise(r => setTimeout(r, 2500));

  const url2 = page.url();
  console.log(`🔑 URL tras login: ${url2}`);

  if (url2.includes('cambioSucursal')) {
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 10000 }).catch(() => {}),
      page.click('a,button'),
    ]);
    await new Promise(r => setTimeout(r, 1500));
    console.log(`🔑 URL tras cambioSucursal: ${page.url()}`);
  }
}

// ── Helper: scrapear detalle de cada factura (click → modal → cerrar) ─────────
async function _scrapeDetallesFacturas(page, facturasList) {
  if (facturasList.length === 0 || facturasList.length > 30) return;

  for (const factRow of facturasList) {
    const numFact = factRow.factura;
    try {
      // Click en el link con el número exacto de la factura
      const clicked = await page.evaluate((num, findAndClick) => {
        // Primero buscar link en tabla con texto exacto
        const link = [...document.querySelectorAll('table td a')]
          .find(a => a.innerText.trim() === num);
        if (link) { link.click(); return true; }
        // Fallback: TreeWalker
        const res = eval(findAndClick)([num]);
        return !!res;
      }, numFact, _JS_FIND_AND_CLICK);

      if (!clicked) { console.log(`⚠️ Factura ${numFact}: link no encontrado`); continue; }

      const detalle = await _leerModalFactura(page);

      if (detalle && detalle.items.length > 0) {
        const descReal = detalle.subTotal > 0 && detalle.totalModal > 0
          ? Math.max(0, detalle.subTotal - detalle.totalModal)
          : detalle.descuento;
        console.log(`✅ Factura ${numFact}: ${detalle.items.length} items, desc=$${descReal}`);
        Object.assign(factRow, detalle, { descuento: descReal });
      } else {
        console.log(`⚠️ Factura ${numFact}: modal vacío o no abrió`);
      }

      await _cerrarModalFactura(page);
    } catch(e) {
      console.error(`⚠️ Error factura ${numFact}:`, e.message);
      await _cerrarModalFactura(page).catch(() => {});
    }
  }
}

/**
 * Extrae facturas con sus items exactos para un rango de fechas.
 *
 * Para HOY: navega a Vender → Lista facturas (sin filtro de fecha).
 * Para rangos: navega a Histórico de Facturas con filtro de fechas.
 *
 * Con incluirDetalle=true hace clic en cada factura para obtener:
 *   items[], subTotal, descuento (real), medioPago
 *
 * @returns {Promise<Array>} [{factura, fecha, hora, venta, total, descuento, items?, medioPago?}]
 */
/**
 * Extrae facturas con items desde app.vectorpos.com.co → Caja → Historico Ventas.
 * Aplica filtro de fecha (Fecha Inicial / Fecha Final) y hace clic en Cargar.
 * Tabla: Estado(0) Factura(1) Mesa(2) Venta(3) Propina(4) Domicilio(5)
 *        Total(6) Fecha(7 "YYYY-MM-DD HH:MM:SS") EstadoDIAN(8) ...
 * Con incluirDetalle=true abre cada modal para leer items exactos y descuento.
 */
async function extraerHistoricoFacturas(fechaInicial, fechaFinal, incluirDetalle = false) {
  const user = process.env.VECTORPOS_USER;
  const pass = process.env.VECTORPOS_PASS;
  let browser = null;
  const parseNum = (s) => parseInt(String(s || '0').replace(/\./g, '').replace(/[^0-9]/g, '')) || 0;

  try {
    browser = await lanzarBrowser();
    const page = await browser.newPage();
    await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36');
    await _loginApp(page, user, pass);

    const navC = async (textos) => await page.evaluate(
      (lista, fnSrc) => eval(fnSrc)(lista), textos, _JS_FIND_AND_CLICK
    );

    // ── Navegar: Caja → Historico Ventas ──────────────────────────────────────
    console.log(`📌 URL antes de navegar: ${page.url()}`);

    const cajaClic = await navC(['Caja', 'CAJA']);
    console.log(`📌 Click Caja: ${cajaClic}`);
    await new Promise(r => setTimeout(r, 1200));

    const ok = await navC([
      'Historico Ventas', 'Histórico Ventas',
      'Historico de Facturas', 'Histórico de Facturas',
      'Historico de Ventas',   'Histórico de Ventas',
    ]);
    console.log(`📌 Click Historico Ventas: ${ok}`);
    if (!ok) {
      // Loguear texto visible para diagnóstico
      const textos = await page.evaluate(() =>
        [...document.querySelectorAll('a,button,[onclick]')]
          .map(e => e.innerText.trim()).filter(t => t.length > 1).slice(0, 30)
      );
      console.log('📌 Elementos clickeables visibles:', textos.join(' | '));
      await browser.close();
      return [];
    }
    console.log('✅ extraerHistoricoFacturas: navegó a Historico Ventas');
    await new Promise(r => setTimeout(r, 2000));

    // ── Establecer fechas ─────────────────────────────────────────────────────
    const inputsCount = await page.evaluate((fi, ff) => {
      const inputs = [...document.querySelectorAll('input[type="date"]')];
      const set = (inp, val) => {
        if (!inp) return;
        inp.value = val;
        inp.dispatchEvent(new Event('input',  { bubbles: true }));
        inp.dispatchEvent(new Event('change', { bubbles: true }));
      };
      set(inputs[0], fi);
      if (inputs[1]) set(inputs[1], ff);
      return inputs.length;
    }, fechaInicial, fechaFinal);
    console.log(`📌 Inputs fecha encontrados: ${inputsCount}, valores: ${fechaInicial} → ${fechaFinal}`);

    // ── Click Cargar ──────────────────────────────────────────────────────────
    // Primero probar selector directo (#btnCargar es el patrón VectorPOS)
    const cargarClic = await page.evaluate((fnSrc) => {
      const byId = document.querySelector('#btnCargar, #btnBuscar, [id*="argar"]');
      if (byId) { byId.click(); return 'id:' + byId.id; }
      const byText = [...document.querySelectorAll('button, input[type="submit"], a.btn')]
        .find(b => (b.innerText || b.value || '').trim().toLowerCase().includes('cargar'));
      if (byText) { byText.click(); return 'text'; }
      return eval(fnSrc)(['Cargar', 'CARGAR', 'Buscar']);
    }, _JS_FIND_AND_CLICK);
    console.log(`📌 Click Cargar: ${cargarClic}`);
    await new Promise(r => setTimeout(r, 4000));

    // ── Leer tabla ────────────────────────────────────────────────────────────
    const filas = await page.evaluate(() => {
      const rows = [];
      document.querySelectorAll('table tbody tr').forEach(tr => {
        const cells = [...tr.querySelectorAll('td')]
          .map(td => td.innerText.trim().replace(/\s+/g, ' '));
        if (cells.length >= 7 && /^\d+$/.test(cells[1])) rows.push(cells);
      });
      return rows;
    });

    // Mapear y filtrar por fecha (por si Cargar no aplicó el filtro)
    const facturasList = filas
      .map(cells => {
        const fh = cells[7] || '';  // "2026-04-09 10:42:44"
        return {
          factura:   cells[1],
          mesa:      cells[2] || '',
          venta:     parseNum(cells[3]),
          total:     parseNum(cells[6]),
          descuento: 0,
          fecha:     fh.split(' ')[0] || fechaInicial,
          hora:      fh.split(' ')[1] || '',
        };
      })
      .filter(f => f.fecha >= fechaInicial && f.fecha <= fechaFinal);

    console.log(`📄 Historico Ventas: ${facturasList.length} facturas (${fechaInicial}→${fechaFinal})`);

    if (incluirDetalle && facturasList.length > 0 && facturasList.length <= 50) {
      await _scrapeDetallesFacturas(page, facturasList);
    }

    await browser.close();
    browser = null;
    return facturasList;

  } catch(e) {
    console.error('❌ Error extraerHistoricoFacturas:', e.message);
    if (browser) await browser.close();
    return [];
  }
}

// ──────────────────────────────────────────────
// BALANCE CRÍTICO — Velocidad de rotación de inventario
// ──────────────────────────────────────────────

/**
 * Calcula la velocidad de rotación de cada producto y retorna los que
 * se agotarán pronto dado el ritmo de ventas actual del mes.
 *
 * @param {Array} inventario  — resultado de consultarTodoInventario()
 * @param {Array} ventasMes   — resultado de extraerVentasProducto()
 * @param {number} diasTranscurridos  — días del mes ya transcurridos
 * @returns {Array} items enriquecidos con { tasaDiaria, diasParaAgotarse, urgencia }
 */
function calcularVelocidadInventario(inventario, ventasMes, diasTranscurridos) {
  const dias = Math.max(1, diasTranscurridos);

  // Mapa inventario
  const mapa = {};
  inventario.forEach(p => {
    mapa[p.nombre] = {
      nombre: p.nombre,
      categoria: p.categoria || '',
      stock: p.saldo,
      medida: p.medida || '',
      costoUnidad: p.costoUnidad || 0,
      vendidoMes: 0,
      valorMes: 0,
    };
  });

  // Agregar ventas
  ventasMes.forEach(p => {
    if (!mapa[p.nombre]) {
      mapa[p.nombre] = { nombre: p.nombre, categoria: '', stock: null, medida: '', costoUnidad: 0, vendidoMes: 0, valorMes: 0 };
    }
    mapa[p.nombre].vendidoMes = p.cantidad;
    mapa[p.nombre].valorMes   = p.valor;
  });

  // Calcular velocidad por producto
  return Object.values(mapa).map(item => {
    const tasaDiaria = item.vendidoMes > 0 ? item.vendidoMes / dias : 0;
    const diasParaAgotarse = (item.stock > 0 && tasaDiaria > 0)
      ? Math.round(item.stock / tasaDiaria)
      : null;

    let urgencia = 'ok'; // ok | advertencia | alerta | critico | agotado
    if (item.stock !== null && item.stock <= 0) urgencia = 'agotado';
    else if (diasParaAgotarse !== null) {
      if (diasParaAgotarse <= 5)  urgencia = 'critico';
      else if (diasParaAgotarse <= 10) urgencia = 'alerta';
      else if (diasParaAgotarse <= 20) urgencia = 'advertencia';
    }

    return { ...item, tasaDiaria, diasParaAgotarse, urgencia };
  });
}

/**
 * Genera un reporte de balance crítico: productos con velocidad de venta alta
 * que se agotarán pronto. Si soloSiHayCriticos=true y no hay críticos, retorna null.
 *
 * @param {{ soloSiHayCriticos?: boolean }} opciones
 * @returns {Promise<string|null>}
 */
async function reporteBalanceCritico({ soloSiHayCriticos = false } = {}) {
  try {
    const hoyDate = new Date(Date.now() - 5 * 60 * 60 * 1000); // UTC-5 Colombia
    const inicioMes = new Date(Date.UTC(hoyDate.getUTCFullYear(), hoyDate.getUTCMonth(), 1));
    const diasTranscurridos = Math.max(1, Math.floor((hoyDate - inicioMes) / 86400000) + 1);

    const inventario = await consultarTodoInventario() || [];

    const { browser, page } = await crearSesionPOS();
    const ventasMes = await extraerVentasProducto(page, fechaInicioMes(), fechaHoy());
    await browser.close();

    const items = calcularVelocidadInventario(inventario, ventasMes, diasTranscurridos);

    // Filtrar por urgencia (solo los que tienen riesgo real de agotarse)
    const ORDENES = { agotado: 0, critico: 1, alerta: 2, advertencia: 3 };
    const criticos = items
      .filter(i => i.urgencia !== 'ok' && (i.vendidoMes > 0 || i.stock === 0))
      .sort((a, b) => (ORDENES[a.urgencia] ?? 9) - (ORDENES[b.urgencia] ?? 9));

    if (!criticos.length) {
      if (soloSiHayCriticos) return null;
      return '✅ *Balance de inventario OK*\n\nNingún producto está en riesgo de agotarse pronto al ritmo de ventas actual.\n\n🤖 _Asistente de Chu Vanegas_';
    }

    const iconUrg = { agotado: '🚨', critico: '⚡', alerta: '🔴', advertencia: '🟡' };
    const fp = n => (n || 0).toLocaleString('es-CO');

    const mes = hoyDate.toLocaleString('es-CO', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    let msg = `⚡ *BALANCE CRÍTICO — ${mes.toUpperCase()}*\n`;
    msg += `_Productos en riesgo de agotarse según ritmo actual_\n`;
    msg += `_Día ${diasTranscurridos} del mes analizado_\n\n`;

    criticos.forEach(item => {
      const ico = iconUrg[item.urgencia] || '🟡';
      const u = /gram/i.test(item.medida || '') ? 'g' : /mili|ml/i.test(item.medida || '') ? 'ml' : 'u';
      const stockLabel = item.stock !== null ? `${Math.round(item.stock).toLocaleString('es-CO')} ${u}` : '?';
      const diasLabel  = item.diasParaAgotarse !== null
        ? (item.diasParaAgotarse <= 0 ? 'AGOTADO' : `~${item.diasParaAgotarse} días restantes`)
        : (item.stock === 0 ? 'AGOTADO' : '—');

      msg += `${ico} *${item.nombre}*\n`;
      msg += `   📦 Stock: ${stockLabel}`;
      if (item.costoUnidad > 0) msg += ` | $${fp(Math.round(item.costoUnidad))}/${u}`;
      msg += `\n`;
      msg += `   📈 Vendido: ${Math.round(item.vendidoMes || 0).toLocaleString('es-CO')} ${u} (mes) | Ritmo: ${item.tasaDiaria.toFixed(1)} ${u}/día\n`;
      msg += `   ⏳ Tiempo estimado: *${diasLabel}*\n\n`;
    });

    const agotados    = criticos.filter(i => i.urgencia === 'agotado').length;
    const criticosCnt = criticos.filter(i => i.urgencia === 'critico').length;
    const alertaCnt   = criticos.filter(i => i.urgencia === 'alerta').length;
    const advertCnt   = criticos.filter(i => i.urgencia === 'advertencia').length;

    msg += `📊 Resumen: `;
    if (agotados)    msg += `${agotados} agotados  `;
    if (criticosCnt) msg += `${criticosCnt} críticos (≤5d)  `;
    if (alertaCnt)   msg += `${alertaCnt} en alerta (≤10d)  `;
    if (advertCnt)   msg += `${advertCnt} advertencias (≤20d)`;
    msg += `\n─────────────────\n🤖 _Asistente de Chu Vanegas_`;

    return msg;
  } catch(e) {
    console.error('Error reporteBalanceCritico:', e.message);
    return null;
  }
}

/**
 * Extrae facturas del día usando una página POS ya logueada (pos.vectorpos.com.co).
 * Navega a Vender → Lista facturas dentro de la misma sesión — sin abrir nuevo browser.
 * Con incluirDetalle=true abre cada factura para leer items exactos y descuentos.
 *
 * @param {import('puppeteer').Page} page  Página ya autenticada en pos.vectorpos.com.co
 * @param {string} fecha  'YYYY-MM-DD'
 * @param {boolean} incluirDetalle
 * @returns {Promise<Array>}
 */
/**
 * Extrae facturas de HOY usando la sesión POS ya logueada (pos.vectorpos.com.co).
 * Ruta: BASE → click "Vender" (menú top) → click "Lista facturas" (sidebar izquierdo)
 * Tabla: Estado(0) Factura(1) Mesa(2) Venta(3) Propina(4) Domicilio(5)
 *        Total(6) EstadoDIAN(7) hora(8) plataforma(9) ... Cajero(11)
 */
/**
 * Tickets del rango, uno por uno (solo lectura): «Lista de facturas» + «Productos x Factura».
 * Devuelve [{ numero, hora, vendedor, total, anulada, items:[{nombre,cantidad,valor,categoria}], cuadra }].
 */
async function extraerTickets(page, desde, hasta) {
  const tk = require('./tickets');
  const ID = process.env.VECTORPOS_ID || 'A21431100100001';
  const leer = async (ruta) => {
    await page.goto(`${BASE}/index.php?r=${ruta}&idSyA=${ID}&fechaInicial=${desde}&fechaFinal=${hasta}`, { waitUntil: 'networkidle2', timeout: 45000 });
    await page.waitForFunction(() => document.querySelectorAll('table tr').length > 1, { timeout: 12000 }).catch(() => {});
    // Si la tabla viene por páginas, se pide todo en una sola (no cambia nada en VectorPOS)
    await page.evaluate(() => { try { const $ = window.jQuery; if ($ && $.fn.dataTable) $('table').each(function () { if ($.fn.dataTable.isDataTable(this)) $(this).DataTable().page.len(-1).draw(); }); } catch (_) {} }).catch(() => {});
    await new Promise(r => setTimeout(r, 800));
    return page.evaluate(() => {
      const t = [...document.querySelectorAll('table')].sort((a, b) => b.rows.length - a.rows.length)[0];
      return t ? [...t.rows].map(r => [...r.cells].map(c => c.innerText.trim().replace(/\s+/g, ' '))) : [];
    });
  };
  const facturas = tk.leerFacturas(await leer('ventas/relacionFacturas'));
  const lineas = tk.leerLineas(await leer('ventas/productoFactura'));
  return tk.armarTickets(facturas, lineas);
}

let _sinListaFacturasPOS = false;
async function extraerFacturasConSesion(page, fecha, incluirDetalle = false) {
  if (_sinListaFacturasPOS) return [];
  const parseNum = (s) => parseInt(String(s || '0').replace(/\./g, '').replace(/[^0-9]/g, '')) || 0;
  const navC = async (textos) => await page.evaluate(
    (lista, fnSrc) => eval(fnSrc)(lista), textos, _JS_FIND_AND_CLICK
  );

  try {
    // Volver al dashboard — después de stats la página queda en URLs de reportes
    await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 15000 });
    await new Promise(r => setTimeout(r, 1500));
    console.log(`📌 extraerFacturasConSesion URL: ${page.url()}`);

    // Click "Vender" en menú top → abre el sidebar izquierdo con "Lista facturas"
    const vendClic = await navC(['Vender', 'VENDER']);
    console.log(`📌 Click Vender: ${vendClic}`);
    await new Promise(r => setTimeout(r, 2000));

    // Click "Lista facturas" en el sidebar izquierdo
    const listaOk = await navC(['Lista facturas', 'Lista Facturas', 'LISTA FACTURAS']);
    console.log(`📌 Click Lista facturas: ${listaOk}`);
    if (!listaOk) {
      const elems = await page.evaluate(() =>
        [...document.querySelectorAll('a,button,[onclick]')]
          .map(e => e.innerText.trim()).filter(t => t.length > 1 && t.length < 35).slice(0, 40)
      );
      console.log('📌 Elementos visibles:', elems.join(' | '));
      _sinListaFacturasPOS = true; // no está en esta cuenta: no se vuelve a intentar hasta reiniciar
      return [];
    }
    console.log('✅ extraerFacturasConSesion: en Lista facturas');

    // Esperar tabla
    try {
      await page.waitForFunction(
        () => document.querySelectorAll('table tbody tr').length > 0,
        { timeout: 8000 }
      );
    } catch(e) { console.log('⚠️ extraerFacturasConSesion: tabla vacía o tardó'); }
    await new Promise(r => setTimeout(r, 500));

    // Leer filas: Estado(0) Factura(1) Mesa(2) Venta(3) Propina(4) Domicilio(5)
    //             Total(6) EstadoDIAN(7) hora(8) ... Cajero(11)
    const filas = await page.evaluate(() => {
      const rows = [];
      document.querySelectorAll('table tbody tr').forEach(tr => {
        const cells = [...tr.querySelectorAll('td')]
          .map(td => td.innerText.trim().replace(/\s+/g, ' '));
        if (cells.length >= 7 && /^\d+$/.test(cells[1])) rows.push(cells);
      });
      return rows;
    });

    const facturasList = filas.map(cells => ({
      factura:   cells[1],
      mesa:      cells[2] || '',
      venta:     parseNum(cells[3]),
      total:     parseNum(cells[6]),
      descuento: 0,
      fecha,
      hora:      cells[8] || '',
    }));

    console.log(`📄 Lista facturas POS (${fecha}): ${facturasList.length} facturas`);

    if (incluirDetalle && facturasList.length > 0 && facturasList.length <= 50) {
      await _scrapeDetallesFacturas(page, facturasList);
      const conItems = facturasList.filter(f => f.items?.length > 0).length;
      console.log(`📄 Con items: ${conItems}/${facturasList.length}`);
    }

    return facturasList;
  } catch(e) {
    console.error('❌ Error extraerFacturasConSesion:', e.message);
    return [];
  }
}

// ──────────────────────────────────────────────
// DIAGNÓSTICO DEL SISTEMA
// ──────────────────────────────────────────────
function obtenerEstadoSistema() {
  const ahora = Date.now();
  const bloqueadoMs = (_browserSlots > 0 && _browserAdquiridoEn)
    ? ahora - _browserAdquiridoEn : 0;

  return {
    semaforo: {
      slots_usados: _browserSlots,
      max: _MAX_BROWSERS,
      cola: _browserQueue.length,
      bloqueado_ms: bloqueadoMs,
      bloqueado_min: bloqueadoMs > 0 ? (bloqueadoMs / 60000).toFixed(1) : 0,
    },
    ultimo_error: _ultimoError,
    uptime_min: Math.floor(process.uptime() / 60),
  };
}

async function generarMensajeDiagnostico() {
  const s = obtenerEstadoSistema();
  const semEmoji = s.semaforo.slots_usados > 0 ? '🔴' : '🟢';

  // Test de conectividad en tiempo real
  const conn = await _testConectividadVectorPOS();

  const lines = [
    `🔍 *Diagnóstico del sistema*`,
    ``,
    `*Chromium (Puppeteer):*`,
    `${semEmoji} Slots: ${s.semaforo.slots_usados}/${s.semaforo.max}`,
    s.semaforo.cola > 0 ? `⏳ Cola: ${s.semaforo.cola} pendiente(s)` : `✅ Cola: libre`,
    s.semaforo.bloqueado_ms > 0
      ? `⚠️ Bloqueado hace: ${s.semaforo.bloqueado_min} min`
      : `✅ Sin bloqueos`,
    ``,
    `*Conectividad VectorPOS:*`,
    conn.ok ? `🟢 Accesible (HTTP ${conn.status})` : `🔴 Sin respuesta: ${conn.error}`,
    ``,
    `*Último error:*`,
  ];

  if (s.ultimo_error) {
    const fecha = new Date(s.ultimo_error.fecha).toLocaleTimeString('es-CO');
    lines.push(`❌ Tipo: *${s.ultimo_error.tipo}*`);
    lines.push(`⏰ Hora: ${fecha}`);
    lines.push(`📝 ${s.ultimo_error.mensaje.substring(0, 100)}`);
  } else {
    lines.push(`✅ Sin errores registrados`);
  }

  lines.push(``, `*Sistema:*`, `⏱ Uptime: ${s.uptime_min} min`);

  // Sugerir acción si hay problemas
  if (!conn.ok || s.semaforo.bloqueado_ms > 0) {
    lines.push(``, `💡 Escribe /reconectar para forzar reparación`);
  }

  return lines.join('\n');
}

function estadoPOS() {
  const cola = _browserQueue.length;
  return {
    enUso: _browserSlots, cola, ultimoLoginOk: _ultimoLoginOk, ultimoError: _ultimoError,
    chrome: _browserSlots ? `en uso${cola ? ` · ${cola} consulta(s) esperando` : ''}` : 'libre',
  };
}

module.exports = {
  BASE,
  estadoPOS,
  _loginApp,
  ventasDiariasRecientes,
  monitorearVentasDiarias,
  generarMensajeMeta,
  consultarAlertasInventario,
  consultarTodoInventario,
  consultarInventarioPorCategoria,
  generarMensajeAlertas,
  generarMensajeAlertasCompleto,
  crearSesionPOS,
  extraerVentasGenerales,
  extraerVentasCajero,
  extraerVentasProducto,
  extraerGastos,
  extraerCierresCaja,
  extraerVentasPorHora,
  extraerVentasPorHoraDia,
  META_MENSUAL,
  fechaHoy,
  fechaInicioMes,
  formatPesos,
  UMBRALES,
  UMBRALES_PRODUCTO,
  inferirCategoria: _inferirCategoria,
  getNivelAlerta,
  getUmbral: _getUmbral,
  calcularReposicion,
  edadInventario,
  parsearCostoJSON,
  obtenerCategoriaProductos,
  mapaCategoriasEnMemoria,
  extraerTickets,
  extraerHistoricoFacturas,
  extraerFacturasConSesion,
  calcularVelocidadInventario,
  reporteBalanceCritico,
  obtenerDiagInventario,
  setNotificador,
  obtenerEstadoSistema,
  generarMensajeDiagnostico,
  autoReparar,
};
