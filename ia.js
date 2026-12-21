// Cliente único de IA para todo el bot.
//
// GRATIS por defecto: si no hay ANTHROPIC_API_KEY se usa solo Groq (plan gratuito).
// Si algún día pones ANTHROPIC_API_KEY, se usa Claude (de pago) y Groq queda de respaldo.
//
// Groq gratis tiene límites por minuto y por día: si un modelo llega a su límite
// se pasa al siguiente de la lista.
const Groq = require('groq-sdk');

const CLAUDE_MODELO = process.env.CLAUDE_MODEL || 'claude-opus-5-5';
const GROQ_MODELOS = (process.env.GROQ_MODELOS ||
  'llama-3.3-70b-versatile,meta-llama/llama-4-scout-17b-16e-instruct,llama-3.1-8b-instant')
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

async function preguntarGroq({ system, messages, esfuerzo }) {
  if (!groq) throw new SinIA('Falta GROQ_API_KEY');
  const sistema = textoSistema(system);
  const mensajes = [
    ...(sistema ? [{ role: 'system', content: sistema }] : []),
    ...messages.map(m => ({ role: m.role, content: typeof m.content === 'string' ? m.content : textoSistema(m.content) })),
  ];
  let ultimoError;
  for (const modelo of GROQ_MODELOS) {
    if ((enPausa.get(modelo) || 0) > Date.now()) continue;
    try {
      const r = await groq.chat.completions.create({
        model: modelo,
        messages: mensajes,
        max_tokens: TOKENS_GROQ[esfuerzo] || 1024,
        temperature: 0.4,
      });
      const texto = r.choices[0]?.message?.content?.trim();
      if (texto) return texto;
    } catch (e) {
      ultimoError = e;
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
  const err = new Error(ultimoError?.status === 429 ? 'LIMITE_GRATIS' : (ultimoError?.message || 'Groq sin respuesta'));
  err.status = ultimoError?.status;
  throw err;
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

module.exports = { preguntar, MODELO, RechazoIA, SinIA, usaClaude: !!claude };
