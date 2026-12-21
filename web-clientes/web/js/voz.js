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

// La mejor voz en español: primero de Colombia o Latinoamérica, luego cualquiera en español
let voz = null;
function elegirVoz() {
  if (!puede) return null;
  const voces = speechSynthesis.getVoices().filter((v) => /^es\b|^es[-_]/i.test(v.lang));
  const orden = ['es-CO', 'es-MX', 'es-US', 'es-419', 'es-AR', 'es-ES'];
  const puntaje = (v) => {
    const i = orden.findIndex((l) => v.lang.replace('_', '-').toLowerCase() === l.toLowerCase());
    // Las voces «naturales»/«premium» suenan mejor
    return (i < 0 ? 10 : i) - (/natural|premium|enhanced|mejorad|google/i.test(v.name) ? 5 : 0) - (v.localService ? 0 : 1);
  };
  voz = voces.sort((a, b) => puntaje(a) - puntaje(b))[0] || null;
  return voz;
}
if (puede) {
  elegirVoz();
  speechSynthesis.addEventListener?.('voiceschanged', elegirVoz);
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
      u.rate = 1.04; u.pitch = 1;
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
