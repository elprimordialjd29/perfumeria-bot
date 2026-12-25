// Lee de VectorPOS (solo lectura, con candado) lo que necesita cuadre.js: movimientos del período,
// facturas de compra, compras por producto y el saldo de hoy.
const monitor = new Proxy({}, { get: (_, k) => require('./monitor-pos')[k] });
const { armarCuadre, textoCuadre } = require('./cuadre');

const esperar = ms => new Promise(r => setTimeout(r, ms));

/** Filas (sin encabezado) de la tabla visible cuyo encabezado tiene todas las columnas pedidas. */
function filasCon(page, columnas) {
  return page.evaluate((cols) => {
    const vis = el => !!(el.offsetParent || el.getClientRects().length);
    const t = [...document.querySelectorAll('table')].filter(vis).find(x => {
      const h = [...(x.rows[0]?.cells || [])].map(c => c.innerText.trim().toLowerCase());
      return cols.every(col => h.includes(col.toLowerCase()));
    });
    if (!t) return null;
    return [...t.rows].slice(1).map(r => [...r.cells].map(c => c.innerText.trim().replace(/\s+/g, ' '))).filter(f => f.length > 2);
  }, columnas);
}

async function esperarFilas(page, columnas, seg = 90) {
  for (let i = 0; i < seg; i++) {
    const f = await filasCon(page, columnas);
    if (f && f.length) return f;
    await esperar(1000);
  }
  return (await filasCon(page, columnas)) || [];
}

async function leerCuadre({ desde, hasta }) {
  const { ponerCandado } = require('./explorar-pos');
  const base = monitor.BASE || 'https://pos.vectorpos.com.co';
  const ir = (ruta) => page.goto(`${base}/index.php?r=${ruta}`, { waitUntil: 'networkidle2', timeout: 45000 });
  const { browser, page } = await monitor.crearSesionPOS();
  try {
    await ponerCandado(page, []);
    await ir(`insumos/movimientos&fInicial=${desde}&fFinal=${hasta}`);
    const movimientos = await esperarFilas(page, ['Concepto', 'Cantidad', 'costo']);
    await ir(`compras/facturas&fechaInicial=${desde}&fechaFinal=${hasta}`);
    const facturas = await esperarFilas(page, ['Proveedor', 'Valor'], 15);
    await ir(`compras/insumo&fechaInicial=${desde}&fechaFinal=${hasta}`);
    const comprasInsumo = await esperarFilas(page, ['Producto', 'Medida'], 15);
    await ir(`insumos/saldoFecha&fecha=${hasta}`);
    await page.evaluate(() => {
      const b = [...document.querySelectorAll('button, input[type=button], input[type=submit]')].find(x => /consultar saldo/i.test(x.innerText || x.value || ''));
      b?.click();
    });
    await esperar(1500);
    const saldos = await esperarFilas(page, ['fechaBase', 'saldo']);
    if (!movimientos.length) throw new Error('VectorPOS no mostró los movimientos del período');
    return { movimientos, facturas, comprasInsumo, saldos };
  } finally {
    await browser.close().catch(() => {});
  }
}

/** Cuadre del mes en curso, listo para Telegram. */
async function cuadreDelMes() {
  const hasta = monitor.fechaHoy();
  const desde = hasta.slice(0, 8) + '01';
  const datos = await leerCuadre({ desde, hasta });
  const r = armarCuadre(datos);
  return { r, texto: textoCuadre(r, { desde, hasta }), filas: { movimientos: datos.movimientos.length, saldos: datos.saldos.length } };
}


// VectorPOS muestra máximo 1.000 movimientos por consulta: se lee mes por mes y se parte si llega al tope
const TOPE_FILAS = 1000;
const INICIO = '2025-09-01'; // el primer conteo en el sistema es del 3 de octubre de 2025

const sumarDia = (f, n) => { const d = new Date(f + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const diasEntre = (a, b) => Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 86400000);

async function leerMovimientos(page, base, desde, hasta) {
  await page.goto(`${base}/index.php?r=insumos/movimientos&fInicial=${desde}&fFinal=${hasta}`, { waitUntil: 'networkidle2', timeout: 90000 });
  const filas = await esperarFilas(page, ['Concepto', 'Cantidad', 'costo'], 20);
  if (filas.length < TOPE_FILAS || desde === hasta) return filas;
  const medio = sumarDia(desde, Math.floor(diasEntre(desde, hasta) / 2));
  return [...await leerMovimientos(page, base, desde, medio), ...await leerMovimientos(page, base, sumarDia(medio, 1), hasta)];
}

/** Todo lo necesario para validar desde el inicio: movimientos, ventas por producto y saldo de hoy. */
async function leerHistoria({ desde = INICIO, hasta = monitor.fechaHoy() } = {}) {
  const { ponerCandado } = require('./explorar-pos');
  const base = monitor.BASE || 'https://pos.vectorpos.com.co';
  const { browser, page } = await monitor.crearSesionPOS();
  try {
    await ponerCandado(page, []);
    const movimientos = [];
    for (let ini = desde; ini <= hasta;) {
      const finMes = new Date(Date.UTC(+ini.slice(0, 4), +ini.slice(5, 7), 0)).toISOString().slice(0, 10);
      const fin = finMes < hasta ? finMes : hasta;
      movimientos.push(...await leerMovimientos(page, base, ini, fin));
      ini = sumarDia(fin, 1);
    }
    const ventasProducto = await monitor.extraerVentasProducto(page, desde, hasta);
    await page.goto(`${base}/index.php?r=insumos/saldoFecha&fecha=${hasta}`, { waitUntil: 'networkidle2', timeout: 45000 });
    await page.evaluate(() => {
      const b = [...document.querySelectorAll('button, input[type=button], input[type=submit]')].find(x => /consultar saldo/i.test(x.innerText || x.value || ''));
      b?.click();
    });
    await esperar(1500);
    const saldos = await esperarFilas(page, ['fechaBase', 'saldo']);
    if (!movimientos.length || !saldos.length) throw new Error('VectorPOS no mostró los movimientos o los saldos');
    return { movimientos, ventasProducto, saldos };
  } finally {
    await browser.close().catch(() => {});
  }
}

let _historia = null; // { at, valor } — la lectura completa tarda; se guarda 30 min
/** Validación desde el inicio, lista para Telegram. */
async function validacionDesdeInicio() {
  if (_historia && Date.now() - _historia.at < 30 * 60 * 1000) return _historia.valor;
  const hasta = monitor.fechaHoy();
  const datos = await leerHistoria({ hasta });
  const { armarHistoria, textoHistoria } = require('./cuadre');
  const h = armarHistoria(datos);
  const b = require('./cuadre').balanceProductos(datos);
  const valor = { h, b, texto: textoHistoria(h, { hasta }) + '\n' + require('./cuadre').textoBalance(b), filas: { movimientos: datos.movimientos.length, ventas: datos.ventasProducto.length, saldos: datos.saldos.length } };
  _historia = { at: Date.now(), valor };
  return valor;
}

module.exports = { leerCuadre, cuadreDelMes, leerHistoria, validacionDesdeInicio };

/** Prueba temporal (solo lectura): kardex de unos productos contra los movimientos leídos. */
async function probarKardex(nombres) {
  const { ponerCandado } = require('./explorar-pos');
  const base = monitor.BASE || 'https://pos.vectorpos.com.co';
  const datos = await leerHistoria();
  const { browser, page } = await monitor.crearSesionPOS();
  try {
    await ponerCandado(page, []);
    for (const nombre of nombres) {
      await page.goto(`${base}/index.php?r=insumos/kardex`, { waitUntil: 'networkidle2', timeout: 45000 });
      const campo = await page.evaluate(() => { const i = document.querySelector('[name="nombre[]"]'); return i ? { tag: i.tagName, tipo: i.type, opciones: i.tagName === 'SELECT' ? i.options.length : null, clase: i.className } : null; });
      console.log('🔬 campo', JSON.stringify(campo));
      const ok = await page.evaluate((n) => {
        const i = document.querySelector('[name="nombre[]"]');
        if (!i) return 'sin campo';
        if (i.tagName === 'SELECT') {
          const o = [...i.options].find(o => o.text.replace(/\s+/g, ' ').trim().toUpperCase() === n.toUpperCase());
          if (!o) return 'sin opción';
          [...i.options].forEach(x => { x.selected = false; }); o.selected = true; i.dispatchEvent(new Event('change', { bubbles: true }));
          if (window.jQuery) window.jQuery(i).val(o.value).trigger('change');
          return 'select ' + o.value;
        }
        i.value = n; i.dispatchEvent(new Event('input', { bubbles: true })); return 'texto';
      }, nombre);
      const f = await page.$('[name="fecha[fecha]"]');
      if (f) await page.evaluate((h) => { document.querySelector('[name="fecha[fecha]"]').value = h; }, monitor.fechaHoy());
      await page.evaluate(() => { const b = [...document.querySelectorAll('button, input[type=button], input[type=submit], a')].find(x => /^consultar$/i.test((x.innerText || x.value || '').trim())); b?.click(); });
      const kx = await esperarFilas(page, ['Concepto', 'Saldo'], 40);
      console.log('🔬 kardex', nombre, ok, kx.length);
      const mov = datos.movimientos.filter(m => String(m[1]).trim().toUpperCase() === nombre.toUpperCase());
      const clave = (fecha, cant) => `${fecha}|${Math.round(Math.abs(require('./perdidas').numeroCO(cant)) * 10)}`;
      const enMov = new Map(); for (const m of mov) { const k = clave(m[6], m[2]); enMov.set(k, (enMov.get(k) || 0) + 1); }
      let faltan = 0;
      for (const r of kx) {
        const cant = require('./perdidas').numeroCO(r[2]) || require('./perdidas').numeroCO(r[3]);
        const k = clave(String(r[0]).slice(0, 10), String(cant));
        if (enMov.get(k)) enMov.set(k, enMov.get(k) - 1);
        else { faltan++; if (faltan <= 40) console.log('🔬 solo-kardex', nombre, r.join('|').slice(0, 200)); }
      }
      const sobran = [...enMov.entries()].filter(([, v]) => v > 0);
      console.log('🔬 resumen', nombre, JSON.stringify({ kardex: kx.length, movimientos: mov.length, soloKardex: faltan, soloMovimientos: sobran.length, ejemploSoloMov: sobran.slice(0, 15), primeras: kx.slice(0, 4).map(r => r.join('|')), ultimas: kx.slice(-3).map(r => r.join('|')) }));
    }
  } finally {
    await browser.close().catch(() => {});
  }
}
module.exports.probarKardex = probarKardex;
