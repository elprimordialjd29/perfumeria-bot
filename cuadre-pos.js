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

// La lectura completa tarda ~2 min: se guarda 30 min y la página puede usar la copia de hasta un día
const _historia = require('./lector').crearLector(leerValidacion, { fresco: 30 * 60 * 1000, viejo: 26 * 60 * 60 * 1000, nombre: 'Cuadre' });
/** Validación desde el inicio, lista para Telegram. */
/** Cuadre desde la primera venta. `rapido`: la página prefiere la última copia y actualiza por detrás. */
function validacionDesdeInicio(opciones) { return _historia.obtener(opciones); }
const edadCuadreSeg = () => _historia.edadSeg();

async function leerValidacion() {
  const hasta = monitor.fechaHoy();
  const datos = await leerHistoria({ hasta });
  const { armarHistoria, textoHistoria } = require('./cuadre');
  const h = armarHistoria(datos);
  const b = require('./cuadre').balanceProductos(datos);
  const resumen = require('./cuadre').resumenCuadre(h, b, { hasta });
  const valor = { h, b, resumen, texto: textoHistoria(h, { hasta, corto: true }) + `\n━━━━━━━━━━━━━━━━━━\n` + require('./cuadre').textoBalance(b), filas: { movimientos: datos.movimientos.length, ventas: datos.ventasProducto.length, saldos: datos.saldos.length }, movimientos: datos.movimientos };
  return valor;
}

/** Informe completo para Telegram: texto, tres gráficas y el Excel. */
async function paqueteCuadre() {
  const v = await validacionDesdeInicio();
  const g = require('./graficas');
  const fotos = [];
  for (const t of g.TIPOS_CUADRE) fotos.push({ buffer: await g.dibujarCuadre(t, v.resumen), caption: '' });
  const excel = await require('./cuadre-excel').excelCuadre(v.resumen, v.b);
  return {
    tipo: 'paquete', texto: v.texto, fotos,
    documento: { buffer: excel, nombre: `cuadre-salma-${v.resumen.hasta}.xlsx`, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', caption: '📊 Cuadre en Excel: resumen, producto por producto, esencias, envases, mes por mes, defectuosos y lo que hay que corregir.' },
  };
}

/** «pérdida por producto» (lo anotado en los conteos) o «descuadre por producto» (todo lo que no cruza), con el Excel. */
async function paquetePerdida({ descuadre = false } = {}) {
  const v = await validacionDesdeInicio();
  const C = require('./cuadre');
  const texto = descuadre
    ? C.textoPerdidaDetalle({ titulo: 'DESCUADRE PRODUCTO POR PRODUCTO', subtitulo: 'hoy contra stock anterior + compras − ventas − defectuosos', desde: v.b.desde, items: C.itemsDescuadre(v.b) })
    : C.textoPerdidaDetalle({ titulo: 'PÉRDIDA PRODUCTO POR PRODUCTO', subtitulo: 'faltantes y sobrantes anotados en los conteos', desde: v.h.desde, items: [...v.h.faltantes, ...v.h.sobrantes] })
      + `\n_Para ver todo lo que no cruza (también lo que se cambió en los conteos sin anotar la diferencia), pídeme «descuadre por producto»._`;
  const excel = await require('./cuadre-excel').excelCuadre(v.resumen, v.b);
  return {
    tipo: 'paquete', texto, fotos: [],
    documento: { buffer: excel, nombre: `${descuadre ? 'descuadre' : 'perdida'}-por-producto-${v.resumen.hasta}.xlsx`, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', caption: '📊 El detalle completo en Excel.' },
  };
}

module.exports = { paquetePerdida, leerCuadre, cuadreDelMes, leerHistoria, validacionDesdeInicio, paqueteCuadre, edadCuadreSeg };

