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
    res.set('Access-Control-Allow-Headers', 'Authorization');
    res.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.set('Access-Control-Max-Age', '600');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
}

async function soloAdmin(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  if (!token || token.length > 4096) return res.status(401).json({ error: 'Inicia sesión de nuevo.' });
  try {
    const u = await verificar(token);
    if (!u) return res.status(401).json({ error: 'Tu sesión venció. Ingresa de nuevo.' });
    if (u.rol !== 'admin') return res.status(403).json({ error: 'Los informes solo los ve el administrador.' });
    req.usuarioPanel = u;
    next();
  } catch (e) {
    console.error('🌐 Panel: no pude verificar la sesión —', e.message);
    res.status(502).json({ error: 'No pude confirmar tu sesión con el servidor de clientes. Intenta de nuevo.' });
  }
}

// Texto de Telegram → partes simples para la página (la página lo pinta como texto, nunca como HTML)
function aPartes(r) {
  const out = { textos: [], imagenes: [] };
  if (r == null) return out;
  if (typeof r === 'string') out.textos.push(r);
  else if (r.tipo === 'mensajes') out.textos.push(...r.partes);
  else if (r.tipo === 'fotos') {
    for (const f of r.fotos || []) {
      out.imagenes.push({ png: Buffer.from(f.buffer).toString('base64'), texto: f.caption || '' });
    }
    if (r.texto) out.textos.push(r.texto);
  } else if (r.texto) out.textos.push(r.texto);
  return out;
}

const _enCurso = new Map(); // dos pedidos del mismo informe a la vez comparten la consulta

function montar(app, { agente, estadisticas, graficas }) {
  app.use('/api/panel', cors);

  app.get('/api/panel/catalogo', soloAdmin, (req, res) => {
    res.json({ informes: Object.entries(INFORMES).map(([op, nombre]) => ({ op, nombre })), graficas: GRAFICAS });
  });

  app.get('/api/panel/metricas', soloAdmin, async (req, res) => {
    try {
      const datos = await estadisticas.obtenerDatos({ forzar: req.query.fresco === '1' });
      const m = estadisticas.calcularMetricas(datos);
      res.set('Cache-Control', 'no-store');
      res.json({ ...m, generado: datos.generado });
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
      if (!_enCurso.has(op)) {
        _enCurso.set(op, agente.procesarMensaje(op, true).finally(() => _enCurso.delete(op)));
      }
      const r = await _enCurso.get(op);
      res.set('Cache-Control', 'no-store');
      res.json({ op, nombre: INFORMES[op], generado: new Date(), ...aPartes(r) });
    } catch (e) {
      console.error('🌐 Panel informe:', e.message);
      res.status(503).json({ error: 'No pude sacar ese informe ahora. Intenta en un minuto.' });
    }
  });
  console.log(`🌐 API del panel web lista en /api/panel (orígenes: ${ORIGENES.join(', ')})`);
}

module.exports = { montar, INFORMES, GRAFICAS };
