// Pestaña «Estado» (solo administrador): cómo están Chu (Railway), el servidor, la base de
// datos y los servicios; cuánto consumen, si se cayeron y cuándo. Se actualiza sola cada 30 s.
import { pedirBot } from './chu-api.js';
import { lineaTiempo } from './grafica-tiempo.js';

const REFRESCO_MS = 30000;
const CLAVE = 'chu_estado_v1';

// ── Formatos ──
const MB = 1024 * 1024;
const bytes = (b) => (b == null ? '—' : b >= 1024 * MB
  ? `${(b / 1024 / MB).toLocaleString('es-CO', { maximumFractionDigits: 1 })} GB`
  : `${Math.round(b / MB).toLocaleString('es-CO')} MB`);
const pct = (a, b) => (a != null && b ? Math.round((a / b) * 100) : null);
const usd = (n) => `US$ ${(n || 0).toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
function duracion(seg) {
  if (seg == null) return '—';
  seg = Math.max(0, Math.round(seg));
  if (seg < 90) return `${seg} s`;
  const min = Math.round(seg / 60);
  if (min < 90) return `${min} min`;
  const h = Math.floor(min / 60), r = min % 60;
  if (h < 48) return r ? `${h} h ${r} min` : `${h} h`;
  const d = Math.floor(h / 24), rh = h % 24;
  return rh ? `${d} días ${rh} h` : `${d} días`;
}
const hace = (iso) => (iso ? `hace ${duracion((Date.now() - new Date(iso)) / 1000)}` : '—');
const fechaHora = (iso) => new Date(iso).toLocaleString('es-CO', { timeZone: 'America/Bogota', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

// Estado con icono + palabra (nunca solo color)
const NIVELES = {
  ok: { icono: '●', texto: 'Funcionando', clase: 'ok' },
  aviso: { icono: '▲', texto: 'Atención', clase: 'aviso' },
  grave: { icono: '✕', texto: 'Caído', clase: 'grave' },
  nada: { icono: '○', texto: 'Sin datos', clase: 'nada' },
};

export function vistaEstado(h, avisar) {
  const raiz = h('section', { class: 'estado-vista' });
  const actualizado = h('span', { class: 'estado-datos' });
  const boton = h('button', { type: 'button', class: 'secundario chico', onclick: () => cargar(true) }, 'Actualizar');
  const cuerpo = h('div', { class: 'estado-cuerpo', 'aria-live': 'polite' });
  raiz.append(
    h('header', { class: 'rep-cabecera' }, h('h1', {}, 'Estado'), h('div', { class: 'estado-acciones' }, actualizado, boton)),
    h('p', { class: 'nota estado-intro' }, 'Cómo están Chu, el servidor y los servicios, cuánto consumen y si se cayeron. Chu te avisa por Telegram si algo falla.'),
    cuerpo);

  const chip = (nivel, texto) => {
    const n = NIVELES[nivel];
    return h('span', { class: `chip-estado ${n.clase}` }, h('span', { 'aria-hidden': 'true' }, n.icono), ` ${texto || n.texto}`);
  };
  const fila = (etiqueta, valor, extra) => h('div', { class: 'estado-fila' }, h('span', {}, etiqueta), h('strong', {}, valor), extra ? h('small', {}, extra) : null);
  const barra = (p, nivelAlto = 85) => {
    const b = h('div', { class: `estado-barra${p >= nivelAlto ? ' alta' : ''}`, role: 'img', 'aria-label': `${p}%` }, h('span'));
    b.firstChild.style.width = `${Math.min(100, Math.max(0, p))}%`;
    return b;
  };
  const tarjeta = (titulo, nivel, textoNivel, ...hijos) => h('article', { class: 'estado-tarjeta' },
    h('div', { class: 'estado-tarjeta-cab' }, h('h2', {}, titulo), nivel ? chip(nivel, textoNivel) : null), ...hijos);
  const ancho = () => Math.max(280, Math.min(560, (cuerpo.clientWidth || 560) - 40));
  const grafica = (titulo, puntos, opciones) => h('figure', { class: 'estado-grafica' },
    h('figcaption', {}, titulo), lineaTiempo(puntos, opciones, ancho()));

  function pintar(d) {
    const hijos = [];
    // ── Resumen general ──
    const graves = d.alertas.filter((a) => a.nivel === 'grave');
    const nivelGeneral = graves.length ? 'grave' : d.alertas.length ? 'aviso' : 'ok';
    const titulo = graves.length ? 'Hay un problema' : d.alertas.length ? `Hay ${d.alertas.length === 1 ? 'algo' : d.alertas.length + ' cosas'} por revisar` : 'Todo funciona bien';
    hijos.push(h('div', { class: `estado-general ${NIVELES[nivelGeneral].clase}` },
      h('span', { class: 'estado-general-icono', 'aria-hidden': 'true' }, NIVELES[nivelGeneral].icono),
      h('div', {}, h('strong', {}, titulo),
        d.alertas.length
          ? h('ul', {}, d.alertas.map((a) => h('li', {}, `${a.texto} · desde ${hace(a.desde).replace('hace ', '')}`)))
          : h('p', {}, `Chu lleva ${duracion(d.bot.encendidoSeg)} encendido${d.servidor.reporta ? ' y el servidor reporta normal' : ''}.`))));

    // ── Chu (Railway) ──
    const b = d.bot;
    const memPct = pct(b.memoria.usado, b.memoria.limite);
    const histBot = d.historia.bot || [];
    hijos.push(tarjeta('Chu · bot en Railway', 'ok', 'En línea',
      h('div', { class: 'estado-filas' },
        fila('Encendido', duracion(b.encendidoSeg), `desde ${fechaHora(b.arranque)}`),
        fila('Memoria', bytes(b.memoria.usado), b.memoria.limite ? `${memPct}% de ${bytes(b.memoria.limite)}` : `Chrome: ${bytes(b.chrome.mem)}`),
        memPct != null ? barra(memPct) : null,
        fila('Procesador', b.cpu.pct == null ? '—' : `${b.cpu.pct.toLocaleString('es-CO')} %`, b.cpu.prom24 != null ? `promedio 24 h: ${b.cpu.prom24.toLocaleString('es-CO')} %` : ''),
        fila('Chrome (VectorPOS)', b.chrome.enUso ? 'Trabajando' : 'Libre', `${b.chrome.procesos} proceso(s)${b.chrome.cola ? ` · ${b.chrome.cola} en espera` : ''}`),
        fila('Caídas y reinicios', String(b.reinicios7), 'últimos 7 días'),
        fila('Respuesta interna', `${b.lagMs} ms`, b.lagMs > 200 ? 'lento' : 'normal')),
      h('div', { class: 'estado-graficas' },
        grafica('Memoria · 24 h', histBot.map((p) => [p[0], p[2] / MB]), { formato: (v) => `${Math.round(v)}`, unidad: ' MB', etiqueta: 'Memoria de Chu en las últimas 24 horas, en MB' }),
        grafica('Procesador · 24 h', histBot.map((p) => [p[0], p[1]]), { max: Math.max(10, ...histBot.map((p) => p[1] || 0)) > 50 ? 100 : undefined, formato: (v) => `${Math.round(v)}`, unidad: ' %', etiqueta: 'Uso del procesador de Chu en las últimas 24 horas, en porcentaje' }))));

    // ── Servidor ──
    const s = d.servidor;
    if (s.mem) {
      const ram = pct(s.mem.usado, s.mem.total), disco = pct(s.disco.usado, s.disco.total);
      const histSrv = d.historia.servidor || [];
      const nivel = !s.reporta ? 'grave' : (disco >= 90 || ram >= 92) ? 'aviso' : 'ok';
      hijos.push(tarjeta('Servidor · 207.180.243.127', nivel, s.reporta ? (nivel === 'ok' ? 'En línea' : 'Atención') : 'No reporta',
        h('div', { class: 'estado-filas' },
          fila('Último reporte', hace(s.fecha), s.reporta ? 'cada minuto' : 'debería reportar cada minuto'),
          fila('Encendido', duracion(s.encendidoSeg)),
          fila('Procesador', `${(Math.round((s.cpu ?? 0) * 10) / 10).toLocaleString('es-CO')} %`, `carga ${s.carga ?? '—'}${s.nucleos ? ` · ${s.nucleos} núcleos` : ''}`),
          fila('Memoria RAM', `${ram}%`, `${bytes(s.mem.usado)} de ${bytes(s.mem.total)}`), barra(ram, 92),
          fila('Disco', `${disco}%`, `${bytes(s.disco.usado)} de ${bytes(s.disco.total)} · libres ${bytes(s.disco.total - s.disco.usado)}`), barra(disco, 90),
          s.swap ? fila('Memoria de intercambio', bytes(s.swap.usado), `de ${bytes(s.swap.total)}`) : null),
        h('div', { class: 'estado-graficas' },
          grafica('Procesador · 24 h', histSrv.map((p) => [p[0], p[1]]), { max: 100, formato: (v) => `${Math.round(v)}`, unidad: ' %', etiqueta: 'Uso del procesador del servidor en las últimas 24 horas' }),
          grafica('Memoria RAM · 24 h', histSrv.map((p) => [p[0], p[3] ? (p[2] / p[3]) * 100 : null]), { max: 100, formato: (v) => `${Math.round(v)}`, unidad: ' %', etiqueta: 'Memoria RAM usada del servidor en las últimas 24 horas' })),
        s.docker?.length ? h('div', { class: 'estado-lista' }, h('h3', {}, 'Apps en Docker'),
          h('ul', {}, s.docker.map((c) => {
            const arriba = /^up/i.test(c.estado);
            return h('li', {}, chip(arriba ? 'ok' : 'grave', arriba ? 'Encendida' : 'Apagada'), h('strong', {}, c.nombre), h('small', {}, traducirDocker(c.estado)));
          }))) : null,
        s.servicios?.length ? h('div', { class: 'estado-lista' }, h('h3', {}, 'Servicios del sistema'),
          h('ul', {}, s.servicios.map((x) => h('li', {}, chip(x.estado === 'active' ? 'ok' : 'grave', x.estado === 'active' ? 'Activo' : 'Detenido'), h('strong', {}, x.nombre))))) : null));
    } else {
      hijos.push(tarjeta('Servidor · 207.180.243.127', d.bd.ok ? 'nada' : 'grave', d.bd.ok ? 'Falta el monitor' : 'No responde',
        h('p', {}, d.bd.ok
          ? 'El servidor responde (la base de datos funciona), pero falta instalar el monitor que mide su procesador, RAM, disco y las apps de Docker. Solo lee, no toca tus otras apps.'
          : 'No puedo llegar a la base de datos del servidor. Puede estar apagado o sin internet.'),
        d.bd.ok && d.instalar ? h('div', { class: 'estado-comando' },
          h('p', { class: 'nota' }, 'Entra al servidor por SSH y pega esta línea una sola vez:'),
          h('code', {}, d.instalar),
          h('button', { type: 'button', class: 'secundario chico', onclick: async (ev) => {
            try { await navigator.clipboard.writeText(d.instalar); ev.currentTarget.textContent = 'Copiado'; } catch { avisar('Selecciona el texto y cópialo'); }
          } }, 'Copiar')) : null));
    }

    // ── Base de datos ──
    const bd = d.bd;
    hijos.push(tarjeta('Base de datos · PostgreSQL', bd.ok ? (bd.ms > 1500 ? 'aviso' : 'ok') : bd.ok === false ? 'grave' : 'nada', bd.ok ? (bd.ms > 1500 ? 'Lenta' : 'Funcionando') : bd.ok === false ? 'No responde' : 'Sin configurar',
      bd.ok ? h('div', { class: 'estado-filas' },
        fila('Responde en', `${bd.ms} ms`, bd.ms > 1500 ? 'lenta' : 'normal'),
        fila('Tamaño', bytes(bd.tamano)),
        fila('Conexiones abiertas', String(bd.conexiones)),
        fila('Encendida', duracion((Date.now() - new Date(bd.desde)) / 1000), `PostgreSQL ${bd.version}`))
        : h('p', {}, bd.detalle ? `Error: ${bd.detalle}` : 'Sin datos todavía.')));

    // ── Servicios ──
    hijos.push(tarjeta('Servicios que usa Chu', null, null,
      d.servicios.length ? h('ul', { class: 'estado-servicios' }, d.servicios.map((x) => h('li', {},
        chip(x.ok ? 'ok' : 'grave', x.ok ? 'Bien' : 'Falla'),
        h('div', {}, h('strong', {}, x.nombre),
          h('small', {}, [x.detalle, x.fecha ? hace(x.fecha) : null].filter(Boolean).join(' · ')),
          !x.ok && x.ultimoOk ? h('small', {}, `Funcionó bien por última vez ${hace(x.ultimoOk)}`) : null))))
        : h('p', { class: 'nota' }, 'Aún no hay datos: aparecen cuando Chu usa cada servicio.')));

    // ── Consumo ──
    const c = d.consumo;
    if (c) {
      const pctPlan = Math.round((c.proyeccionUSD / c.incluidoUSD) * 100);
      hijos.push(tarjeta('Consumo de Railway este mes', pctPlan > 100 ? 'aviso' : 'ok', pctPlan > 100 ? 'Pasará lo incluido' : 'Dentro del plan',
        h('div', { class: 'estado-filas' },
          fila('Llevas', usd(c.totalUSD), c.fuente === 'railway' ? 'dato exacto de Railway' : `estimado por Chu desde ${fechaHora(c.desde)}`),
          fila('Al cerrar el mes', usd(c.proyeccionUSD), `el plan incluye ${usd(c.incluidoUSD)}`), barra(Math.min(100, pctPlan), 100),
          fila('Memoria', usd(c.memoriaUSD)), fila('Procesador', usd(c.cpuUSD)), c.redUSD != null ? fila('Internet (salida)', usd(c.redUSD)) : null),
        c.fuente !== 'railway' ? h('p', { class: 'nota' }, 'Es una estimación con las tarifas de Railway. Para ver el dato exacto, Chu necesita un token de Railway (variable RAILWAY_API_TOKEN).') : null));
    }

    // ── Historial ──
    hijos.push(tarjeta('Caídas, reinicios y avisos', null, null,
      d.eventos.length ? h('ol', { class: 'estado-eventos' }, d.eventos.map((e) => h('li', { class: `ev-${e.tipo}` },
        h('span', { class: 'ev-icono', 'aria-hidden': 'true' }, { caida: '✕', reinicio: '↻', alerta: '▲', resuelto: '✓' }[e.tipo] || '•'),
        h('div', {}, h('strong', {}, e.titulo), h('small', {}, [fechaHora(e.fecha), e.duracion_seg != null ? `${e.tipo === 'caida' || e.tipo === 'reinicio' ? 'fuera' : 'duró'} ${duracion(e.duracion_seg)}` : null].filter(Boolean).join(' · ')),
          e.detalle ? h('small', {}, e.detalle) : null))))
        : h('p', { class: 'nota' }, 'Sin caídas ni avisos registrados. Aquí aparecerá cada vez que Chu se reinicie o algo falle.')));

    cuerpo.replaceChildren(...hijos);
  }

  function pintarCaida(err) {
    cuerpo.replaceChildren(h('div', { class: 'estado-general grave' },
      h('span', { class: 'estado-general-icono', 'aria-hidden': 'true' }, '✕'),
      h('div', {}, h('strong', {}, 'Chu no responde'),
        h('p', {}, `${err.message} Si Chu se cayó, Railway lo vuelve a encender solo en 1 o 2 minutos. Esta página reintenta sola.`))));
  }

  let ultimo = null, reloj = null, cargando = false;
  async function cargar(manual = false) {
    if (cargando) return;
    cargando = true;
    boton.disabled = true;
    actualizado.replaceChildren(h('span', { class: 'punto girando', 'aria-hidden': 'true' }), ' Actualizando…');
    try {
      const d = await (await pedirBot('/api/panel/salud')).json();
      ultimo = Date.now();
      try { localStorage.setItem(CLAVE, JSON.stringify(d)); } catch {}
      pintar(d);
      actualizado.replaceChildren(h('span', { class: 'punto verde', 'aria-hidden': 'true' }), ' Al día · se actualiza solo');
      if (manual) avisar('Estado actualizado');
    } catch (err) {
      if (!ultimo) pintarCaida(err);
      actualizado.replaceChildren(h('span', { class: 'punto rojo', 'aria-hidden': 'true' }), ` ${err.message.split('.')[0]}`);
    } finally { cargando = false; boton.disabled = false; }
  }

  // Lo último visto aparece al instante mientras llega lo nuevo
  try {
    const guardado = JSON.parse(localStorage.getItem(CLAVE) || 'null');
    if (guardado) pintar(guardado); else cuerpo.append(h('div', { class: 'esqueleto' }), h('div', { class: 'esqueleto' }));
  } catch { cuerpo.append(h('div', { class: 'esqueleto' })); }
  cargar();
  reloj = setInterval(() => {
    if (document.body.dataset.vista !== 'estado' || !raiz.isConnected) { clearInterval(reloj); return; }
    if (!document.hidden) cargar();
  }, REFRESCO_MS);
  return raiz;
}

function traducirDocker(t = '') {
  return t.replace(/^Up /i, 'Encendida hace ').replace(/^Exited \((\d+)\) /i, 'Apagada (código $1) hace ')
    .replace(/ ago$/, '').replace(/\(healthy\)/, '· sana').replace(/\(unhealthy\)/, '· con problemas')
    .replace(/seconds?/, 's').replace(/minutes?/, 'min').replace(/hours?/, 'h').replace(/days?/, 'días').replace(/weeks?/, 'semanas')
    .replace(/months?/, 'meses').replace(/About an? /i, '1 ').replace(/Less than a second/i, 'un momento');
}
