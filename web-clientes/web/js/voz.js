// Chu habla: lee en voz alta sus respuestas con la voz en español del equipo
// (Safari, Chrome, Brave y Edge la traen). Se puede apagar con el botón 🔊.
const CLAVE = 'chu_voz';
const puede = typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';

let activa = true;
try { activa = localStorage.getItem(CLAVE) !== 'no'; } catch { /* nada */ }

const oyentes = new Set();
let hablando = false;
const avisar = () => oyentes.forEach((f) => { try { f({ activa, hablando }); } catch { /* nada */ } });

export const vozDisponible = () => puede;
export const vozActiva = () => puede && activa;
export const estaHablando = () => hablando;
export function alCambiarVoz(fn) { oyentes.add(fn); return () => oyentes.delete(fn); }

export function activarVoz(si) {
  activa = !!si;
  try { localStorage.setItem(CLAVE, activa ? 'si' : 'no'); } catch { /* nada */ }
  if (!activa) callar();
  avisar();
}

// La mejor voz en español. iOS y macOS traen voces «de juguete» (Eddy, Rocko, Grandma…) que suenan mal:
// se descartan. Se prefieren las voces naturales conocidas y las mejoradas/premium.
const CLAVE_NOMBRE = 'chu_voz_nombre';
const JUGUETE = /eddy|flo\b|grandma|grandpa|abuel|reed|rocko|sandy|shelley|albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|junior|kathy|fred|ralph|novelty/i;
const BUENAS = /paulina|m[oó]nica|marisol|ang[eé]lica|soledad|francisca|jorge|juan|diego|carlos|isabela|helena|laura|sabina|dalia|salom[eé]|gonzalo|google/i;
let voz = null;
export function vocesEspanol() {
  if (!puede) return [];
  const orden = ['es-CO', 'es-MX', 'es-US', 'es-419', 'es-AR', 'es-ES'];
  const puntaje = (v) => {
    const i = orden.findIndex((l) => v.lang.replace('_', '-').toLowerCase() === l.toLowerCase());
    return (i < 0 ? 8 : i)
      - (/premium|enhanced|mejorad|natural|neural/i.test(v.name) ? 20 : 0)
      - (BUENAS.test(v.name) ? 10 : 0)
      - (v.localService ? 0 : 1);
  };
  return speechSynthesis.getVoices()
    .filter((v) => /^es\b|^es[-_]/i.test(v.lang) && !JUGUETE.test(v.name))
    .sort((a, b) => puntaje(a) - puntaje(b));
}
function elegirVoz() {
  const voces = vocesEspanol();
  let guardada = null;
  try { guardada = localStorage.getItem(CLAVE_NOMBRE); } catch { /* nada */ }
  voz = voces.find((v) => v.name === guardada) || voces[0] || null;
  return voz;
}
if (puede) {
  elegirVoz();
  speechSynthesis.addEventListener?.('voiceschanged', elegirVoz);
}
export const nombreVoz = () => voz?.name || '';
/** Pasa a la siguiente voz en español (botón «Cambiar voz») y la recuerda. */
export function siguienteVoz() {
  const voces = vocesEspanol();
  if (!voces.length) return '';
  const i = voces.findIndex((v) => v.name === voz?.name);
  voz = voces[(i + 1) % voces.length];
  try { localStorage.setItem(CLAVE_NOMBRE, voz.name); } catch { /* nada */ }
  return voz.name;
}

/**
 * iPhone y Safari solo dejan hablar si la primera frase sale de un toque. Se llama
 * dentro del toque (abrir el chat, el micrófono) para que después Chu pueda hablar solo.
 */
let desbloqueada = false;
export function desbloquearVoz() {
  if (!puede || desbloqueada) return;
  try {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    speechSynthesis.speak(u);
    desbloqueada = true;
  } catch { /* nada */ }
}

/** Corta en frases de menos de ~180 letras (Chrome corta las frases muy largas). */
function trozos(texto) {
  const frases = String(texto).match(/[^.!?¿¡]+[.!?]*|[¿¡][^?!]+[?!]*/g) || [String(texto)];
  const out = [];
  let actual = '';
  for (const f of frases.map((x) => x.trim()).filter(Boolean)) {
    if ((actual + ' ' + f).length > 180 && actual) { out.push(actual); actual = f; } else actual = actual ? `${actual} ${f}` : f;
  }
  if (actual) out.push(actual);
  return out;
}

let turno = 0;
/**
 * Dice el texto. Devuelve una promesa que se cumple cuando termina (o enseguida si la voz está apagada).
 * Un `hablar` nuevo interrumpe al anterior.
 */
export function hablar(texto) {
  if (!vozActiva() || !texto || !String(texto).trim()) return Promise.resolve(false);
  const mio = ++turno;
  speechSynthesis.cancel();
  const partes = trozos(texto);
  hablando = true; avisar();
  return new Promise((listo) => {
    let i = 0;
    const fin = (ok) => {
      if (mio === turno) { hablando = false; avisar(); }
      listo(ok);
    };
    const siguiente = () => {
      if (mio !== turno) return fin(false);
      if (i >= partes.length) return fin(true);
      const u = new SpeechSynthesisUtterance(partes[i++]);
      u.lang = voz?.lang || 'es-CO';
      try { if (voz) u.voice = voz; } catch { /* voz no válida: usa la del idioma */ }
      u.rate = 1; u.pitch = 1;
      // Si el navegador nunca avisa que terminó, se sigue igual
      const reserva = setTimeout(siguiente, 2500 + u.text.length * 90);
      u.onend = () => { clearTimeout(reserva); siguiente(); };
      u.onerror = () => { clearTimeout(reserva); siguiente(); };
      try { speechSynthesis.speak(u); } catch { clearTimeout(reserva); fin(false); }
    };
    try { siguiente(); } catch { fin(false); }
  });
}

export function callar() {
  turno++;
  if (puede) speechSynthesis.cancel();
  if (hablando) { hablando = false; avisar(); }
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
/** Versión corta para leer en voz alta un texto con formato de Telegram (si Chu no mandó una). */
export function textoParaVoz(texto, max = 320) {
  const pesos = (n) => {
    if (n >= 1e6) { const m = Math.floor(n / 1e6), r = Math.round((n % 1e6) / 1000); return `${m === 1 ? 'un millón' : `${m} millones`}${r ? ` ${r} mil pesos` : ' de pesos'}`; }
    if (n >= 1000) { const k = Math.floor(n / 1000), r = n % 1000; return `${k} mil${r ? ` ${r}` : ''} pesos`; }
    return `${n} pesos`;
  };
  const limpio = String(texto || '')
    .replace(/\$\s?([\d.]+)/g, (_, v) => pesos(Number(v.replace(/\./g, ''))))
    .replace(/\b\d{4}-(\d{2})-(\d{2})\b/g, (_, m, d) => `${Number(d)} de ${MESES[Number(m) - 1] || m}`)
    .replace(/[*_`~]/g, '')
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '')
    .replace(/[ \t]*[•·→—][ \t]*/g, ', ')
    .replace(/(\d+)\s?%/g, '$1 por ciento');
  let out = '';
  for (const l of limpio.split('\n').map((x) => x.replace(/\s+/g, ' ').replace(/^[\s,.:;]+|[\s,]+$/g, '')).filter(Boolean)) {
    const f = /[.!?:]$/.test(l) ? l : `${l}.`;
    if (out && (out + ' ' + f).length > max) break;
    out = out ? `${out} ${f}` : f;
  }
  return out;
}
