/**
 * database.js - Base de datos Supabase (PostgreSQL en la nube)
 * Guarda: ventas, productos, conversaciones, config y datos del POS
 */

require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');
const fs = require('fs');
const path = require('path');

// ──────────────────────────────────────────────
// CLIENTE SUPABASE
// ──────────────────────────────────────────────

let supabase = null;

// Si hay DATABASE_URL (tu PostgreSQL propio) se usa ese; si no, Supabase.
// DB_PROVEEDOR=supabase obliga a seguir en Supabase aunque exista DATABASE_URL.
const PG = process.env.DATABASE_URL && process.env.DB_PROVEEDOR !== 'supabase' ? require('./database-pg') : null;
const PROVEEDOR = PG ? 'PostgreSQL propio' : 'Supabase';

function getSupabase() {
  if (!supabase) {
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_KEY) {
      throw new Error('Faltan SUPABASE_URL y SUPABASE_KEY en el .env');
    }
    supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY);
  }
  return supabase;
}

// ──────────────────────────────────────────────
// VENTAS
// ──────────────────────────────────────────────

async function registrarVenta({ vendedor, producto, precio, cantidad = 1, chat, fuente = 'bot' }) {
  if (PG) return PG.registrarVenta({ vendedor, producto, precio, cantidad, chat, fuente });
  const total = parseFloat(precio) * parseInt(cantidad);
  const { data, error } = await getSupabase()
    .from('ventas')
    .insert([{
      vendedor: vendedor.trim(),
      producto: producto.trim(),
      precio: parseFloat(precio),
      cantidad: parseInt(cantidad),
      total,
      chat: chat || '',
      fuente,
    }])
    .select()
    .single();

  if (error) throw new Error(`Error registrando venta: ${error.message}`);
  return data;
}

async function obtenerVentas({ desde, hasta, vendedor } = {}) {
  if (PG) return PG.obtenerVentas({ desde, hasta, vendedor });
  let query = getSupabase().from('ventas').select('*').order('fecha', { ascending: false });

  if (desde) query = query.gte('fecha', desde);
  if (hasta) query = query.lte('fecha', hasta);
  if (vendedor) query = query.ilike('vendedor', vendedor);

  const { data, error } = await query;
  if (error) throw new Error(`Error obteniendo ventas: ${error.message}`);
  return data || [];
}

// ──────────────────────────────────────────────
// VENTAS DEL POS (VectorPOS)
// ──────────────────────────────────────────────

async function guardarDatosPOS({ fecha, total_dia, num_transacciones, raw_data }) {
  if (PG) return PG.guardarDatosPOS({ fecha, total_dia, num_transacciones, raw_data });
  const { error } = await getSupabase()
    .from('ventas_pos')
    .upsert([{ fecha, total_dia, num_transacciones, raw_data }], { onConflict: 'fecha' });

  if (error) throw new Error(`Error guardando datos POS: ${error.message}`);
}

async function obtenerDatosPOS({ desde, hasta } = {}) {
  if (PG) return PG.obtenerDatosPOS({ desde, hasta });
  let query = getSupabase().from('ventas_pos').select('*').order('fecha', { ascending: false });
  if (desde) query = query.gte('fecha', desde);
  if (hasta) query = query.lte('fecha', hasta);
  const { data, error } = await query;
  if (error) throw new Error(`Error obteniendo datos POS: ${error.message}`);
  return data || [];
}

// ──────────────────────────────────────────────
// RANKING DE VENTAS
// ──────────────────────────────────────────────

function calcularRanking(ventas) {
  const resumen = {};
  for (const v of ventas) {
    if (!resumen[v.vendedor]) resumen[v.vendedor] = { vendedor: v.vendedor, totalVentas: 0, totalMonto: 0, productos: {} };
    resumen[v.vendedor].totalVentas += v.cantidad;
    resumen[v.vendedor].totalMonto += parseFloat(v.total);
    resumen[v.vendedor].productos[v.producto] = (resumen[v.vendedor].productos[v.producto] || 0) + v.cantidad;
  }
  return Object.values(resumen).sort((a, b) => b.totalMonto - a.totalMonto);
}

function calcularRankingProductos(ventas) {
  const resumen = {};
  for (const v of ventas) {
    if (!resumen[v.producto]) resumen[v.producto] = { producto: v.producto, totalVendido: 0, totalMonto: 0 };
    resumen[v.producto].totalVendido += v.cantidad;
    resumen[v.producto].totalMonto += parseFloat(v.total);
  }
  return Object.values(resumen).sort((a, b) => b.totalMonto - a.totalMonto);
}

// ──────────────────────────────────────────────
// PRODUCTOS DEL CATÁLOGO
// ──────────────────────────────────────────────

async function agregarProducto({ nombre, precio, stock = 0 }) {
  if (PG) return PG.agregarProducto({ nombre, precio, stock });
  const { error } = await getSupabase()
    .from('productos')
    .upsert([{ nombre: nombre.trim(), precio: parseFloat(precio), stock: parseInt(stock) }], { onConflict: 'nombre' });
  if (error) throw new Error(`Error agregando producto: ${error.message}`);
}

async function obtenerProductos() {
  if (PG) return PG.obtenerProductos();
  const { data, error } = await getSupabase().from('productos').select('*').order('nombre');
  if (error) return [];
  return data || [];
}

// ──────────────────────────────────────────────
// HISTORIAL DE CONVERSACIÓN
// ──────────────────────────────────────────────

// Usamos un caché local en memoria (no necesita persistir entre reinicios)
const cacheConversaciones = {};

function guardarMensaje(chatId, role, content) {
  if (!cacheConversaciones[chatId]) cacheConversaciones[chatId] = [];
  cacheConversaciones[chatId].push({ role, content });
  if (cacheConversaciones[chatId].length > 20) {
    cacheConversaciones[chatId] = cacheConversaciones[chatId].slice(-20);
  }
}

function obtenerHistorial(chatId) {
  return cacheConversaciones[chatId] || [];
}

function limpiarHistorial(chatId) {
  cacheConversaciones[chatId] = [];
}

// ──────────────────────────────────────────────
// CONFIGURACIÓN
// ──────────────────────────────────────────────

const configCache = {};

async function obtenerConfig() {
  if (Object.keys(configCache).length > 0) return configCache;

  const data = PG ? await PG.todasConfig().catch(() => null) : (await getSupabase().from('config').select('*')).data;
  const cfg = {
    adminNumber: '',
    negocio: 'Perfumería',
    metaMensual: parseInt(process.env.META_MENSUAL) || 10000000,
  };

  if (data) {
    for (const row of data) cfg[row.key] = row.value;
  }

  Object.assign(configCache, cfg);
  return configCache;
}

async function actualizarConfig(campos) {
  for (const [key, value] of Object.entries(campos)) await guardarConfig(key, String(value));
  Object.assign(configCache, campos);
}

// ──────────────────────────────────────────────
// REQUERIMIENTOS
// Guardados como JSON en la tabla config (clave: "requerimientos")
// ──────────────────────────────────────────────

async function guardarRequerimiento(descripcion) {
  const valor = await leerConfig('requerimientos');
  const lista = valor ? JSON.parse(valor) : [];

  const nuevoId = (lista.length > 0 ? Math.max(...lista.map(r => r.id)) : 0) + 1;
  const nuevo = {
    id: nuevoId,
    descripcion,
    fecha: new Date().toISOString(),
    estado: 'pendiente',
  };
  lista.push(nuevo);

  await guardarConfig('requerimientos', JSON.stringify(lista));
  return nuevo;
}

async function listarRequerimientos() {
  const valor = await leerConfig('requerimientos');
  return valor ? JSON.parse(valor) : [];
}

// ──────────────────────────────────────────────
// USUARIOS AUTORIZADOS
// Guardados como JSON en config (clave: "usuarios_autorizados")
// ──────────────────────────────────────────────

async function listarUsuarios() {
  const valor = await leerConfig('usuarios_autorizados');
  return valor ? JSON.parse(valor) : [];
}

async function agregarUsuario({ chatId, nombre }) {
  const lista = await listarUsuarios();
  if (lista.find(u => u.chatId === chatId)) return false; // ya existe
  lista.push({ chatId, nombre, fecha: new Date().toISOString() });
  await guardarConfig('usuarios_autorizados', JSON.stringify(lista));
  return true;
}

async function quitarUsuario(chatId) {
  const lista = await listarUsuarios();
  const nueva = lista.filter(u => u.chatId !== chatId);
  await guardarConfig('usuarios_autorizados', JSON.stringify(nueva));
  return lista.length !== nueva.length;
}

async function esUsuarioAutorizado(chatId) {
  const lista = await listarUsuarios();
  return lista.some(u => u.chatId === chatId);
}

// ──────────────────────────────────────────────
// CONTENIDO REDES SOCIALES
// Guarda estado en config: contenido_{fecha}_{red} = JSON
// ──────────────────────────────────────────────

async function marcarContenidoPublicado(fecha, red) {
  const key = `contenido_${fecha}_${red}`;
  const hora = new Date().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', hour12: true });
  const value = JSON.stringify({ done: true, hora });
  await guardarConfig(key, value);
}

async function obtenerEstadoContenido(fecha) {
  const redes = ['whatsapp', 'instagram', 'tiktok'];
  const keys = redes.map(r => `contenido_${fecha}_${r}`);
  const data = PG ? await PG.configPorClaves(keys) : (await getSupabase().from('config').select('key, value').in('key', keys)).data;
  const estado = { whatsapp: null, instagram: null, tiktok: null };
  if (data) {
    for (const row of data) {
      const red = row.key.replace(`contenido_${fecha}_`, '');
      try { estado[red] = JSON.parse(row.value); } catch(e) {}
    }
  }
  return estado;
}

async function obtenerEstadoSemana(desde, hasta) {
  // Obtener todos los registros de contenido en el rango
  const data = PG ? await PG.configPorPrefijo('contenido_')
    : (await getSupabase().from('config').select('key, value').like('key', 'contenido_%')).data;
  const dias = {};
  if (data) {
    for (const row of data) {
      const parts = row.key.split('_'); // ['contenido', 'YYYY-MM-DD', 'red']
      if (parts.length < 3) continue;
      const fecha = parts[1];
      const red = parts[2];
      if (fecha < desde || fecha > hasta) continue;
      if (!dias[fecha]) dias[fecha] = { whatsapp: null, instagram: null, tiktok: null };
      try { dias[fecha][red] = JSON.parse(row.value); } catch(e) {}
    }
  }
  return dias;
}

async function guardarConfig(key, value) {
  if (PG) return PG.guardarConfig(key, value);
  await getSupabase().from('config').upsert([{ key, value }], { onConflict: 'key' });
}

async function leerConfig(key) {
  if (PG) return PG.leerConfig(key);
  const { data } = await getSupabase().from('config').select('value').eq('key', key).single();
  return data?.value || null;
}

// ──────────────────────────────────────────────
// PASO DE SUPABASE → POSTGRESQL PROPIO
// Si tu PostgreSQL no tiene la configuración del bot (usuarios, memoria, etc.)
// y Supabase sigue configurado, copia los datos una sola vez al arrancar.
// ──────────────────────────────────────────────

async function leerTodoSupabase(tabla) {
  const filas = [];
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await getSupabase().from(tabla).select('*').range(desde, desde + 999);
    if (error) throw new Error(`${tabla}: ${error.message}`);
    filas.push(...(data || []));
    if (!data || data.length < 1000) return filas;
  }
}

async function migrarDesdeSupabase() {
  if (!PG) return null;
  const estado = await PG.probar();
  if (Number(estado.config) > 0 || !process.env.SUPABASE_URL || !process.env.SUPABASE_KEY) return { copiado: false, ...estado };
  const r = { config: 0, ventas: 0, ventas_pos: 0, productos: 0 };
  for (const f of await leerTodoSupabase('config')) { await PG.guardarConfig(f.key, f.value); r.config++; }
  for (const f of await leerTodoSupabase('ventas_pos')) { await PG.guardarDatosPOS(f); r.ventas_pos++; }
  for (const f of await leerTodoSupabase('productos').catch(() => [])) { await PG.agregarProducto(f); r.productos++; }
  if (Number(estado.ventas) === 0) {
    for (const f of await leerTodoSupabase('ventas').catch(() => [])) { await PG.importarVenta(f); r.ventas++; }
  }
  return { copiado: true, ...r };
}

module.exports = {
  PROVEEDOR,
  migrarDesdeSupabase,
  registrarVenta,
  obtenerVentas,
  guardarDatosPOS,
  obtenerDatosPOS,
  calcularRanking,
  calcularRankingProductos,
  agregarProducto,
  obtenerProductos,
  guardarMensaje,
  obtenerHistorial,
  limpiarHistorial,
  obtenerConfig,
  actualizarConfig,
  guardarRequerimiento,
  listarRequerimientos,
  listarUsuarios,
  agregarUsuario,
  quitarUsuario,
  esUsuarioAutorizado,
  marcarContenidoPublicado,
  obtenerEstadoContenido,
  obtenerEstadoSemana,
  guardarConfig,
  leerConfig,
};
