// Lee de VectorPOS (solo lectura, con candado) los faltantes y sobrantes de los conteos, las
// anulaciones y los registros de saldo, y los devuelve como un Estado de perdidas.js.
const monitor = new Proxy({}, { get: (_, k) => require('./monitor-pos')[k] });
const { parsearDetalle, parsearAnulaciones, parsearRegistros, armarEstado, resumenMes } = require('./perdidas');

const esperar = ms => new Promise(r => setTimeout(r, ms));

/** Filas (sin encabezado) de la tabla cuyo encabezado contiene `columna`. */
function filasDe(page, columna) {
  return page.$$eval('table', (tablas, col) => {
    const t = tablas.find(x => [...x.querySelectorAll('th')].some(th => th.innerText.trim().toLowerCase() === col.toLowerCase()));
    if (!t) return null;
    return [...t.querySelectorAll('tbody tr')].map(tr => [...tr.cells].map(c => c.innerText.trim().replace(/\s+/g, ' ')))
      .filter(f => f.length > 1);
  }, columna);
}

async function abrir(page, base, ruta) {
  await page.goto(`${base}/index.php?r=${ruta}`, { waitUntil: 'networkidle2', timeout: 30000 });
  await esperar(700);
}

/**
 * @param {{desde: string, hasta: string}} rango fechas AAAA-MM-DD
 * @returns {Promise<object>} Estado (perdidas.armarEstado) con `bloqueados` para diagnóstico
 */
async function leerPerdidas({ desde, hasta }) {
  const { ponerCandado } = require('./explorar-pos');
  const base = monitor.BASE || 'https://pos.vectorpos.com.co';
  const bloqueados = [];
  const lineas = [], anulaciones = [], registros = [];
  let leidoOk = true;
  const { browser, page } = await monitor.crearSesionPOS({ background: true });
  try {
    await ponerCandado(page, bloqueados);
    const rango = `fechaInicial=${desde}&fechaFinal=${hasta}`;
    // 1. Resumen de faltantes y sobrantes → detalle de cada fecha
    try {
      await abrir(page, base, `insumos/faltantes&${rango}`);
      const fechas = await page.$$eval('a[href*="detalleFaltantes"]', as => as.map(a => a.getAttribute('href')));
      const resumen = await filasDe(page, 'Costo Faltante');
      if (!resumen) throw new Error('no encontré la tabla de faltantes');
      for (const href of [...new Set(fechas)]) {
        const fecha = (href.match(/fecha=(\d{4}-\d{2}-\d{2})/) || [])[1];
        if (!fecha || fecha < desde || fecha > hasta) continue;
        await page.goto(new URL(href, base + '/').href, { waitUntil: 'networkidle2', timeout: 30000 });
        await esperar(500);
        const filas = await filasDe(page, 'Concepto');
        if (!filas) throw new Error(`no encontré el detalle del ${fecha}`);
        lineas.push(...parsearDetalle(fecha, filas));
      }
    } catch (e) { leidoOk = false; console.warn('🔎 Pérdidas: faltantes —', e.message); }
    // 2. Anulaciones
    try {
      await abrir(page, base, `correcciones/index&${rango}`);
      const filas = await filasDe(page, 'Anulado por');
      if (!filas) throw new Error('no encontré la tabla de anulaciones');
      anulaciones.push(...parsearAnulaciones(filas));
    } catch (e) { leidoOk = false; console.warn('🔎 Pérdidas: anulaciones —', e.message); }
    // 3. Registros de saldo (conteos)
    try {
      await abrir(page, base, `movinv/registro&${rango}`);
      const filas = await filasDe(page, 'Items');
      if (!filas) throw new Error('no encontré la lista de registros de saldo');
      registros.push(...parsearRegistros(filas));
    } catch (e) { leidoOk = false; console.warn('🔎 Pérdidas: registros —', e.message); }
  } finally {
    await browser.close().catch(() => {});
  }
  return { ...armarEstado({ lineas, anulaciones, registros, leidoOk, desde }), bloqueados: [...new Set(bloqueados)] };
}

/** Prueba de lectura (EXPLORAR=perdidas-N): solo deja el resultado en el log. */
async function probar() {
  const hoy = monitor.fechaHoy();
  const desde = hoy.slice(0, 8) + '01';
  try {
    const e = await leerPerdidas({ desde, hasta: hoy });
    console.log(`🔎 Pérdidas: ${desde}→${hoy} leidoOk=${e.leidoOk} líneas=${Object.keys(e.lineas).length} anulaciones=${Object.keys(e.anulaciones).length} registros=${Object.keys(e.registros).length}`);
    console.log('🔎 Pérdidas: resumen', JSON.stringify(resumenMes(e, hoy.slice(0, 7))));
    console.log('🔎 Pérdidas: registros', JSON.stringify(Object.values(e.registros)));
    console.log('🔎 Pérdidas: bloqueados', JSON.stringify(e.bloqueados));
  } catch (err) { console.log('🔎 Pérdidas: ERROR', err.message); }
}

module.exports = { leerPerdidas, probar, filasDe };
