// Cliente único de Claude para todo el bot.
// Modelo por defecto: Claude Opus 5.5 (se puede cambiar con CLAUDE_MODEL en Railway).
// - El "esfuerzo" (low/medium/high) controla cuánto piensa: low para conversar y
//   enrutar, high para análisis.
// - Si el modelo rechaza una petición por sus filtros de seguridad, la API la
//   reintenta sola en otro modelo (fallbacks: "default").
const Anthropic = require('@anthropic-ai/sdk');

const MODELO = process.env.CLAUDE_MODEL || 'claude-opus-5-5';
const claude = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

class RechazoIA extends Error {}

function textoDe(resp) {
  return resp.content.filter(b => b.type === 'text').map(b => b.text).join('').trim();
}

/**
 * @param {object} o
 * @param {string|Array} [o.system]   texto o bloques de sistema
 * @param {Array}  o.messages         historial [{role, content}]
 * @param {'low'|'medium'|'high'} [o.esfuerzo='low']
 * @param {number} [o.maxTokens=4000] incluye lo que el modelo piensa
 * @param {object} [o.formato]        JSON schema para respuestas estructuradas
 */
async function preguntar({ system, messages, esfuerzo = 'low', maxTokens = 4000, formato }) {
  const output_config = { effort: esfuerzo };
  if (formato) output_config.format = { type: 'json_schema', schema: formato };
  const resp = await claude.beta.messages.create({
    model: MODELO,
    max_tokens: maxTokens,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config,
    ...(system ? { system } : {}),
    messages,
  });
  if (resp.stop_reason === 'refusal') throw new RechazoIA('El modelo no quiso responder eso');
  const texto = textoDe(resp);
  if (!texto) throw new Error(`Respuesta vacía de la IA (${resp.stop_reason})`);
  return formato ? JSON.parse(texto) : texto;
}

module.exports = { preguntar, MODELO, RechazoIA, Anthropic };
