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
      if (!tieneCantidad(ahora.filas[n], l.cantidad)) throw new Error(`la cantidad de «${l.producto}» no quedó en ${l.cantidad} (la fila dice: ${ahora.filas[n].join(' · ')})`);
      if (diagnostico && n === 0) diagnostico('tras agregar el primero', { valorHoy, filas: await leerFilas(page), fila1: await page.evaluate(() => document.querySelector('#table_editarRegistroInventario tbody tr')?.outerHTML.slice(0, 1400)), fechas: await page.evaluate(() => [...document.querySelectorAll('input')].filter(i => /fecha/i.test(i.id + i.name)).map(i => ({ id: i.id, name: i.name, type: i.type, value: i.value }))), autocompletar: await page.evaluate(() => { const u = document.querySelector('ul.ui-autocomplete'); return u ? { id: u.id, cls: u.className } : null; }) });
    }

    // Revisar que cada línea quedó con su cantidad
    P.paso('Revisando que todo quedó bien escrito');
    const tabla = await leerFilas(page);
    console.log('🧮 Registro de saldo lleno:', JSON.stringify(tabla).slice(0, 1500));
    if (tabla.filas.length !== lineas.length) throw new Error(`la tabla tiene ${tabla.filas.length} filas y se aprobaron ${lineas.length}`);
    for (const [i, l] of lineas.entries()) {
      if (!tieneCantidad(tabla.filas[i], l.cantidad)) throw new Error(`la cantidad de «${l.producto}» no quedó en ${l.cantidad} (la fila dice: ${tabla.filas[i].join(' · ')})`);
      if (!esFilaDe(tabla.filas[i], l.producto)) console.log(`🧮 Aviso: la fila ${i + 1} no muestra el nombre «${l.producto}» (muestra ${tabla.filas[i][0]}); se eligió exacto de la lista.`);
    }

    const boton = await page.evaluate(() => {
      const vis = el => !!(el.offsetParent || el.getClientRects().length);
      const el = [...document.querySelectorAll('a, button, input[type=button], input[type=submit], .btn')].find(e => vis(e) && /^guardar registro$/i.test((e.innerText || e.value || '').trim()));
      return el ? { tag: el.tagName, id: el.id || null, onclick: (el.getAttribute('onclick') || '').slice(0, 120) || null } : null;
    });
    if (!boton) throw new Error('no encontré el botón «Guardar registro»');
    if (simulacro) {
      P.paso('Ensayo: todo listo para «Guardar registro». No se tocó.');
      return { simulacro: true, lineas: tabla.filas.length, boton, filas: tabla.filas, bloqueados: [...new Set(bloqueados)] };
    }

    // Guardar
    const avisos = [];
    const alDialogo = async d => { avisos.push(d.message()); await d.accept().catch(() => {}); };
    page.on('dialog', alDialogo);
    estado.clic = true; // desde aquí el registro pudo haber quedado guardado
    P.paso(`Guardando el registro (${lineas.length} producto${lineas.length === 1 ? '' : 's'})`);
    if (!(await tocar(page, 'Guardar registro'))) throw new Error('no pude tocar «Guardar registro»');
    await esperar(1500);
    const confirmo = await page.evaluate(() => {
      const b = [...document.querySelectorAll('.swal2-confirm, .swal-button--confirm, .modal.show .btn-primary, .modal.show .btn-success')]
        .find(x => x.offsetParent !== null && /s[ií]|confirm|aceptar|guardar/i.test(x.innerText));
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
    if (error) throw new Error(`VectorPOS dijo: ${error}`);

    // Comprobar en la lista de registros
    P.paso('Comprobando en la lista de registros de saldo');
    await page.goto(`${base}/index.php?r=movinv/registro`, { waitUntil: 'networkidle2', timeout: 30000 });
    await esperar(800);
    const [y, m, d] = fecha.split('-');
    const fila = await page.evaluate((fechas, n) => {
      const filas = [...document.querySelectorAll('table tr')].map(r => [...r.cells].map(c => c.innerText.trim()));
      return filas.find(f => f.some(c => fechas.some(x => c.includes(x))) && f.some(c => c === String(n))) || null;
    }, [fecha, `${d}/${m}/${y}`, `${d}-${m}-${y}`], lineas.length);
    if (!fila) throw new Error(`no encontré el registro del ${fecha} con ${lineas.length} productos en la lista${avisos.length ? ` (avisos: ${avisos.join(' · ')})` : ''}`);
    P.paso(`Quedó guardado: ${fila.join(' · ')}`);
    return { registro: fila.join(' · ').slice(0, 200), lineas: lineas.length, avisos };
  } finally {
    await browser.close().catch(() => {});
  }
}

module.exports = { aprobar, registrarSaldo, comoLaMuestra, esFilaDe, tieneCantidad };
