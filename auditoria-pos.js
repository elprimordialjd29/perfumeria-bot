// Lee de VectorPOS (solo lectura, con candado) lo que revisa el auditor, y cada noche
// avisa SOLO lo nuevo. Lo ya avisado se guarda en la base (config «auditoria_vistos»).
const mon = () => require('./monitor-pos'); // perezoso: abrirlo arranca vigilantes con temporizadores
const au = require('./auditoria');

const DESDE = '2025-11-01'; // primera venta
const CLAVE = 'auditoria_vistos';
let _ultima = null;

async function leerTodo({ hasta = mon().fechaHoy() } = {}) {
  const monitor = mon();
  const base = monitor.BASE, ID = process.env.VECTORPOS_ID || 'A21431100100001';
  const esperar = ms => new Promise(r => setTimeout(r, ms));
  const bloqueados = [];
  const { browser, page } = await monitor.crearSesionPOS({ background: true });
  const tabla = () => page.evaluate(() => {
    const t = [...document.querySelectorAll('table')].sort((a, b) => b.rows.length - a.rows.length)[0];
    return t ? [...t.rows].map(r => [...r.cells].map(c => c.innerText.trim().replace(/\s+/g, ' '))) : [];
  });
  const abrir = async (ruta) => {
    await page.goto(`${base}/index.php?r=${ruta}`, { waitUntil: 'networkidle2', timeout: 45000 });
    await page.waitForFunction(() => document.querySelectorAll('table tr').length > 1, { timeout: 12000 }).catch(() => {});
    await esperar(800);
    return tabla();
  };
  const r = { hoy: hasta, extras: {}, fallas: [] };
  try {
    await require('./explorar-pos').ponerCandado(page, bloqueados);
    const rango = `fechaInicial=${DESDE}&fechaFinal=${hasta}`;
    try { r.ventasDias = au.filasVentasDia(await abrir(`ventas%2Fgeneral&idSyA=${ID}&${rango}&tipo=dia`)); } catch (e) { r.fallas.push('ventas: ' + e.message); }
    try { r.cierres = new Set((await abrir(`ventas%2Fcierres&idSyA=${ID}&${rango}`)).map(f => String(f[0] || '').slice(0, 10)).filter(f => /^\d{4}-\d{2}-\d{2}$/.test(f))); } catch (e) { r.fallas.push('cierres: ' + e.message); }
    try { r.gastos = await monitor.extraerGastos(page, DESDE, hasta); } catch (e) { r.fallas.push('gastos: ' + e.message); }
    try { r.anulaciones = require('./perdidas').parsearAnulaciones(await abrir(`correcciones/index&${rango}`)); } catch (e) { r.fallas.push('anulaciones: ' + e.message); }
    for (const tipo of ['cortesias', 'reversiones']) {
      try { r.extras[tipo] = au.filasGenericas(await abrir(`correcciones/${tipo}&${rango}`)); } catch (e) { r.fallas.push(`${tipo}: ${e.message}`); }
    }
  } finally {
    await browser.close().catch(() => {});
  }
  try { r.inventario = await monitor.consultarTodoInventario(); } catch (e) { r.fallas.push('inventario: ' + e.message); }
  if (!Array.isArray(r.inventario)) r.inventario = r.inventario?.productos || [];
  // Si una tabla vino vacía cuando debería tener datos, no se audita esa parte (no inventa hallazgos)
  if (!r.ventasDias?.length) { r.fallas.push('ventas vacías'); r.ventasDias = []; r.cierres = new Set(); }
  if (r.ventasDias.length && !r.cierres?.size) { r.fallas.push('cierres vacíos'); r.cierres = new Set(r.ventasDias.map(d => d.fecha)); }
  r.bloqueados = [...new Set(bloqueados)];
  return r;
}

/** Auditoría completa ahora (para el chat). */
async function auditarAhora({ completa = false } = {}) {
  if (_ultima && Date.now() - _ultima.at < 10 * 60 * 1000) return textoDe(_ultima.hallazgos, _ultima.fallas, completa);
  const datos = await leerTodo();
  const hallazgos = au.auditar(datos);
  _ultima = { at: Date.now(), hallazgos, fallas: datos.fallas };
  return textoDe(hallazgos, datos.fallas, completa);
}

const textoDe = (hallazgos, fallas, completa) => au.textoAuditoria(hallazgos, {
  titulo: 'AUDITORÍA DE VECTORPOS', max: completa ? Infinity : 15,
  nota: fallas.length ? `_⚠️ No pude revisar: ${fallas.join(', ')}._` : '_Reviso cada noche a las 9:50 p. m. y te aviso solo lo nuevo._',
});

/** Revisión nocturna: avisa solo lo que no se había avisado. Dependencias inyectables para pruebas. */
async function revisar({
  leer = leerTodo,
  cargar = async () => { try { return JSON.parse(await require('./database').leerConfig(CLAVE) || 'null'); } catch { return null; } },
  guardar = v => require('./database').guardarConfig(CLAVE, JSON.stringify(v)),
  notificar = async () => {},
} = {}) {
  const datos = await leer();
  const hallazgos = au.auditar(datos);
  _ultima = { at: Date.now(), hallazgos, fallas: datos.fallas };
  const vistos = await cargar();
  const lista = au.nuevos(hallazgos, vistos || []);
  if (lista.length) {
    const titulo = vistos ? 'AUDITORÍA: LO NUEVO DE HOY' : 'PRIMERA AUDITORÍA DE VECTORPOS';
    await notificar(au.textoAuditoria(lista, { titulo, nota: '_Pídeme «auditoría» cuando quieras verla toda._' }));
  }
  // Primero el aviso; si no sale, mañana se vuelve a avisar
  await guardar([...new Set([...(vistos || []), ...hallazgos.map(x => x.clave)])].slice(-5000));
  return { hallazgos, nuevos: lista };
}

function iniciar({ notificar }) {
  require('node-cron').schedule('50 21 * * *', () => {
    revisar({ notificar }).catch(e => console.error('🕵️ Auditoría nocturna —', e.message))
      // y deja las cuentas frescas para que Chu responda de finanzas con cifras reales todo el día
      .then(() => require('./cuenta-pos').leerDatos({ fresco: true })).catch(e => console.error('🕵️ Cuentas nocturnas —', e.message));
  }, { timezone: 'America/Bogota' });
  console.log('🕵️ Auditoría: revisión nocturna programada (9:50 p. m.)');
}

module.exports = { leerTodo, auditarAhora, revisar, iniciar };
