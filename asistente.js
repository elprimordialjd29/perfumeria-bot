// asistente.js — Lo que hace a Chu un asistente «tipo Jarvis»:
//
//  1. Trabajos en vivo: mientras Chu registra algo en VectorPOS va contando cada paso
//     (la página los muestra en un cuadro y Telegram edita el mensaje «⏳ Registrando…»).
//  2. Resumen hablado («¿cómo voy?»): cuánto falta para la meta del día y del mes, qué se
//     está terminando y qué es lo que más se vende. Va en texto y en una versión para leer
//     en voz alta.
//  3. Texto para hablar: quita emojis y formato y dice los pesos como se dicen («25 mil pesos»).
//  4. Confirmar hablando: «sí, regístralo», «cancela», «fue por transferencia».
const crypto = require('crypto');

let _monitor = null, _est = null, _db = null;
const monitor = () => (_monitor ||= require('./monitor-pos'));
const est = () => (_est ||= require('./estadisticas'));
const db = () => (_db ||= require('./database'));

const pesos = n => '$' + Math.round(n || 0).toLocaleString('es-CO');
const normal = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// ─────────────────────────────────────────────
// 1. Trabajos en vivo
// ─────────────────────────────────────────────
const TRABAJO_MS = 30 * 60 * 1000;
const trabajos = new Map();

function limpiarTrabajos() {
  for (const [id, t] of trabajos) if (Date.now() - t.creado > TRABAJO_MS) trabajos.delete(id);
}

/**
 * Crea un trabajo con pasos. `t.paso(texto)` termina el paso anterior y abre uno nuevo;
 * `t.error(texto)` marca el paso actual con error; `t.terminar(resultado)` lo cierra.
 * `t.alCambiar(fn)` avisa cada cambio (para editar el mensaje de Telegram).
 */
function crearTrabajo(titulo) {
  limpiarTrabajos();
  const id = crypto.randomBytes(6).toString('hex');
  const oyentes = [];
  const t = { id, titulo, pasos: [], listo: false, ok: null, resultado: null, creado: Date.now(), version: 0 };
  const avisar = () => { t.version++; for (const f of oyentes) { try { f(t); } catch { /* nada */ } } };
  const actual = () => { const u = t.pasos[t.pasos.length - 1]; return u && u.estado === 'en_curso' ? u : null; };
  Object.defineProperties(t, {
    paso: { value(texto) {
      const u = actual(); if (u) { u.estado = 'hecho'; u.fin = Date.now(); }
      t.pasos.push({ texto: String(texto).slice(0, 160), estado: 'en_curso', inicio: Date.now() });
      avisar();
    } },
    error: { value(texto) {
      const u = actual();
      if (u) { u.estado = 'error'; u.fin = Date.now(); if (texto) u.detalle = String(texto).slice(0, 200); }
      else t.pasos.push({ texto: String(texto || 'Falló').slice(0, 160), estado: 'error', inicio: Date.now(), fin: Date.now() });
      avisar();
    } },
    terminar: { value(resultado) {
      const texto = typeof resultado === 'string' ? resultado : resultado?.texto || (resultado?.partes || []).join('\n');
      const ok = /^\s*✅/.test(texto);
      const u = actual(); if (u) { u.estado = ok ? 'hecho' : 'error'; u.fin = Date.now(); }
      t.listo = true; t.ok = ok; t.resultado = resultado; t.fin = Date.now();
      avisar();
    } },
    alCambiar: { value(fn) { oyentes.push(fn); } },
  });
  trabajos.set(id, t);
  return t;
}

const verTrabajo = id => trabajos.get(String(id || '')) || null;

/** Los pasos como texto de Telegram (✅ hecho · ⏳ en curso · ❌ error). */
function pasosComoTexto(t) {
  const marca = { hecho: '✅', en_curso: '⏳', error: '❌' };
  const seg = Math.round(((t.fin || Date.now()) - t.creado) / 1000);
  return [`*${t.titulo}*${t.listo ? ` · ${seg} s` : ''}`, '',
    ...t.pasos.map(p => `${marca[p.estado]} ${p.texto}${p.detalle ? ` — _${p.detalle}_` : ''}`)].join('\n');
}

/** Reloj que avisa en pocas ediciones (Telegram limita cuántas veces se edita un mensaje). */
function cadaTanto(fn, ms = 1300) {
  // Si ya hay una edición programada no se programa otra: esa leerá el estado más reciente.
  let ultimo = 0, timer = null;
  const correr = async () => { timer = null; ultimo = Date.now(); try { await fn(); } catch { /* nada */ } };
  return (forzar = false) => {
    if (forzar) { clearTimeout(timer); return correr(); }
    if (timer) return;
    timer = setTimeout(correr, Math.max(0, ms - (Date.now() - ultimo)));
  };
}

// ─────────────────────────────────────────────
// 3. Texto para hablar
// ─────────────────────────────────────────────
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
function pesosHablados(n) {
  n = Math.round(Math.abs(Number(n) || 0));
  if (n >= 1e6) {
    const m = Math.floor(n / 1e6), resto = Math.round((n % 1e6) / 1000);
    const millones = m === 1 ? 'un millón' : `${m} millones`;
    return resto ? `${millones} ${resto} mil pesos` : `${millones} de pesos`;
  }
  if (n >= 1000) {
    const k = Math.floor(n / 1000), r = n % 1000;
    return `${k} mil${r ? ` ${r}` : ''} pesos`;
  }
  return `${n} pesos`;
}

/** Quita emojis, formato y separadores; dice los pesos como se pronuncian. Corta en ~`max` letras. */
function paraVoz(texto, max = 420) {
  let t = String(texto || '')
    .replace(/\$\s?([\d.]+(?:,\d+)?)/g, (_, v) => pesosHablados(Number(v.replace(/\./g, '').replace(',', '.'))))
    .replace(/\b\d{4}-(\d{2})-(\d{2})\b/g, (_, m, d) => `${Number(d)} de ${MESES[Number(m) - 1] || m}`)
    .replace(/[*_`~]/g, '')
    .replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}\u{20E3}]/gu, '')
    .replace(/[ \t]*[•·→—][ \t]*/g, ', ')
    .replace(/[─━]{3,}/g, '')
    .replace(/(\d+)\s?%/g, '$1 por ciento')
    .replace(/\b(\d+)\s?g\b/g, '$1 gramos')
    .replace(/\b(\d+)\s?ml\b/gi, '$1 mililitros');
  const frases = t.split('\n').map(l => l.replace(/\s+/g, ' ').replace(/^[\s,.:;]+|[\s,]+$/g, '')).filter(Boolean)
    .map(l => /[.!?:]$/.test(l) ? l : l + '.');
  let out = '';
  for (const f of frases) {
    if (out && (out + ' ' + f).length > max) break;
    out = out ? `${out} ${f}` : f;
  }
  return out.slice(0, max + 80);
}

// ─────────────────────────────────────────────
// 4. Confirmar hablando
// ─────────────────────────────────────────────
/**
 * «sí, regístralo» → { decision: 'si' } · «cancela» → { decision: 'no' }
 * «fue por transferencia» → { decision: 'medio', medio: 'Tarjeta' } · otra cosa → null.
 * Para confirmar exige una palabra clara (registrar, confirmar, guardar): un «sí» suelto
 * no basta, porque el reconocimiento de voz a veces «oye» palabras sueltas en el silencio.
 */
function decisionHablada(texto) {
  const t = normal(texto).replace(/[¡!¿?.,;]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t || t.length > 80) return null;
  if (/^(no|nada|cancela\w*|cancelar|olvida\w*|deja\w* asi|no lo \w+|no la \w+|mejor no|no gracias)( .*)?$/.test(t) && !/\bno (se te|te) olvide\b/.test(t)) return { decision: 'no' };
  const medio = /\b(transferencia|nequi|bancolombia|daviplata|tarjeta|banco)\b/.test(t) ? 'Tarjeta'
    : /\befectivo\b/.test(t) ? 'Efectivo' : /\b(credito|fiado)\b/.test(t) ? 'Credito' : null;
  const cual = /\bnequi\b/.test(t) ? 'NEQUI' : /\bdaviplata\b/.test(t) ? 'DAVIPLATA' : /\b(tarjeta|datafono)\b/.test(t) ? 'TARJETA'
    : /\b(transferencia|bancolombia|banco)\b/.test(t) ? 'BANCOLOMBIA' : /\befectivo\b/.test(t) ? 'Efectivo' : null;
  if (medio && /\b(fue|es|era|cambia\w*|pon\w*|por|en|a|con|pago|pague|pagamos)\b/.test(t)) return { decision: 'medio', medio, cual };
  if (/\b(registra\w*|registrar|confirm\w*|guarda\w*|guardar|grab\w*)\b/.test(t)) return { decision: 'si' };
  return null;
}

// ─────────────────────────────────────────────
// 2. «¿Cómo voy?» — metas, lo que se acaba y lo que más se vende
// ─────────────────────────────────────────────
const RE_BRIEFING = /^(?:chu[,\s]+)?(?:(?:y\s+)?(?:c[oó]mo|como)\s+(?:voy|vamos|estoy|estamos|va(?:mos)?\s+(?:el\s+d[ií]a|el\s+mes|la\s+meta|la\s+tienda|el\s+negocio)|van\s+las\s+(?:ventas|metas))(?:\s+(?:hoy|en\s+el\s+mes|este\s+mes|con\s+la\s+meta|de\s+meta|en\s+ventas))?|qu[eé]\s+alertas\s+(?:hay|tienes|tengo)|alertas|dame\s+(?:el\s+)?(?:resumen|briefing|parte)(?:\s+del\s+d[ií]a)?|resumen\s+del\s+d[ií]a|como\s+soy)\s*[?!.]*$/i;
const pideBriefing = t => RE_BRIEFING.test(String(t || '').replace(/[¿¡]/g, '').replace(/\s+/g, ' ').trim());

const CLAVE = 'asistente_alertas';
const INV_MAX_MS = 45 * 60 * 1000;   // el inventario se relee si tiene más de 45 min
const TOP_MAX_MS = 60 * 60 * 1000;   // lo más vendido, cada hora
let _guardado = null;                 // { inv: {at, lista, total}, top: {at, lista} }
let _actualizando = null;

async function cargarGuardado() {
  if (_guardado) return _guardado;
  try { _guardado = JSON.parse(await db().leerConfig(CLAVE) || 'null'); } catch { /* nada */ }
  return (_guardado ||= { inv: null, top: null });
}

function estadoProducto(p) {
  const u = monitor().getUmbral(p.nombre, p.medida, p.categoria);
  return { u, estado: p.saldo <= 0 ? 'Agotado' : p.saldo <= u.critico ? 'Crítico' : p.saldo <= u.alerta ? 'Bajo' : 'OK' };
}

const unidad = m => (/gram|^gr?$/i.test(m || '') ? 'g' : /mili|^ml$/i.test(m || '') ? 'ml' : 'u');

async function actualizar({ inv = true, top = true } = {}) {
  if (_actualizando) return _actualizando;
  _actualizando = (async () => {
    const g = await cargarGuardado();
    if (top) {
      try {
        const hoy = monitor().fechaHoy();
        const { browser, page } = await monitor().crearSesionPOS();
        try {
          const prods = await monitor().extraerVentasProducto(page, hoy.slice(0, 8) + '01', hoy);
          g.top = { at: Date.now(), lista: prods.slice(0, 30).map(p => ({ nombre: p.nombre, cantidad: p.cantidad, valor: Math.round(p.valor) })) };
        } finally { await browser.close().catch(() => {}); }
      } catch (e) { console.warn('🤖 Asistente: no pude leer lo más vendido —', e.message); }
    }
    if (inv) {
      try {
        const lista = await monitor().consultarTodoInventario() || [];
        if (lista.length) {
          const bajos = [];
          for (const p of lista) {
            const { u, estado } = estadoProducto(p);
            if (estado === 'OK' || u.restock === false) continue;
            const rep = monitor().calcularReposicion(p);
            bajos.push({ nombre: p.nombre, categoria: p.categoria || '', saldo: p.saldo, medida: unidad(p.medida), minimo: u.alerta, estado, reponer: rep?.texto || '', costo: rep?.costo || 0 });
          }
          g.inv = { at: Date.now(), lista: bajos, total: lista.length };
        }
      } catch (e) { console.warn('🤖 Asistente: no pude leer el inventario —', e.message); }
    }
    _guardado = g;
    await db().guardarConfig(CLAVE, JSON.stringify(g)).catch(() => {});
    return g;
  })().finally(() => { _actualizando = null; });
  return _actualizando;
}

const ORDEN_ESTADO = { Agotado: 0, Crítico: 1, Bajo: 2 };

/**
 * Junta todo. Responde con lo que haya; si algo está viejo lo actualiza por detrás.
 * `esperar`: espera hasta 90 s lo nuevo. `alInstante`: nunca espera (la página vuelve a preguntar sola).
 */
async function briefing({ esperar = false, alInstante = false } = {}) {
  const g = await cargarGuardado();
  const viejoInv = !g.inv || Date.now() - g.inv.at > INV_MAX_MS;
  const viejoTop = !g.top || Date.now() - g.top.at > TOP_MAX_MS;
  if (viejoInv || viejoTop) {
    const p = actualizar({ inv: viejoInv, top: viejoTop });
    if (!alInstante && (esperar || (!g.inv && !g.top))) await Promise.race([p, new Promise(r => setTimeout(r, esperar ? 90000 : 45000))]).catch(() => {});
    else p.catch(() => {});
  }

  const { datos, edadMs } = await est().obtenerDatosRapido();
  const m = est().calcularMetricas(datos);
  const diasQuedan = Math.max(1, m.diasMes - m.diaActual + 1);
  const faltaMes = Math.max(0, m.metaMensual - m.totalMes);
  const metaHoy = m.metaHoy ?? Math.round(m.metaDiaria);
  const meta = {
    mes: m.nombreMesActual, dia: m.diaActual, diasMes: m.diasMes, diasQuedan,
    hoy: m.totalHoy, ventasHoy: m.ticketsHoy, metaDiaria: metaHoy, metaBase: Math.round(m.metaDiaria),
    faltaHoy: Math.max(0, Math.round(metaHoy - m.totalHoy)),
    pctHoy: metaHoy ? Math.round(m.totalHoy / metaHoy * 100) : 0,
    totalMes: m.totalMes, metaMensual: m.metaMensual, pctMes: m.pctMeta,
    faltaMes: Math.round(faltaMes), necesarioDia: Math.round(faltaMes / diasQuedan),
    deberiaIr: Math.round(m.diaActual / m.diasMes * 100),
    proyeccion: Math.round(m.proyeccion), alcanza: m.proyeccion >= m.metaMensual,
  };

  const top = (g.top?.lista || []).slice(0, 5);
  const nombresTop = (g.top?.lista || []).map(p => normal(p.nombre));
  const seVende = n => { const x = normal(n); return x.length > 3 && nombresTop.some(t => t.length > 3 && (t.includes(x) || x.includes(t))); };
  const agotandose = (g.inv?.lista || [])
    .map(p => ({ ...p, seVende: seVende(p.nombre) }))
    .sort((a, b) => (ORDEN_ESTADO[a.estado] - ORDEN_ESTADO[b.estado]) || (b.seVende - a.seVende) || (a.saldo / (a.minimo || 1) - b.saldo / (b.minimo || 1)));

  const r = {
    meta, agotandose: agotandose.slice(0, 10), totalAgotandose: agotandose.length,
    costoReponer: agotandose.reduce((s, p) => s + (p.costo || 0), 0),
    masVendidos: top,
    edad: { ventasSeg: Math.round(edadMs / 1000), inventarioSeg: g.inv ? Math.round((Date.now() - g.inv.at) / 1000) : null, topSeg: g.top ? Math.round((Date.now() - g.top.at) / 1000) : null },
    actualizando: !!_actualizando,
  };
  // Pérdidas de inventario: lo guardado por la revisión nocturna (nunca se lee VectorPOS aquí)
  try {
    const e = JSON.parse(await db().leerConfig(require('./perdidas').CLAVE) || 'null');
    if (e) {
      const p = require('./perdidas').resumenMes(e, monitor().fechaHoy().slice(0, 7));
      r.perdidas = { faltante: p.faltante, sobrante: p.sobrante, conteos: p.conteos, peores: p.peores.slice(0, 3), anulacionesMes: p.anulacionesMes, valorAnulado: p.valorAnulado, edadSeg: Math.round((Date.now() - e.at) / 1000) };
    }
  } catch (e) { console.warn('🤖 Asistente: no pude leer las pérdidas —', e.message); }
  r.texto = textoBriefing(r);
  r.voz = vozBriefing(r);
  return r;
}

function textoBriefing(r) {
  const m = r.meta;
  const l = [`🤖 *Chu te cuenta — ${m.dia} de ${m.mes}*`, ''];
  l.push('🎯 *Meta de hoy*', `Llevas: ${pesos(m.hoy)} de ${pesos(m.metaDiaria)} (${m.pctHoy}%)`,
    m.faltaHoy > 0 ? `Faltan: ${pesos(m.faltaHoy)}` : '✅ ¡Meta del día cumplida!', '');
  l.push(`📅 *Meta de ${m.mes}*`, `Llevas: ${pesos(m.totalMes)} (${m.pctMes}%) · a hoy deberías ir en ${m.deberiaIr}%`);
  if (m.faltaMes > 0) l.push(`Faltan: ${pesos(m.faltaMes)}`, `Necesitas: ${pesos(m.necesarioDia)} por día (${m.diasQuedan} ${m.diasQuedan === 1 ? 'día' : 'días'}, contando hoy)`);
  else l.push('✅ ¡Meta del mes cumplida!');
  l.push(`Si sigues así: cierras en ${pesos(m.proyeccion)} ${m.alcanza ? '✅' : '⚠️'}`, '');
  if (r.totalAgotandose) {
    l.push(`⚠️ *Se están acabando* (${r.totalAgotandose})`);
    for (const p of r.agotandose.slice(0, 6)) l.push(`• ${p.nombre} — ${p.saldo <= 0 ? 'agotado' : `quedan ${p.saldo.toLocaleString('es-CO')} ${p.medida}`}${p.seVende ? ' 🔥' : ''}`);
    if (r.totalAgotandose > 6) l.push(`_…y ${r.totalAgotandose - 6} más. Pide «qué me falta comprar» para la lista completa._`);
    if (r.costoReponer) l.push(`Reponer todo cuesta unos ${pesos(r.costoReponer)}.`);
    l.push('');
  } else if (r.edad.inventarioSeg != null) l.push('📦 Inventario sin alertas. 👌', '');
  if (r.masVendidos.length) {
    l.push(`🔥 *Lo que más se vende en ${m.mes}*`);
    r.masVendidos.forEach((p, i) => l.push(`${i + 1}. ${p.nombre} — ${pesos(p.valor)} (${p.cantidad.toLocaleString('es-CO')})`));
  }
  if (r.actualizando) l.push('', '_Estoy actualizando inventario y ventas por producto con VectorPOS; pregúntame en un minuto para lo último._');
  return l.join('\n').trim();
}

function vozBriefing(r) {
  const m = r.meta;
  const f = [];
  f.push(m.faltaHoy > 0
    ? `Hoy llevas ${pesosHablados(m.hoy)}; te faltan ${pesosHablados(m.faltaHoy)} para la meta del día.`
    : `Hoy llevas ${pesosHablados(m.hoy)}: la meta del día ya está cumplida.`);
  f.push(m.faltaMes > 0
    ? `En ${m.mes} vas en ${m.pctMes} por ciento. Faltan ${pesosHablados(m.faltaMes)}, o sea ${pesosHablados(m.necesarioDia)} por día.`
    : `La meta de ${m.mes} ya está cumplida.`);
  if (m.faltaMes > 0) f.push(m.alcanza ? 'A este ritmo sí la alcanzas.' : 'A este ritmo no alcanza: hay que empujar.');
  if (r.totalAgotandose) {
    const p = r.agotandose[0];
    f.push(`Se están acabando ${r.totalAgotandose} ${r.totalAgotandose === 1 ? 'producto' : 'productos'}; el más urgente es ${p.nombre}${p.saldo <= 0 ? ', que está agotado' : `, quedan ${p.saldo} ${p.medida === 'g' ? 'gramos' : p.medida === 'ml' ? 'mililitros' : 'unidades'}`}.`);
  }
  if (r.masVendidos.length) f.push(`Lo que más se vende este mes es ${r.masVendidos[0].nombre}.`);
  if (r.perdidas?.faltante > 0) f.push(`En los conteos de este mes faltan ${pesosHablados(r.perdidas.faltante)} en inventario.`);
  return f.join(' ');
}

/** Para el chat (Telegram y la página): texto + versión hablada. */
async function respuestaBriefing() {
  try {
    const r = await briefing();
    return { tipo: 'mensajes', partes: [r.texto], voz: r.voz };
  } catch (e) {
    console.error('🤖 Asistente briefing:', e.message);
    return '😅 No pude armar el resumen ahora (VectorPOS no respondió). Intenta en un minuto.';
  }
}

/** Nombre de producto para decirlo en voz alta: «ENVASE SINGLER COLOR 30ML» → «envase singler color 30 mililitros». */
function nombreHablado(n) {
  return String(n || '').toLowerCase()
    .replace(/(\d+)\s?ml\b/g, '$1 mililitros').replace(/(\d+)\s?(gr|g)\b/g, '$1 gramos')
    .replace(/\s+/g, ' ').trim();
}

/** «3 envase singler color a 120 mil cada uno» · «200 gramos de 9pm» */
function itemHablado(i) {
  const nombre = nombreHablado(i.producto);
  const m = /gram/i.test(i.medida || '') ? 'gramos' : /mili/i.test(i.medida || '') ? 'mililitros' : '';
  if (m) return `${i.cantidad.toLocaleString('es-CO')} ${m} de ${nombre}`;
  const cada = i.cantidad > 1 && i.total ? ` a ${pesosHablados(Math.round(i.total / i.cantidad))} cada uno` : '';
  return `${i.cantidad} ${nombre}${cada}`;
}

module.exports = {
  nombreHablado, itemHablado,
  crearTrabajo, verTrabajo, pasosComoTexto, cadaTanto,
  paraVoz, pesosHablados, decisionHablada,
  pideBriefing, briefing, respuestaBriefing, actualizar,
};
