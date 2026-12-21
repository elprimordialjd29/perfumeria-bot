// Notas de voz de Telegram → texto, con Whisper de Groq (usa la misma GROQ_API_KEY).
const Groq = require('groq-sdk');
const memoria = require('./memoria');

const groq = process.env.GROQ_API_KEY ? new Groq({ apiKey: process.env.GROQ_API_KEY }) : null;
let MODELO_VOZ = process.env.VOZ_MODELO || 'whisper-large-v3-turbo';
const MAX_SEGUNDOS = 180;
const MAX_BYTES = 20 * 1024 * 1024; // límite de descarga de bots de Telegram

const disponible = () => !!groq;
// Frases típicas de la tienda: así Whisper escribe «¿Cómo voy?» y no «Como soy».
const PISTA = 'Chu, perfumería Salma. ¿Cómo voy? ¿Cómo vamos hoy? Registra un gasto. Registra una compra. Sí, regístralo. Gramos de esencia, envase Singler, alcohol, fijador, VectorPOS, meta del mes. ';

async function descargar(bot, fileId) {
  const stream = bot.getFileStream(fileId);
  const partes = [];
  let total = 0;
  for await (const parte of stream) {
    total += parte.length;
    if (total > MAX_BYTES) throw new Error('audio demasiado grande');
    partes.push(parte);
  }
  return Buffer.concat(partes);
}

async function transcribir(buffer, nombre = 'voz.ogg', reintento = false) {
  const vocab = await memoria.vocabulario().catch(() => '');
  try {
    const r = await groq.audio.transcriptions.create({
      file: await Groq.toFile(buffer, nombre),
      model: MODELO_VOZ,
      language: 'es',
      prompt: (PISTA + vocab).slice(0, 800), // ayuda a escribir bien nombres de productos y personas
      temperature: 0,
    });
    require('./salud').marcar('voz', true, MODELO_VOZ);
    return (r.text || '').trim();
  } catch (e) {
    // Modelo de voz que ya no existe: tomo uno de la lista real de Groq
    if (e?.status === 404 && !reintento) {
      const l = await require('./ia').modelosDisponibles(true).catch(() => null);
      if (l?.voz.length && l.voz[0] !== MODELO_VOZ) { MODELO_VOZ = l.voz[0]; return transcribir(buffer, nombre, true); }
    }
    require('./salud').marcar('voz', false, e?.status === 429 ? 'límite gratis alcanzado' : e?.message);
    throw e;
  }
}

/**
 * Convierte el audio de un mensaje de Telegram en texto.
 * Devuelve { texto } o { error } con un mensaje para el usuario.
 */
async function textoDeMensaje(bot, msg) {
  const audio = msg.voice || msg.audio || msg.video_note;
  if (!audio) return null;
  if (!disponible()) {
    return { error: '🎤 Para entender audios necesito la variable *GROQ_API_KEY* en Railway (es gratis en console.groq.com).' };
  }
  if (audio.duration > MAX_SEGUNDOS) return { error: '🎤 El audio es muy largo. Mándame uno de menos de 3 minutos.' };
  try {
    const buffer = await descargar(bot, audio.file_id);
    const nombre = msg.video_note ? 'nota.mp4' : (audio.file_name || (audio.mime_type?.includes('mpeg') ? 'audio.mp3' : 'voz.ogg'));
    const texto = await transcribir(buffer, nombre);
    if (!texto) return { error: '🎤 No escuché nada en el audio. ¿Me lo repites?' };
    return { texto };
  } catch (e) {
    console.error('❌ Voz:', e.message);
    return { error: '🎤 No pude escuchar el audio. Intenta de nuevo o escríbeme.' };
  }
}

module.exports = { textoDeMensaje, disponible, transcribir };
