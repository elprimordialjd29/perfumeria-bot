// Memoria del negocio: lo que el dueño le enseña a Chu (recetas, precios,
// proveedores, reglas...) más un resumen automático de cómo va la tienda.
// Se guarda en Supabase (tabla config, clave "conocimiento"), así sobrevive a
// los reinicios y despliegues de Railway.
const db = require('./database');
const historico = require('./historico');

const CLAVE = 'conocimiento';
const MAX_DATOS = 300;
const PERFIL_CADA_MS = 6 * 60 * 60 * 1000;

let cache = null;
let perfil = { texto: null, fecha: 0 };

async function listar() {
  if (cache) return cache;
  try {
    const v = await db.leerConfig(CLAVE);
    cache = v ? JSON.parse(v) : [];
  } catch (e) {
    console.error('⚠️ Memoria: no pude leer', e.message);
    cache = [];
  }
  return cache;
}

async function guardar(lista) {
  await db.guardarConfig(CLAVE, JSON.stringify(lista));
  cache = lista;
}

const normalizar = t => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

async function aprender(texto, fuente = 'dueño') {
  const limpio = String(texto || '').replace(/\s+/g, ' ').trim().slice(0, 500);
  if (limpio.length < 3) return { ok: false, motivo: 'vacío' };
  const lista = [...await listar()];
  if (lista.some(d => normalizar(d.texto) === normalizar(limpio))) return { ok: false, motivo: 'repetido' };
  const id = (lista.reduce((m, d) => Math.max(m, d.id), 0) || 0) + 1;
  lista.push({ id, texto: limpio, fuente, fecha: new Date().toISOString() });
  while (lista.length > MAX_DATOS) lista.shift();
  await guardar(lista);
  return { ok: true, id, total: lista.length };
}

async function olvidar(id) {
  const lista = await listar();
  const dato = lista.find(d => d.id === Number(id));
  if (!dato) return null;
  await guardar(lista.filter(d => d.id !== dato.id));
  return dato;
}

async function perfilNegocio() {
  if (perfil.texto && Date.now() - perfil.fecha < PERFIL_CADA_MS) return perfil.texto;
  try {
    const texto = await historico.perfilNegocio();
    perfil = { texto, fecha: Date.now() };
  } catch (e) {
    console.error('⚠️ Memoria: perfil del negocio', e.message);
    perfil.fecha = Date.now(); // no reintentar en cada mensaje
  }
  return perfil.texto;
}

// Bloque que se agrega al prompt de la IA.
async function paraPrompt() {
  const [datos, resumen] = await Promise.all([listar(), perfilNegocio()]);
  const partes = [];
  if (datos.length) {
    partes.push('━━━ LO QUE EL DUEÑO TE HA ENSEÑADO (úsalo siempre, es la verdad del negocio) ━━━\n' +
      datos.map(d => `• ${d.texto}`).join('\n'));
  }
  if (resumen) {
    partes.push('━━━ CÓMO VA EL NEGOCIO (resumen automático del histórico, no es en tiempo real) ━━━\n' + resumen);
  }
  return partes.join('\n\n');
}

// Palabras para que el reconocimiento de voz escriba bien nombres propios.
async function vocabulario() {
  const datos = await listar();
  const base = 'SALMA PERFUM, VectorPOS, Chu, esencia, esencias, envase, réplica 1.1, originales, Bancolombia, Nequi, cajero, restock, inventario, mililitros, 30 ml, 50 ml, 100 ml.';
  const extra = datos.slice(-40).map(d => d.texto).join(' ');
  return (base + ' ' + extra).slice(0, 800);
}

function mensajeLista(datos) {
  if (!datos.length) {
    return '🧠 Todavía no me has enseñado nada.\n\nEscríbeme o mándame un audio así:\n' +
      '_"Aprende que un perfume de 30 ml lleva 10 ml de esencia y un envase de 30"_';
  }
  return `🧠 *Lo que sé de la perfumería* (${datos.length})\n\n` +
    datos.map(d => `*${d.id}.* ${d.texto}`).join('\n') +
    '\n\n_Para borrar uno: "olvida 3"_';
}

module.exports = { listar, aprender, olvidar, paraPrompt, vocabulario, mensajeLista, perfilNegocio };
