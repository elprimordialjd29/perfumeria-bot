// Panel web de SALMA PERFUM: lee el histórico que el bot guarda en PostgreSQL.
// Variables: DATABASE_URL, PANEL_PASSWORD, META_MENSUAL, PORT (3100), PANEL_SECRET, PANEL_COOKIE_SEGURA
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { Pool, types } = require('pg');
const { calcularMetricas, sumarDias, diasEnMes } = require('../metricas');

types.setTypeParser(1082, v => v);
types.setTypeParser(20, v => parseInt(v, 10));

const PORT = parseInt(process.env.PORT, 10) || 3100;
const PASSWORD = process.env.PANEL_PASSWORD;
const SECRETO = process.env.PANEL_SECRET || crypto.randomBytes(32).toString('hex');
const COOKIE_SEGURA = process.env.PANEL_COOKIE_SEGURA === 'true';
const META_MENSUAL = parseInt(process.env.META_MENSUAL, 10) || 10000000;
const DURACION_SESION_MS = 7 * 24 * 60 * 60 * 1000;

if (!process.env.DATABASE_URL || !PASSWORD) {
  console.error('❌ Faltan DATABASE_URL y/o PANEL_PASSWORD');
  process.exit(1);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
const q = async (sql, params) => (await pool.query(sql, params)).rows;

// ── Sesión: cookie firmada "expira.firma" ─────────────────────────
const firmar = exp => crypto.createHmac('sha256', SECRETO).update(String(exp)).digest('hex');
function sesionValida(req) {
  const c = (req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith('panel='));
  if (!c) return false;
  const [exp, firma] = c.slice(6).split('.');
  if (!exp || !firma || Number(exp) < Date.now()) return false;
  const esperada = firmar(exp);
  return firma.length === esperada.length && crypto.timingSafeEqual(Buffer.from(firma), Buffer.from(esperada));
}

const intentos = new Map(); // ip → { n, desde }
function bloqueado(ip) {
  const r = intentos.get(ip);
  if (!r || Date.now() - r.desde > 15 * 60 * 1000) return false;
  return r.n >= 8;
}
function registrarFallo(ip) {
  const r = intentos.get(ip);
  if (!r || Date.now() - r.desde > 15 * 60 * 1000) intentos.set(ip, { n: 1, desde: Date.now() });
  else r.n++;
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback');
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  next();
});
app.use(express.urlencoded({ extended: false, limit: '2kb' }));

const publico = path.join(__dirname, 'public');
app.get('/login', (req, res) => res.sendFile(path.join(publico, 'login.html')));
app.get('/estilos.css', (req, res) => res.sendFile(path.join(publico, 'estilos.css')));
app.get('/login.js', (req, res) => res.sendFile(path.join(publico, 'login.js')));

app.post('/login', (req, res) => {
  const ip = req.ip;
  if (bloqueado(ip)) return res.redirect('/login?e=bloqueado');
  const dada = Buffer.from(String(req.body.password || ''));
  const real = Buffer.from(PASSWORD);
  const ok = dada.length === real.length && crypto.timingSafeEqual(dada, real);
  if (!ok) {
    registrarFallo(ip);
    return res.redirect('/login?e=1');
  }
  intentos.delete(ip);
  const exp = Date.now() + DURACION_SESION_MS;
  res.set('Set-Cookie', `panel=${exp}.${firmar(exp)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${DURACION_SESION_MS / 1000}${COOKIE_SEGURA ? '; Secure' : ''}`);
  res.redirect('/');
});

app.post('/salir', (req, res) => {
  res.set('Set-Cookie', 'panel=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  res.redirect('/login');
});

app.use((req, res, next) => {
  if (sesionValida(req)) return next();
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'sesión vencida' });
  res.redirect('/login');
});

app.get('/vendor/chart.js', (req, res) => res.sendFile(path.join(__dirname, 'node_modules/chart.js/dist/chart.umd.js')));
app.use(express.static(publico, { index: 'index.html' }));

// ── Datos ─────────────────────────────────────────────────────────
const hoyColombia = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });

app.get('/api/datos', async (req, res) => {
  try {
    const hoyReal = hoyColombia();
    const mes = /^\d{4}-\d{2}$/.test(req.query.mes || '') ? req.query.mes : hoyReal.slice(0, 7);
    const [anio, m] = mes.split('-').map(Number);
    const ultimoDia = `${mes}-${String(diasEnMes(anio, m)).padStart(2, '0')}`;
    const hoy = mes === hoyReal.slice(0, 7) ? hoyReal : ultimoDia < hoyReal ? ultimoDia : hoyReal;

    const [serie, cajeros, horas, meses, sync] = await Promise.all([
      q(`select fecha, total as "totalVentas", tickets, efectivo, bancolombia, nequi
           from ventas_dia where fecha between $1 and $2 order by fecha`, [sumarDias(hoy, -92), hoy]),
      q(`select cajero, sum(total)::bigint total, sum(tickets)::int tickets
           from ventas_cajero_dia where fecha between $1 and $2 group by cajero order by total desc`, [`${mes}-01`, hoy]),
      q(`select hora, sum(total)::bigint total from ventas_hora_dia
           where fecha between $1 and $2 group by hora order by hora`, [sumarDias(hoy, -29), hoy]),
      q(`select to_char(fecha, 'YYYY-MM') mes, sum(total)::bigint total, sum(tickets)::int tickets
           from ventas_dia where fecha >= ($1::date - interval '12 months') group by 1 order by 1`, [`${mes}-01`]),
      q(`select max(actualizado) ultima from ventas_dia`),
    ]);

    const metricas = calcularMetricas({
      hoy, serie, cajeros, horas, metaMensual: META_MENSUAL, generado: sync[0]?.ultima || new Date(),
    });
    const diasConTabla = serie.filter(d => d.fecha.startsWith(mes)).reverse();
    res.json({
      mes, hoy, esMesActual: mes === hoyReal.slice(0, 7),
      metricas, meses: meses.filter(x => x.mes <= mes), dias: diasConTabla,
      ultimaSync: sync[0]?.ultima || null,
    });
  } catch (e) {
    if (e.code === '42P01') return res.json({ vacio: true }); // el bot aún no crea las tablas
    console.error('api/datos:', e.message);
    res.status(500).json({ error: 'No pude leer la base de datos' });
  }
});

app.get('/api/meses', async (req, res) => {
  try {
    res.json(await q(`select distinct to_char(fecha, 'YYYY-MM') mes from ventas_dia order by 1 desc`));
  } catch (e) {
    if (e.code === '42P01') return res.json([]);
    res.status(500).json({ error: 'No pude leer la base de datos' });
  }
});

app.listen(PORT, () => console.log(`📊 Panel SALMA PERFUM en http://localhost:${PORT}`));
