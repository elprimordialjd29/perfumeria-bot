/**
 * database-pg.js - La misma base de datos del bot, pero en TU PostgreSQL
 * (servidor propio) en vez de Supabase. Se activa sola cuando existe DATABASE_URL.
 * Mismas tablas que en Supabase: ventas, ventas_pos, productos, config.
 */
const { Pool, types } = require('pg');

types.setTypeParser(1700, v => parseFloat(v));                 // numeric → número (igual que Supabase)
types.setTypeParser(20, v => parseInt(v, 10));                 // bigint  → número
types.setTypeParser(1082, v => v);                             // date    → 'YYYY-MM-DD'
types.setTypeParser(1184, v => new Date(v).toISOString());     // timestamptz → texto ISO
types.setTypeParser(1114, v => v.replace(' ', 'T'));           // timestamp   → texto ISO

let pool = null;
let listo = null;

function db() {
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : false,
      max: 4,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
    });
    pool.on('error', e => console.error('⚠️ PostgreSQL:', e.message));
  }
  return pool;
}

// Crea las tablas si no existen (si ya las migraste desde Supabase, no toca nada)
function preparar() {
  if (!listo) {
    listo = db().query(`
      create table if not exists config (
        key text primary key,
        value text
      );
      create table if not exists ventas (
        id bigserial primary key,
        fecha timestamptz not null default now(),
        vendedor text not null,
        producto text not null,
        precio numeric not null default 0,
        cantidad integer not null default 1,
        total numeric not null default 0,
        chat text default '',
        fuente text default 'bot'
      );
      create table if not exists ventas_pos (
        id bigserial primary key,
        fecha date unique not null,
        total_dia numeric default 0,
        num_transacciones integer default 0,
        raw_data jsonb,
        created_at timestamptz default now()
      );
      create table if not exists productos (
        id bigserial primary key,
        nombre text unique not null,
        precio numeric default 0,
        stock integer default 0
      );
    `).then(() => console.log('🗄️  PostgreSQL propio listo (tablas del bot verificadas)'))
      .catch(e => { listo = null; throw e; });
  }
  return listo;
}

async function q(sql, params = []) {
  await preparar();
  return (await db().query(sql, params)).rows;
}

// ── VENTAS ─────────────────────────────────────
async function registrarVenta({ vendedor, producto, precio, cantidad = 1, chat, fuente = 'bot' }) {
  const p = parseFloat(precio), c = parseInt(cantidad);
  const [fila] = await q(
    `insert into ventas (vendedor, producto, precio, cantidad, total, chat, fuente)
     values ($1,$2,$3,$4,$5,$6,$7) returning *`,
    [vendedor.trim(), producto.trim(), p, c, p * c, chat || '', fuente]);
  return fila;
}

// Copia una venta tal cual viene de Supabase (con su fecha original)
async function importarVenta(v) {
  await q(`insert into ventas (fecha, vendedor, producto, precio, cantidad, total, chat, fuente)
           values ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [v.fecha || new Date().toISOString(), v.vendedor || '', v.producto || '', v.precio || 0,
     v.cantidad || 1, v.total || 0, v.chat || '', v.fuente || 'bot']);
}

async function obtenerVentas({ desde, hasta, vendedor } = {}) {
  const w = [], v = [];
  if (desde) { v.push(desde); w.push(`fecha >= $${v.length}`); }
  if (hasta) { v.push(hasta); w.push(`fecha <= $${v.length}`); }
  if (vendedor) { v.push(vendedor); w.push(`vendedor ilike $${v.length}`); }
  return q(`select * from ventas ${w.length ? 'where ' + w.join(' and ') : ''} order by fecha desc`, v);
}

// ── VENTAS DEL POS ─────────────────────────────
async function guardarDatosPOS({ fecha, total_dia, num_transacciones, raw_data }) {
  await q(`insert into ventas_pos (fecha, total_dia, num_transacciones, raw_data) values ($1,$2,$3,$4)
           on conflict (fecha) do update set total_dia = excluded.total_dia,
             num_transacciones = excluded.num_transacciones, raw_data = excluded.raw_data`,
    [fecha, total_dia, num_transacciones, raw_data == null ? null : JSON.stringify(raw_data)]);
}

async function obtenerDatosPOS({ desde, hasta } = {}) {
  const w = [], v = [];
  if (desde) { v.push(desde); w.push(`fecha >= $${v.length}`); }
  if (hasta) { v.push(hasta); w.push(`fecha <= $${v.length}`); }
  return q(`select * from ventas_pos ${w.length ? 'where ' + w.join(' and ') : ''} order by fecha desc`, v);
}

// ── PRODUCTOS ──────────────────────────────────
async function agregarProducto({ nombre, precio, stock = 0 }) {
  await q(`insert into productos (nombre, precio, stock) values ($1,$2,$3)
           on conflict (nombre) do update set precio = excluded.precio, stock = excluded.stock`,
    [nombre.trim(), parseFloat(precio), parseInt(stock)]);
}

async function obtenerProductos() {
  try { return await q('select * from productos order by nombre'); } catch { return []; }
}

// ── CONFIG (clave → valor) ─────────────────────
async function guardarConfig(key, value) {
  await q(`insert into config (key, value) values ($1,$2)
           on conflict (key) do update set value = excluded.value`, [key, value]);
}

async function leerConfig(key) {
  const [fila] = await q('select value from config where key = $1', [key]);
  return fila?.value || null;
}

async function todasConfig() {
  return q('select key, value from config');
}

async function configPorPrefijo(prefijo) {
  return q('select key, value from config where key like $1', [prefijo.replace(/[%_]/g, '\\$&') + '%']);
}

async function configPorClaves(claves) {
  return q('select key, value from config where key = any($1)', [claves]);
}

// Cierra la conexión (para las pruebas)
async function cerrar() {
  if (pool) { const p = pool; pool = null; listo = null; await p.end(); }
}

// Para el aviso de arranque: confirma que la conexión funciona
async function probar() {
  const [r] = await q('select current_database() as db, (select count(*) from ventas) as ventas, (select count(*) from config) as config');
  return r;
}

module.exports = {
  registrarVenta, importarVenta, obtenerVentas, guardarDatosPOS, obtenerDatosPOS,
  agregarProducto, obtenerProductos, guardarConfig, leerConfig,
  todasConfig, configPorPrefijo, configPorClaves, probar, q, cerrar,
};
