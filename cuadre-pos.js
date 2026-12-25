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

module.exports = { leerCuadre, cuadreDelMes };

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
