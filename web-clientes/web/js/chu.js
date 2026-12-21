// «Habla con Chu»: asistente por voz y por escrito.
//  • Chu responde en voz alta (botón 🔊 para apagarlo).
//  • El micrófono se cierra solo cuando dejas de hablar.
//  • «Conversar»: después de responder, Chu vuelve a escuchar (manos libres).
//  • Al registrar en VectorPOS se ve un cuadro con cada paso, en vivo.
//  • Nada se guarda sin confirmar: con el botón o diciendo «sí, regístralo».
import { pedirBot, informeBonito } from './chu-api.js';
import { hablar, callar, vozActiva, activarVoz, vozDisponible, alCambiarVoz, textoParaVoz, desbloquearVoz, siguienteVoz, vocesEspanol } from './voz.js';
import { pedirAlertas, tarjetaAlertas } from './alertas.js';

const SUGERENCIAS = ['¿Cómo voy?', '¿Qué me falta comprar?', 'Registra un gasto', 'Registra una compra', '¿Quién vendió más este mes?'];
const MAX_SEG = 90;            // una nota de voz no pasa de 90 s
const SILENCIO_MS = 1300;      // pausa que cierra la frase
const ESPERA_VOZ_MS = 8000;    // en «Conversar»: si no hablas en 8 s, Chu deja de escuchar
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

function tipoGrabacion() {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const t of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']) {
    if (MediaRecorder.isTypeSupported?.(t)) return t;
  }
  return '';
}

const ICONO_MIC = '<svg aria-hidden="true" viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
const ICONO_VOZ = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path class="ondas" d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11"/><path class="tachado" d="M16 9l5 6M21 9l-5 6"/></svg>';
const ICONO_CAMBIAR_VOZ = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 3v18M8 7v10M4 10v4M16 7v10M20 10v4"/></svg>';
const ICONO_CONVERSAR = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 13v-1a8 8 0 0 1 16 0v1"/><rect x="3" y="13" width="4" height="7" rx="2"/><rect x="17" y="13" width="4" height="7" rx="2"/></svg>';

export function montarChu(h, contenedor) {
  const lista = h('ol', { class: 'chat', 'aria-live': 'polite' });
  const entrada = h('input', { type: 'text', name: 'mensaje', placeholder: 'Escribe o habla…', autocomplete: 'off', maxlength: '2000', 'aria-label': 'Mensaje para Chu' });
  const estado = h('p', { class: 'chat-estado', role: 'status' });
  const mic = h('button', { type: 'button', class: 'mic', 'aria-label': 'Hablar', title: 'Hablar' });
  mic.innerHTML = ICONO_MIC;
  const enviar = h('button', { type: 'submit', class: 'primario enviar' }, 'Enviar');
  const form = h('form', { class: 'chat-entrada' }, entrada, mic, enviar);
  const chips = h('div', { class: 'chips' }, SUGERENCIAS.map((t) => h('button', { type: 'button', class: 'chip', onclick: () => preguntar(t) }, t)));

  const botonVoz = h('button', { type: 'button', class: 'icono-chu', 'aria-pressed': String(vozActiva()), title: 'Respuestas habladas', 'aria-label': 'Respuestas habladas', hidden: !vozDisponible() });
  botonVoz.innerHTML = ICONO_VOZ;
  const botonCambiarVoz = h('button', { type: 'button', class: 'icono-chu', title: 'Cambiar la voz de Chu', 'aria-label': 'Cambiar la voz de Chu', hidden: !vozDisponible() });
  botonCambiarVoz.innerHTML = ICONO_CAMBIAR_VOZ;
  const botonConversar = h('button', { type: 'button', class: 'icono-chu conversar', 'aria-pressed': 'false', title: 'Conversar sin tocar (manos libres)' });
  botonConversar.innerHTML = ICONO_CONVERSAR;
  botonConversar.append(h('span', {}, 'Conversar'));

  const dialogo = h('dialog', { class: 'dialogo-chu', 'aria-labelledby': 'titulo-chu' },
    h('div', { class: 'informe-cabecera' },
      h('div', { class: 'chu-titulo' },
        h('span', { class: 'orbe grande', 'aria-hidden': 'true' }),
        h('div', {}, h('h2', { id: 'titulo-chu' }, 'Chu'), h('p', { class: 'chu-sub' }, 'Tu asistente de la perfumería. Pregunta o dile qué registrar.'))),
      h('div', { class: 'chu-botones' }, botonConversar, botonCambiarVoz, botonVoz,
        h('button', { type: 'button', class: 'secundario chico', onclick: () => dialogo.close() }, 'Cerrar'))),
    h('div', { class: 'chat-cuerpo' }, lista, chips),
    estado, form);

  const fab = h('button', { type: 'button', class: 'fab-chu', 'aria-label': 'Habla con Chu', onclick: abrir },
    h('span', { class: 'fab-icono', 'aria-hidden': 'true' }), h('span', { class: 'fab-texto' }, 'Habla con Chu'));
  fab.querySelector('.fab-icono').innerHTML = ICONO_MIC;
  contenedor.append(fab, dialogo);
  // «Chu te avisa» va de primero en Reportes → Resumen
  contenedor.querySelector('#panel-resumen')?.prepend(tarjetaAlertas(h));

  // ── Estado general: escuchando / pensando / hablando ──
  const fase = (f) => { dialogo.dataset.fase = f || ''; };
  alCambiarVoz(({ activa, hablando }) => {
    botonVoz.setAttribute('aria-pressed', String(activa));
    if (hablando) { fase('hablando'); estado.textContent = 'Chu está hablando… (toca 🔊 para callarlo)'; }
    else if (dialogo.dataset.fase === 'hablando') { fase(''); if (!ocupado && !grabando) estado.textContent = ''; }
  });
  botonVoz.addEventListener('click', () => { desbloquearVoz(); activarVoz(!vozActiva()); });
  // Prueba otra voz en español y la recuerda (cada equipo trae voces distintas)
  botonCambiarVoz.addEventListener('click', () => {
    desbloquearVoz();
    const nombre = siguienteVoz();
    if (!vocesEspanol().length) { estado.textContent = 'Este equipo no tiene voces en español.'; return; }
    if (!vozActiva()) activarVoz(true);
    estado.textContent = `Voz: ${nombre}`;
    hablar('Hola, soy Chu. ¿Te gusta cómo sueno?');
  });

  const burbuja = (quien, ...hijos) => {
    const li = h('li', { class: `msg ${quien}` }, ...hijos);
    lista.append(li);
    li.scrollIntoView({ block: 'end', behavior: 'smooth' });
    if (quien === 'yo') chips.hidden = true;
    return li;
  };

  let ocupado = false;
  function ocupar(si, texto = '') {
    ocupado = si;
    enviar.disabled = si; mic.disabled = si && !grabando;
    estado.textContent = texto;
    fase(si ? 'pensando' : '');
  }

  /** Dice algo en voz alta (si la voz está activa) y espera a que termine. */
  async function decir(texto) {
    if (!vozActiva() || !texto) return;
    try { await hablar(texto); } catch { /* sin voz: se sigue */ }
  }

  // ── Registro esperando confirmación (botones o «sí, regístralo») ──
  let pendiente = null; // { id, botones }
  function quitarBotones(id) {
    if (pendiente && (!id || pendiente.id === id)) { pendiente.botones.remove(); pendiente = null; }
  }

  function mostrarRespuesta(r) {
    const hijos = [];
    for (const img of r.imagenes || []) hijos.push(h('img', { class: 'grafica-img', src: `data:image/png;base64,${img.png}`, alt: 'Gráfica' }), informeBonito(h, img.texto || ''));
    for (const t of r.textos || []) hijos.push(informeBonito(h, t));
    if (!hijos.length) hijos.push(h('p', {}, r.voz || 'Listo.'));
    const li = burbuja('chu', ...hijos);
    if (r.acciones?.length) {
      const id = r.acciones[0].id;
      const botones = h('div', { class: 'acciones-chu' }, r.acciones.map((a) =>
        h('button', { type: 'button', class: a.estilo === 'peligro' ? 'secundario' : 'primario',
          onclick: async (ev) => {
            botones.querySelectorAll('button').forEach((b) => { b.disabled = true; });
            ev.currentTarget.textContent = a.decision === 'si' ? 'Registrando…' : a.decision === 'no' ? 'Cancelando…' : 'Cambiando…';
            callar();
            if (grabando) cortar?.('cancelado');
            try {
              const res = await (await pedirBot('/api/panel/accion', { metodo: 'POST', cuerpo: { id: a.id, decision: a.decision, enVivo: true } })).json();
              quitarBotones(a.id);
              await responderCon(res);
              reanudar();
            } catch (err) {
              botones.querySelectorAll('button').forEach((b) => { b.disabled = false; });
              ev.currentTarget.textContent = a.etiqueta;
              burbuja('error', h('p', {}, err.message));
            }
          } }, a.etiqueta)));
      if (vozDisponible()) botones.append(h('p', { class: 'pista-voz' }, 'También puedes decir «sí, regístralo», «cancela» o «fue por transferencia».'));
      li.append(botones);
      quitarBotones();
      pendiente = { id, botones };
    }
    return li;
  }

  /** Muestra (y dice) una respuesta de Chu; si empezó un registro, lo sigue en vivo. */
  async function responderCon(r) {
    if (r.cerrar) quitarBotones(r.cerrar);
    if (r.trabajo) {
      if (r.voz) decir(r.voz);
      await seguirTrabajo(r.trabajo);
      return;
    }
    mostrarRespuesta(r);
    await decir(r.voz || textoParaVoz((r.textos || []).join('\n')));
  }

  // ── Registro en vivo: un cuadro con cada paso que Chu hace en VectorPOS ──
  function pintarTrabajo(caja, t) {
    const icono = { hecho: '✓', en_curso: '', error: '✕' };
    caja.querySelector('.trabajo-titulo').textContent = t.titulo;
    caja.querySelector('.trabajo-seg').textContent = `${t.segundos} s`;
    caja.dataset.estado = t.listo ? (t.ok ? 'ok' : 'error') : 'en_curso';
    caja.querySelector('.pasos').replaceChildren(...t.pasos.map((p) => h('li', { class: `paso ${p.estado}` },
      h('span', { class: 'paso-icono', 'aria-hidden': 'true' }, icono[p.estado]),
      h('span', {}, p.texto, p.detalle ? h('small', {}, p.detalle) : null))));
    caja.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }

  async function seguirTrabajo(t) {
    const caja = burbuja('chu trabajo',
      h('div', { class: 'trabajo-cabecera' }, h('span', { class: 'orbe', 'aria-hidden': 'true' }), h('strong', { class: 'trabajo-titulo' }), h('span', { class: 'trabajo-seg' })),
      h('ol', { class: 'pasos' }));
    pintarTrabajo(caja, t);
    ocupar(true, 'Chu está registrando en VectorPOS…');
    let fallos = 0, version = -1;
    try {
      while (!t.listo) {
        await esperar(900);
        try {
          t = await (await pedirBot(`/api/panel/trabajo/${t.id}`)).json();
          fallos = 0;
          if (t.version !== version || t.listo) { version = t.version; pintarTrabajo(caja, t); }
          else caja.querySelector('.trabajo-seg').textContent = `${t.segundos} s`;
        } catch (err) {
          if (++fallos >= 8) {
            burbuja('error', h('p', {}, `${err.message} Revisa en VectorPOS si quedó, antes de repetirlo.`));
            return;
          }
        }
      }
    } finally { ocupar(false); }
    if (t.resultado) await responderCon(t.resultado);
  }

  // ── Escribir ──
  async function preguntar(texto) {
    texto = texto.trim();
    if (!texto || ocupado) return;
    callar();
    if (grabando) cortar?.('cancelado');
    burbuja('yo', h('p', {}, texto));
    entrada.value = '';
    ocupar(true, 'Chu está pensando…');
    let r;
    try {
      r = await (await pedirBot('/api/panel/chat', { metodo: 'POST', cuerpo: { texto, pendiente: pendiente?.id } })).json();
    } catch (err) {
      burbuja('error', h('p', {}, err.message));
      return;
    } finally { ocupar(false); }
    await responderCon(r);
    reanudar();
  }
  form.addEventListener('submit', (ev) => { ev.preventDefault(); preguntar(entrada.value); });

  // ── Hablar: el micrófono se cierra solo cuando dejas de hablar ──
  let grabando = false, flujo = null, audioCtx = null, cortar = null;
  /** iPhone solo deja usar el audio si se enciende dentro de un toque: se llama en cada botón. */
  function despertarAudio() {
    desbloquearVoz();
    try {
      audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state !== 'running') audioCtx.resume().catch(() => {});
    } catch { audioCtx = null; }
  }
  const tipo = tipoGrabacion();
  const puedeGrabar = tipo !== null && !!navigator.mediaDevices?.getUserMedia;
  if (!puedeGrabar) { mic.hidden = true; botonConversar.hidden = true; }

  async function abrirMicrofono() {
    if (flujo && flujo.getAudioTracks().some((t) => t.readyState === 'live')) return true;
    try {
      flujo = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      return true;
    } catch {
      burbuja('error', h('p', {}, 'No tengo permiso para el micrófono. Actívalo en el navegador (el candado junto a la dirección) y vuelve a tocar 🎤. En Brave, revisa también el escudo del navegador.'));
      return false;
    }
  }
  function soltarMicrofono() {
    flujo?.getTracks().forEach((t) => t.stop());
    flujo = null;
  }

  /**
   * Graba una frase. Termina sola tras una pausa (si se puede medir el volumen), al tocar
   * el micrófono, o a los 90 s. Con `auto`, si nadie habla en 8 s devuelve { hablo: false }.
   */
  async function escucharFrase({ auto }) {
    if (!(await abrirMicrofono())) return null;
    const trozos = [];
    const rec = new MediaRecorder(flujo, tipo ? { mimeType: tipo } : undefined);
    rec.ondataavailable = (e) => { if (e.data.size) trozos.push(e.data); };
    const terminado = new Promise((r) => { rec.onstop = r; });
    rec.start(250);
    grabando = true;
    mic.classList.add('grabando'); mic.setAttribute('aria-label', 'Terminar y enviar'); mic.title = 'Terminar y enviar';
    entrada.disabled = true; enviar.disabled = true; mic.disabled = false;
    fase('escuchando');

    // Medidor de volumen
    let analizador = null, fuente = null;
    try {
      audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state !== 'running') await Promise.race([audioCtx.resume(), esperar(400)]);
      fuente = audioCtx.createMediaStreamSource(flujo);
      analizador = audioCtx.createAnalyser();
      analizador.fftSize = 1024;
      fuente.connect(analizador);
    } catch { analizador = null; }
    const muestras = new Float32Array(1024);

    const inicio = Date.now();
    let piso = null, hablo = false, ultimaVoz = 0, sobre = 0, motivo = null, maximo = 0;
    await new Promise((listo) => {
      cortar = (m) => { motivo = m; listo(); };
      const tic = () => {
        if (motivo) return;
        const ahora = Date.now(), seg = Math.round((ahora - inicio) / 1000);
        if (analizador) {
          analizador.getFloatTimeDomainData(muestras);
          let s = 0; for (const v of muestras) s += v * v;
          const nivel = Math.sqrt(s / muestras.length);
          maximo = Math.max(maximo, nivel);
          // Si en 1,5 s el medidor no marca nada, está dormido (pasa en iPhone): se graba hasta que toques
          if (ahora - inicio > 1500 && maximo < 1e-5) { analizador = null; return tic(); }
          if (piso == null) piso = nivel;
          const umbral = Math.max(0.012, piso * 2.6);
          if (nivel > umbral) { sobre += 60; if (sobre >= 180) { hablo = true; ultimaVoz = ahora; } }
          else { sobre = 0; piso = piso * 0.97 + nivel * 0.03; }
          mic.style.setProperty('--nivel', Math.min(1, nivel / 0.12).toFixed(2));
          if (hablo && ahora - ultimaVoz > SILENCIO_MS) return cortar('pausa');
          if (!hablo && auto && ahora - inicio > ESPERA_VOZ_MS) return cortar('silencio');
        }
        estado.textContent = analizador
          ? (hablo ? `🔴 Te escucho… ${seg}s` : `🎙️ Habla cuando quieras… ${seg}s`)
          : `🔴 Grabando ${seg}s — habla y toca el micrófono 🎤 para enviar`;
        if (seg >= MAX_SEG || (!analizador && auto && seg >= 30)) return cortar('largo');
        setTimeout(tic, 60);
      };
      tic();
    });
    cortar = null;
    try { fuente?.disconnect(); } catch { /* nada */ }
    rec.stop();
    await terminado;
    soltarMicrofono(); // con el micrófono abierto, el iPhone pone la voz de Chu en el auricular (suena feo y bajito)
    grabando = false;
    mic.classList.remove('grabando'); mic.setAttribute('aria-label', 'Hablar'); mic.title = 'Hablar';
    mic.style.removeProperty('--nivel');
    entrada.disabled = false; enviar.disabled = false;
    fase(''); estado.textContent = '';
    const blob = new Blob(trozos, { type: rec.mimeType || tipo || 'audio/webm' });
    // Si se tocó el micrófono se manda aunque el medidor no haya notado la voz
    // Sin medidor no se sabe si habló: se manda (Whisper dirá si no hubo nada)
    return { blob, hablo: hablo || motivo === 'toque' || (!analizador && motivo === 'largo'), motivo };
  }

  async function enviarAudio(blob) {
    ocupar(true, 'Entendiendo lo que dijiste…');
    const li = burbuja('yo', h('p', { class: 'cargando' }, '🎤 …'));
    let r;
    try {
      const q = pendiente ? `?pendiente=${encodeURIComponent(pendiente.id)}` : '';
      r = await (await pedirBot(`/api/panel/voz${q}`, { metodo: 'POST', cuerpo: blob, tipo: blob.type.split(';')[0] || 'audio/webm' })).json();
      li.replaceChildren(h('p', {}, `🎤 «${r.oido}»`));
    } catch (err) {
      li.replaceChildren(h('p', {}, '🎤 Nota de voz'));
      burbuja('error', h('p', {}, err.message));
      return false;
    } finally { ocupar(false); }
    await responderCon(r);
    return true;
  }

  // Un turno: escuchar → mandar → oír la respuesta. En «Conversar» se repite.
  let conversando = false, silencios = 0;
  async function turno(auto) {
    if (grabando || ocupado) return;
    callar();
    const r = await escucharFrase({ auto });
    if (!r || r.motivo === 'cancelado') return;
    if (!r.hablo || r.blob.size < 1500) {
      if (conversando && ++silencios >= 2) { pararConversacion('No te escuché. Toca «Conversar» cuando quieras seguir.'); return; }
      if (conversando) return turno(true);
      estado.textContent = 'No te escuché. Toca el micrófono y habla.';
      return;
    }
    silencios = 0;
    const ok = await enviarAudio(r.blob);
    if (conversando && dialogo.open && ok) turno(true);
    else if (conversando && !ok) pararConversacion();
  }

  // En «Conversar», después de un botón o de escribir, Chu vuelve a escuchar
  const reanudar = () => { if (conversando && dialogo.open && !grabando && !ocupado) turno(true); };

  function empezarConversacion() {
    conversando = true; silencios = 0;
    botonConversar.setAttribute('aria-pressed', 'true');
    if (vozDisponible() && !vozActiva()) activarVoz(true);
    turno(true);
  }
  function pararConversacion(aviso = '') {
    conversando = false;
    botonConversar.setAttribute('aria-pressed', 'false');
    if (grabando) cortar?.('cancelado');
    if (aviso) estado.textContent = aviso;
  }
  botonConversar.addEventListener('click', () => { despertarAudio(); conversando ? pararConversacion() : empezarConversacion(); });
  mic.addEventListener('click', () => { despertarAudio(); grabando ? cortar?.('toque') : turno(false); });

  // ── Abrir: saluda con cómo vas (metas, lo que se acaba, lo más vendido) ──
  let saludado = false;
  async function abrir() {
    despertarAudio();
    dialogo.showModal();
    entrada.focus();
    if (saludado || lista.children.length) return;
    saludado = true;
    const li = burbuja('chu', h('p', { class: 'cargando' }, 'Revisando cómo vas…'));
    let d;
    try { d = await pedirAlertas(); } catch { d = null; }
    if (!d?.texto) {
      li.replaceChildren(h('p', {}, '¡Hola! Pregúntame cómo vas, qué falta comprar o dime qué registrar.'));
      return;
    }
    li.replaceChildren(informeBonito(h, d.texto));
    if (dialogo.open) await decir(d.voz).catch(() => {});
  }

  dialogo.addEventListener('close', () => {
    pararConversacion();
    if (grabando) cortar?.('cancelado');
    callar();
    setTimeout(soltarMicrofono, 300);
  });
  return { abrir };
}
