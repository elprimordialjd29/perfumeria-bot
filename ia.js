// Cliente único de IA para todo el bot.
//
// GRATIS por defecto: si no hay ANTHROPIC_API_KEY se usa solo Groq (plan gratuito).
// Si algún día pones ANTHROPIC_API_KEY, se usa Claude (de pago) y Groq queda de respaldo.
//
// Groq gratis tiene límites por minuto y por día: si un modelo llega a su límite
// se pasa al siguiente de la lista.
const Groq = require('groq-sdk');

const CLAUDE_MODELO = process.env.CLAUDE_MODEL || 'claude-opus-5-5';
// Lista inicial; si Groq dice que un modelo no existe, el bot pide la lista real a Groq
let GROQ_MODELOS = (process.env.GROQ_MODELOS ||
  'openai/gpt-oss-120b,openai/gpt-oss-20b,qwen/qwen3-32b,llama-3.3-70b-versatile')
  .split(',').map(s => s.trim()).filter(Boolean);

const groq = process.env.GROQ_API_KEY ? new Groq({ apiKey: process.env.GROQ_API_KEY }) : null;

let claude = null;
if (process.env.ANTHROPIC_API_KEY && process.env.IA_PROVEEDOR !== 'groq') {
  const Anthropic = require('@anthropic-ai/sdk');
  claude = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
}

const MODELO = claude ? CLAUDE_MODELO : `Groq gratis (${GROQ_MODELOS[0]})`;

class RechazoIA extends Error {}
class SinIA extends Error {}

const textoSistema = system => !system ? '' :
  typeof system === 'string' ? system : system.map(b => b.text).join('\n\n');

// Respuestas cortas para conversar; más largas para análisis
const TOKENS_GROQ = { low: 1024, medium: 3000, high: 4000 };

// Modelos de Groq que llegaron a su límite gratis: no se reintentan hasta que pase el tiempo
const enPausa = new Map();

// Orden de preferencia para elegir entre los modelos que tenga la cuenta de Groq
const PREFERENCIA = [/gpt-oss-120b/, /llama-4-maverick/, /llama-3\.3-70b/, /kimi-k2/, /qwen3?-32b/,
  /llama-4-scout/, /gpt-oss-20b/, /8b-instant|8b/];
const NO_CHAT = /whisper|tts|orpheus|guard|playai|distil|compound|safeguard|allam/i;

let listaReal = null;      // { at, chat: [...], voz: [...] }
async function modelosDisponibles(forzar = false) {
  if (!groq) return null;
  if (!forzar && listaReal && Date.now() - listaReal.at < 3600_000) return listaReal;
  const r = await groq.models.list();
  const ids = (r.data || []).filter(m => m.active !== false).map(m => m.id);
  const rango = id => { const i = PREFERENCIA.findIndex(re => re.test(id)); return i < 0 ? 99 : i; };
  const chat = ids.filter(id => !NO_CHAT.test(id)).sort((a, b) => rango(a) - rango(b));
  const voz = ids.filter(id => /whisper/i.test(id)).sort((a, b) => (/turbo/.test(b) ? 1 : 0) - (/turbo/.test(a) ? 1 : 0));
  listaReal = { at: Date.now(), chat, voz };
  // Usar solo los modelos de la lista que la cuenta sí tiene (en el orden configurado)
  const validos = GROQ_MODELOS.filter(m => chat.includes(m));
  const nuevos = [...validos, ...chat.filter(m => !validos.includes(m))].slice(0, 4);
  if (nuevos.length && nuevos.join() !== GROQ_MODELOS.join()) GROQ_MODELOS = nuevos;
  console.log(`🧠 Groq: uso ${GROQ_MODELOS.join(' → ')} · voz: ${voz[0] || '(ninguno)'}`);
  return listaReal;
}

// Si un modelo no existe, cambia la lista por los que la cuenta sí tiene
async function corregirModelos() {
  try {
    const l = await modelosDisponibles(true);
    if (l?.chat.length) { GROQ_MODELOS = l.chat.slice(0, 4); return true; }
  } catch (e) { console.error('⚠️ No pude leer la lista de modelos de Groq:', e?.message); }
  return false;
}

async function preguntarGroq({ system, messages, esfuerzo }) {
  if (!groq) throw new SinIA('Falta GROQ_API_KEY');
  const sistema = textoSistema(system);
  const mensajes = [
    ...(sistema ? [{ role: 'system', content: sistema }] : []),
    ...messages.map(m => ({ role: m.role, content: typeof m.content === 'string' ? m.content : textoSistema(m.content) })),
  ];
  for (let vuelta = 0; vuelta < 2; vuelta++) {
    const { texto, ultimoError, noExiste } = await recorrerModelos(mensajes, esfuerzo);
    if (texto) return texto;
    // Todos los modelos de la lista dieron 404: pido la lista real y pruebo una vez más
    if (vuelta === 0 && noExiste && await corregirModelos()) continue;
    const err = new Error(ultimoError?.status === 429 ? 'LIMITE_GRATIS' : (ultimoError?.message || 'Groq sin respuesta'));
    err.status = ultimoError?.status;
    throw err;
  }
}

async function recorrerModelos(mensajes, esfuerzo) {
  let ultimoError, noExiste = true;
  for (const modelo of GROQ_MODELOS) {
    if ((enPausa.get(modelo) || 0) > Date.now()) continue;
    try {
      const r = await groq.chat.completions.create({
        model: modelo,
        messages: mensajes,
        max_tokens: TOKENS_GROQ[esfuerzo] || 1024,
        temperature: 0.4,
      });
      const texto = r.choices[0]?.message?.content?.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
      if (texto) { require('./salud').marcar('ia', true, modelo); return { texto }; }
      noExiste = false;
    } catch (e) {
      ultimoError = e;
      if (e?.status !== 404) noExiste = false;
      if (e?.status === 429) {
        // Límite gratis alcanzado: Groq dice cuánto esperar (retry-after, en segundos)
        const espera = parseInt(e.headers?.['retry-after'], 10);
        enPausa.set(modelo, Date.now() + (Number.isFinite(espera) ? espera * 1000 : 60000));
        console.error(`⏳ Groq ${modelo}: límite gratis alcanzado, pruebo otro modelo`);
      } else {
        console.error(`⚠️ Groq ${modelo}:`, e?.message);
      }
    }
  }
  if (ultimoError) require('./salud').marcar('ia', false, ultimoError.status === 429 ? 'límite gratis alcanzado' : (ultimoError.message || 'sin respuesta'));
  return { ultimoError, noExiste: noExiste && !!ultimoError };
}

async function preguntarClaude({ system, messages, esfuerzo, maxTokens, formato }) {
  const output_config = { effort: esfuerzo };
  if (formato) output_config.format = { type: 'json_schema', schema: formato };
  const resp = await claude.beta.messages.create({
    model: CLAUDE_MODELO,
    max_tokens: maxTokens,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config,
    ...(system ? { system } : {}),
    messages,
  });
  if (resp.stop_reason === 'refusal') throw new RechazoIA('El modelo no quiso responder eso');
  const texto = resp.content.filter(b => b.type === 'text').map(b => b.text).join('').trim();
  if (!texto) throw new Error(`Respuesta vacía de la IA (${resp.stop_reason})`);
  return formato ? JSON.parse(texto) : texto;
}

/**
 * @param {object} o
 * @param {string|Array} [o.system]   texto o bloques de sistema
 * @param {Array}  o.messages         historial [{role, content}]
 * @param {'low'|'medium'|'high'} [o.esfuerzo='low']
 * @param {number} [o.maxTokens=4000] solo Claude (incluye lo que piensa)
 */
async function preguntar({ system, messages, esfuerzo = 'low', maxTokens = 4000, formato }) {
  if (claude) {
    try {
      return await preguntarClaude({ system, messages, esfuerzo, maxTokens, formato });
    } catch (e) {
      if (!groq || formato) throw e;
      console.error('⚠️ Claude falló:', e?.message, '— uso Groq');
    }
  }
  const texto = await preguntarGroq({ system, messages, esfuerzo });
  return formato ? JSON.parse(texto.replace(/^```(?:json)?\s*|\s*```$/g, '')) : texto;
}

// Modelos de Groq que leen imágenes (gratis)
const GROQ_VISION = ['meta-llama/llama-4-scout-17b-16e-instruct', 'meta-llama/llama-4-maverick-17b-128e-instruct'];

/** Lee una imagen (factura, recibo) y responde según la instrucción. Devuelve texto. */
async function verImagen({ base64, mime = 'image/jpeg', instruccion }) {
  if (claude) {
    try {
      return await preguntarClaude({ esfuerzo: 'low', maxTokens: 4000, messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: mime, data: base64 } }, { type: 'text', text: instruccion }] }] });
    } catch (e) {
      if (!groq) throw e;
      console.error('⚠️ Claude no leyó la imagen:', e?.message, '— uso Groq');
    }
  }
  if (!groq) throw new SinIA();
  let ultimo;
  for (const model of GROQ_VISION) {
    try {
      const r = await groq.chat.completions.create({ model, temperature: 0, max_tokens: 2000, messages: [{ role: 'user', content: [
        { type: 'text', text: instruccion }, { type: 'image_url', image_url: { url: `data:${mime};base64,${base64}` } }] }] });
      const texto = r.choices?.[0]?.message?.content?.trim();
      if (texto) return texto;
    } catch (e) { ultimo = e; console.error(`⚠️ Groq ${model} (imagen):`, e?.message); }
  }
  throw ultimo || new Error('Ningún modelo pudo leer la imagen');
}

module.exports = { verImagen, preguntar, modelosDisponibles, MODELO, RechazoIA, SinIA, usaClaude: !!claude };
