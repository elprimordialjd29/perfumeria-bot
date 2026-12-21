// Registrar compras de mercancía (factura de compra) en VectorPOS hablando o escribiendo:
// «se compraron 200 gramos de 9PM y 300 de Asad Elixir al Caleño por 90 mil, por transferencia».
//
// Igual que los gastos: Chu entiende, busca cada producto en el catálogo de VectorPOS, muestra el
// resumen (producto, cantidad, medida, valor) y SOLO guarda cuando el dueño toca «Registrar».
// Después revisa la lista de facturas para comprobar que quedó, y aprende proveedor y productos.
const crypto = require('crypto');
const db = require('./database');
const ia = require('./ia');
const reg = require('./registros');

let _monitor = null;
const monitor = () => (_monitor ||= require('./monitor-pos'));
const { pesos, normal, esperar, hoyBogota, extraerJSON, pendientes } = reg._util;

const CLAVE_CATALOGO = 'catalogo_compras';
const CLAVE_APRENDIDO = 'aprendido_compras';
const CATALOGO_MS = 24 * 60 * 60 * 1000;
const MAX_TOTAL = 80_000_000;
const PROVEEDOR_GENERICO = 'VARIOS';

// ─────────────────────────────────────────────
// Detección
// ─────────────────────────────────────────────
const MERCANCIA = String.raw`(?:esencias?|envases?|frascos?|alcohol|fijador|gramos?|grs?|galon(?:es)?|galón|litros?|originales?|splash|cremas?|atomizador(?:es)?|tapas?|mercanc[ií]a|insumos?)`;
const RE_COMPRA = new RegExp([
  String.raw`\b(?:registr|anot|ingres|apunt|carg|met)[a-záéíóú]*\s+(?:(?:el|la|un|una|esta|esa)\s+)?(?:compras?|facturas?\s+de\s+compra)(?=[\s,.:;!]|$)`,
  // (?=…) en vez de \b: \b no funciona después de letras con tilde («compró», «llegó»)
  String.raw`(?:^|[^a-záéíóúñ])compr(?:ó|é|amos|aron|a|e)(?=[\s,.:;!]|$).{0,80}\b` + MERCANCIA + String.raw`(?=[\s,.:;!]|$)`,
  String.raw`(?:^|[^a-záéíóúñ])(?:lleg[oó]|llegaron|trajeron|trajo)(?=[\s,.:;!]|$).{0,40}\b(?:pedido|mercanc[ií]a|esencias?|envases?|alcohol)(?=[\s,.:;!]|$)`,
].join('|'), 'i');
const RE_CONSULTA = /\?\s*$|^\s*(?:cu[aá]nto|cu[aá]les|qu[eé]|ver|muestra|dame|lista)\b|^\s*compras?\s+(?:del?|de\s+este)\s+(?:mes|semana|hoy|ayer)\s*$/i;

function pareceCompra(texto) {
  const t = String(texto || '').trim();
  return t.length >= 8 && !RE_CONSULTA.test(t) && RE_COMPRA.test(t);
}

// ─────────────────────────────────────────────
// Catálogo (insumos/admin) e historial de compras
// ─────────────────────────────────────────────
let _catalogo = null;
const numeroCO = s => { s = String(s || '').trim(); if (!s) return 0; return Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/\./g, '')) || 0; };

async function catalogo(forzar = false) {
  if (!forzar && _catalogo && Date.now() - _catalogo.ts < CATALOGO_MS) return _catalogo;
  if (!forzar) {
    try {
      const v = JSON.parse(await db.leerConfig(CLAVE_CATALOGO) || 'null');
      if (v?.productos?.length && Date.now() - v.ts < CATALOGO_MS) return (_catalogo = v);
    } catch { /* se lee de VectorPOS */ }
  }
  const base = monitor().BASE || 'https://pos.vectorpos.com.co';
  const { browser, page } = await monitor().crearSesionPOS();
  try {
    await page.goto(`${base}/index.php?r=insumos/admin`, { waitUntil: 'networkidle2', timeout: 40000 });
    await esperar(1000);
    const filas = await page.evaluate(() => {
      const t = [...document.querySelectorAll('table')].find(x => /Nombre/.test(x.rows[0]?.innerText || '') && /Medida/.test(x.rows[0]?.innerText || ''));
      if (!t) return [];
      const cab = [...t.rows[0].cells].map(c => c.innerText.trim());
      const iN = cab.indexOf('Nombre'), iC = cab.indexOf('Costo'), iM = cab.indexOf('Medida');
      return [...t.rows].slice(1).map(r => [r.cells[iN]?.innerText.trim(), r.cells[iC]?.innerText.trim(), r.cells[iM]?.innerText.trim()]);
    });
    const productos = filas.filter(f => f[0] && !/^ADICIONAL\b/i.test(f[0])).map(([nombre, costo, medida]) => ({ nombre, costo: numeroCO(costo), medida: medida || '' }));
    await page.goto(`${base}/index.php?r=compras/facturas`, { waitUntil: 'networkidle2', timeout: 30000 });
    await esperar(600);
    const proveedores = await page.evaluate(() => {
      const t = [...document.querySelectorAll('table')].find(x => /Proveedor/.test(x.rows[0]?.innerText || ''));
      return t ? [...new Set([...t.rows].slice(1).map(r => r.cells[1]?.innerText.trim()).filter(Boolean))] : [];
    });
    if (!productos.length) throw new Error('No pude leer el catálogo de productos de VectorPOS');
    _catalogo = { ts: Date.now(), productos, proveedores };
    await db.guardarConfig(CLAVE_CATALOGO, JSON.stringify(_catalogo)).catch(() => {});
    console.log(`📦 Catálogo de compras: ${productos.length} productos, ${proveedores.length} proveedores recientes`);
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
  lista.push({ frase: String(texto).slice(0, 200), proveedor: p.proveedor, medio: p.medio, items: p.items.map(i => `${i.cantidad} ${i.medida} ${i.producto}`).join(', '), ts: Date.now() });
  await db.guardarConfig(CLAVE_APRENDIDO, JSON.stringify(lista.slice(-60))).catch(() => {});
}

/** Los productos del catálogo que más se parecen a lo que se dijo (para no mandar 400 a la IA). */
function candidatos(texto, productos, max = 90, { estricto = false } = {}) {
  const palabras = normal(texto).split(/[^a-z0-9]+/).filter(w => w.length >= 3 && !/^(que|los|las|del|por|con|para|una|uno|unos|gramos?|grs|mil|pesos|compr\w*|registr\w*|factura|proveedor|transferencia|efectivo|tarjeta|credito)$/.test(w));
  const puntaje = p => {
    const n = normal(p.nombre);
    let s = 0;
    for (const w of palabras) if (n.includes(w)) s += w.length >= 5 ? 3 : 2;
    if (/alcohol|fijador|envase|frasco|tapa|atomiz/.test(n) && palabras.some(w => n.includes(w.slice(0, 5)))) s += 2;
    return s;
  };
  const con = productos.map(p => ({ p, s: puntaje(p) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s).slice(0, max).map(x => x.p);
  return estricto || con.length >= 3 ? con : productos.slice(0, max);
}

// ─────────────────────────────────────────────
// Entender el mensaje
// ─────────────────────────────────────────────
const ESQUEMA = {
  type: 'object',
  properties: {
    proveedor: { type: 'string' },
    factura: { type: 'string' },
    fecha: { type: 'string' },
    medio: { type: 'string', enum: ['Efectivo', 'Tarjeta', 'Credito'] },
    total_factura: { type: 'integer' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: { producto: { type: 'string' }, cantidad: { type: 'number' }, total: { type: 'integer' } },
        required: ['producto', 'cantidad', 'total'], additionalProperties: false,
      },
    },
    falta: { type: 'string' },
  },
  required: ['proveedor', 'factura', 'fecha', 'medio', 'total_factura', 'items', 'falta'],
  additionalProperties: false,
};

async function interpretar(texto) {
  const cat = await catalogo();
  const hoy = hoyBogota();
  const lista = candidatos(texto, cat.productos).map(p => `${p.nombre} | ${p.medida} | costo ${p.costo}`).join('\n');
  const ejemplos = (await aprendido()).slice(-15).map(e => `«${e.frase}» → proveedor ${e.proveedor}, ${e.medio}: ${e.items}`).join('\n');
  const system = `Eres el asistente de compras de SALMA PERFUM (perfumería en Colombia). Conviertes lo que dice el dueño en una factura de compra de VectorPOS.
Hoy es ${hoy}. Valores en pesos: «90 mil» = 90000, «1 millón» = 1000000, «2.2 millones» = 2200000.

PRODUCTOS DEL CATÁLOGO (nombre exacto | medida | costo por medida):
${lista}

PROVEEDORES RECIENTES: ${cat.proveedores.join(', ') || '(ninguno)'}

LO QUE YA APRENDISTE:
${ejemplos || '(nada aún)'}

Reglas:
- producto: copia el NOMBRE EXACTO del catálogo. Si no está, escribe lo que dijo el dueño tal cual.
- cantidad en la MEDIDA del producto: Gramos → gramos (1 kilo = 1000); Mililitros → ml (1 galón = 3785, 1 litro = 1000); Unidad → unidades.
- total: lo que costó ESA línea en pesos. Si dice el precio POR UNIDAD («3 cajas a 120 mil cada una», «por 120 la unidad», «a 120 c/u»), total = cantidad × precio de una. Si el precio que dice es muy pequeño para ser pesos (ej. «120») y el costo del catálogo es de miles, entiende miles («120» = 120000 si el costo es ~120000; = 1200 si el costo es ~1200): usa el costo del catálogo para decidir.
- Si solo dijo el total de toda la factura, pon 0 en cada línea y el total en total_factura.
- «chas», «cajitas», «paquetes» son unidades: cuenta cuántas dijo.
- total_factura: el total que dijo para toda la compra, o 0 si no lo dijo.
- proveedor: como lo dijo (usa el nombre de la lista de proveedores si se parece). Si no lo dice, «${PROVEEDOR_GENERICO}».
- factura: el número de factura si lo dice; si no, "".
- medio: «Efectivo» si pagó de la caja o no lo dice; «Tarjeta» si fue transferencia, Nequi, Bancolombia o tarjeta; «Credito» si quedó debiendo / a crédito / fiado.
- fecha AAAA-MM-DD (hoy si no dice).
- falta: vacío si está completo; si falta la cantidad o el valor, la pregunta corta.
Responde SOLO con JSON: {"proveedor":"","factura":"","fecha":"AAAA-MM-DD","medio":"Efectivo","total_factura":0,"items":[{"producto":"","cantidad":0,"total":0}],"falta":""}`;
  const r = extraerJSON(await ia.preguntar({ system, messages: [{ role: 'user', content: texto }], esfuerzo: 'medium', maxTokens: 4000, formato: ESQUEMA }));

  const porNombre = new Map(cat.productos.map(p => [normal(p.nombre), p]));
  const buscar = n => porNombre.get(normal(n)) || cat.productos.find(p => normal(p.nombre).startsWith(normal(n))) || null;
  const items = (r.items || []).map(i => {
    const p = buscar(i.producto);
    return { producto: p ? p.nombre : String(i.producto || '').trim(), enCatalogo: !!p, medida: p?.medida || '', costo: p?.costo || 0, cantidad: Number(i.cantidad) || 0, total: Math.round(Number(i.total) || 0) };
  }).filter(i => i.producto);
  // Si solo dijo el total de la factura, se reparte según el costo de cada producto
  const totalFactura = Math.round(Number(r.total_factura) || 0);
  if (totalFactura && items.length && items.every(i => !i.total)) {
    const pesosBase = items.map(i => (i.costo || 1) * (i.cantidad || 1));
    const suma = pesosBase.reduce((a, b) => a + b, 0) || 1;
    let resto = totalFactura;
    items.forEach((i, n) => { i.total = n === items.length - 1 ? resto : Math.round(totalFactura * pesosBase[n] / suma); resto -= i.total; i.repartido = true; });
  }
  let fecha = /^\d{4}-\d{2}-\d{2}$/.test(r.fecha || '') ? r.fecha : hoy;
  if (fecha > hoy) fecha = hoy;
  return {
    proveedor: String(r.proveedor || PROVEEDOR_GENERICO).trim().slice(0, 60) || PROVEEDOR_GENERICO,
    factura: String(r.factura || '').trim().slice(0, 30),
    fecha, medio: ['Efectivo', 'Tarjeta', 'Credito'].includes(r.medio) ? r.medio : 'Efectivo',
    items, falta: String(r.falta || '').trim(),
    proveedorConocido: cat.proveedores.some(x => normal(x) === normal(r.proveedor || PROVEEDOR_GENERICO)) || normal(r.proveedor || PROVEEDOR_GENERICO) === normal(PROVEEDOR_GENERICO),
    parecidos: Object.fromEntries((r.items || []).map(i => [String(i.producto || '').trim(), candidatos(String(i.producto || ''), cat.productos, 3, { estricto: true }).filter(c => c.nombre !== i.producto).map(c => c.nombre)])),
  };
}

// ─────────────────────────────────────────────
// Resumen y botones
// ─────────────────────────────────────────────
const MEDIOS = { Efectivo: 'Efectivo (salió de la caja)', Tarjeta: 'Tarjeta / transferencia', Credito: 'A crédito (quedó debiendo)' };
const SIGUIENTE = { Efectivo: 'Tarjeta', Tarjeta: 'Credito', Credito: 'Efectivo' };
const ETIQUETA_SIG = { Efectivo: 'Fue en efectivo', Tarjeta: 'Fue por transferencia', Credito: 'Fue a crédito' };
const cant = (n, m) => `${Number(n).toLocaleString('es-CO', { maximumFractionDigits: 2 })} ${/gram/i.test(m) ? 'g' : /mili/i.test(m) ? 'ml' : /unid/i.test(m) ? (n === 1 ? 'unidad' : 'unidades') : m}`;

function resumen(p) {
  const total = p.items.reduce((a, i) => a + i.total, 0);
  const l = ['📦 *Voy a registrar esta compra en VectorPOS:*', '', `Proveedor: ${p.proveedor}${p.proveedorConocido === false ? ' _(si no está creado en VectorPOS, queda como VARIOS)_' : ''}`, `Factura: ${p.factura}`, `Fecha: ${p.fecha}`, `Pago: ${MEDIOS[p.medio]}`, ''];
  for (const i of p.items) {
    l.push(`• *${i.producto}* — ${cant(i.cantidad, i.medida)} · ${pesos(i.total)}${i.repartido ? ' _(repartido)_' : ''}`);
    if (i.costo && i.cantidad) {
      const esperado = i.costo * i.cantidad;
      if (i.total > esperado * 2.5 || i.total < esperado / 2.5) l.push(`   ⚠️ _Ojo: a costo normal serían ${pesos(esperado)}. Revisa cantidad o valor._`);
    }
  }
  l.push('', `*Total: ${pesos(total)}*`, '', '_Suma al inventario. Nada se guarda hasta que toques «Registrar»._');
  return l.join('\n');
}

function acciones(id, p) {
  const sig = SIGUIENTE[p.medio];
  return [
    { id, decision: 'si', etiqueta: '✅ Registrar compra', estilo: 'primario' },
    { id, decision: 'medio', etiqueta: `🔁 ${ETIQUETA_SIG[sig]}`, estilo: 'secundario' },
    { id, decision: 'no', etiqueta: 'Cancelar', estilo: 'peligro' },
  ];
}

async function prepararCompra(texto, { esAdmin = true } = {}) {
  if (!esAdmin) return '⛔ Solo el administrador puede registrar compras.';
  let r;
  try { r = await interpretar(texto); }
  catch (e) {
    console.error('📦 No entendí la compra:', e.message);
    if (/LIMITE_GRATIS/.test(e.message)) return '⏳ La IA gratis llegó a su límite por ahora. Intenta en unos minutos.';
    if (/VECTORPOS|login|Timeout|timed out|net::|catálogo/i.test(e.message)) return '❌ No pude leer el catálogo de VectorPOS. Intenta en un minuto.';
    return '🤔 No entendí bien la compra. Dímelo así: _registra compra al Caleño: 200 gramos de 9PM 40 mil y 100 envases singler 150 mil, por transferencia_';
  }
  if (!r.items.length) return r.falta ? `🤔 ${r.falta}` : '🤔 No encontré qué productos se compraron. Ej: _se compraron 200 gramos de 9PM por 40 mil al Caleño_';
  const fuera = r.items.filter(i => !i.enCatalogo);
  const sugerencias = fuera.map(i => r.parecidos?.[i.producto] || []).flat().filter((x, k, a) => a.indexOf(x) === k).slice(0, 4);
  if (fuera.length) return `🔎 No encontré en el catálogo de VectorPOS: ${fuera.map(i => `«${i.producto}»`).join(', ')}.${sugerencias.length ? `\n¿Será ${sugerencias.map(x => `«${x}»`).join(' o ')}?` : ''}\n_Dímelo con el nombre como está en VectorPOS (ej: «9PM», «ENVASE SINGLER COLOR 30ML»). Si es un producto nuevo, créalo primero en VectorPOS → Insumos._`;
  const sinDato = r.items.filter(i => !i.cantidad || !i.total);
  if (sinDato.length) return `💬 ${r.falta || `Me falta ${!sinDato[0].cantidad ? 'la cantidad' : 'el valor'} de «${sinDato[0].producto}».`}\n_Repítemelo completo, ej: «200 gramos de ${sinDato[0].producto} por 40 mil»._`;
  const total = r.items.reduce((a, i) => a + i.total, 0);
  if (total > MAX_TOTAL || r.items.some(i => i.total < 100)) return `⚠️ El valor no se ve bien (${pesos(total)}). ¿Me lo repites?`;

  const id = crypto.randomBytes(5).toString('hex');
  if (!r.factura) r.factura = `CHU-${r.fecha.replace(/-/g, '').slice(2)}-${id.slice(0, 4).toUpperCase()}`;
  const p = { tipo: 'compra', ...r, creado: Date.now(), texto };
  pendientes.set(id, p);
  console.log(`📦 Compra preparada ${id}: ${p.proveedor} · ${p.items.length} productos · ${pesos(total)}`);
  return confirmacion(id, p);
}

const medioHablado = m => ({ Efectivo: 'en efectivo', Tarjeta: 'por transferencia', Credito: 'a crédito' }[m] || '');
/** «3 envase singler color a 120 mil cada uno y 200 gramos de 9pm» (hasta 3 productos; si son más, «5 productos») */
function queSeCompro(p) {
  const { itemHablado } = require('./asistente');
  if (p.items.length > 3) return `${p.items.length} productos`;
  const partes = p.items.map(itemHablado);
  return partes.length > 1 ? `${partes.slice(0, -1).join(', ')} y ${partes.at(-1)}` : partes[0];
}

/** Resumen con botones, y lo que Chu dice en voz alta. */
function confirmacion(id, p) {
  const { pesosHablados } = require('./asistente');
  const total = p.items.reduce((a, i) => a + i.total, 0);
  const voz = `Voy a registrar la compra de ${queSeCompro(p)}. Total: ${pesosHablados(total)}, a ${p.proveedor.toLowerCase()}, ${medioHablado(p.medio)}. ¿La registro?`;
  return { tipo: 'confirmar', texto: resumen(p), acciones: acciones(id, p), voz };
}

// ─────────────────────────────────────────────
// Guardar en VectorPOS (solo después de confirmar)
// ─────────────────────────────────────────────
/** Escribe en un campo con autocompletar de jQuery UI y elige la opción que coincide. */
async function elegirDeLista(page, campo, texto, { exacto = false } = {}) {
  await campo.click({ clickCount: 3 });
  await page.keyboard.press('Backspace');
  await campo.type(texto.slice(0, 22), { delay: 70 });
  await esperar(2000);
  const opciones = await page.$$('ul.ui-autocomplete li');
  const visibles = [];
  for (const o of opciones) {
    const info = await o.evaluate(e => ({ v: e.offsetParent !== null, t: e.innerText.trim() }));
    if (info.v) visibles.push({ o, t: info.t });
  }
  const n = normal(texto);
  // Exacto: el mismo nombre, o el nombre seguido solo de la medida («9PM - Gramos»), nunca «9PM REBEL»
  const conMedida = t => normal(t).startsWith(n) && /^[\s\-–|(:]*(gramos?|gr|g|unidad(es)?|und|mililitros?|ml)?[\s)]*$/.test(normal(t).slice(n.length));
  const elegido = visibles.find(x => normal(x.t) === n) || visibles.find(x => conMedida(x.t))
    || (!exacto && (visibles.find(x => normal(x.t).startsWith(n)) || visibles.find(x => normal(x.t).includes(n))));
  if (!elegido) return null;
  await elegido.o.click();
  await esperar(700);
  return elegido.t;
}

const SIN_PASOS = { paso() {}, error() {} };

async function registrarEnPOS(p, estado = {}, P = SIN_PASOS) {
  const base = monitor().BASE || 'https://pos.vectorpos.com.co';
  P.paso('Entrando a VectorPOS');
  const { browser, page } = await monitor().crearSesionPOS();
  try {
    P.paso('Abriendo una factura de compra nueva');
    await page.goto(`${base}/index.php?r=compras/nuevaFactura&idSyA=A21431100100001`, { waitUntil: 'networkidle2', timeout: 30000 });
    await page.waitForSelector('#txtProveedor', { visible: true, timeout: 20000 });
    await esperar(800);
    // 1. Proveedor (obligatorio antes de agregar productos)
    P.paso(`Buscando al proveedor «${p.proveedor}»`);
    let proveedor = await elegirDeLista(page, await page.$('#txtProveedor'), p.proveedor);
    if (!proveedor && normal(p.proveedor) !== normal(PROVEEDOR_GENERICO)) proveedor = await elegirDeLista(page, await page.$('#txtProveedor'), PROVEEDOR_GENERICO);
    if (!proveedor) throw new Error(`no encontré al proveedor «${p.proveedor}» en VectorPOS`);
    // 2. Cabecera
    P.paso(`Proveedor: ${proveedor} · factura ${p.factura} · ${p.fecha} · ${MEDIOS[p.medio] || p.medio}`);
    await page.click('#idFactura', { clickCount: 3 }); await page.keyboard.press('Backspace');
    await page.type('#idFactura', p.factura, { delay: 30 });
    await page.$eval('#fecha', (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, p.fecha);
    const medio = await page.evaluate((m) => {
      const s = document.querySelector('#medioPago');
      if (!s) return null;
      const norm = x => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
      const op = [...s.options].find(o => norm(o.text) === norm(m) || norm(o.value) === norm(m)) || [...s.options].find(o => norm(o.text).startsWith(norm(m).slice(0, 5)));
      if (!op) return null;
      const $ = window.jQuery;
      if ($ && $.fn.comboimg) { try { $('#medioPago').comboimg('val', op.value); } catch { /* sigue */ } }
      s.value = op.value; s.dispatchEvent(new Event('change', { bubbles: true }));
      return op.text.trim();
    }, p.medio);
    if (!medio) throw new Error(`no encontré el medio de pago «${p.medio}» en VectorPOS`);
    // 3. Productos
    for (const [n, item] of p.items.entries()) {
      P.paso(`Producto ${n + 1} de ${p.items.length}: ${item.producto} — ${cant(item.cantidad, item.medida)} · ${pesos(item.total)}`);
      await page.click('#btnNuevaFila');
      await esperar(900);
      const filas = await page.$$('#tEditarFactura tbody tr');
      const fila = filas[filas.length - 1];
      if (!fila) throw new Error('VectorPOS no agregó la fila del producto');
      const nombre = await elegirDeLista(page, await fila.$('.txtNombre'), item.producto, { exacto: true });
      if (!nombre) throw new Error(`no encontré «${item.producto}» en la lista de productos de VectorPOS`);
      const cantidad = await fila.$('.txtCantidad'), valor = await fila.$('.txtValor');
      await cantidad.click({ clickCount: 3 }); await cantidad.type(String(item.cantidad), { delay: 30 });
      await valor.click({ clickCount: 3 }); await valor.type(String(item.total), { delay: 30 });
      await esperar(300);
    }
    P.paso('Revisando que todo quedó bien escrito');
    const leido = await page.evaluate(() => ({
      proveedor: document.querySelector('#txtProveedor')?.value, factura: document.querySelector('#idFactura')?.value,
      fecha: document.querySelector('#fecha')?.value, medio: (s => s?.options[s.selectedIndex]?.text.trim())(document.querySelector('#medioPago')),
      filas: [...document.querySelectorAll('#tEditarFactura tbody tr')].map(r => [r.querySelector('.txtNombre')?.value, r.querySelector('.txtCantidad')?.value, r.querySelector('.lblMedida')?.innerText, r.querySelector('.txtValor')?.value]),
      total: document.querySelector('#tEditarFacturaTotales')?.innerText.replace(/\s+/g, ' '),
    }));
    console.log('📦 Factura llena:', JSON.stringify(leido));
    if (leido.filas.length !== p.items.length) throw new Error('las filas de productos no quedaron completas');
    if (normal(leido.medio) !== normal(medio)) throw new Error('el medio de pago no quedó elegido');
    for (const [n, f] of leido.filas.entries()) {
      if (Number(f[3]) !== p.items[n].total || Number(f[1]) !== p.items[n].cantidad) throw new Error(`la fila de «${p.items[n].producto}» no quedó bien escrita`);
    }
    // 4. Guardar
    const avisos = [];
    const alDialogo = async d => { avisos.push(d.message()); await d.accept().catch(() => {}); };
    page.on('dialog', alDialogo);
    estado.clic = true; // desde aquí la compra pudo haber quedado guardada
    P.paso(`Guardando la factura (total ${pesos(p.items.reduce((a, i) => a + i.total, 0))})`);
    await page.click('#btnGrabarFactura');
    await esperar(1500);
    // Si VectorPOS pide confirmar (ventana propia), se acepta: el dueño ya confirmó en Chu
    const confirmo = await page.evaluate(() => {
      const b = [...document.querySelectorAll('.swal2-confirm, .swal-button--confirm, .modal.show .btn-primary, .modal.show .btn-success')]
        .find(x => x.offsetParent !== null && x.id !== 'btnGrabarFactura' && /s[ií]|confirm|aceptar|registrar|guardar/i.test(x.innerText));
      if (b) { b.click(); return b.innerText.trim(); }
      return null;
    });
    if (confirmo) avisos.push(`confirmé «${confirmo}»`);
    await esperar(5000);
    page.off('dialog', alDialogo);
    const error = await page.evaluate(() => {
      const e = [...document.querySelectorAll('.swal2-html-container, .swal2-title, .toast-error, .alert-danger, .swal-text')].find(x => x.offsetParent !== null && /error|no fue|debes|falta|inv[aá]lid/i.test(x.innerText));
      return e ? e.innerText.trim().slice(0, 200) : null;
    });
    // 5. Comprobar en la lista de facturas
    P.paso('Comprobando en la lista de facturas');
    await page.goto(`${base}/index.php?r=compras/facturas`, { waitUntil: 'networkidle2', timeout: 30000 });
    await esperar(600);
    const fila = await page.evaluate((fact) => {
      const t = [...document.querySelectorAll('table')].find(x => /Proveedor/.test(x.rows[0]?.innerText || ''));
      const r = t && [...t.rows].slice(1).find(r => r.cells[0]?.innerText.trim() === fact);
      return r ? [...r.cells].map(c => c.innerText.trim()) : null;
    }, p.factura);
    return { fila, proveedor, avisos, error };
  } finally {
    await browser.close().catch(() => {});
  }
}

async function decidirCompra(id, p, decision, { progreso = null, medio = null } = {}) {
  if (decision === 'no') { pendientes.delete(id); return '👌 Cancelado. No registré la compra.'; }
  if (decision === 'medio') {
    p.medio = MEDIOS[medio] ? medio : SIGUIENTE[p.medio];
    return confirmacion(id, p);
  }
  if (decision !== 'si') return '🤔 No entendí la opción.';
  pendientes.delete(id);
  console.log(`📦 Registrando compra confirmada ${id}…`);
  const total = p.items.reduce((a, i) => a + i.total, 0);
  const estado = {};
  try {
    const P = progreso || SIN_PASOS;
    const r = await registrarEnPOS(p, estado, P);
    if (r.fila) {
      P.paso(`Quedó registrada: factura ${r.fila[0]} — ${pesos(numeroCO(r.fila[2]))}`);
      await aprender(p.texto, p);
      const { pesosHablados } = require('./asistente');
      const texto = [`✅ *Compra registrada en VectorPOS*`, '', `Factura ${r.fila[0]} · ${r.fila[1]} · ${pesos(numeroCO(r.fila[2]))} · ${r.fila[4]} · ${r.fila[5]} ${r.fila[6] || ''}`,
        ...p.items.map(i => `• ${i.producto} — ${cant(i.cantidad, i.medida)} · ${pesos(i.total)}`),
        `${p.items.length} producto${p.items.length > 1 ? 's' : ''} sumado${p.items.length > 1 ? 's' : ''} al inventario.`,
        ...(normal(r.proveedor) !== normal(p.proveedor) ? [`_Proveedor en VectorPOS: ${r.proveedor} (no encontré «${p.proveedor}»)._`] : []),
        '', '🧠 _Aprendido para la próxima._'].join('\n');
      const voz = `Listo. Se ingresó la compra de ${queSeCompro(p)}. Total: ${pesosHablados(numeroCO(r.fila[2]) || total)}. Ya quedó sumado al inventario.`;
      return { tipo: 'mensajes', partes: [texto], texto, voz };
    }
    return `❌ No encontré la factura ${p.factura} en VectorPOS después de guardarla${r.error || r.avisos.length ? `: ${r.error || r.avisos.join(' · ')}` : '.'}\n_Revisa VectorPOS → Compras antes de repetirla, para no duplicarla (total ${pesos(total)})._`;
  } catch (e) {
    console.error('📦 Error registrando compra:', e.message);
    progreso?.error(e.message);
    if (estado.clic) return `⚠️ Toqué «Registrar compra» pero luego falló: ${e.message}.\n_Revisa VectorPOS → Compras (factura ${p.factura}, total ${pesos(total)}) antes de repetirla, para no duplicarla._`;
    return `❌ No registré la compra: ${e.message}.\n_No se guardó nada (el error fue antes de tocar «Registrar compra»)._`;
  }
}

module.exports = { pareceCompra, prepararCompra, decidirCompra, catalogo, interpretar, candidatos };
