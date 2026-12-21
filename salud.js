/**
 * salud.js — Estado del bot (Railway), del servidor (207.180.243.127), de la base de datos
 * y de los servicios que usa Chu. Lo muestra la pestaña «Estado» de la página web.
 *
 *  - Cada minuto mide memoria, CPU y Chrome del contenedor del bot y prueba la base de datos.
 *  - El servidor manda sus cifras (CPU, RAM, disco, Docker) con el monitor que instala
 *    panel/servidor/salud.sh en la tabla salud_muestras. Aquí solo se leen.
 *  - Guarda un «latido» cada minuto: al arrancar sabe si el bot se cayó y cuánto tiempo.
 *  - Avisa por Telegram solo de problemas reales (y cuando se resuelven), sin repetir.
 *
 * Variables opcionales:
 *   RAILWAY_API_TOKEN      token de cuenta de Railway → consumo exacto del mes (si no, Chu lo estima)
 *   RAILWAY_PROJECT_TOKEN  o un token del proyecto (cabecera Project-Access-Token)
 */
const fs = require('fs');
const os = require('os');
const { monitorEventLoopDelay } = require('perf_hooks');

const ARRANQUE = new Date();
const MINUTO = 60 * 1000;
const MB = 1024 * 1024;
const CLIENTES_API = (process.env.CLIENTES_API_URL || 'https://207-180-243-127.sslip.io').replace(/\/+$/, '');

// Tarifas de Railway (US$) para estimar el consumo cuando no hay token de Railway
const TARIFA = { vcpuMin: 20 / 43200, gbMin: 10 / 43200, redGb: 0.05 };
const PLAN_INCLUIDO = 5; // el plan Hobby incluye US$5 de uso al mes

const conBD = () => !!process.env.DATABASE_URL && process.env.DB_PROVEEDOR !== 'supabase';
const bd = () => require('./database-pg');

// ── Servicios: cada módulo marca si su última operación salió bien ──
const servicios = {};
function marcar(nombre, ok, detalle = '') {
  const s = servicios[nombre] || (servicios[nombre] = {});
  const ahora = new Date().toISOString();
  s.ok = !!ok; s.fecha = ahora; s.detalle = String(detalle || '').slice(0, 240);
  if (ok) s.ultimoOk = ahora; else s.ultimoError = { fecha: ahora, detalle: s.detalle };
}

// ── Lecturas del contenedor ──
function leer(ruta) { try { return fs.readFileSync(ruta, 'utf8').trim(); } catch { return null; } }
const numero = v => (v == null || v === '' || isNaN(Number(v)) ? null : Number(v));

function procesos() {
  // Todos los procesos del contenedor (el bot y los Chrome de VectorPOS)
  const out = [];
  let ids = [];
  try { ids = fs.readdirSync('/proc').filter(d => /^\d+$/.test(d)); } catch { return out; }
  for (const id of ids) {
    const st = leer(`/proc/${id}/status`);
    if (!st) continue;
    const nombre = (st.match(/^Name:\s*(.+)$/m) || [])[1] || '';
    const rss = Number((st.match(/^VmRSS:\s*(\d+)/m) || [])[1] || 0) * 1024;
    out.push({ id: Number(id), nombre, rss });
  }
  return out;
}

function memoria() {
  let usado = numero(leer('/sys/fs/cgroup/memory.current'));
  let limite = leer('/sys/fs/cgroup/memory.max');
  let fuente = 'cgroup';
  let cache = 0;
  if (usado != null) {
    cache = numero((leer('/sys/fs/cgroup/memory.stat') || '').match(/^inactive_file (\d+)/m)?.[1]) || 0;
  } else {
    usado = numero(leer('/sys/fs/cgroup/memory/memory.usage_in_bytes'));
    limite = leer('/sys/fs/cgroup/memory/memory.limit_in_bytes');
    cache = numero((leer('/sys/fs/cgroup/memory/memory.stat') || '').match(/^total_inactive_file (\d+)/m)?.[1]) || 0;
  }
  if (usado == null) {
    usado = procesos().reduce((s, p) => s + p.rss, 0) || process.memoryUsage().rss;
    fuente = 'procesos';
  } else usado = Math.max(0, usado - cache);
  limite = numero(limite);
  if (!limite || limite > 1e14) limite = null;
  return { usado, limite, fuente };
}

function nucleosLimite() {
  const max = leer('/sys/fs/cgroup/cpu.max');
  if (max) {
    const [cuota, periodo] = max.split(/\s+/);
    if (cuota !== 'max' && Number(periodo) > 0) return Number(cuota) / Number(periodo);
  }
  const q = numero(leer('/sys/fs/cgroup/cpu/cpu.cfs_quota_us')), p = numero(leer('/sys/fs/cgroup/cpu/cpu.cfs_period_us'));
  if (q > 0 && p > 0) return q / p;
  return (os.availableParallelism ? os.availableParallelism() : os.cpus().length) || 1;
}

// Microsegundos de CPU usados por todo el contenedor (o solo por el bot si no hay cgroup)
function cpuUsadoUs() {
  const v2 = (leer('/sys/fs/cgroup/cpu.stat') || '').match(/^usage_usec (\d+)/m)?.[1];
  if (v2) return { us: Number(v2), fuente: 'cgroup' };
  const v1 = numero(leer('/sys/fs/cgroup/cpuacct/cpuacct.usage'));
  if (v1 != null) return { us: v1 / 1000, fuente: 'cgroup' };
  const c = process.cpuUsage();
  return { us: c.user + c.system, fuente: 'proceso' };
}

function disco() {
  try {
    const s = fs.statfsSync('/');
    const total = s.blocks * s.bsize, libre = s.bavail * s.bsize;
    return { usado: total - libre, total };
  } catch { return null; }
}

// ── Muestras del bot (memoria de las últimas 24 h, una por minuto) ──
const muestras = [];
const retraso = monitorEventLoopDelay({ resolution: 20 });
retraso.enable();
let cpuPrevio = null;
let ultimaMuestra = null;

function tomarMuestra() {
  const ahora = Date.now();
  const cpu = cpuUsadoUs();
  const nucleos = nucleosLimite();
  let cpuPct = null, cpuUs = 0;
  if (cpuPrevio && cpuPrevio.fuente === cpu.fuente && cpu.us >= cpuPrevio.us) {
    cpuUs = cpu.us - cpuPrevio.us;
    cpuPct = Math.min(100, (cpuUs / ((ahora - cpuPrevio.t) * 1000)) / nucleos * 100);
  }
  cpuPrevio = { ...cpu, t: ahora };
  const mem = memoria();
  const chrome = procesos().filter(p => /chrom/i.test(p.nombre));
  const m = {
    t: ahora, cpu: cpuPct == null ? null : Math.round(cpuPct * 10) / 10, nucleos,
    mem: mem.usado, memLimite: mem.limite, memFuente: mem.fuente,
    chrome: chrome.length, chromeMem: chrome.reduce((s, p) => s + p.rss, 0),
    lagMs: Math.round(retraso.mean / 1e6), lagMaxMs: Math.round(retraso.max / 1e6),
    cpuUs, nodo: process.memoryUsage().rss,
  };
  retraso.reset();
  muestras.push(m);
  while (muestras.length && muestras[0].t < ahora - 24 * 60 * MINUTO) muestras.shift();
  ultimaMuestra = m;
  return m;
}

// ── Consumo del mes (estimado con las mediciones del contenedor) ──
const mesBogota = () => new Date().toLocaleString('sv-SE', { timeZone: 'America/Bogota' }).slice(0, 7);
let consumo = null; // { mes, desde, cpuSeg, memGbMin }
async function cargarConsumo() {
  try {
    const raw = conBD() ? await bd().leerConfig('salud_consumo') : null;
    const c = raw ? JSON.parse(raw) : null;
    consumo = c && c.mes === mesBogota() ? c : { mes: mesBogota(), desde: new Date().toISOString(), cpuSeg: 0, memGbMin: 0 };
  } catch { consumo = { mes: mesBogota(), desde: new Date().toISOString(), cpuSeg: 0, memGbMin: 0 }; }
}
function sumarConsumo(m, minutos) {
  if (!consumo) return;
  if (consumo.mes !== mesBogota()) consumo = { mes: mesBogota(), desde: new Date().toISOString(), cpuSeg: 0, memGbMin: 0 };
  consumo.cpuSeg += m.cpuUs / 1e6;
  consumo.memGbMin += (m.mem / (1024 * MB)) * minutos;
}
function costoEstimado() {
  if (!consumo) return null;
  const cpu = (consumo.cpuSeg / 60) * TARIFA.vcpuMin, memoria = consumo.memGbMin * TARIFA.gbMin;
  const total = cpu + memoria;
  // Lo que falta del mes, al ritmo de la última hora
  const ahora = new Date();
  const fin = new Date(ahora.getFullYear(), ahora.getMonth() + 1, 1);
  const restanteMin = Math.max(0, (fin - ahora) / MINUTO);
  const ult = muestras.slice(-60);
  const memGb = ult.reduce((s, x) => s + x.mem, 0) / Math.max(1, ult.length) / (1024 * MB);
  const cpuMin = ult.reduce((s, x) => s + x.cpuUs, 0) / 1e6 / 60 / Math.max(1, ult.length); // vCPU por minuto
  return {
    fuente: 'estimado', desde: consumo.desde, cpuUSD: cpu, memoriaUSD: memoria, redUSD: null, totalUSD: total,
    proyeccionUSD: total + restanteMin * (memGb * TARIFA.gbMin + cpuMin * TARIFA.vcpuMin), incluidoUSD: PLAN_INCLUIDO,
  };
}

// Consumo exacto con la API de Railway (solo si hay token)
let railway = null; // { fecha, ... }
async function leerRailway() {
  const cuenta = process.env.RAILWAY_API_TOKEN, proyecto = process.env.RAILWAY_PROJECT_TOKEN;
  const idProyecto = process.env.RAILWAY_PROJECT_ID;
  if ((!cuenta && !proyecto) || !idProyecto) return;
  const headers = { 'Content-Type': 'application/json' };
  if (cuenta) headers.Authorization = `Bearer ${cuenta}`; else headers['Project-Access-Token'] = proyecto;
  const query = `query($p: String!) {
    actual: usage(projectId: $p, measurements: [CPU_USAGE, MEMORY_USAGE_GB, NETWORK_TX_GB]) { measurement value }
    fin: estimatedUsage(projectId: $p, measurements: [CPU_USAGE, MEMORY_USAGE_GB, NETWORK_TX_GB]) { measurement estimatedValue }
  }`;
  try {
    const r = await fetch('https://backboard.railway.com/graphql/v2', {
      method: 'POST', headers, body: JSON.stringify({ query, variables: { p: idProyecto } }), signal: AbortSignal.timeout(15000),
    });
    const j = await r.json();
    if (!r.ok || j.errors) throw new Error(j.errors?.[0]?.message || `HTTP ${r.status}`);
    const valor = (lista, campo) => Object.fromEntries((lista || []).map(x => [x.measurement, x[campo] || 0]));
    const a = valor(j.data.actual, 'value'), e = valor(j.data.fin, 'estimatedValue');
    const usd = v => (v.CPU_USAGE || 0) * TARIFA.vcpuMin + (v.MEMORY_USAGE_GB || 0) * TARIFA.gbMin + (v.NETWORK_TX_GB || 0) * TARIFA.redGb;
    railway = {
      fuente: 'railway', fecha: new Date().toISOString(),
      cpuUSD: (a.CPU_USAGE || 0) * TARIFA.vcpuMin, memoriaUSD: (a.MEMORY_USAGE_GB || 0) * TARIFA.gbMin,
      redUSD: (a.NETWORK_TX_GB || 0) * TARIFA.redGb, totalUSD: usd(a), proyeccionUSD: usd(e), incluidoUSD: PLAN_INCLUIDO,
    };
    marcar('railway', true);
  } catch (e) {
    marcar('railway', false, e.message);
    console.error('🩺 Railway (consumo):', e.message);
  }
}

// ── Base de datos y servidor ──
let estadoBD = { ok: null };
let fallosBD = 0;
let tablasListas = false;

async function prepararTablas() {
  if (tablasListas) return;
  await bd().q(`
    create table if not exists salud_muestras (
      fecha timestamptz not null default now(),
      origen text not null,
      cpu real, mem_usado bigint, mem_total bigint, disco_usado bigint, disco_total bigint, carga real,
      detalle jsonb
    );
    create index if not exists salud_muestras_origen_fecha on salud_muestras (origen, fecha desc);
    create table if not exists salud_eventos (
      id bigserial primary key,
      fecha timestamptz not null default now(),
      tipo text not null,
      titulo text not null,
      detalle text,
      duracion_seg integer
    );`);
  tablasListas = true;
}

async function probarBD() {
  if (!conBD()) { estadoBD = { ok: null, detalle: 'Sin DATABASE_URL' }; return estadoBD; }
  const t = Date.now();
  try {
    await prepararTablas();
    const [r] = await bd().q(`select pg_database_size(current_database()) tam,
      (select count(*) from pg_stat_activity where datname = current_database()) conexiones,
      pg_postmaster_start_time() desde, split_part(version(), ' ', 2) version`);
    estadoBD = { ok: true, ms: Date.now() - t, tamano: Number(r.tam), conexiones: Number(r.conexiones), desde: r.desde, version: r.version, fecha: new Date().toISOString() };
    fallosBD = 0;
  } catch (e) {
    fallosBD++;
    estadoBD = { ok: false, ms: Date.now() - t, detalle: e.message, fecha: new Date().toISOString(), desdeError: estadoBD.ok === false ? estadoBD.desdeError : new Date().toISOString() };
  }
  return estadoBD;
}

let servidor = null; // última muestra del servidor
async function leerServidor() {
  if (!estadoBD.ok) return servidor;
  try {
    const [r] = await bd().q(`select fecha, cpu, mem_usado, mem_total, disco_usado, disco_total, carga, detalle,
      extract(epoch from now() - fecha)::int edad from salud_muestras where origen = 'servidor' order by fecha desc limit 1`);
    servidor = r || null;
  } catch (e) { console.error('🩺 servidor:', e.message); }
  return servidor;
}

let estadoClientes = { ok: null };
let fallosClientes = 0;
async function probarClientes() {
  const t = Date.now();
  try {
    const r = await fetch(`${CLIENTES_API}/`, { method: 'GET', signal: AbortSignal.timeout(10000), redirect: 'manual' });
    const ok = r.status < 500;
    estadoClientes = { ok, ms: Date.now() - t, codigo: r.status, fecha: new Date().toISOString() };
    fallosClientes = ok ? 0 : fallosClientes + 1;
  } catch (e) {
    fallosClientes++;
    estadoClientes = { ok: false, ms: Date.now() - t, detalle: e.name === 'TimeoutError' ? 'no respondió en 10 s' : e.message, fecha: new Date().toISOString() };
  }
  marcar('clientes', estadoClientes.ok, estadoClientes.ok ? `${estadoClientes.ms} ms` : (estadoClientes.detalle || `HTTP ${estadoClientes.codigo}`));
}

// ── Eventos (caídas, reinicios, alertas) ──
async function evento(tipo, titulo, detalle = '', duracionSeg = null) {
  console.log(`🩺 ${titulo}${detalle ? ' — ' + detalle : ''}`);
  if (!conBD()) return;
  try {
    await prepararTablas();
    await bd().q('insert into salud_eventos (tipo, titulo, detalle, duracion_seg) values ($1, $2, $3, $4)', [tipo, titulo, detalle || null, duracionSeg]);
  } catch (e) { console.error('🩺 evento:', e.message); }
}

// ── Alertas por Telegram (una vez por problema, y aviso cuando se resuelve) ──
let avisar = null;
const alertas = new Map(); // clave → { nivel, texto, desde, avisado }
const REPETIR_MS = 6 * 60 * MINUTO;

function alerta(clave, activa, nivel, texto, textoResuelto) {
  const a = alertas.get(clave);
  if (activa) {
    if (!a) {
      alertas.set(clave, { nivel, texto, desde: new Date().toISOString(), avisado: Date.now() });
      evento('alerta', texto);
      avisar?.(`${nivel === 'grave' ? '🔴' : '🟠'} *${texto}*\n_Míralo en la página → Estado._`);
    } else {
      a.texto = texto; a.nivel = nivel;
      if (Date.now() - a.avisado > REPETIR_MS) { a.avisado = Date.now(); avisar?.(`${nivel === 'grave' ? '🔴' : '🟠'} *Sigue pasando:* ${texto}`); }
    }
  } else if (a) {
    alertas.delete(clave);
    const min = Math.round((Date.now() - new Date(a.desde)) / MINUTO);
    evento('resuelto', textoResuelto, '', min * 60);
    avisar?.(`✅ *${textoResuelto}* (duró ${duracion(min * 60)})`);
  }
}

function duracion(seg) {
  seg = Math.max(0, Math.round(seg));
  if (seg < 90) return `${seg} s`;
  const min = Math.round(seg / 60);
  if (min < 90) return `${min} min`;
  const h = Math.floor(min / 60), r = min % 60;
  if (h < 48) return r ? `${h} h ${r} min` : `${h} h`;
  return `${Math.round(h / 24)} días`;
}

const pct = (a, b) => (a != null && b ? (a / b) * 100 : null);

function revisarAlertas() {
  const m = ultimaMuestra;
  // Base de datos (vive en el servidor): 3 minutos seguidos sin responder
  alerta('bd', fallosBD >= 3, 'grave',
    'El servidor 207.180.243.127 o su base de datos no responde',
    'El servidor y la base de datos volvieron a responder');
  // Servidor: el monitor dejó de reportar (solo si alguna vez reportó y la base sí responde)
  const sinReporte = estadoBD.ok && servidor && servidor.edad > 5 * 60;
  alerta('servidor', !!sinReporte, 'grave',
    `El servidor no reporta hace ${duracion(servidor?.edad || 0)} (puede estar muy cargado o el monitor se detuvo)`,
    'El servidor volvió a reportar');
  const discoPct = servidor ? pct(Number(servidor.disco_usado), Number(servidor.disco_total)) : null;
  alerta('disco', discoPct != null && discoPct >= 90 && !sinReporte, discoPct >= 95 ? 'grave' : 'aviso',
    `Disco del servidor al ${Math.round(discoPct || 0)}%`, 'El disco del servidor ya tiene espacio');
  const ramPct = servidor ? pct(Number(servidor.mem_usado), Number(servidor.mem_total)) : null;
  alerta('ram_servidor', ramPct != null && ramPct >= 92 && !sinReporte, 'aviso',
    `Memoria RAM del servidor al ${Math.round(ramPct || 0)}%`, 'La memoria del servidor bajó');
  // Memoria del bot: 3 muestras seguidas por encima del 90% de su límite
  const ult = muestras.slice(-3);
  const botAlto = m?.memLimite && ult.length === 3 && ult.every(x => x.memLimite && x.mem / x.memLimite >= 0.9);
  alerta('ram_bot', !!botAlto, 'aviso',
    `Chu está usando el ${Math.round(pct(m?.mem, m?.memLimite) || 0)}% de su memoria en Railway`, 'La memoria de Chu volvió a lo normal');
  // Página de clientes (servidor): 2 revisiones seguidas sin responder (10 min)
  alerta('clientes', fallosClientes >= 2, 'grave',
    'La página de clientes (servidor) no responde', 'La página de clientes volvió a responder');
}

// ── Latido: saber si el bot se cayó y cuánto tiempo ──
// Cada copia de Chu firma su latido: al cambiar de versión Railway enciende la nueva ANTES de
// apagar la vieja, y sin la firma eso parecía una caída.
const INSTANCIA = `${process.env.RAILWAY_DEPLOYMENT_ID || 'local'}:${process.pid}:${Math.random().toString(36).slice(2, 7)}`;
let latidoListo = false; // no se escribe hasta revisar cómo terminó la copia anterior

async function latido() {
  if (!estadoBD.ok || !latidoListo) return;
  try { await bd().guardarConfig('salud_latido', JSON.stringify({ id: INSTANCIA, fecha: new Date().toISOString() })); } catch {}
}
function leerLatido(raw) {
  if (!raw) return null;
  try { const j = JSON.parse(raw); if (j && j.fecha) return j; } catch { /* formato viejo: solo la fecha */ }
  return { id: null, fecha: raw };
}
const leerSalida = raw => { try { return raw ? JSON.parse(raw) : null; } catch { return null; } };

async function revisarArranque() {
  if (!conBD()) { latidoListo = true; return; }
  try {
    const [latidoRaw, salidaRaw] = await Promise.all([bd().leerConfig('salud_latido'), bd().leerConfig('salud_salida')]);
    const ultimo = leerLatido(latidoRaw);
    let salida = leerSalida(salidaRaw);
    if (!ultimo) return;
    const ultimoMs = new Date(ultimo.fecha).getTime();
    let limpio = salida && new Date(salida.fecha).getTime() >= ultimoMs - 2 * MINUTO;
    // Latido reciente sin salida: ¿la versión anterior sigue encendida? Se espera a ver si vuelve a latir.
    if (!limpio && ARRANQUE.getTime() - ultimoMs < 3 * MINUTO) {
      await new Promise(r => setTimeout(r, 75 * 1000));
      const [l2, s2] = await Promise.all([bd().leerConfig('salud_latido'), bd().leerConfig('salud_salida')]);
      const otro = leerLatido(l2);
      salida = leerSalida(s2) || salida;
      const sigueViva = otro && otro.id !== INSTANCIA && new Date(otro.fecha).getTime() > ultimoMs;
      if (sigueViva || (salida && new Date(salida.fecha).getTime() >= ultimoMs - 2 * MINUTO)) {
        await bd().guardarConfig('salud_salida', '');
        await evento('reinicio', 'Versión nueva de Chu', 'Railway encendió la versión nueva antes de apagar la anterior: Chu no estuvo fuera.', 0);
        console.log('🩺 Arranque: cambio de versión sin tiempo fuera');
        return;
      }
    }
    await bd().guardarConfig('salud_salida', '');
    const desdeMs = limpio ? new Date(salida.fecha).getTime() : ultimoMs;
    const fuera = (ARRANQUE.getTime() - desdeMs) / 1000;
    const hora = d => new Date(d).toLocaleTimeString('es-CO', { timeZone: 'America/Bogota', hour: 'numeric', minute: '2-digit' });
    if (limpio) {
      await evento('reinicio', 'Chu se reinició', salida.motivo || 'Railway lo reinició (nuevo despliegue o reinicio)', Math.round(fuera));
      if (fuera > 5 * 60) avisar?.(`🟠 *Chu estuvo apagado ${duracion(fuera)}* (de ${hora(desdeMs)} a ${hora(ARRANQUE)}). Ya está funcionando.`);
    } else {
      await evento('caida', 'Chu se cayó sin avisar', 'Se apagó de golpe (posible falta de memoria o fallo de Railway). Railway lo volvió a encender.', Math.round(fuera));
      avisar?.(`🔴 *Chu se cayó* y estuvo fuera ${duracion(fuera)} (de ${hora(desdeMs)} a ${hora(ARRANQUE)}).\n` +
        'Railway lo volvió a encender solo y ya está funcionando. _Si pasa seguido, revisa la pestaña Estado._');
    }
  } catch (e) { console.error('🩺 arranque:', e.message); }
  finally { latidoListo = true; await latido(); }
}

/** Antes de apagarse (SIGTERM de Railway): deja anotado que fue un apagado limpio. */
async function salida(motivo) {
  if (!conBD()) return;
  try {
    await Promise.race([
      bd().guardarConfig('salud_salida', JSON.stringify({ fecha: new Date().toISOString(), motivo })),
      new Promise(r => setTimeout(r, 2500)),
    ]);
  } catch {}
}

// ── Ciclo ──
let minutos = 0;
async function ciclo() {
  minutos++;
  try {
    const m = tomarMuestra();
    sumarConsumo(m, 1);
    await probarBD();
    await leerServidor();
    if (minutos % 5 === 1) await probarClientes();
    await latido();
    if (estadoBD.ok && minutos % 5 === 0) {
      const ult = muestras.slice(-5);
      const prom = k => ult.reduce((s, x) => s + (x[k] || 0), 0) / ult.length;
      const cpus = ult.filter(x => x.cpu != null);
      const d = disco();
      await bd().q(`insert into salud_muestras (origen, cpu, mem_usado, mem_total, disco_usado, disco_total, detalle)
        values ('bot', $1, $2, $3, $4, $5, $6)`, [
        cpus.length ? cpus.reduce((s, x) => s + x.cpu, 0) / cpus.length : null,
        Math.round(prom('mem')), m.memLimite, d?.usado ?? null, d?.total ?? null,
        JSON.stringify({ chrome: m.chrome, chromeMem: m.chromeMem, lagMs: m.lagMs }),
      ]).catch(e => console.error('🩺 muestra:', e.message));
      await bd().guardarConfig('salud_consumo', JSON.stringify(consumo)).catch(() => {});
    }
    if (estadoBD.ok && minutos % 60 === 30) {
      await bd().q(`delete from salud_muestras where fecha < now() - interval '15 days'`).catch(() => {});
      await bd().q(`delete from salud_eventos where fecha < now() - interval '120 days'`).catch(() => {});
    }
    if (minutos % 30 === 2) await leerRailway();
    revisarAlertas();
  } catch (e) { console.error('🩺 ciclo:', e.message); }
}

let iniciado = false;
async function iniciar({ notificar } = {}) {
  if (iniciado) return;
  iniciado = true;
  avisar = notificar ? t => Promise.resolve(notificar(t)).catch(() => {}) : null;
  tomarMuestra();
  await probarBD();
  await cargarConsumo();
  revisarArranque(); // puede esperar 75 s a la versión anterior: no frena el arranque
  const m = memoria();
  console.log(`🩺 Estado: memoria ${Math.round(m.usado / MB)} MB${m.limite ? ` de ${Math.round(m.limite / MB)} MB` : ''} (${m.fuente}), ` +
    `CPU por ${cpuUsadoUs().fuente}, ${nucleosLimite()} núcleo(s), base de datos ${estadoBD.ok ? 'OK' : 'sin conexión'}`);
  setInterval(ciclo, MINUTO);
  setTimeout(ciclo, 5000);
}

// ── Resumen para la página ──
async function historia() {
  const desde = Date.now() - 24 * 60 * MINUTO;
  const out = { bot: [], servidor: [] };
  if (estadoBD.ok) {
    try {
      const filas = await bd().q(`
        select origen, (floor(extract(epoch from fecha) / 600) * 600)::bigint * 1000 t,
               avg(cpu) cpu, avg(mem_usado) mem, max(mem_total) mem_total
        from salud_muestras where fecha > now() - interval '24 hours'
        group by 1, 2 order by 2`);
      for (const f of filas) {
        const fila = [Number(f.t), f.cpu == null ? null : Math.round(f.cpu * 10) / 10, Math.round(Number(f.mem)), f.mem_total == null ? null : Number(f.mem_total)];
        (out[f.origen] || (out[f.origen] = [])).push(fila);
      }
    } catch (e) { console.error('🩺 historia:', e.message); }
  }
  // Lo más reciente del bot sale de la memoria (cada minuto)
  const ultimoGuardado = out.bot.length ? out.bot[out.bot.length - 1][0] : desde;
  for (const m of muestras) if (m.t > ultimoGuardado + 10 * MINUTO) out.bot.push([m.t, m.cpu, m.mem, m.memLimite]);
  return out;
}

async function eventos() {
  if (!estadoBD.ok) return [];
  try {
    return await bd().q(`select fecha, tipo, titulo, detalle, duracion_seg from salud_eventos order by fecha desc limit 25`);
  } catch { return []; }
}

async function resumen() {
  if (!ultimaMuestra) tomarMuestra();
  const m = ultimaMuestra;
  const monitor = require('./monitor-pos');
  const pos = monitor.estadoPOS ? monitor.estadoPOS() : {};
  const d = disco();
  const desde24 = Date.now() - 24 * 60 * MINUTO;
  const [hist, evs] = await Promise.all([historia(), eventos()]);
  const reinicios7 = evs.filter(e => (e.tipo === 'caida' || e.tipo === 'reinicio') && new Date(e.fecha) > Date.now() - 7 * 24 * 60 * MINUTO);
  const cpu24 = muestras.filter(x => x.cpu != null && x.t > desde24);

  const nombres = {
    telegram: 'Telegram', vectorpos: 'VectorPOS', ia: 'Inteligencia (Groq)', voz: 'Voz (Whisper)',
    historico: 'Histórico de ventas', clientes: 'Página de clientes (servidor)', railway: 'Consumo de Railway',
  };
  const lista = Object.keys(nombres).filter(k => servicios[k]).map(k => ({ id: k, nombre: nombres[k], ...servicios[k] }));
  if (pos.chrome) lista.push({ id: 'chrome', nombre: 'Chrome de VectorPOS', ok: true, detalle: pos.chrome });

  let srv = { reporta: false };
  if (servidor) {
    const det = servidor.detalle || {};
    srv = {
      reporta: servidor.edad <= 5 * 60, edadSeg: servidor.edad, fecha: servidor.fecha,
      cpu: servidor.cpu, carga: servidor.carga, nucleos: det.nucleos || null,
      mem: { usado: Number(servidor.mem_usado), total: Number(servidor.mem_total) },
      disco: { usado: Number(servidor.disco_usado), total: Number(servidor.disco_total) },
      swap: det.swap_total ? { usado: det.swap_usado, total: det.swap_total } : null,
      encendidoSeg: det.uptime || null, docker: det.docker || [], servicios: det.servicios || [],
    };
  }

  return {
    ahora: new Date().toISOString(),
    bot: {
      arranque: ARRANQUE.toISOString(), encendidoSeg: Math.round(process.uptime()), node: process.version,
      memoria: { usado: m.mem, limite: m.memLimite, fuente: m.memFuente, nodo: m.nodo },
      cpu: { pct: m.cpu, nucleos: Math.round(m.nucleos * 100) / 100, prom24: cpu24.length ? Math.round(cpu24.reduce((s, x) => s + x.cpu, 0) / cpu24.length * 10) / 10 : null },
      chrome: { procesos: m.chrome, mem: m.chromeMem, enUso: pos.enUso || 0, cola: pos.cola || 0 },
      lagMs: m.lagMs, disco: d, reinicios7: reinicios7.length,
    },
    servidor: srv,
    bd: estadoBD,
    servicios: lista,
    consumo: railway || costoEstimado(),
    historia: hist,
    eventos: evs,
    alertas: [...alertas.entries()].map(([clave, a]) => ({ clave, nivel: a.nivel, texto: a.texto, desde: a.desde })),
  };
}

module.exports = { iniciar, marcar, resumen, salida, evento, duracion };
