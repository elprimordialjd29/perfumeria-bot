// Registrar gastos en VectorPOS hablando o escribiendo («se pagó el arriendo, 1 millón»,
// «se compró una papelera para la basura por 25 mil»).
//
// Regla de oro: NADA se guarda sin que el dueño toque «Registrar». Chu entiende el
// mensaje, elige el concepto de VectorPOS, muestra el resumen y espera la confirmación.
// Después de guardar revisa la lista de gastos para comprobar que sí quedó, y aprende
// (frase → concepto, proveedor y medio de pago) para la próxima vez.
const crypto = require('crypto');
const db = require('./database');
const ia = require('./ia');

let _monitor = null;
const monitor = () => (_monitor ||= require('./monitor-pos'));

const CLAVE_CONCEPTOS = 'conceptos_gasto';
const CLAVE_APRENDIDO = 'aprendido_gastos';
const CONCEPTOS_MS = 7 * 24 * 60 * 60 * 1000;
const PENDIENTE_MS = 30 * 60 * 1000;
const MAX_VALOR = 50_000_000;
const PROVEEDOR_GENERICO = 'VARIOS';

const pendientes = new Map(); // id → { tipo, items, creado, texto }

const pesos = n => '$' + Math.round(n || 0).toLocaleString('es-CO');
const normal = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const esperar = ms => new Promise(r => setTimeout(r, ms));

function hoyBogota() {
  try { return monitor().fechaHoy(); } catch { /* sin monitor */ }
  return new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
}

// ─────────────────────────────────────────────
// Detección: ¿el mensaje pide registrar un gasto?
// ─────────────────────────────────────────────
const FIN = String.raw`(?=[\s,.:;!]|$)`;
const RE_GASTO = new RegExp([
  String.raw`\b(?:registr|anot|ingres|apunt|carg|met)[a-záéíóú]*\s+(?:(?:el|la|un|una|este|ese)\s+)?(?:[a-záéíóú]+\s+){0,3}?(?:gastos?|pagos?)` + FIN,
  String.raw`^\s*(?:chu[,\s]+)?(?:ya\s+|hoy\s+|ayer\s+)?(?:se\s+)?(?:pag(?:ó|o|ué|ue|amos|aron)|gast(?:ó|é|amos|aron)|compr(?:ó|é|amos|aron)|cancel(?:ó|é|amos|aron)\s+(?:el|la|los)\s+(?:arriendo|recibo|servicio|luz|agua|internet|n[oó]mina))` + FIN,
  String.raw`^\s*gastos?\s*[:,]?\s+\S`,
].join('|'), 'i');
const RE_CONSULTA = /\?\s*$|^\s*(?:cu[aá]nto|cu[aá]les|qu[eé]|ver|muestra|dame|lista)\b|gastos?\s+(?:del?|de\s+este|de\s+la)\s+(?:mes|semana|hoy|ayer)\s*$/i;

function pareceGasto(texto) {
  const t = String(texto || '').trim();
  if (t.length < 8 || RE_CONSULTA.test(t)) return false;
  return RE_GASTO.test(t);
}

// ─────────────────────────────────────────────
// Lo que sabe: conceptos de VectorPOS, gastos anteriores y lo aprendido
// ─────────────────────────────────────────────
let _conceptos = null; // { ts, lista: [{id, nombre, grupo}], historial: [...] }

async function abrirFormularioGasto(page) {
  const base = monitor().BASE || 'https://pos.vectorpos.com.co';
  await page.goto(`${base}/index.php?r=compras/gastos`, { waitUntil: 'networkidle2', timeout: 30000 });
  await esperar(600);
  await page.click('#btnNuevoGasto');
  await page.waitForSelector('#btnGrabarGasto', { visible: true, timeout: 25000 });
  await esperar(500);
}

async function leerListaGastos(page, max = 60) {
  return page.evaluate((max) => {
    const tabla = [...document.querySelectorAll('table')].find(t => /NombreProducto/i.test(t.innerText));
    if (!tabla) return [];
    return [...tabla.querySelectorAll('tbody tr')].slice(-max).map(tr => {
      const c = [...tr.cells].map(td => td.innerText.trim());
      return { concepto: c[0], valor: Number(String(c[1] || '').replace(/\D/g, '')) || 0, detalle: c[2], proveedor: c[3], medio: c[5], fecha: c[6], hora: c[7] };
    }).filter(f => f.concepto);
  }, max);
}

async function leerConceptos(page) {
  return page.evaluate(() => [...document.querySelectorAll('.opConcepto')].map(b => ({
    id: String(b.dataset.id), nombre: b.dataset.nombre || b.innerText.trim(), grupo: b.dataset.grupo || '',
  })).filter(c => c.id && c.nombre));
}

async function conocimiento(forzar = false) {
  if (!forzar && _conceptos && Date.now() - _conceptos.ts < CONCEPTOS_MS) return _conceptos;
  if (!forzar) {
    try {
      const v = JSON.parse(await db.leerConfig(CLAVE_CONCEPTOS) || 'null');
      if (v?.lista?.length && Date.now() - v.ts < CONCEPTOS_MS) return (_conceptos = v);
    } catch { /* se lee de VectorPOS */ }
  }
  const { browser, page } = await monitor().crearSesionPOS();
  try {
    await abrirFormularioGasto(page);
    const lista = await leerConceptos(page);
    const historial = await leerListaGastos(page, 60);
    if (!lista.length) throw new Error('No encontré los conceptos de gasto en VectorPOS');
    _conceptos = { ts: Date.now(), lista, historial };
    await db.guardarConfig(CLAVE_CONCEPTOS, JSON.stringify(_conceptos)).catch(() => {});
    console.log(`🧾 Conceptos de gasto leídos de VectorPOS: ${lista.length}`);
    return _conceptos;
  } finally {
    await browser.close().catch(() => {});
  }
}

async function aprendido() {
  try { return JSON.parse(await db.leerConfig(CLAVE_APRENDIDO) || '[]'); } catch { return []; }
}
async function aprender(texto, item) {
  const lista = await aprendido();
  lista.push({ frase: String(texto).slice(0, 160), detalle: item.detalle, conceptoId: item.conceptoId, concepto: item.concepto, proveedor: item.proveedor, medio: item.medio, ts: Date.now() });
  await db.guardarConfig(CLAVE_APRENDIDO, JSON.stringify(lista.slice(-80))).catch(() => {});
}

// ─────────────────────────────────────────────
// Entender el mensaje (IA) → lista de gastos
// ─────────────────────────────────────────────
function extraerJSON(t) {
  if (t && typeof t === 'object') return t;
  const s = String(t || '');
  const i = s.indexOf('{'), j = s.lastIndexOf('}');
  if (i < 0 || j < i) throw new Error('La IA no devolvió JSON');
  return JSON.parse(s.slice(i, j + 1));
}

const ESQUEMA = {
  type: 'object',
  properties: {
    gastos: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          concepto_id: { type: 'string' },
          detalle: { type: 'string' },
          valor: { type: 'integer' },
          proveedor: { type: 'string' },
          medio: { type: 'string', enum: ['Efectivo', 'Tarjeta'] },
          fecha: { type: 'string' },
        },
        required: ['concepto_id', 'detalle', 'valor', 'proveedor', 'medio', 'fecha'],
        additionalProperties: false,
      },
    },
    mercancia: { type: 'boolean' },
    falta: { type: 'string' },
  },
  required: ['gastos', 'mercancia', 'falta'],
  additionalProperties: false,
};

async function interpretar(texto) {
  const saber = await conocimiento();
  const ejemplos = (await aprendido()).slice(-25);
  const hoy = hoyBogota();
  const conceptos = saber.lista.map(c => `${c.id} | ${c.nombre} | ${c.grupo}`).join('\n');
  const historial = (saber.historial || []).slice(-30).map(f => `${f.concepto} | ${f.detalle} | ${f.proveedor} | ${f.medio} | ${pesos(f.valor)}`).join('\n');
  const aprendidos = ejemplos.map(e => `«${e.frase}» → concepto ${e.conceptoId} (${e.concepto}), proveedor ${e.proveedor}, ${e.medio}`).join('\n');
  const system = `Eres el asistente contable de SALMA PERFUM, una perfumería en Colombia. Conviertes lo que dice el dueño en gastos para registrar en VectorPOS.
Hoy es ${hoy} (Bogotá). Valores en pesos colombianos: «25 mil» = 25000, «1 millón» o «un palo» = 1000000, «1.5 millones» = 1500000, «50 lucas» = 50000.

CONCEPTOS DE VECTORPOS (id | nombre | grupo) — usa SOLO uno de estos ids:
${conceptos}

GASTOS ANTERIORES DE LA TIENDA (concepto | detalle | proveedor | medio | valor), para imitar cómo los registran:
${historial || '(ninguno)'}

LO QUE YA APRENDISTE DEL DUEÑO (síguelo siempre que aplique):
${aprendidos || '(nada aún)'}

Reglas:
- Un gasto por cada cosa pagada. «detalle» corto y claro en español (ej: «Papelera para bolsas de basura», «Arriendo del local diciembre»).
- concepto_id: el más adecuado de la lista (aseo, cafetería, papelería, arriendo, nómina, servicios, transporte, publicidad, reparaciones, muebles y enseres, etc.).
- proveedor: a quién se le pagó si lo dice (persona o empresa). Si no lo dice, «${PROVEEDOR_GENERICO}». Para nómina usa el nombre del empleado si lo dice.
- medio: «Efectivo» si salió de la caja o no lo dice; «Tarjeta» si dice tarjeta, transferencia, Nequi, Bancolombia, Daviplata o banco.
- fecha: AAAA-MM-DD. Hoy si no dice; «ayer» = el día anterior.
- valor: entero en pesos, sin puntos. Si no dice cuánto, pon 0 y en «falta» pregunta cuánto costó.
- mercancia: true SOLO si lo que se compró es mercancía para vender o preparar perfumes (esencias, envases, frascos, alcohol, fijador, originales, splash, cremas). Una papelera, bolsas de basura, escobas o útiles NO son mercancía.
- falta: vacío si está todo; si no, la pregunta corta para el dueño.
Responde SOLO con JSON: {"gastos":[{"concepto_id":"","detalle":"","valor":0,"proveedor":"","medio":"Efectivo","fecha":"AAAA-MM-DD"}],"mercancia":false,"falta":""}`;
  const r = extraerJSON(await ia.preguntar({ system, messages: [{ role: 'user', content: texto }], esfuerzo: 'medium', maxTokens: 3000, formato: ESQUEMA }));

  const porId = new Map(saber.lista.map(c => [String(c.id), c]));
  const items = [];
  for (const g of r.gastos || []) {
    const c = porId.get(String(g.concepto_id));
    const valor = Math.round(Number(g.valor) || 0);
    let fecha = /^\d{4}-\d{2}-\d{2}$/.test(g.fecha || '') ? g.fecha : hoy;
    if (fecha > hoy) fecha = hoy;
    items.push({
      conceptoId: c ? c.id : null, concepto: c ? c.nombre : '(sin concepto)', grupo: c?.grupo || '',
      detalle: String(g.detalle || '').trim().slice(0, 120) || 'Gasto',
      valor, proveedor: String(g.proveedor || PROVEEDOR_GENERICO).trim().slice(0, 60) || PROVEEDOR_GENERICO,
      medio: g.medio === 'Tarjeta' ? 'Tarjeta' : 'Efectivo', fecha,
    });
  }
  return { items, mercancia: !!r.mercancia, falta: String(r.falta || '').trim() };
}

// ─────────────────────────────────────────────
// Resumen con botones
// ─────────────────────────────────────────────
function resumen(p) {
  const total = p.items.reduce((a, i) => a + i.valor, 0);
  const lineas = [`🧾 *Voy a registrar ${p.items.length === 1 ? 'este gasto' : `estos ${p.items.length} gastos`} en VectorPOS:*`, ''];
  p.items.forEach((i, n) => {
    if (p.items.length > 1) lineas.push(`*${n + 1}. ${i.detalle}*`); else lineas.push(`*${i.detalle}*`);
    lineas.push(`Valor: ${pesos(i.valor)}`, `Concepto: ${i.concepto}`, `Pagado a: ${i.proveedor}`, `Medio: ${i.medio === 'Efectivo' ? 'Efectivo (salió de la caja)' : 'Tarjeta / transferencia'}`, `Fecha: ${i.fecha}`, '');
  });
  if (p.items.length > 1) lineas.push(`Total: ${pesos(total)}`, '');
  lineas.push('_Nada se guarda hasta que toques «Registrar»._');
  return lineas.join('\n');
}

function acciones(id, p) {
  const otroMedio = p.items.every(i => i.medio === 'Efectivo') ? 'Fue por transferencia' : 'Fue en efectivo';
  return [
    { id, decision: 'si', etiqueta: '✅ Registrar', estilo: 'primario' },
    { id, decision: 'medio', etiqueta: `🔁 ${otroMedio}`, estilo: 'secundario' },
    { id, decision: 'no', etiqueta: 'Cancelar', estilo: 'peligro' },
  ];
}

function limpiarViejos() {
  for (const [id, p] of pendientes) if (Date.now() - p.creado > PENDIENTE_MS) pendientes.delete(id);
}

/** Entiende el mensaje y prepara el gasto. Devuelve la respuesta para el chat (con botones). */
async function prepararGasto(texto, { esAdmin = true } = {}) {
  if (!esAdmin) return '⛔ Solo el administrador puede registrar gastos.';
  limpiarViejos();
  let r;
  try { r = await interpretar(texto); }
  catch (e) {
    console.error('🧾 No entendí el gasto:', e.message);
    if (/LIMITE_GRATIS/.test(e.message)) return '⏳ La IA gratis llegó a su límite por ahora. Intenta en unos minutos.';
    if (/VECTORPOS|login|Timeout|timed out|net::/i.test(e.message)) return '❌ No pude abrir VectorPOS para ver los conceptos de gasto. Intenta en un minuto.';
    return '🤔 No entendí bien el gasto. Dímelo así: _registra gasto: papelera para la basura, 25 mil, en efectivo_';
  }
  if (r.mercancia) return require('./compras').prepararCompra(texto, { esAdmin });
  if (!r.items.length) return r.falta ? `🤔 ${r.falta}` : '🤔 No encontré qué gasto registrar. Ej: _se pagó el arriendo, 1 millón por transferencia_';
  const sinValor = r.items.filter(i => !i.valor);
  if (sinValor.length) return `💬 ${r.falta || `¿Cuánto costó ${sinValor.map(i => `«${i.detalle}»`).join(' y ')}?`}\n_Repítemelo con el valor, ej: «${sinValor[0].detalle}, 25 mil»._`;
  const malos = r.items.filter(i => i.valor > MAX_VALOR || i.valor < 100);
  if (malos.length) return `⚠️ El valor de «${malos[0].detalle}» (${pesos(malos[0].valor)}) no se ve bien. ¿Me lo repites?`;
  if (r.items.some(i => !i.conceptoId)) return '🤔 No supe en qué concepto de VectorPOS va. Dime, por ejemplo: _es de aseo_, _es arriendo_, _es papelería_.';

  const id = crypto.randomBytes(5).toString('hex');
  const p = { tipo: 'gasto', items: r.items, creado: Date.now(), texto };
  pendientes.set(id, p);
  console.log(`🧾 Gasto preparado ${id}: ${r.items.map(i => `${i.detalle} ${pesos(i.valor)} [${i.concepto}]`).join(' · ')}`);
  return confirmacion(id, p);
}

/** Resumen con botones, y lo que Chu dice en voz alta. */
function confirmacion(id, p) {
  const { pesosHablados } = require('./asistente');
  const total = p.items.reduce((a, i) => a + i.valor, 0);
  const medio = p.items.every(i => i.medio === 'Efectivo') ? 'en efectivo' : 'por transferencia';
  const voz = p.items.length === 1
    ? `Voy a registrar el gasto ${p.items[0].detalle}, por ${pesosHablados(p.items[0].valor)}, ${medio}, en ${p.items[0].concepto.toLowerCase()}. ¿Lo registro?`
    : `Voy a registrar ${p.items.length} gastos por ${pesosHablados(total)} en total, ${medio}. ¿Los registro?`;
  return { tipo: 'confirmar', texto: resumen(p), acciones: acciones(id, p), voz };
}

// ─────────────────────────────────────────────
// Guardar en VectorPOS (solo después de confirmar)
// ─────────────────────────────────────────────
async function elegirProveedor(page, nombre) {
  const probar = async (q) => {
    await page.click('#txtProveedor', { clickCount: 3 });
    await page.keyboard.press('Backspace');
    await page.type('#txtProveedor', q.slice(0, 18), { delay: 70 });
    await esperar(1800);
    const opciones = await page.$$eval('ul.ui-autocomplete li', els => els.filter(e => e.offsetParent !== null).map(e => e.innerText.trim()));
    if (!opciones.length) return null;
    const n = normal(q);
    let i = opciones.findIndex(o => normal(o) === n);
    if (i < 0) i = opciones.findIndex(o => normal(o).startsWith(n));
    if (i < 0) i = opciones.findIndex(o => normal(o).includes(n));
    if (i < 0) return null;
    const items = await page.$$('ul.ui-autocomplete li');
    const visibles = [];
    for (const it of items) if (await it.evaluate(e => e.offsetParent !== null)) visibles.push(it);
    await visibles[i].click();
    await esperar(600);
    return opciones[i];
  };
  return (await probar(nombre)) || (normal(nombre) !== normal(PROVEEDOR_GENERICO) ? await probar(PROVEEDOR_GENERICO) : null);
}

const SIN_PASOS = { paso() {}, error() {} };

async function guardarUno(page, item, P = SIN_PASOS) {
  P.paso('Abriendo un gasto nuevo en VectorPOS');
  await abrirFormularioGasto(page);
  P.paso(`Concepto: ${item.concepto}`);
  // 1. Concepto
  const ok = await page.evaluate((id) => {
    const b = document.querySelector(`.opConcepto[data-id="${id}"]`);
    if (!b) return false;
    if (window.jQuery) window.jQuery(b).trigger('click'); else b.click();
    return true;
  }, String(item.conceptoId));
  if (!ok) throw new Error(`el concepto «${item.concepto}» ya no existe en VectorPOS`);
  await esperar(500);
  // 2. A quién se le pagó (tiene que salir de la lista de VectorPOS)
  P.paso(`Buscando a «${item.proveedor}» en los terceros`);
  const proveedor = await elegirProveedor(page, item.proveedor);
  if (!proveedor) throw new Error(`no encontré a «${item.proveedor}» ni a «${PROVEEDOR_GENERICO}» en los terceros de VectorPOS`);
  const detalle = normal(proveedor) === normal(item.proveedor) || normal(item.proveedor) === normal(PROVEEDOR_GENERICO)
    ? item.detalle : `${item.detalle} (pagado a ${item.proveedor})`.slice(0, 150);
  if (normal(proveedor) !== normal(item.proveedor)) P.paso(`Pagado a: ${proveedor} (no encontré «${item.proveedor}»)`);
  // 3. Fecha, detalle, valor, medio
  P.paso(`Escribiendo: ${detalle} · ${pesos(item.valor)} · ${item.medio === 'Efectivo' ? 'efectivo' : 'transferencia'} · ${item.fecha}`);
  await page.$eval('#fecha', (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, item.fecha);
  await page.click('#detalle', { clickCount: 3 }); await page.keyboard.press('Backspace');
  await page.type('#detalle', detalle, { delay: 15 });
  await page.click('#valor', { clickCount: 3 }); await page.keyboard.press('Backspace');
  await page.type('#valor', String(item.valor), { delay: 30 });
  await page.click(item.medio === 'Tarjeta' ? '#radioTarjeta' : '#radioEfectivo');
  await esperar(400);
  const leido = await page.evaluate(() => ({
    proveedor: document.querySelector('#txtProveedor')?.value, fecha: document.querySelector('#fecha')?.value,
    detalle: document.querySelector('#detalle')?.value, valor: document.querySelector('#valor')?.value,
    medio: document.querySelector('.medioPago:checked')?.id, concepto: document.querySelector('#conceptoSeleccionadoGasto')?.innerText?.trim().slice(0, 80),
  }));
  console.log('🧾 Formulario lleno:', JSON.stringify(leido));
  if (Number(String(leido.valor).replace(/\D/g, '')) !== item.valor) throw new Error('el valor no quedó bien escrito en el formulario');
  // 4. Guardar
  const avisos = [];
  const alDialogo = async d => { avisos.push(d.message()); await d.accept().catch(() => {}); };
  page.on('dialog', alDialogo);
  P.paso('Guardando el gasto');
  await page.click('#btnGrabarGasto');
  await esperar(2500);
  // Si VectorPOS pide confirmar (ventana propia), se acepta: el dueño ya confirmó en Chu
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('.swal2-confirm, .swal-button--confirm, .modal.show .btn-primary, .modal.show .btn-success')]
      .find(x => x.offsetParent !== null && x.id !== 'btnGrabarGasto' && /s[ií]|confirm|aceptar|registrar|guardar/i.test(x.innerText));
    if (b) b.click();
  });
  await esperar(2500);
  page.off('dialog', alDialogo);
  const error = await page.evaluate(() => {
    const e = [...document.querySelectorAll('.swal2-html-container, .swal2-title, .toast-error, .alert-danger, .swal-text')].find(x => x.offsetParent !== null);
    return e ? e.innerText.trim().slice(0, 200) : null;
  });
  return { proveedor, detalle, avisos, error };
}

async function comprobar(page, item, detalle) {
  const base = monitor().BASE || 'https://pos.vectorpos.com.co';
  await page.goto(`${base}/index.php?r=compras/gastos`, { waitUntil: 'networkidle2', timeout: 30000 });
  await esperar(500);
  const filas = await leerListaGastos(page, 40);
  const n = normal(detalle).slice(0, 40);
  return filas.find(f => f.valor === item.valor && normal(f.detalle).startsWith(n.slice(0, 20)) && (f.fecha || '').startsWith(item.fecha)) || null;
}

async function registrar(p, P = SIN_PASOS) {
  P.paso('Entrando a VectorPOS');
  const { browser, page } = await monitor().crearSesionPOS();
  const hechos = [], fallos = [];
  try {
    for (const [n, item] of p.items.entries()) {
      if (p.items.length > 1) P.paso(`Gasto ${n + 1} de ${p.items.length}: ${item.detalle}`);
      try {
        const r = await guardarUno(page, item, P);
        P.paso('Comprobando que quedó en la lista de gastos');
        const fila = await comprobar(page, item, r.detalle);
        if (fila) {
          hechos.push({ item, fila });
          P.paso(`Quedó registrado: ${fila.detalle} — ${pesos(fila.valor)}`);
          await aprender(p.texto, item);
        } else {
          const motivo = r.error || r.avisos.join(' · ') || 'no lo encontré en la lista después de guardarlo';
          P.error(motivo);
          fallos.push({ item, motivo, revisar: true });
        }
      } catch (e) {
        console.error('🧾 Error registrando gasto:', e.message);
        P.error(e.message);
        fallos.push({ item, motivo: e.message });
      }
    }
  } finally {
    await browser.close().catch(() => {});
  }
  return { hechos, fallos };
}

/** El dueño tocó un botón: «si» guarda, «no» cancela, «medio» cambia efectivo ↔ transferencia. */
/**
 * El dueño tocó un botón (o lo dijo): «si» guarda, «no» cancela, «medio» cambia efectivo ↔ transferencia
 * (o pone el `medio` que diga). `progreso` (opcional) recibe cada paso: { paso(texto), error(texto) }.
 */
async function decidir(id, decision, { esAdmin = true, progreso = null, medio = null, cual = null } = {}) {
  if (!esAdmin) return '⛔ Solo el administrador puede registrar gastos.';
  const p = pendientes.get(id);
  if (!p) return '⌛ Ese registro ya se hizo, se canceló o venció (duran 30 min). Si falta, dímelo de nuevo.';
  if (p.tipo === 'compra') return require('./compras').decidirCompra(id, p, decision, { progreso, medio });
  if (p.tipo === 'venta') return require('./ventas').decidirVenta(id, p, decision, { progreso, medio, cual });
  if (decision === 'no') { pendientes.delete(id); return '👌 Cancelado. No registré nada.'; }
  if (decision === 'medio') {
    const nuevo = medio === 'Efectivo' || medio === 'Tarjeta' ? medio : p.items.every(i => i.medio === 'Efectivo') ? 'Tarjeta' : 'Efectivo';
    p.items.forEach(i => { i.medio = nuevo; });
    return confirmacion(id, p);
  }
  if (decision !== 'si') return '🤔 No entendí la opción.';
  pendientes.delete(id); // una sola vez, aunque toquen dos veces el botón
  console.log(`🧾 Registrando ${p.items.length} gasto(s) confirmado(s) ${id}…`);
  const { hechos, fallos } = await registrar(p, progreso || SIN_PASOS);
  const l = [];
  if (hechos.length) {
    l.push(`✅ *Registrado en VectorPOS* (${hechos.length} de ${p.items.length}):`);
    for (const h of hechos) l.push(`• ${h.fila.detalle} — ${pesos(h.fila.valor)} · ${h.fila.concepto} · ${h.fila.medio} · ${h.fila.fecha} ${h.fila.hora || ''}`);
    l.push('', '🧠 _Aprendido. La próxima vez lo pongo igual._');
  }
  if (fallos.length) {
    if (l.length) l.push('');
    l.push(`❌ *No quedó${fallos.length > 1 ? 'ron' : ''}:*`);
    for (const f of fallos) l.push(`• ${f.item.detalle} (${pesos(f.item.valor)}): ${f.motivo}`);
    if (fallos.some(f => f.revisar)) l.push('', '_Revisa en VectorPOS → Gastos antes de repetirlo, para no duplicarlo._');
  }
  const texto = l.join('\n');
  if (!hechos.length) return texto;
  // Lo que Chu dice: «Listo. Se ingresó el gasto de bolsas para la basura por 35 mil pesos.»
  const { pesosHablados } = require('./asistente');
  const totalHecho = hechos.reduce((a, h) => a + (Number(h.fila.valor) || 0), 0);
  let voz = hechos.length === 1
    ? `Listo. Se ingresó el gasto de ${String(hechos[0].fila.detalle).toLowerCase()} por ${pesosHablados(hechos[0].fila.valor)}.`
    : `Listo. Se ingresaron ${hechos.length} gastos: ${hechos.map(h => String(h.fila.detalle).toLowerCase()).join(', ')}. Total: ${pesosHablados(totalHecho)}.`;
  if (fallos.length) voz += ` Pero ${fallos.length === 1 ? 'uno no quedó' : `${fallos.length} no quedaron`}: revísalo en la pantalla.`;
  return { tipo: 'mensajes', partes: [texto], texto, voz };
}

module.exports = { pareceGasto, prepararGasto, decidir, conocimiento, interpretar, _pendientes: pendientes,
  _util: { pesos, normal, esperar, hoyBogota, extraerJSON, pendientes } };
