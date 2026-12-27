/**
 * panel-api.js — Informes del bot para la página web de clientes (Vercel).
 *
 * La página ya tiene inicio de sesión contra el servidor de clientes. Para no crear
 * otra clave, la página manda aquí ese mismo token y el bot pregunta al servidor de
 * clientes quién es (/api/yo). Solo un usuario con rol "admin" ve los informes.
 *
 *   GET /api/panel/metricas        → cifras del mes (hoy, meta, proyección, cajeros…)
 *   GET /api/panel/grafica/:tipo   → PNG de la gráfica (tablero, ventas, comparativo…)
 *   GET /api/panel/informe/:op     → el mismo informe que da Telegram (texto + gráficas)
 *   POST /api/panel/chat {texto}   → hablarle a Chu por escrito (igual que en Telegram)
 *   POST /api/panel/voz (audio)    → nota de voz: Chu la escucha y responde
 *   POST /api/panel/accion         → confirmar / cancelar un registro (enVivo: devuelve un trabajo)
 *   GET /api/panel/trabajo/:id     → pasos del registro mientras Chu lo hace en VectorPOS
 *   GET /api/panel/alertas         → «¿cómo voy?»: metas, lo que se acaba, lo más vendido
 *   GET /api/panel/salud           → estado del bot, del servidor, la base y los servicios
 *   GET /instalar/salud.sh         → monitor del servidor (se instala con curl … | sudo bash)
 *
 * Variables opcionales:
 *   CLIENTES_API_URL  servidor de clientes (por defecto https://207-180-243-127.sslip.io)
 *   PANEL_ORIGENES    orígenes permitidos separados por coma (por defecto la página de Vercel)
 */
const crypto = require('crypto');

const CLIENTES_API = (process.env.CLIENTES_API_URL || 'https://207-180-243-127.sslip.io').replace(/\/+$/, '');
const ORIGENES = (process.env.PANEL_ORIGENES || 'https://clientes-salama-perfum.vercel.app')
  .split(',').map(s => s.trim()).filter(Boolean);
// Vistas previas de Vercel del mismo proyecto
const ORIGEN_PREVIA = /^https:\/\/clientes-salama-perfum-[a-z0-9-]+\.vercel\.app$/;

// Informes que la página puede pedir (las mismas opciones del menú de Telegram)
const INFORMES = {
  '1': 'Ventas de hoy', '2': 'Ventas del mes', '3': 'Mes anterior', '4': 'Últimos 7 días',
  '6': 'Reporte general', '7': 'Quién trabajó hoy', '8': 'Ranking de cajeros', '9': 'Ventas por hora',
  '10': 'Medios de pago hoy', '11': 'Caja de hoy', '12': 'Caja 7 días', '13': 'Caja del mes',
  '14': 'Productos más vendidos', '15': 'Ventas vs inventario',
  '16': 'Inventario completo', '17': 'Esencias', '28': 'Esencias masculinas', '29': 'Esencias femeninas',
  '30': 'Esencias unisex', '18': 'Envases', '19': 'Originales', '21': 'Restock (qué comprar)',
  '25': 'Faltantes', '26': 'Balance crítico', '22': 'Gastos del mes',
  '23': 'Checklist redes hoy', '24': 'Plan de redes de la semana',
  // Contador y auditor (los mismos números del menú de Telegram, ver diccionario.js)
  '50': '¿Cómo voy?', '51': 'Cuenta del mes', '52': 'Pendientes por anotar', '53': 'Mi inversión',
  '54': 'Auditoría', '55': 'Auditoría completa', '56': 'Cuadre de inventario', '57': 'Pérdida por producto',
  '58': 'Descuadre por producto', '59': 'Pérdidas en los conteos', '60': 'Diccionario de Chu',
  '61': 'Tickets de hoy (uno por uno)', '62': 'Tu plata total', '63': 'Valor real del inventario',
};
const GRAFICAS = ['tablero', 'ventas', 'comparativo', 'cajeros', 'pagos', 'horas', 'semana'];

// ── Sesiones verificadas (5 min) ──
const _sesiones = new Map();
async function verificar(token) {
  const clave = crypto.createHash('sha256').update(token).digest('hex');
  const s = _sesiones.get(clave);
  if (s && Date.now() - s.ts < 5 * 60 * 1000) return s.usuario;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 10000);
  try {
    const r = await fetch(`${CLIENTES_API}/api/yo`, { headers: { Authorization: `Bearer ${token}` }, signal: ctrl.signal });
    if (!r.ok) return null;
    const usuario = await r.json();
    _sesiones.set(clave, { ts: Date.now(), usuario });
    if (_sesiones.size > 200) _sesiones.delete(_sesiones.keys().next().value);
    return usuario;
  } finally { clearTimeout(t); }
}

function cors(req, res, next) {
  const origen = req.headers.origin;
  if (origen && (ORIGENES.includes(origen) || ORIGEN_PREVIA.test(origen))) {
    res.set('Access-Control-Allow-Origin', origen);
    res.set('Vary', 'Origin');
    res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.set('Access-Control-Expose-Headers', 'X-Analisis');
    res.set('Access-Control-Max-Age', '600');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
}

function sesion(soloElAdmin) {
  return async (req, res, next) => {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    if (!token || token.length > 4096) return res.status(401).json({ error: 'Inicia sesión de nuevo.' });
    try {
      const u = await verificar(token);
      if (!u) return res.status(401).json({ error: 'Tu sesión venció. Ingresa de nuevo.' });
      if (soloElAdmin && u.rol !== 'admin') return res.status(403).json({ error: 'Los informes solo los ve el administrador.' });
      req.usuarioPanel = u;
      next();
    } catch (e) {
      console.error('🌐 Panel: no pude verificar la sesión —', e.message);
      res.status(502).json({ error: 'No pude confirmar tu sesión con el servidor de clientes. Intenta de nuevo.' });
    }
  };
}
const soloAdmin = sesion(true);
const conSesion = sesion(false); // cualquier trabajador con usuario (para contar inventario)

// Texto de Telegram → partes simples para la página (la página lo pinta como texto, nunca como HTML)
function aPartes(r) {
  const out = { textos: [], imagenes: [] };
  if (r == null) return out;
  if (typeof r === 'string') out.textos.push(r);
  else if (r.tipo === 'mensajes') out.textos.push(...r.partes);
  else if (r.tipo === 'fotos' || r.tipo === 'paquete') {
    for (const f of r.fotos || []) {
      out.imagenes.push({ png: Buffer.from(f.buffer).toString('base64'), texto: f.caption || '' });
    }
    if (r.texto) out.textos.push(r.texto);
  } else if (r.texto) out.textos.push(r.texto);
  if (typeof r === 'object' && r.voz) out.voz = r.voz;
  if (typeof r === 'object' && r.documento?.buffer) out.documento = { base64: Buffer.from(r.documento.buffer).toString('base64'), nombre: r.documento.nombre, tipo: r.documento.contentType };
  return out;
}

/** Espera la promesa hasta `ms`; si no alcanza, { pendiente: true } (la promesa sigue y deja el informe guardado). */
function conEspera(promesa, ms) {
  let t;
  return Promise.race([promesa, new Promise(r => { t = setTimeout(() => r({ pendiente: true }), ms); })]).finally(() => clearTimeout(t));
}

// ── Registros en vivo: Chu guarda en VectorPOS por detrás y la página va viendo los pasos ──
function iniciarRegistro(id, opciones = {}) {
  const asistente = require('./asistente');
  const registros = require('./registros');
  const p = registros._pendientes.get(id);
  const titulo = p?.tipo === 'venta' ? 'Registrando la venta en la caja de VectorPOS'
    : p?.tipo === 'compra' ? 'Registrando la compra en VectorPOS'
    : p ? `Registrando ${p.items.length > 1 ? 'los gastos' : 'el gasto'} en VectorPOS` : 'Registrando en VectorPOS';
  const t = asistente.crearTrabajo(titulo);
  registros.decidir(id, 'si', { esAdmin: true, progreso: t, ...opciones })
    .then(r => t.terminar(r))
    .catch(e => {
      console.error('🌐 Panel registro:', e.message);
      t.error(e.message);
      t.terminar('❌ No pude terminar el registro. Revisa VectorPOS antes de repetirlo, para no duplicarlo.');
    });
  return t;
}

function vistaTrabajo(t) {
  const { paraVoz } = require('./asistente');
  const out = { id: t.id, titulo: t.titulo, listo: t.listo, ok: t.ok, version: t.version,
    segundos: Math.round(((t.fin || Date.now()) - t.creado) / 1000),
    pasos: t.pasos.map(p => ({ texto: p.texto, estado: p.estado, detalle: p.detalle || null })) };
  if (t.listo) {
    const r = t.resultado;
    const partes = aPartes(r);
    out.resultado = { ...partes, acciones: r?.acciones || [], voz: partes.voz || paraVoz(partes.textos.join('\n'), 300) };
  }
  return out;
}

const ID_PENDIENTE = /^[a-f0-9]{6,20}$/;

const _enCurso = new Map(); // dos pedidos del mismo informe a la vez comparten la consulta
const _informes = new Map(); // op → { ts, datos } (10 min)
const INFORME_MS = 10 * 60 * 1000;
// Ventas de hoy, quién trabajó hoy y medios de pago de hoy: la caja sigue vendiendo,
// así que se guardan solo 1 minuto para que no muestren una cifra vieja junto a la tarjeta «Hoy»
const INFORMES_DE_HOY = new Set(['1', '7', '10', '61']);
const vigenciaInforme = (op) => (INFORMES_DE_HOY.has(String(op)) ? 60 * 1000 : INFORME_MS);

function sacarInforme(agente, op) {
  if (!_enCurso.has(op)) {
    _enCurso.set(op, agente.procesarMensaje(op, true)
      .then(r => { const datos = { op, nombre: INFORMES[op], generado: new Date(), ...aPartes(r) }; _informes.set(op, { ts: Date.now(), datos }); return datos; })
      .finally(() => _enCurso.delete(op)));
  }
  return _enCurso.get(op);
}

function montar(app, { agente, estadisticas, graficas, notificar = async () => {} }) {
  app.use('/api/panel', cors);

  // Pestaña «Decisiones»: qué comprar, qué promocionar y cómo va la ganancia (solo administrador)
  require('./decisiones').registrarRutaDecisiones(app, { soloAdmin, estadisticas });

  // Conteos de inventario a ciegas (trabajadores) y su revisión (dueño)
  const monitor = () => require('./monitor-pos');
  require('./conteos-api').registrarRutasConteo(app, {
    soloAdmin, conSesion, notificar, db: require('./conteos-db'),
    // Aprobar: pasa el conteo a VectorPOS. Hasta la prueba real con el dueño (SALDO_REAL=1) es solo un ensayo con candado.
    iniciarAprobacion: async (id) => {
      const simulacro = process.env.SALDO_REAL !== '1';
      const t = require('./asistente').crearTrabajo(simulacro ? 'Ensayo: preparando el Registro de saldo (no se guarda)' : 'Pasando el conteo a VectorPOS (Registro de saldo)');
      require('./saldo-pos').aprobar({ db: require('./conteos-db'), id, P: t, simulacro })
        .then(r => { t.terminar(r.texto); if (!r.simulacro) notificar(r.texto).catch?.(() => {}); })
        .catch(e => { console.error('🧮 Aprobar:', e.message); t.error(e.message); t.terminar('❌ No pude terminar. Revisa VectorPOS → Registro de saldo antes de repetir.'); });
      return { trabajo: vistaTrabajo(t), simulacro };
    },
    leerInventario: o => monitor().consultarTodoInventario(o),
    quienesTrabajaron: async id => {
      const desde = await require('./conteos-db').anteriorTerminado(id);
      const dia = d => new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
      const hasta = dia(Date.now());
      const { browser, page } = await monitor().crearSesionPOS({ background: true });
      try {
        const cajeros = await monitor().extraerVentasCajero(page, desde ? dia(desde) : dia(Date.now() - 30 * 86400000), hasta);
        return cajeros.filter(c => c.tickets > 0).map(c => c.cajero);
      } finally { await browser.close().catch(() => {}); }
    },
  });

  app.get('/api/panel/catalogo', soloAdmin, (req, res) => {
    res.json({ informes: Object.entries(INFORMES).map(([op, nombre]) => ({ op, nombre })), graficas: GRAFICAS });
  });

  app.get('/api/panel/metricas', soloAdmin, async (req, res) => {
    try {
      // Normal: responde al instante con lo último y actualiza por detrás. ?fresco=1 espera datos nuevos.
      const r = req.query.fresco === '1'
        ? { datos: await estadisticas.obtenerDatos({ forzar: true }), edadMs: 0, actualizando: false }
        : await estadisticas.obtenerDatosRapido();
      const m = estadisticas.calcularMetricas(r.datos);
      res.set('Cache-Control', 'no-store');
      const analisis = Object.fromEntries(GRAFICAS.map(t => { try { return [t, estadisticas.ANALISIS[t](m)]; } catch { return [t, '']; } }));
      res.json({ ...m, analisis, generado: r.datos.generado, hoyLeidoEn: r.datos.hoyLeidoEn || r.datos.generado, edadSeg: Math.round(r.edadMs / 1000), actualizando: r.actualizando });
    } catch (e) {
      console.error('🌐 Panel métricas:', e.message);
      res.status(503).json({ error: 'VectorPOS no respondió. Intenta en un minuto.' });
    }
  });

  app.get('/api/panel/grafica/:tipo', soloAdmin, async (req, res) => {
    const tipo = req.params.tipo;
    if (!GRAFICAS.includes(tipo)) return res.status(404).json({ error: 'Gráfica desconocida.' });
    try {
      const m = estadisticas.calcularMetricas(await estadisticas.obtenerDatos());
      const png = await graficas.dibujar(tipo, m);
      res.set('Cache-Control', 'no-store');
      res.set('X-Analisis', encodeURIComponent(estadisticas.ANALISIS[tipo](m)));
      res.set('Access-Control-Expose-Headers', 'X-Analisis');
      res.type('png').send(Buffer.from(png));
    } catch (e) {
      console.error('🌐 Panel gráfica:', e.message);
      res.status(503).json({ error: 'No pude armar la gráfica ahora.' });
    }
  });

  app.get('/api/panel/informe/:op', soloAdmin, async (req, res) => {
    const op = req.params.op;
    if (!INFORMES[op]) return res.status(404).json({ error: 'Informe desconocido.' });
    console.log(`🌐 Panel: ${req.usuarioPanel?.nombre || 'admin'} pidió «${INFORMES[op]}»`);
    try {
      const guardado = _informes.get(op);
      res.set('Cache-Control', 'no-store');
      if (req.query.fresco !== '1' && guardado && Date.now() - guardado.ts < vigenciaInforme(op)) {
        return res.json({ ...guardado.datos, edadSeg: Math.round((Date.now() - guardado.ts) / 1000) });
      }
      // Los informes largos (pérdida, descuadre: ~2 min la primera vez) responden «pendiente» y la página vuelve a preguntar
      const r = await conEspera(sacarInforme(agente, op), 25000);
      res.json(r.pendiente ? r : { ...r, edadSeg: 0 });
    } catch (e) {
      console.error('🌐 Panel informe:', e.message);
      res.status(503).json({ error: 'No pude sacar ese informe ahora. Intenta en un minuto.' });
    }
  });
  // ── Cuadre de inventario desde que hay ventas (lee todo VectorPOS: la primera vez tarda ~2 min) ──
  let _cuadreEnCurso = null, _cuadreError = null;
  const cuadreListo = () => {
    if (!_cuadreEnCurso) {
      _cuadreError = null;
      _cuadreEnCurso = require('./cuadre-pos').validacionDesdeInicio({ rapido: true })
        .catch(e => { _cuadreError = e.message; console.error('🌐 Panel cuadre:', e.message); return null; })
        .finally(() => { setTimeout(() => { _cuadreEnCurso = null; }, 1000); });
    }
    return _cuadreEnCurso;
  };
  app.get('/api/panel/cuadre', soloAdmin, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const espera = cuadreListo();
    // Responde en máx. 20 s; si VectorPOS sigue leyendo, la página vuelve a preguntar
    const v = await Promise.race([espera, new Promise(r => setTimeout(() => r(undefined), 20000))]);
    if (v === undefined) return res.json({ cargando: true });
    if (!v) return res.status(503).json({ error: `No pude leer VectorPOS: ${_cuadreError || 'sin respuesta'}. Intenta en un minuto.` });
    const tipo = p => (/original/i.test(p.nombre) ? 'Original' : p.unidad === 'gr' ? 'Esencia' : 'Envase');
    res.json({
      ...v.resumen,
      edadSeg: require('./cuadre-pos').edadCuadreSeg(),
      productos: v.b.productos.map(p => ({ nombre: p.nombre, tipo: tipo(p), unidad: p.unidad, inicio: p.inicio, compras: p.compras, vendido: p.vendido, bajas: p.bajas, hoy: p.hoy, ajuste: p.ajuste, valor: p.valorAjuste, merma: p.merma, oculto: p.oculto }))
        .sort((x, y) => x.valor - y.valor),
      bajas: v.b.bajas, mermaMax: v.b.mermaMax,
    });
  });
  app.get('/api/panel/cuadre.xlsx', soloAdmin, async (req, res) => {
    const v = await cuadreListo();
    if (!v) return res.status(503).json({ error: 'No pude leer VectorPOS. Intenta en un minuto.' });
    const buf = await require('./cuadre-excel').excelCuadre(v.resumen, v.b);
    res.set('Content-Disposition', `attachment; filename="cuadre-salma-${v.resumen.hasta}.xlsx"`);
    res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(buf);
  });
  app.get('/api/panel/cuadre/grafica/:tipo', soloAdmin, async (req, res) => {
    const g = require('./graficas');
    if (!g.TIPOS_CUADRE.includes(req.params.tipo)) return res.status(404).json({ error: 'Gráfica desconocida.' });
    const v = await cuadreListo();
    if (!v) return res.status(503).json({ error: 'No pude leer VectorPOS.' });
    res.type('png').send(Buffer.from(await g.dibujarCuadre(req.params.tipo, v.resumen)));
  });

  // ── Cuentas: mes por mes y lo que falta (mismo patrón: responde en 20 s o pide reintentar) ──
  let _cuentasEnCurso = null, _cuentasError = null;
  const cuentasListas = () => {
    if (!_cuentasEnCurso) {
      _cuentasError = null;
      const cp = require('./cuenta-pos');
      // Las dos comparten una sola lectura; con copia guardada responde al instante y actualiza por detrás
      _cuentasEnCurso = Promise.all([cp.cuentas({ rapido: true }), cp.pendientes({ rapido: true }), cp.inventarioReal({ rapido: true }).catch(() => null)])
        .then(([c, p, inv]) => ({ lista: c.lista, hoy: c.d.hoy, pendientes: p,
          plata: require('./plata-total').armarPlataTotal({ lista: c.lista, productos: c.d.v.b.productos, h: c.d.v.h, hoy: c.d.hoy, inventario: inv }) }))
        .catch(e => { _cuentasError = e.message; console.error('🌐 Panel cuentas:', e.message); return null; })
        .finally(() => { setTimeout(() => { _cuentasEnCurso = null; }, 1000); });
    }
    return _cuentasEnCurso;
  };
  app.get('/api/panel/cuentas', soloAdmin, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const v = await Promise.race([cuentasListas(), new Promise(r => setTimeout(() => r(undefined), 20000))]);
    if (v === undefined) return res.json({ cargando: true });
    if (!v) return res.status(503).json({ error: `No pude leer VectorPOS: ${_cuentasError || 'sin respuesta'}. Intenta en un minuto.` });
    const cp = require('./cuenta-pos');
    res.json({ ...v, edadSeg: cp.edadSeg(), actualizando: cp.actualizando() });
  });
  app.get('/api/panel/cuentas.xlsx', soloAdmin, async (req, res) => {
    const v = await cuentasListas();
    if (!v) return res.status(503).json({ error: 'No pude leer VectorPOS. Intenta en un minuto.' });
    const buf = await require('./cuadre-excel').excelCuentas(v.lista, v.pendientes);
    res.set('Content-Disposition', `attachment; filename="cuentas-salma-${v.hoy}.xlsx"`);
    res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(buf);
  });

  // ── Ventas por año / meses (histórico exacto en PostgreSQL) ──
  app.get('/api/panel/historial', soloAdmin, async (req, res) => {
    const anio = Number(req.query.anio) || Number(new Date().toLocaleString('en-US', { timeZone: 'America/Bogota', year: 'numeric' }));
    if (anio < 2015 || anio > 2100) return res.status(400).json({ error: 'Año no válido.' });
    try {
      res.set('Cache-Control', 'no-store');
      res.json(await require('./historico').datosAnio(anio));
    } catch (e) {
      console.error('🌐 Panel historial:', e.message);
      res.status(503).json({ error: 'No pude leer el histórico de ventas ahora.' });
    }
  });

  // ── Inventario completo en filas (para descargar en Excel) ──
  app.get('/api/panel/inventario', soloAdmin, async (req, res) => {
    try {
      const monitor = require('./monitor-pos');
      const inv = await monitor.consultarTodoInventario({ fresco: req.query.fresco === '1' }) || [];
      const productos = inv.map(p => {
        const u = monitor.getUmbral(p.nombre, p.medida, p.categoria);
        const estado = { AGOTADO: 'Agotado', 'CRÍTICO': 'Crítico', BAJO: 'Bajo', OK: 'OK' }[require('./nivel-stock').nivelStock(p.saldo, u, p.categoria || '')];
        const rep = estado === 'OK' ? null : monitor.calcularReposicion(p);
        return {
          categoria: p.categoria || 'OTROS', nombre: p.nombre, codigo: p.codigo || '', saldo: p.saldo, medida: p.medida || '',
          costoUnidad: p.costoUnidad || 0, costoTotal: Math.round(p.costoTotal || 0), estado, minimo: u.alerta,
          reponer: rep ? rep.texto : '', costoReponer: rep ? rep.costo : 0,
        };
      }).sort((a, b) => a.categoria.localeCompare(b.categoria, 'es') || a.nombre.localeCompare(b.nombre, 'es'));
      const edad = monitor.edadInventario();
      res.set('Cache-Control', 'no-store');
      res.json({ productos, leido: new Date(Date.now() - (edad || 0)).toISOString() });
    } catch (e) {
      console.error('🌐 Panel inventario:', e.message);
      res.status(503).json({ error: 'No pude leer el inventario de VectorPOS ahora.' });
    }
  });

  // ── Estado del bot, del servidor y de los servicios (pestaña «Estado») ──
  app.get('/api/panel/salud', soloAdmin, async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      const r = await require('./salud').resumen();
      const dominio = process.env.WEBHOOK_URL || process.env.RAILWAY_PUBLIC_DOMAIN || '';
      res.json({ ...r, instalar: dominio ? `curl -fsSL https://${dominio}/instalar/salud.sh | sudo bash` : null });
    } catch (e) {
      console.error('🌐 Panel salud:', e.message);
      res.status(503).json({ error: 'No pude leer el estado ahora.' });
    }
  });

  // Monitor del servidor (script sin claves: la clave de la base la lee del propio servidor)
  app.get('/instalar/salud.sh', (req, res) => {
    res.type('text/plain; charset=utf-8').set('Cache-Control', 'no-store')
      .sendFile(require('path').join(__dirname, 'panel', 'servidor', 'salud.sh'));
  });

  // ── Hablarle a Chu desde la página (texto o voz) ──
  const express = require('express');
  let _ocupado = 0;
  async function responder(req, res, texto, oido, pendiente) {
    // Hay un registro esperando confirmación y lo que dijo es «sí, regístralo», «cancela» o «fue por transferencia»
    if (pendiente && ID_PENDIENTE.test(pendiente)) {
      const d = require('./asistente').decisionHablada(texto);
      if (d && require('./registros')._pendientes.has(pendiente)) {
        console.log(`🌐 Panel: decisión hablada «${texto.slice(0, 60)}» → ${d.decision}${d.medio ? ' ' + d.medio : ''} (${pendiente})`);
        res.set('Cache-Control', 'no-store');
        try {
          if (d.decision === 'si') {
            const t = iniciarRegistro(pendiente);
            return res.json({ oido, cerrar: pendiente, trabajo: vistaTrabajo(t), voz: 'Listo, lo estoy registrando en VectorPOS.' });
          }
          const r = await require('./registros').decidir(pendiente, d.decision, { esAdmin: true, medio: d.medio, cual: d.cual });
          return res.json({ oido, cerrar: pendiente, ...aPartes(r), acciones: r?.acciones || [] });
        } catch (e) {
          console.error('🌐 Panel decisión hablada:', e.message);
          return res.status(503).json({ error: 'No pude hacer eso ahora. Usa los botones del resumen.' });
        }
      }
    }
    if (_ocupado >= 2) return res.status(429).json({ error: 'Chu está atendiendo otra consulta. Intenta en unos segundos.' });
    _ocupado++;
    try {
      console.log(`🌐 Panel chat (${req.usuarioPanel?.nombre || 'admin'}): «${texto.slice(0, 80)}»`);
      const r = await agente.procesarMensaje(texto, true, { canal: 'web', usuario: req.usuarioPanel });
      res.set('Cache-Control', 'no-store');
      res.json({ oido, ...aPartes(r), acciones: r?.acciones || [] });
    } catch (e) {
      console.error('🌐 Panel chat:', e.message);
      res.status(503).json({ error: 'No pude responder ahora. Intenta de nuevo.' });
    } finally { _ocupado--; }
  }

  app.post('/api/panel/chat', soloAdmin, express.json({ limit: '20kb' }), async (req, res) => {
    const texto = String(req.body?.texto || '').trim().slice(0, 2000);
    if (!texto) return res.status(400).json({ error: 'Escribe algo.' });
    responder(req, res, texto, null, String(req.body?.pendiente || '').slice(0, 20));
  });

  app.post('/api/panel/voz', soloAdmin,
    express.raw({ type: ['audio/*', 'video/webm', 'video/mp4', 'application/octet-stream'], limit: '12mb' }),
    async (req, res) => {
      const voz = require('./voz');
      if (!voz.disponible()) return res.status(503).json({ error: 'Falta GROQ_API_KEY para escuchar audios.' });
      if (!Buffer.isBuffer(req.body) || req.body.length < 1000) return res.status(400).json({ error: 'No llegó el audio. Intenta de nuevo.' });
      const tipo = String(req.headers['content-type'] || '');
      const nombre = /mp4|m4a|aac/.test(tipo) ? 'voz.mp4' : /ogg/.test(tipo) ? 'voz.ogg' : /mpeg|mp3/.test(tipo) ? 'voz.mp3' : 'voz.webm';
      let texto;
      try { texto = await voz.transcribir(req.body, nombre); }
      catch (e) { console.error('🌐 Panel voz:', e.message); return res.status(502).json({ error: 'No pude escuchar el audio. Intenta de nuevo.' }); }
      if (!texto) return res.status(422).json({ error: 'No escuché nada. ¿Lo repites?' });
      responder(req, res, texto, texto, String(req.query.pendiente || '').slice(0, 20));
    });

  // Botones de confirmar / cancelar lo que Chu va a registrar en VectorPOS
  app.post('/api/panel/accion', soloAdmin, express.json({ limit: '4kb' }), async (req, res) => {
    const id = String(req.body?.id || '').slice(0, 20), decision = String(req.body?.decision || '').slice(0, 10);
    if (!/^[a-f0-9]{6,20}$/.test(id)) return res.status(400).json({ error: 'Acción no válida.' });
    console.log(`🌐 Panel acción (${req.usuarioPanel?.nombre || 'admin'}): ${decision} ${id}`);
    if (decision === 'si' && req.body?.enVivo === true) {
      res.set('Cache-Control', 'no-store');
      return res.json({ trabajo: vistaTrabajo(iniciarRegistro(id)) });
    }
    try {
      const r = await require('./registros').decidir(id, decision, { esAdmin: true });
      res.set('Cache-Control', 'no-store');
      res.json({ ...aPartes(r), acciones: r?.acciones || [] });
    } catch (e) {
      console.error('🌐 Panel acción:', e.message);
      res.status(503).json({ error: 'No pude terminar el registro. Revisa VectorPOS → Gastos antes de repetirlo.' });
    }
  });

  // Pasos de un registro en curso (la página pregunta cada segundo)
  app.get('/api/panel/trabajo/:id', soloAdmin, (req, res) => {
    const t = require('./asistente').verTrabajo(req.params.id);
    if (!t) return res.status(404).json({ error: 'Ese registro ya no está en memoria. Revisa VectorPOS para ver si quedó.' });
    res.set('Cache-Control', 'no-store');
    res.json(vistaTrabajo(t));
  });

  // «¿Cómo voy?»: metas del día y del mes, lo que se acaba y lo que más se vende
  app.get('/api/panel/alertas', soloAdmin, async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      res.json(await require('./asistente').briefing({ alInstante: true }));
    } catch (e) {
      console.error('🌐 Panel alertas:', e.message);
      res.status(503).json({ error: 'No pude armar las alertas ahora. Intenta en un minuto.' });
    }
  });

  console.log(`🌐 API del panel web lista en /api/panel (orígenes: ${ORIGENES.join(', ')})`);
}

module.exports = { montar, INFORMES, GRAFICAS, vigenciaInforme, aPartes, conEspera };
