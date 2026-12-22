// Registrar ventas en la caja de VectorPOS hablando o escribiendo:
// «vendí un perfume singler color 30ml de 9PM con 30 gramos, por Bancolombia».
//
// Igual que compras y gastos: Chu entiende, arma la cuenta con los productos y precios de VectorPOS,
// muestra el resumen con el total y SOLO cobra cuando el dueño toca «Registrar venta» (o lo dice).
// En VectorPOS hace lo mismo que un cajero en «Vender» → MOSTRADOR: busca cada producto, elige la
// lista de precios «Base», pone la cantidad con el teclado, toca «Pagar», elige el medio y paga.
// La factura queda básica (no electrónica, no va a la DIAN). Después aprende la frase.
const crypto = require('crypto');
const db = require('./database');
const ia = require('./ia');
const reg = require('./registros');

let _monitor = null;
const monitor = () => (_monitor ||= require('./monitor-pos'));
const { pesos, normal, esperar, extraerJSON, pendientes } = reg._util;

const APP = 'https://app.vectorpos.com.co/';
const CLAVE_CATALOGO = 'catalogo_ventas';
const CLAVE_APRENDIDO = 'aprendido_ventas';
const CATALOGO_MS = 12 * 60 * 60 * 1000;
const MAX_TOTAL = 5_000_000;
// Medios de pago de la caja (los mismos botones de VectorPOS). Crédito, cortesía y Rappi no se usan desde Chu.
const MEDIOS = ['Efectivo', 'BANCOLOMBIA', 'NEQUI', 'DAVIPLATA', 'TARJETA'];
const SIGUIENTE = { Efectivo: 'BANCOLOMBIA', BANCOLOMBIA: 'NEQUI', NEQUI: 'DAVIPLATA', DAVIPLATA: 'TARJETA', TARJETA: 'Efectivo' };
const ETIQUETA = { Efectivo: 'Fue en efectivo', BANCOLOMBIA: 'Fue por Bancolombia', NEQUI: 'Fue por Nequi', DAVIPLATA: 'Fue por Daviplata', TARJETA: 'Fue con tarjeta' };

// ─────────────────────────────────────────────
// Detección: «vendí…», «se vendió…», «registra una venta…» (no preguntas como «¿cuánto vendí hoy?»)
// ─────────────────────────────────────────────
const RE_VENTA = new RegExp([
  String.raw`(?:^|[^a-záéíóúñ])(?:vend[ií]|vendimos|vendieron|vendi[oó]|se\s+vendi[oó]|se\s+vendieron)(?=[\s,.:;!]|$)`,
  String.raw`\b(?:registr|anot|ingres|apunt|carg|met|hac|pas)[a-záéíóú]*\s+(?:(?:el|la|un|una|esta|esa|otra)\s+)?ventas?(?=[\s,.:;!]|$)`,
].join('|'), 'i');
const RE_DETALLE = /\d|\b(?:un|una|dos|tres|cuatro|cinco|seis|diez|media)\b|perfume|ml|gramos?|grs?|envases?|esencias?|frascos?|singler|recargas?|originales?|splash|cremas?|tapas?/i;
const RE_CONSULTA = /\?\s*$|^\s*(?:cu[aá]nto|cu[aá]les|cu[aá]ntas?|qu[eé]|c[oó]mo|ver|muestra|dame|lista|resumen)\b|\b(?:hoy|ayer|esta\s+semana|este\s+mes)\s*$/i;

function pareceVenta(texto) {
  const t = String(texto || '').trim();
  return t.length >= 8 && !RE_CONSULTA.test(t) && RE_VENTA.test(t) && RE_DETALLE.test(t);
}

// ─────────────────────────────────────────────
// Catálogo de la caja (productos de venta con su precio Base) — solo lectura
// ─────────────────────────────────────────────
let _catalogo = null;
const esPorGramo = p => /esencia/i.test(p.categoria || '') || (/gram/i.test(p.medida || '') && !/^ADICIONAL/i.test(p.nombre));
const medidaDe = p => (esPorGramo(p) ? 'Gramos' : 'Unidad');

async function entrarCaja(browser, { candado = false } = {}) {
  const app = await browser.newPage();
  await app.setViewport({ width: 1366, height: 900 });
  await monitor()._loginApp(app, process.env.VECTORPOS_USER, process.env.VECTORPOS_PASS);
  if (candado) { // simulacro: solo salen lecturas; guardar, pagar e imprimir se cortan antes de salir
    const { esLecturaSegura } = require('./explorar-pos');
    await app.evaluateOnNewDocument(() => { window.WebSocket = function () { throw new Error('candado'); }; });
    await app.setRequestInterception(true);
    app.on('request', r => (esLecturaSegura(r.method(), r.url()) ? r.continue() : r.abort('blockedbyclient')));
  }
  await app.goto(APP, { waitUntil: 'networkidle2', timeout: 40000 }).catch(() => {});
  await app.waitForSelector('#txtBuscador', { visible: true, timeout: 30000 });
  await esperar(1500);
  return app;
}

/** Lee la lista de productos que usa la caja (GET de solo lectura) y la guarda 12 horas. */
async function catalogo(forzar = false) {
  if (!forzar && _catalogo && Date.now() - _catalogo.ts < CATALOGO_MS) return _catalogo;
  if (!forzar) {
    try {
      const v = JSON.parse(await db.leerConfig(CLAVE_CATALOGO) || 'null');
      if (v?.productos?.length && Date.now() - v.ts < CATALOGO_MS) return (_catalogo = v);
    } catch { /* se lee de VectorPOS */ }
  }
  const { browser } = await monitor().crearSesionPOS();
  try {
    const app = await entrarCaja(browser);
    const r = await app.evaluate(async () => {
      const txt = await (await fetch('?r=comandas/getProductos')).text();
      let datos; try { datos = JSON.parse(txt); } catch { return { error: 'respuesta no es JSON', muestra: txt.slice(0, 300) }; }
      const lista = [];
      const visto = new Set();
      (function recorrer(x) {
        if (!x || typeof x !== 'object' || visto.has(x)) return;
        visto.add(x);
        if (Array.isArray(x)) { x.forEach(recorrer); return; }
        if (x.Nombre && (x.PrecioBase !== undefined || x.Precio !== undefined)) {
          lista.push({ nombre: String(x.Nombre).trim(), precio: Number(x.PrecioBase ?? x.Precio) || 0, codigo: String(x.Codigo || ''),
            categoria: String(x.Categoria || x.NombreCategoria || x.categoria || ''), medida: String(x.Medida || x.UnidadMedida || x.medida || '') });
          return;
        }
        Object.values(x).forEach(recorrer);
      })(datos);
      const ejemplo = (function primero(x) { if (!x || typeof x !== 'object') return null; if (x.Nombre) return Object.keys(x); for (const v of Object.values(x)) { const k = primero(v); if (k) return k; } return null; })(datos);
      return { lista, ejemplo };
    });
    if (r.error) throw new Error(`catálogo de la caja: ${r.error}`);
    const unicos = new Map();
    for (const p of r.lista) if (p.nombre && p.precio > 0 && !unicos.has(normal(p.nombre))) unicos.set(normal(p.nombre), p);
    const productos = [...unicos.values()];
    if (!productos.length) throw new Error('No pude leer los productos de la caja de VectorPOS');
    console.log(`🛒 Catálogo de ventas: ${productos.length} productos (campos: ${(r.ejemplo || []).slice(0, 25).join(', ')})`);
    _catalogo = { ts: Date.now(), productos };
    await db.guardarConfig(CLAVE_CATALOGO, JSON.stringify(_catalogo)).catch(() => {});
    return _catalogo;
  } finally {
    await browser.close().catch(() => {});
  }
}

async function aprendido() {
  try { return JSON.parse(await db.leerConfig(CLAVE_APRENDIDO) || '[]'); } catch { return []; }
}
async function aprender(texto, p) {
  const lista = await aprendido();
  lista.push({ frase: String(texto).slice(0, 200), medio: p.medio, items: p.items.map(i => `${i.cantidad} ${i.medida === 'Gramos' ? 'g' : 'und'} ${i.producto}`).join(' + '), ts: Date.now() });
  await db.guardarConfig(CLAVE_APRENDIDO, JSON.stringify(lista.slice(-60))).catch(() => {});
}

/** Productos parecidos a lo que se dijo, más los de armado (envase, preparación, recarga) si habla de un perfume. */
function candidatos(texto, productos, max = 80) {
  const palabras = normal(texto).split(/[^a-z0-9]+/).filter(w => w.length >= 3 && !/^(que|los|las|del|por|con|para|una|uno|unos|gramos?|grs|mil|pesos|vend\w*|registr\w*|venta|cliente|transferencia|efectivo|tarjeta|nequi|bancolombia|daviplata|perfume|de)$/.test(w));
  const puntaje = p => { const n = normal(p.nombre); let s = 0; for (const w of palabras) if (n.includes(w)) s += w.length >= 5 ? 3 : 2; return s; };
  const con = productos.map(p => ({ p, s: puntaje(p) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s).slice(0, max).map(x => x.p);
  const armado = /perfume|ml\b|\d\s*ml|singler|recarga|frasco|envase|preparaci/i.test(texto)
    ? productos.filter(p => /^(ENVASE|PREPARACI[OÓ]N|RECARGA)\b/i.test(p.nombre) && !con.includes(p)).slice(0, 40) : [];
  return [...con, ...armado];
}

// ─────────────────────────────────────────────
// Entender el mensaje
// ─────────────────────────────────────────────
const ESQUEMA = {
  type: 'object',
  properties: {
    medio: { type: 'string', enum: MEDIOS },
    cobrado: { type: 'integer' },
    items: {
      type: 'array',
      items: { type: 'object', properties: { producto: { type: 'string' }, cantidad: { type: 'number' } }, required: ['producto', 'cantidad'], additionalProperties: false },
    },
    falta: { type: 'string' },
  },
  required: ['medio', 'cobrado', 'items', 'falta'],
  additionalProperties: false,
};

async function interpretar(texto) {
  const cat = await catalogo();
  const lista = candidatos(texto, cat.productos).map(p => `${p.nombre} | ${medidaDe(p)} | $${p.precio}${p.categoria ? ` | ${p.categoria}` : ''}`).join('\n');
  const ejemplos = (await aprendido()).slice(-15).map(e => `«${e.frase}» → ${e.items}, ${e.medio}`).join('\n');
  const system = `Eres el cajero de SALMA PERFUM (perfumería en Colombia). Conviertes lo que dice el dueño en la cuenta de una venta en la caja de VectorPOS.
Valores en pesos: «45 mil» = 45000.

PRODUCTOS DE LA CAJA (nombre exacto | se vende por | precio Base | categoría):
${lista}

VENTAS QUE YA APRENDISTE (úsalas como guía de cómo se arma cada venta):
${ejemplos || '(nada aún)'}

Reglas:
- producto: copia el NOMBRE EXACTO de la lista. Nunca inventes productos.
- cantidad: las esencias se venden por GRAMOS (cantidad = gramos); lo demás por unidades.
- Un perfume preparado se arma con: 1 ENVASE de ese tipo y tamaño + 1 PREPARACIÓN de ese tipo y tamaño (si existe en la lista) + la esencia en gramos. Ej: «perfume singler color 30ml de 9PM con 30 gramos» = ENVASE SINGLER COLOR 30ML ×1, PREPARACIÓN SINGLER COLOR 30ML ×1, 9PM ×30. Si dice varios perfumes iguales, multiplica.
- Una recarga se arma con la RECARGA de ese tamaño + la esencia en gramos.
- Si no dice cuántos gramos de esencia lleva, NO inventes: deja la esencia fuera y pon en falta «¿Cuántos gramos de <esencia>?».
- Si no está claro qué envase o tamaño, pregunta en falta.
- medio: «Efectivo» si no lo dice; BANCOLOMBIA si dice transferencia, Bancolombia o banco; NEQUI; DAVIPLATA; TARJETA si dice tarjeta/datáfono.
- cobrado: lo que dijo que pagó el cliente en total (0 si no lo dijo).
- falta: vacío si está completo; si no, la pregunta corta.
Responde SOLO con JSON: {"medio":"Efectivo","cobrado":0,"items":[{"producto":"","cantidad":0}],"falta":""}`;
  const r = extraerJSON(await ia.preguntar({ system, messages: [{ role: 'user', content: texto }], esfuerzo: 'medium', maxTokens: 3000, formato: ESQUEMA }));

  const porNombre = new Map(cat.productos.map(p => [normal(p.nombre), p]));
  const items = [];
  for (const i of r.items || []) {
    const p = porNombre.get(normal(i.producto));
    const cantidad = Math.round((Number(i.cantidad) || 0) * 100) / 100;
    const previo = p && items.find(x => x.producto === p.nombre);
    if (previo) { previo.cantidad += cantidad; previo.total = Math.round(previo.cantidad * previo.precio); continue; }
    items.push({ producto: p ? p.nombre : String(i.producto || '').trim(), enCatalogo: !!p, precio: p?.precio || 0, medida: p ? medidaDe(p) : '', cantidad, total: Math.round(cantidad * (p?.precio || 0)) });
  }
  return {
    medio: MEDIOS.includes(r.medio) ? r.medio : 'Efectivo',
    cobrado: Math.round(Number(r.cobrado) || 0),
    items: items.filter(i => i.producto),
    falta: String(r.falta || '').trim(),
  };
}

// ─────────────────────────────────────────────
// Resumen y botones
// ─────────────────────────────────────────────
const cant = (n, m) => (m === 'Gramos' ? `${Number(n).toLocaleString('es-CO')} g` : `${n} ${n === 1 ? 'unidad' : 'unidades'}`);
const totalDe = p => p.items.reduce((a, i) => a + i.total, 0);
const medioTexto = m => (m === 'Efectivo' ? 'Efectivo' : m === 'TARJETA' ? 'Tarjeta' : m.charAt(0) + m.slice(1).toLowerCase());
const medioHablado = m => (m === 'Efectivo' ? 'en efectivo' : m === 'TARJETA' ? 'con tarjeta' : `por ${medioTexto(m)}`);

function resumen(p) {
  const total = totalDe(p);
  const l = ['🛒 *Voy a registrar esta venta en la caja de VectorPOS:*', ''];
  for (const i of p.items) l.push(`• *${i.producto}* — ${cant(i.cantidad, i.medida)} × ${pesos(i.precio)} = ${pesos(i.total)}`);
  l.push('', `*Total: ${pesos(total)}*`, `Pago: ${medioTexto(p.medio)}`);
  if (p.cobrado && Math.abs(p.cobrado - total) >= 100) l.push('', `⚠️ _Dijiste que cobraste ${pesos(p.cobrado)}, pero con los precios de VectorPOS da ${pesos(total)}. Se registra con los precios de VectorPOS; si el valor no es ese, cancela y dime los gramos o productos correctos._`);
  l.push('', '_Va a MOSTRADOR como factura básica (no electrónica) y descuenta inventario. Nada se cobra hasta que toques «Registrar venta»._');
  return l.join('\n');
}

function queSeVendio(p) {
  const { itemHablado } = require('./asistente');
  if (p.items.length > 3) return `${p.items.length} productos`;
  const partes = p.items.map(i => itemHablado({ ...i, medida: i.medida === 'Gramos' ? 'Gramos' : '' }));
  return partes.length > 1 ? `${partes.slice(0, -1).join(', ')} y ${partes.at(-1)}` : partes[0];
}

function confirmacion(id, p) {
  const { pesosHablados } = require('./asistente');
  const voz = `Voy a registrar la venta de ${queSeVendio(p)}. Total: ${pesosHablados(totalDe(p))}, ${medioHablado(p.medio)}. ¿La registro?`;
  return {
    tipo: 'confirmar', texto: resumen(p), voz,
    acciones: [
      { id, decision: 'si', etiqueta: '✅ Registrar venta', estilo: 'primario' },
      { id, decision: 'medio', etiqueta: `🔁 ${ETIQUETA[SIGUIENTE[p.medio]]}`, estilo: 'secundario' },
      { id, decision: 'no', etiqueta: 'Cancelar', estilo: 'peligro' },
    ],
  };
}

async function prepararVenta(texto, { esAdmin = true } = {}) {
  if (!esAdmin) return '⛔ Solo el administrador puede registrar ventas.';
  let r;
  try { r = await interpretar(texto); }
  catch (e) {
    console.error('🛒 No entendí la venta:', e.message);
    if (/LIMITE_GRATIS/.test(e.message)) return '⏳ La IA gratis llegó a su límite por ahora. Intenta en unos minutos.';
    if (/VECTORPOS|login|Timeout|timed out|net::|catálogo|caja/i.test(e.message)) return '❌ No pude leer los productos de la caja de VectorPOS. Intenta en un minuto.';
    return '🤔 No entendí bien la venta. Dímela así: _vendí un perfume singler color 30ml de 9PM con 30 gramos, por Bancolombia_';
  }
  const fuera = r.items.filter(i => !i.enCatalogo);
  if (fuera.length) return `🔎 No encontré en la caja de VectorPOS: ${fuera.map(i => `«${i.producto}»`).join(', ')}.\n_Dímelo con el nombre como sale en la caja (ej: «9PM», «ENVASE SINGLER COLOR 30ML»)._`;
  if (r.falta) return `💬 ${r.falta}\n_Repíteme la venta completa, ej: «vendí un perfume singler color 30ml de 9PM con 30 gramos, en efectivo»._`;
  if (!r.items.length) return '🤔 No encontré qué se vendió. Ej: _vendí un perfume singler color 30ml de 9PM con 30 gramos_';
  if (r.items.some(i => !i.cantidad || i.cantidad < 0)) return '💬 Me falta la cantidad de algún producto. ¿Me repites la venta completa?';
  const total = totalDe(r);
  if (!total || total > MAX_TOTAL) return `⚠️ El total no se ve bien (${pesos(total)}). ¿Me repites la venta?`;

  const id = crypto.randomBytes(5).toString('hex');
  const p = { tipo: 'venta', ...r, creado: Date.now(), texto };
  pendientes.set(id, p);
  console.log(`🛒 Venta preparada ${id}: ${p.items.length} productos · ${pesos(total)} · ${p.medio}`);
  return confirmacion(id, p);
}

// ─────────────────────────────────────────────
// Cobrar en la caja (solo después de confirmar)
// ─────────────────────────────────────────────
const SIN_PASOS = { paso() {}, error() {} };
// En la caja hay un fondo transparente (guía de VectorPOS) encima de los botones: se toca con clic directo
const clicDirecto = (page, fn, arg) => page.evaluate(fn, arg);

async function agregarProducto(app, item) {
  // 1. Buscar y elegir del autocompletado la opción con el nombre exacto
  await app.$eval('#txtBuscador', e => { e.focus(); e.value = ''; });
  await app.type('#txtBuscador', item.producto.slice(0, 24), { delay: 50 });
  await esperar(1800);
  const opciones = await app.$$('ul.ui-autocomplete li.ui-menu-item');
  let elegida = null;
  for (const o of opciones) {
    const t = await o.evaluate(e => (e.querySelector('.flex-column')?.childNodes[0]?.textContent || e.innerText || '').trim());
    if (normal(t) === normal(item.producto)) { elegida = o; break; }
  }
  if (!elegida) throw new Error(`no encontré «${item.producto}» en el buscador de la caja`);
  const filasAntes = await app.$$eval('#tablaPedido tbody tr', f => f.length);
  await elegida.click();
  await app.waitForFunction(n => document.querySelectorAll('#tablaPedido tbody tr').length > n, { timeout: 8000 }, filasAntes)
    .catch(() => { throw new Error(`la caja no agregó «${item.producto}»`); });
  // 2. Lista de precios: siempre «Base»
  await esperar(700);
  const lista = await clicDirecto(app, () => {
    const m = [...document.querySelectorAll('.modal.show')].find(e => /LISTA DE PRECIOS/i.test(e.innerText || ''));
    if (!m) return 'sin ventana';
    const b = [...m.querySelectorAll('button')].find(x => /^\s*Base\b/i.test(x.innerText || ''));
    if (!b) return 'sin Base';
    b.click(); return 'ok';
  });
  if (lista === 'sin Base') throw new Error('no encontré la lista de precios «Base»');
  await app.waitForFunction(() => !document.querySelector('.modal.show, .modal-backdrop'), { timeout: 6000 }).catch(() => {});
  await esperar(300);
  // 3. Cantidad con el teclado de la caja
  if (item.cantidad !== 1) {
    await clicDirecto(app, () => document.querySelector('#tablaPedido tbody tr:last-child button.btnCantidad:not(.addCant):not(.delCant)')?.click());
    await app.waitForSelector('#cantidad .modal.show input.form-control', { visible: true, timeout: 6000 })
      .catch(() => { throw new Error('no abrió el teclado de cantidad'); });
    await esperar(400);
    const ok = await clicDirecto(app, (texto) => {
      const m = document.querySelector('#cantidad .modal.show');
      const tecla = d => [...m.querySelectorAll('button.teclado')].find(b => String(b.dataset.dato) === d);
      tecla('C')?.click();
      for (const ch of texto) { const b = tecla(ch); if (!b) return false; b.click(); }
      tecla('Enter')?.click();
      return true;
    }, String(item.cantidad));
    if (!ok) throw new Error(`no pude escribir la cantidad ${item.cantidad}`);
    await app.waitForFunction(() => !document.querySelector('.modal.show, .modal-backdrop'), { timeout: 6000 }).catch(() => {});
    await esperar(500);
  }
  // 4. Comprobar la línea
  const fila = await app.evaluate(() => {
    const tr = [...document.querySelectorAll('#tablaPedido tbody tr')].pop();
    return tr ? { cantidad: tr.querySelector('button.btnCantidad:not(.addCant):not(.delCant)')?.innerText.trim(), nombre: tr.querySelector('td:nth-child(2)')?.innerText.trim(), valor: tr.querySelector('button.btnValor')?.innerText.trim() } : null;
  });
  const pesosDe = s => Number(String(s || '').replace(/[^\d,]/g, '').replace(',', '.')) || 0;   // «10.500» → 10500
  const cantidadDe = s => Number(String(s || '').replace(',', '.')) || 0;                       // «2.5» → 2.5
  if (!fila || normal(fila.nombre) !== normal(item.producto) || cantidadDe(fila.cantidad) !== item.cantidad || Math.abs(pesosDe(fila.valor) - item.total) > 1) {
    throw new Error(`la línea de «${item.producto}» quedó distinta (${fila ? `${fila.cantidad} · ${fila.valor}` : 'sin línea'}; esperaba ${item.cantidad} · ${pesos(item.total)})`);
  }
}

/**
 * Arma la cuenta en MOSTRADOR y la cobra. `simulacro`: hace todo menos tocar el botón final de pago.
 */
async function registrarEnCaja(p, estado = {}, P = SIN_PASOS, { simulacro = false } = {}) {
  if (simulacro) P = { paso: t => console.log(`🛒 Simulacro: ${t}`), error: t => console.log(`🛒 Simulacro error: ${t}`) };
  const total = totalDe(p);
  P.paso('Entrando a la caja de VectorPOS');
  const { browser } = await monitor().crearSesionPOS();
  try {
    const app = await entrarCaja(browser, { candado: simulacro });
    app.on('dialog', d => (estado.clic ? d.accept() : d.dismiss()).catch(() => {}));
    const filas = await app.$$eval('#tablaPedido tbody tr', f => f.length);
    if (filas) throw new Error('la cuenta de MOSTRADOR no estaba vacía');
    for (const [n, item] of p.items.entries()) {
      P.paso(`Producto ${n + 1} de ${p.items.length}: ${item.producto} — ${cant(item.cantidad, item.medida)} · ${pesos(item.total)}`);
      await agregarProducto(app, item);
    }
    P.paso('Revisando el total de la cuenta');
    const totalCaja = await app.evaluate(() => Number((document.getElementById('totalesCuenta')?.innerText.match(/Total\s*\$?\s*([\d.]+)/i) || [])[1]?.replace(/\./g, '')) || 0);
    if (totalCaja !== total) throw new Error(`el total en la caja (${pesos(totalCaja)}) no coincide con el resumen (${pesos(total)})`);
    // Pagar → medio → botón final «Pagar en <medio> $total»
    P.paso(`Abriendo el cobro: ${pesos(total)} ${medioHablado(p.medio)}`);
    await clicDirecto(app, () => [...document.querySelectorAll('#opcionesPedido button')].find(x => /^\s*Pagar\s*$/i.test(x.innerText))?.click());
    await app.waitForFunction(() => [...document.querySelectorAll('#vistaPagar .bntMp')].some(b => b.offsetParent), { timeout: 15000 })
      .catch(() => { throw new Error('no abrió la pantalla de pago'); });
    await esperar(600);
    const elegido = await clicDirecto(app, (m) => {
      const n = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
      const b = [...document.querySelectorAll('#vistaPagar .bntMp')].find(x => x.offsetParent && n(x.innerText) === n(m));
      if (!b) return false; b.click(); return true;
    }, p.medio);
    if (!elegido) throw new Error(`no encontré el medio de pago «${p.medio}» en la caja`);
    await esperar(900);
    const boton = await app.evaluate(() => {
      const b = [...document.querySelectorAll('#vistaPagar button.btnSinPropina')].find(x => x.offsetParent);
      if (!b) return null;
      b.setAttribute('data-chu-pagar', '1');
      return { texto: b.innerText.replace(/\s+/g, ' ').trim(), activo: !b.disabled };
    });
    const esperado = `Pagar en ${p.medio} ${pesos(total)}`;
    if (!boton || !boton.activo || normal(boton.texto).replace(/\s/g, '') !== normal(esperado).replace(/\s/g, '')) {
      throw new Error(`el botón de pago no quedó como debía (${boton?.texto || 'no está'}; esperaba «${esperado}»)`);
    }
    if (simulacro) { P.paso(`Simulacro: todo listo para «${boton.texto}». No se tocó.`); return { simulacro: true, boton: boton.texto }; }

    P.paso(`Cobrando: ${boton.texto}`);
    const respuesta = app.waitForResponse(r => /comandas(%2F|\/)pagarComanda/.test(r.url()), { timeout: 60000 });
    estado.clic = true; // desde aquí la venta pudo haber quedado guardada
    await clicDirecto(app, () => document.querySelector('[data-chu-pagar="1"]')?.click());
    const res = await respuesta;
    const cuerpo = (await res.text().catch(() => '')).trim();
    if (/^\d+$/.test(cuerpo)) { await esperar(1500); return { idFactura: cuerpo }; }
    if (cuerpo.includes('<table>')) return { error: 'VectorPOS dice que el inventario no alcanza para algún producto. No se cobró.', sinCobro: true };
    return { error: cuerpo.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 200) || `respuesta ${res.status()}` };
  } finally {
    await browser.close().catch(() => {});
  }
}

async function decidirVenta(id, p, decision, { progreso = null, medio = null, cual = null } = {}) {
  if (decision === 'no') { pendientes.delete(id); return '👌 Cancelado. No registré la venta.'; }
  if (decision === 'medio') {
    const pedido = MEDIOS.find(m => normal(m) === normal(cual || '')) || (medio === 'Efectivo' ? 'Efectivo' : medio === 'Tarjeta' ? 'BANCOLOMBIA' : null);
    p.medio = pedido && pedido !== p.medio ? pedido : SIGUIENTE[p.medio];
    return confirmacion(id, p);
  }
  if (decision !== 'si') return '🤔 No entendí la opción.';
  pendientes.delete(id);
  const total = totalDe(p);
  console.log(`🛒 Registrando venta confirmada ${id} (${pesos(total)}, ${p.medio})…`);
  const estado = {};
  const P = progreso || SIN_PASOS;
  try {
    const r = await registrarEnCaja(p, estado, P);
    if (r.idFactura) {
      P.paso(`Quedó registrada: factura ${r.idFactura} — ${pesos(total)}`);
      await aprender(p.texto, p);
      const { pesosHablados } = require('./asistente');
      const texto = ['✅ *Venta registrada en VectorPOS*', '', `Factura ${r.idFactura} · MOSTRADOR · ${medioTexto(p.medio)}`,
        ...p.items.map(i => `• ${i.producto} — ${cant(i.cantidad, i.medida)} · ${pesos(i.total)}`),
        '', `*Total: ${pesos(total)}*`, '', '🧠 _Aprendido para la próxima._'].join('\n');
      const voz = `Listo. Se registró la venta de ${queSeVendio(p)}. Total: ${pesosHablados(total)}, ${medioHablado(p.medio)}. Factura ${r.idFactura}.`;
      return { tipo: 'mensajes', partes: [texto], texto, voz };
    }
    progreso?.error(r.error);
    if (r.sinCobro) return `❌ ${r.error}\n_Revisa el inventario de esos productos en VectorPOS._`;
    return `⚠️ Toqué «Pagar» pero VectorPOS respondió: ${r.error}\n_Revisa VectorPOS → Facturas (total ${pesos(total)}) antes de repetirla, para no duplicarla._`;
  } catch (e) {
    console.error('🛒 Error registrando venta:', e.message);
    progreso?.error(e.message);
    if (estado.clic) return `⚠️ Toqué «Pagar» pero luego falló: ${e.message}.\n_Revisa VectorPOS → Facturas (total ${pesos(total)}) antes de repetirla, para no duplicarla._`;
    return `❌ No registré la venta: ${e.message}.\n_No se cobró nada (el error fue antes de tocar «Pagar»)._`;
  }
}

/** Prueba sin cobrar: lee el catálogo, entiende dos frases y arma una cuenta con candado (no toca «Pagar en…»). */
async function simulacro() {
  const log = (...a) => console.log('🛒 Simulacro:', ...a);
  try {
    const cat = await catalogo(true);
    log(`catálogo ${cat.productos.length}; ejemplos: ${cat.productos.filter(p => /SINGLER COLOR 30ML|^9PM$|^RECARGA/i.test(p.nombre)).map(p => `${p.nombre}=$${p.precio} [${p.categoria}|${p.medida}|${medidaDe(p)}]`).join(' · ')}`);
    for (const frase of ['vendí un perfume singler color 30ml de 9PM con 30 gramos por bancolombia', 'vendí 2 envases singler color 30ml en efectivo']) {
      try { const r = await interpretar(frase); log(`«${frase}» →`, JSON.stringify(r)); log(resumen(r).replace(/\n/g, ' ⏎ ')); }
      catch (e) { log(`«${frase}» falló: ${e.message}`); }
    }
    const precio = n => cat.productos.find(p => normal(p.nombre) === normal(n))?.precio || 0;
    const items = [{ producto: 'ENVASE SINGLER COLOR 30ML', cantidad: 1, medida: 'Unidad' }, { producto: '9PM', cantidad: 30, medida: 'Gramos' }]
      .map(i => ({ ...i, precio: precio(i.producto), total: precio(i.producto) * i.cantidad }));
    const r = await registrarEnCaja({ items, medio: 'BANCOLOMBIA' }, {}, undefined, { simulacro: true });
    log('resultado', JSON.stringify(r));
  } catch (e) { log('ERROR', e.message); }
  log('terminado (no se cobró nada).');
}

module.exports = { simulacro, pareceVenta, prepararVenta, decidirVenta, catalogo, interpretar, candidatos, registrarEnCaja, resumen, MEDIOS };
