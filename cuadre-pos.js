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
  const valor = { h, texto: textoHistoria(h, { hasta }), filas: { movimientos: datos.movimientos.length, ventas: datos.ventasProducto.length, saldos: datos.saldos.length } };
  _historia = { at: Date.now(), valor };
  return valor;
}

module.exports = { leerCuadre, cuadreDelMes, leerHistoria, validacionDesdeInicio };

/** Prueba de solo lectura: desde cuándo hay movimientos y de qué tipo (EXPLORAR=cuadre-historia-N). */
async function resumenHistoria() {
  const hasta = monitor.fechaHoy();
  const t0 = Date.now();
  const { browser, page } = await monitor.crearSesionPOS();
  const out = {};
  try {
    const { ponerCandado } = require('./explorar-pos');
    await ponerCandado(page, []);
    const base = monitor.BASE || 'https://pos.vectorpos.com.co';
    await page.goto(`${base}/index.php?r=insumos/movimientos&fInicial=2020-01-01&fFinal=${hasta}`, { waitUntil: 'networkidle2', timeout: 180000 });
    const mov = await esperarFilas(page, ['Concepto', 'Cantidad', 'costo'], 180);
    out.filas = mov.length; out.seg = Math.round((Date.now() - t0) / 1000);
    const fechas = mov.map(f => f[6]).filter(f => /^\d{4}-\d\d-\d\d$/.test(f)).sort();
    out.primera = fechas[0]; out.ultima = fechas.at(-1);
    const porConcepto = {}, porMes = {}, primerRegistro = {};
    for (const f of mov) {
      porConcepto[f[3]] = (porConcepto[f[3]] || 0) + 1;
      porMes[String(f[6]).slice(0, 7)] = (porMes[String(f[6]).slice(0, 7)] || 0) + 1;
      if (/registro|inicial|abierto|recibido/i.test(f[3]) && (!primerRegistro[f[0]] || f[6] < primerRegistro[f[0]])) primerRegistro[f[0]] = f[6];
    }
    out.porConcepto = porConcepto; out.porMes = porMes;
    const pr = Object.values(primerRegistro).sort();
    out.productosConRegistro = pr.length; out.primerRegistro = pr[0];
    out.ejemplos = Object.fromEntries(Object.keys(porConcepto).map(k => [k, mov.find(f => f[3] === k).slice(0, 9).join('|')]));
    await page.goto(`${base}/index.php?r=correcciones/saldoInicial&fechaInicial=2020-01-01&fechaFinal=${hasta}`, { waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {});
    const si = await page.evaluate(() => [...document.querySelectorAll('table')].map(t => [...t.rows].slice(0, 6).map(r => [...r.cells].map(c => c.innerText.trim()).join('|')).join(' ¶ ')));
    out.saldoInicial = si;
  } finally {
    await browser.close().catch(() => {});
  }
  console.log('🧮 Historia', JSON.stringify(out));
  return out;
}

module.exports.resumenHistoria = resumenHistoria;
