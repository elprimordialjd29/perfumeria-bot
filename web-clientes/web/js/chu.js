// «Habla con Chu»: botón flotante con micrófono. Lo que se dice o escribe va a Chu,
// que responde igual que en Telegram. Si Chu va a registrar algo en VectorPOS,
// muestra el resumen y botones para confirmar o cancelar: nada se guarda sin confirmar.
import { pedirBot, informeBonito } from './chu-api.js';

const SUGERENCIAS = ['¿Cómo vamos hoy?', '¿Qué me falta comprar?', '¿Quién vendió más este mes?', 'Registra un gasto'];
const MAX_SEG = 90;

function tipoGrabacion() {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const t of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']) {
    if (MediaRecorder.isTypeSupported?.(t)) return t;
  }
  return '';
}

export function montarChu(h, contenedor) {
  const lista = h('ol', { class: 'chat', 'aria-live': 'polite' });
  const entrada = h('input', { type: 'text', name: 'mensaje', placeholder: 'Escribe o habla…', autocomplete: 'off', maxlength: '2000', 'aria-label': 'Mensaje para Chu' });
  const estado = h('p', { class: 'chat-estado', role: 'status' });
  const mic = h('button', { type: 'button', class: 'mic', 'aria-label': 'Hablar', title: 'Hablar' });
  mic.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
  const enviar = h('button', { type: 'submit', class: 'primario enviar' }, 'Enviar');
  const form = h('form', { class: 'chat-entrada' }, entrada, mic, enviar);
  const chips = h('div', { class: 'chips' }, SUGERENCIAS.map((t) => h('button', { type: 'button', class: 'chip', onclick: () => preguntar(t) }, t)));

  const dialogo = h('dialog', { class: 'dialogo-chu', 'aria-labelledby': 'titulo-chu' },
    h('div', { class: 'informe-cabecera' },
      h('div', {}, h('h2', { id: 'titulo-chu' }, 'Habla con Chu'), h('p', { class: 'chu-sub' }, 'Pregunta cifras o dile qué registrar: una venta, una compra, un gasto.')),
      h('button', { type: 'button', class: 'secundario chico', onclick: () => dialogo.close() }, 'Cerrar')),
    h('div', { class: 'chat-cuerpo' }, lista, chips),
    estado, form);

  const fab = h('button', { type: 'button', class: 'fab-chu', 'aria-label': 'Habla con Chu', onclick: () => { dialogo.showModal(); entrada.focus(); } },
    h('span', { class: 'fab-icono', 'aria-hidden': 'true' }), h('span', { class: 'fab-texto' }, 'Habla con Chu'));
  fab.querySelector('.fab-icono').innerHTML = '<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
  contenedor.append(fab, dialogo);

  const burbuja = (quien, ...hijos) => {
    const li = h('li', { class: `msg ${quien}` }, ...hijos);
    lista.append(li);
    li.scrollIntoView({ block: 'end', behavior: 'smooth' });
    chips.hidden = true;
    return li;
  };

  let ocupado = false;
  function ocupar(si, texto = '') {
    ocupado = si;
    enviar.disabled = si; mic.disabled = si && !grabando;
    estado.textContent = texto;
  }

  function mostrarRespuesta(r) {
    const hijos = [];
    for (const img of r.imagenes || []) hijos.push(h('img', { class: 'grafica-img', src: `data:image/png;base64,${img.png}`, alt: 'Gráfica' }), informeBonito(h, img.texto || ''));
    for (const t of r.textos || []) hijos.push(informeBonito(h, t));
    if (!hijos.length) hijos.push(h('p', {}, 'Listo.'));
    const li = burbuja('chu', ...hijos);
    if (r.acciones?.length) {
      const botones = h('div', { class: 'acciones-chu' }, r.acciones.map((a) =>
        h('button', { type: 'button', class: a.estilo === 'peligro' ? 'secundario' : 'primario',
          onclick: async (ev) => {
            botones.querySelectorAll('button').forEach((b) => { b.disabled = true; });
            ev.currentTarget.textContent = a.estilo === 'peligro' ? 'Cancelando…' : 'Registrando…';
            try {
              const res = await (await pedirBot('/api/panel/accion', { metodo: 'POST', cuerpo: { id: a.id, decision: a.decision } })).json();
              botones.remove();
              mostrarRespuesta(res);
            } catch (err) {
              botones.querySelectorAll('button').forEach((b) => { b.disabled = false; });
              ev.currentTarget.textContent = a.etiqueta;
              burbuja('error', h('p', {}, err.message));
            }
          } }, a.etiqueta)));
      li.append(botones);
    }
  }

  async function preguntar(texto) {
    texto = texto.trim();
    if (!texto || ocupado) return;
    burbuja('yo', h('p', {}, texto));
    entrada.value = '';
    ocupar(true, 'Chu está pensando…');
    try {
      mostrarRespuesta(await (await pedirBot('/api/panel/chat', { metodo: 'POST', cuerpo: { texto } })).json());
    } catch (err) {
      burbuja('error', h('p', {}, err.message));
    } finally { ocupar(false); }
  }

  form.addEventListener('submit', (ev) => { ev.preventDefault(); preguntar(entrada.value); });

  // ── Voz ──
  let grabando = false, grabadora = null, trozos = [], reloj = null, inicio = 0, flujo = null;
  const tipo = tipoGrabacion();
  if (tipo === null || !navigator.mediaDevices?.getUserMedia) {
    mic.hidden = true;
  }

  async function empezar() {
    try {
      flujo = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch {
      burbuja('error', h('p', {}, 'No tengo permiso para el micrófono. Actívalo en el navegador (el candado junto a la dirección) y vuelve a tocar 🎤.'));
      return;
    }
    trozos = [];
    grabadora = new MediaRecorder(flujo, tipo ? { mimeType: tipo } : undefined);
    grabadora.ondataavailable = (e) => { if (e.data.size) trozos.push(e.data); };
    grabadora.onstop = enviarAudio;
    grabadora.start();
    grabando = true; inicio = Date.now();
    mic.classList.add('grabando'); mic.setAttribute('aria-label', 'Terminar y enviar'); mic.title = 'Terminar y enviar';
    entrada.disabled = true;
    const pinta = () => {
      const seg = Math.round((Date.now() - inicio) / 1000);
      estado.textContent = `🔴 Escuchando… ${seg}s — toca el micrófono para enviar`;
      if (seg >= MAX_SEG) parar();
    };
    pinta(); reloj = setInterval(pinta, 500);
  }

  function parar() {
    if (!grabando) return;
    grabando = false;
    clearInterval(reloj);
    mic.classList.remove('grabando'); mic.setAttribute('aria-label', 'Hablar'); mic.title = 'Hablar';
    entrada.disabled = false;
    grabadora?.stop();
    flujo?.getTracks().forEach((t) => t.stop());
  }

  async function enviarAudio() {
    const blob = new Blob(trozos, { type: grabadora?.mimeType || tipo || 'audio/webm' });
    if (blob.size < 1500) { estado.textContent = 'El audio quedó muy corto. Mantén el micrófono un poco más.'; return; }
    ocupar(true, 'Escuchando lo que dijiste…');
    const li = burbuja('yo', h('p', { class: 'cargando' }, '🎤 Nota de voz…'));
    try {
      const r = await (await pedirBot('/api/panel/voz', { metodo: 'POST', cuerpo: blob, tipo: blob.type.split(';')[0] || 'audio/webm' })).json();
      li.replaceChildren(h('p', {}, `🎤 «${r.oido}»`));
      mostrarRespuesta(r);
    } catch (err) {
      li.replaceChildren(h('p', {}, '🎤 Nota de voz'));
      burbuja('error', h('p', {}, err.message));
    } finally { ocupar(false); }
  }

  mic.addEventListener('click', () => (grabando ? parar() : empezar()));
  dialogo.addEventListener('close', parar);
  return { abrir: () => fab.click() };
}
