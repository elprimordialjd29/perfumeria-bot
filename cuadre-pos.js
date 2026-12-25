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

/** Prueba temporal (solo lectura): saldo del sistema en fechas pasadas contra lo que suman los movimientos. */
async function probarSaldosPasados(fechas, nombres) {
  const { numeroCO } = require('./perdidas');
  const base = monitor.BASE || 'https://pos.vectorpos.com.co';
  const datos = await leerHistoria();
  const { ponerCandado } = require('./explorar-pos');
  const { browser, page } = await monitor.crearSesionPOS();
  try {
    await ponerCandado(page, []);
    for (const fecha of fechas) {
      await page.goto(`${base}/index.php?r=insumos/saldoFecha&fecha=${fecha}`, { waitUntil: 'networkidle2', timeout: 45000 });
      await page.evaluate(() => { const b = [...document.querySelectorAll('button, input[type=button], input[type=submit]')].find(x => /consultar saldo/i.test(x.innerText || x.value || '')); b?.click(); });
      await esperar(1500);
      const sal = await esperarFilas(page, ['fechaBase', 'saldo']);
      let iguales = 0; const distintos = [];
      for (const s of sal) {
        const cod = s[0], fb = s[5];
        const ms = datos.movimientos.filter(m => m[0] === cod && m[6] <= fecha);
        // lo que dicen los movimientos: último registro hasta esa fecha + lo que vino después, sin las diferencias
        let i = -1; ms.forEach((m, j) => { if (/registro inventario/i.test(m[3])) i = j; });
        const orden = [...ms].sort((x, y) => (x[6] + x[7]).localeCompare(y[6] + y[7]));
        let ult = -1; orden.forEach((m, j) => { if (/registro inventario/i.test(m[3])) ult = j; });
        let run = ult >= 0 ? numeroCO(orden[ult][2]) : 0, comp = 0, ven = 0;
        for (const m of orden.slice(ult + 1)) { if (/faltante|sobrante|registro/i.test(m[3])) continue; run += numeroCO(m[2]); if (/^compra$/i.test(m[3])) comp += numeroCO(m[2]); if (/vendido/i.test(m[3])) ven += numeroCO(m[2]); }
        const sistema = numeroCO(s[6]);
        if (Math.abs(run - sistema) < 0.5) iguales++;
        else distintos.push([s[1], fb, ult >= 0 ? orden[ult][6] : '-', sistema, Math.round(run * 10) / 10, numeroCO(s[7]), comp, numeroCO(s[8]), ven]);
      }
      console.log('🔬 saldo', fecha, JSON.stringify({ productos: sal.length, iguales, distintos: distintos.length }));
      for (const d of distintos.filter(d => nombres.includes(d[0])).concat(distintos.filter(d => !nombres.includes(d[0])).slice(0, 12)))
        console.log('🔬 dif', fecha, JSON.stringify(d));
    }
  } finally {
    await browser.close().catch(() => {});
  }
}
module.exports.probarSaldosPasados = probarSaldosPasados;

/** Prueba temporal (solo lectura): ¿las ventas de más son facturas anuladas o filas repetidas? */
async function probarAnuladas() {
  const { numeroCO, parsearAnulaciones } = require('./perdidas');
  const { filasDe } = require('./perdidas-pos');
  const base = monitor.BASE || 'https://pos.vectorpos.com.co';
  const datos = await leerHistoria();
  const { ponerCandado } = require('./explorar-pos');
  const { browser, page } = await monitor.crearSesionPOS();
  let anul = [];
  try {
    await ponerCandado(page, []);
    await page.goto(`${base}/index.php?r=correcciones/index&fechaInicial=2025-09-01&fechaFinal=${monitor.fechaHoy()}`, { waitUntil: 'networkidle2', timeout: 60000 });
    await esperar(1500);
    anul = parsearAnulaciones((await filasDe(page, 'Anulado por')) || []);
  } finally { await browser.close().catch(() => {}); }
  const facturasAnuladas = new Set(anul.map(a => String(a.factura).replace(/\D/g, '')).filter(Boolean));
  console.log('🔬 anulaciones', anul.length, 'facturas', facturasAnuladas.size, JSON.stringify(anul.slice(0, 5)));
  const factura = (det) => (String(det).match(/Factura No\.?\s*(\d+)/i) || [])[1];
  const vend = datos.movimientos.filter(m => /vendido/i.test(m[3]));
  const enAnuladas = vend.filter(m => facturasAnuladas.has(factura(m[4])));
  console.log('🔬 filas vendidas', vend.length, 'en facturas anuladas', enAnuladas.length, 'ejemplos', JSON.stringify(enAnuladas.slice(0, 6).map(m => m.slice(0, 8).join('|'))));
  const claves = new Map(); for (const m of datos.movimientos) { const k = m.join('|'); claves.set(k, (claves.get(k) || 0) + 1); }
  const rep = [...claves.entries()].filter(([, v]) => v > 1);
  console.log('🔬 filas idénticas repetidas', rep.length, JSON.stringify(rep.slice(0, 6)));
  for (const n of ['CLOUD ARIANA GRANDE', 'DELILAH ALHAMBRA', 'GOOD GIRL BLUSH', 'ALCOHOL']) {
    const fs = vend.filter(m => m[1] === n && m[6] > '2025-11-13' && m[6] <= '2025-12-29');
    console.log('🔬 ventas', n, JSON.stringify(fs.map(m => `${m[6]} ${m[2]} F${factura(m[4]) || m[4].slice(0, 30)}${facturasAnuladas.has(factura(m[4])) ? ' ANULADA' : ''}`)));
  }
  const { balanceProductos } = require('./cuadre');
  const sinAnul = datos.movimientos.filter(m => !(/vendido/i.test(m[3]) && facturasAnuladas.has(factura(m[4]))));
  const b0 = balanceProductos(datos), b1 = balanceProductos({ ...datos, movimientos: sinAnul });
  console.log('🔬 balance', JSON.stringify({ antes: b0.cuadran, sinAnuladas: b1.cuadran, total: b0.productos.length }));
}
module.exports.probarAnuladas = probarAnuladas;
