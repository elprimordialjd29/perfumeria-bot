// ════════════════════════════════════════════════════════════
// Pasar un conteo aprobado a VectorPOS como «Registro de saldo»
// (movinv/registro → «Crear registro» → producto → cantidad → «Agregar producto» → … → «Guardar registro»).
//
// aprobar():       una sola escritura aunque aprueben dos veces (marcarAprobando es atómico).
// registrarSaldo(): llena el formulario. Con { simulacro: true } pone el candado (solo lecturas)
//                   y NO toca «Guardar registro».
// ════════════════════════════════════════════════════════════
const C = require('./conteos');

let _monitor;
const monitor = () => (_monitor ||= require('./monitor-pos'));
const esperar = ms => new Promise(r => setTimeout(r, ms));
const normal = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const numeroCO = s => { s = String(s || '').trim(); if (!s) return NaN; return Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, '') : s); };
const diaBogota = d => new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
const unidad = m => (C.esGramos(m) ? 'g' : 'und');
const SIN_PASOS = { paso() {}, error() {} };
const REVISAR = 'revisa VectorPOS → Registro de saldo antes de repetir, para no duplicarlo';

/**
 * El dueño aprobó: pasa a VectorPOS las líneas seguras (ver C.lineasParaPasar).
 * Devuelve { ok, texto }. Si falla antes de «Guardar registro», el conteo vuelve a «por aprobar».
 */
async function aprobar({ db, id, registrar = registrarSaldo, P = SIN_PASOS, simulacro = false }) {
  if (!(await db.marcarAprobando(id))) return { ok: false, texto: '⌛ Ese conteo ya se está pasando a VectorPOS o ya se pasó.' };
  const estado = {};
  try {
    const d = await db.detalle(id);
    if (d.conteo.fin_leido === false) {
      await db.soltarAprobando(id);
      return { ok: false, texto: '⚠️ No lo pasé a VectorPOS: al terminar el conteo no pude leer VectorPOS, así que no sé qué se vendió mientras contaban. Pasar esas cantidades podría crear sobrantes falsos.' };
    }
    const pasar = C.lineasParaPasar(d.lineas).map(l => ({ producto: l.producto, medida: l.medida, cantidad: Number(l.contado) }));
    if (!pasar.length) {
      await db.soltarAprobando(id);
      return { ok: false, texto: 'No hay nada para pasar a VectorPOS: todo quedó «revisar» o sin contar.' };
    }
    const fecha = diaBogota(d.conteo.terminado || Date.now());
    const r = await registrar(pasar, estado, P, { simulacro, fecha });
    if (simulacro) {
      await db.soltarAprobando(id);
      return { ok: true, simulacro: true, texto: `🧪 Ensayo hecho: el registro quedó listo con ${r.lineas} producto${r.lineas === 1 ? '' : 's'}, pero NO se guardó en VectorPOS.` };
    }
    await db.marcarAprobado(id, r.registro || '');
    const otros = d.lineas.filter(l => l.contado != null).length - pasar.length;
    return { ok: true, texto: [`✅ *Conteo pasado a VectorPOS* (Registro de saldo del ${fecha})`,
      ...pasar.map(l => `• ${l.producto} — ${l.cantidad.toLocaleString('es-CO')} ${unidad(l.medida)}`),
      ...(otros > 0 ? [`_${otros} producto${otros === 1 ? '' : 's'} no se pasaron porque se movieron mientras contaban («revisar»)._`] : [])].join('\n') };
  } catch (e) {
    console.error('🧮 Aprobar conteo:', e.message);
    P.error(e.message);
    if (estado.clic) return { ok: false, texto: `⚠️ Toqué «Guardar registro» pero luego falló: ${e.message}.\n_${REVISAR}._` };
    await db.soltarAprobando(id).catch(() => {});
    return { ok: false, texto: `❌ No lo pasé a VectorPOS: ${e.message}.\n_No se guardó nada; puedes aprobarlo de nuevo._` };
  }
}

/** Escribe en el autocompletar de jQuery UI y elige el producto con ese nombre exacto. */
async function elegirProducto(page, nombre) {
  const campo = await page.$('#txtProductoAgregar');
  await campo.click({ clickCount: 3 });
  await page.keyboard.press('Backspace');
  await campo.type(nombre.slice(0, 22), { delay: 70 });
  await esperar(2000);
  const visibles = [];
  for (const o of await page.$$('ul.ui-autocomplete li')) {
    const info = await o.evaluate(e => ({ v: e.offsetParent !== null, t: e.innerText.trim() }));
    if (info.v) visibles.push({ o, t: info.t });
  }
  const n = normal(nombre);
  const conMedida = t => normal(t).startsWith(n) && /^[\s\-–|(:]*(gramos?|gr|g|unidad(es)?|und|mililitros?|ml)?[\s)]*$/.test(normal(t).slice(n.length));
  const elegido = visibles.find(x => normal(x.t) === n) || visibles.find(x => conMedida(x.t));
  if (!elegido) return { elegido: null, opciones: visibles.map(x => x.t).slice(0, 10) };
  await elegido.o.click();
  await esperar(700);
  return { elegido: elegido.t };
}

/** Toca el botón visible cuyo texto es exactamente `texto`. */
async function tocar(page, texto) {
  return page.evaluate((t) => {
    const vis = el => !!(el.offsetParent || el.getClientRects().length);
    const el = [...document.querySelectorAll('a, button, input[type=button], input[type=submit], [onclick], .btn')]
      .filter(e => vis(e) && (e.innerText || e.value || '').trim().toLowerCase() === t.toLowerCase()).pop();
    if (!el) return false;
    el.click();
    return true;
  }, texto);
}

/** Lee las filas de la tabla del registro (la que tiene los productos agregados). */
async function leerFilas(page) {
  return page.evaluate(() => {
    const vis = el => !!(el.offsetParent || el.getClientRects().length);
    const t = [...document.querySelectorAll('table')].filter(vis).find(x => /producto|nombre/i.test(x.rows[0]?.innerText || ''));
    if (!t) return { cabeza: null, filas: [] };
    return { id: t.id || null, cabeza: [...t.rows[0].cells].map(c => c.innerText.trim()),
      // Cada celda: su texto visible, los valores de sus campos y su title (la celda del producto puede mostrar el código)
      filas: [...t.rows].slice(1).map(r => [...r.cells].map(c => [c.innerText, c.title, ...[...c.querySelectorAll('input, select')].map(i => i.value), ...[...c.querySelectorAll('[title]')].map(e => e.title)]
        .map(x => String(x || '').trim()).filter(Boolean).join(' | '))).filter(r => r.join('').trim()) };
  });
}

/** ¿Esta fila es la del producto? Compara cada pedazo de cada celda, sin el código delante. */
function esFilaDe(fila, producto) {
  const n = normal(producto);
  return fila.some(c => c.split(' | ').some(x => { const y = normal(x); return y === n || y.replace(/^\d+\s*[-–]?\s*/, '') === n; }));
}
/** ¿Alguna celda tiene exactamente esa cantidad? */
const tieneCantidad = (fila, cantidad) => fila.some(c => c.split(' | ').some(x => Math.abs(numeroCO(x) - cantidad) < 0.001));

/** La fecha del conteo escrita como VectorPOS la muestra (mismo formato que la fecha de hoy en el campo). */
function comoLaMuestra(valorHoy, hoy, fecha) {
  const [y, m, d] = fecha.split('-'), [hy, hm, hd] = hoy.split('-');
  const formatos = [[`${hy}-${hm}-${hd}`, `${y}-${m}-${d}`], [`${hd}/${hm}/${hy}`, `${d}/${m}/${y}`], [`${hd}-${hm}-${hy}`, `${d}-${m}-${y}`], [`${hy}/${hm}/${hd}`, `${y}/${m}/${d}`]];
  const f = formatos.find(([h]) => String(valorHoy).trim() === h);
  return f ? f[1] : null;
}

/** Columna «Nueva cantidad» de la tabla (2 si no se encuentra). */
const columnaCantidad = cabeza => { const i = (cabeza || []).findIndex(c => /nueva cantidad/i.test(c)); return i >= 0 ? i : 2; };

/** ¿La fila recién agregada es del producto elegido y tiene su cantidad en «Nueva cantidad»? Devuelve el error o null. */
function revisarFila(fila, l, iCantidad = 2) {
  if (!fila || !esFilaDe([fila[0] || ''], l.producto)) return `la fila nueva no es de «${l.producto}» (dice: ${String(fila?.[0] || '').split(' | ')[0]})`;
  if (!(Math.abs(numeroCO(String(fila[iCantidad] || '').split(' | ')[0]) - l.cantidad) < 0.001)) return `la cantidad de «${l.producto}» no quedó en ${l.cantidad} (la fila dice: ${fila.join(' · ')})`;
  return null;
}

/** SALDO_PRUEBA="NOMBRE|cantidad" → { producto, cantidad } o null si falta algo o la cantidad no es clara. */
function leerPrueba(texto) {
  const s = String(texto || ''), i = s.lastIndexOf('|');
  if (i < 0) return null;
  const producto = s.slice(0, i).trim(), cantidad = C.leerCantidad(s.slice(i + 1));
  return producto && cantidad != null ? { producto, cantidad } : null;
}

/** Cómo puede aparecer la fecha en la lista de registros: la del conteo o un día menos (así lo guarda VectorPOS). */
function fechasEnLista(fecha) {
  const MESES = ['', 'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
  const [y, m, d] = fecha.split('-').map(Number);
  const antes = new Date(Date.UTC(y, m - 1, d - 1));
  return [[y, m, d], [antes.getUTCFullYear(), antes.getUTCMonth() + 1, antes.getUTCDate()]].flatMap(([a, b, c]) => {
    const mm = String(b).padStart(2, '0'), dd = String(c).padStart(2, '0');
    return [`${a}-${mm}-${dd}`, `${dd}/${mm}/${a}`, `${dd}-${mm}-${a}`, `${dd} ${MESES[b]}`];
  });
}

/**
 * Llena el Registro de saldo con `lineas` [{ producto, medida, cantidad }] y lo guarda.
 * `estado.clic = true` justo antes de «Guardar registro». `simulacro`: candado puesto y no guarda.
 */
async function registrarSaldo(lineas, estado = {}, P = SIN_PASOS, { simulacro = false, fecha = diaBogota(Date.now()), diagnostico = null } = {}) {
  const base = monitor().BASE || 'https://pos.vectorpos.com.co';
  const bloqueados = [];
  P.paso('Entrando a VectorPOS');
  const { browser, page } = await monitor().crearSesionPOS({ background: true });
  try {
    if (simulacro) await require('./explorar-pos').ponerCandado(page, bloqueados);
    P.paso('Abriendo un Registro de saldo nuevo');
    await page.goto(`${base}/index.php?r=movinv/editarRegistroInventario&modo=crear&idSyA=A21431100100001`, { waitUntil: 'networkidle2', timeout: 30000 });
    await page.waitForSelector('#txtProductoAgregar', { visible: true, timeout: 20000 });
    await esperar(800);

    // Fecha del conteo
    const valorHoy = await page.$eval('#txtFechaVisibleRegistroInventario', e => e.value).catch(() => null);
    const hoy = diaBogota(Date.now());
    if (fecha !== hoy) {
      const escrita = comoLaMuestra(valorHoy, hoy, fecha);
      if (!escrita) throw new Error(`no supe escribir la fecha ${fecha} (el campo muestra «${valorHoy}»)`);
      P.paso(`Poniendo la fecha del conteo: ${escrita}`);
      await page.$eval('#txtFechaVisibleRegistroInventario', (e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, escrita);
      await page.keyboard.press('Escape').catch(() => {});
    }

    // Productos
    for (const [n, l] of lineas.entries()) {
      P.paso(`Producto ${n + 1} de ${lineas.length}: ${l.producto} — ${l.cantidad.toLocaleString('es-CO')} ${unidad(l.medida)}`);
      const r = await elegirProducto(page, l.producto);
      if (!r.elegido) throw new Error(`no encontré «${l.producto}» en la lista de VectorPOS${r.opciones?.length ? ` (salió: ${r.opciones.slice(0, 3).join(', ')})` : ''}`);
      const cant = await page.$('#txtCantidadAgregar');
      await cant.click({ clickCount: 3 });
      await page.keyboard.press('Backspace');
      await cant.type(String(l.cantidad), { delay: 40 });
      if (!(await tocar(page, 'Agregar producto'))) throw new Error('no encontré el botón «Agregar producto»');
      await esperar(1200);
      // Cada «Agregar producto» suma una fila con la cantidad escrita (el producto ya se eligió exacto de la lista)
      const ahora = await leerFilas(page);
      if (ahora.filas.length !== n + 1) throw new Error(`al agregar «${l.producto}» la tabla quedó con ${ahora.filas.length} filas (esperaba ${n + 1})`);
      const malo = revisarFila(ahora.filas[n], l, columnaCantidad(ahora.cabeza));
      if (malo) throw new Error(malo);
      if (diagnostico && n === 0) diagnostico('tras agregar el primero', { valorHoy, filas: await leerFilas(page), fila1: await page.evaluate(() => document.querySelector('#table_editarRegistroInventario tbody tr')?.outerHTML.slice(0, 1400)), fechas: await page.evaluate(() => [...document.querySelectorAll('input')].filter(i => /fecha/i.test(i.id + i.name)).map(i => ({ id: i.id, name: i.name, type: i.type, value: i.value }))), autocompletar: await page.evaluate(() => { const u = document.querySelector('ul.ui-autocomplete'); return u ? { id: u.id, cls: u.className } : null; }) });
    }

    // Revisar que cada línea quedó con su cantidad
    P.paso('Revisando que todo quedó bien escrito');
    const tabla = await leerFilas(page);
    console.log('🧮 Registro de saldo lleno:', JSON.stringify(tabla).slice(0, 1500));
    if (tabla.filas.length !== lineas.length) throw new Error(`la tabla tiene ${tabla.filas.length} filas y se aprobaron ${lineas.length}`);
    for (const [i, l] of lineas.entries()) {
      const malo = revisarFila(tabla.filas[i], l, columnaCantidad(tabla.cabeza));
      if (malo) throw new Error(malo);
    }

    const boton = await page.evaluate(() => {
      const vis = el => !!(el.offsetParent || el.getClientRects().length);
      const el = [...document.querySelectorAll('a, button, input[type=button], input[type=submit], .btn')].find(e => vis(e) && /^guardar registro$/i.test((e.innerText || e.value || '').trim()));
      return el ? { tag: el.tagName, id: el.id || null, onclick: (el.getAttribute('onclick') || '').slice(0, 120) || null } : null;
    });
    if (!boton) throw new Error('no encontré el botón «Guardar registro»');
    if (simulacro) {
      // Ensayo de la ventana de VectorPOS: «Guardar registro» → aparece «Sí, guardar» → se toca «Cancelar».
      // El candado sigue puesto: aunque algo fallara, ningún POST sale.
      await tocar(page, 'Guardar registro');
      await esperar(1500);
      const ventana = await page.evaluate(() => {
        const vis = el => !!(el.offsetParent || el.getClientRects().length);
        const b = [...document.querySelectorAll('button, a, .btn')].filter(vis).map(e => (e.innerText || '').trim()).filter(Boolean);
        return { si: b.includes('Sí, guardar'), cancelar: b.includes('Cancelar'), botones: b.slice(-8) };
      });
      if (ventana.cancelar) await tocar(page, 'Cancelar');
      await esperar(800);
      P.paso(`Ensayo: «Guardar registro» abrió la ventana ${ventana.si ? 'con «Sí, guardar»' : 'SIN «Sí, guardar»'}; toqué «Cancelar». No se guardó.`);
      return { simulacro: true, lineas: tabla.filas.length, boton, ventana, filas: tabla.filas, bloqueados: [...new Set(bloqueados)] };
    }

    // Guardar: «Guardar registro» → ventana «Sí, guardar» → POST movinv/guardarRegistroInventario → «ok»
    const respuesta = page.waitForResponse(r => /guardarRegistroInventario/.test(r.url()), { timeout: 60000 }).then(r => r.text()).catch(e => `sin respuesta (${e.message})`);
    estado.clic = true; // desde aquí el registro pudo haber quedado guardado
    P.paso(`Guardando el registro (${lineas.length} producto${lineas.length === 1 ? '' : 's'})`);
    if (!(await tocar(page, 'Guardar registro'))) throw new Error('no pude tocar «Guardar registro»');
    await esperar(1500);
    if (!(await tocar(page, 'Sí, guardar'))) throw new Error('no apareció la ventana «Sí, guardar» de VectorPOS');
    const dijo = String(await respuesta).trim();
    if (dijo !== 'ok') throw new Error(`VectorPOS respondió «${dijo.slice(0, 160)}» en vez de «ok»`);
    P.paso('VectorPOS respondió «ok»: registro creado');

    // Comprobar en la lista de registros (VectorPOS lo guarda con un día menos)
    await esperar(2500);
    await page.goto(`${base}/index.php?r=movinv/registro`, { waitUntil: 'networkidle2', timeout: 30000 }).catch(() => {});
    await esperar(800);
    const fila = await page.evaluate((fechas, n) => {
      const filas = [...document.querySelectorAll('table tr')].map(r => [...r.cells].map(c => c.innerText.trim()));
      return filas.find(f => f.some(c => fechas.some(x => c.includes(x))) && f.some(c => c === String(n))) || null;
    }, fechasEnLista(fecha), lineas.length).catch(() => null);
    P.paso(fila ? `En la lista: ${fila.join(' · ')}` : 'No lo vi en la lista de registros, pero VectorPOS dijo «ok».');
    return { registro: fila ? fila.join(' · ').slice(0, 200) : `ok ${fecha}`, lineas: lineas.length, enLista: !!fila };
  } finally {
    await browser.close().catch(() => {});
  }
}

module.exports = { aprobar, registrarSaldo, comoLaMuestra, esFilaDe, tieneCantidad, fechasEnLista, revisarFila, leerPrueba };
