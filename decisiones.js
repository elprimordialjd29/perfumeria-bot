// Datos para la pestaña «Decisiones» de la página: inventario + lo vendido por producto + gastos del mes.
// Las cuentas (qué comprar, qué promocionar) las hace la página con js/recomendaciones.js.
const DIAS_VENTANA = 60;
const GUARDAR_MS = 10 * 60 * 1000;
// Solo la compra de mercancía se aparta: su costo ya está en «costo de lo vendido». Bolsas, aseo, etc. sí son gasto
const ES_MERCANCIA = /mercanc[ií]a/i;
// Los insumos (alcohol, fijador…) se gastan preparando: no se compran ni se promocionan como un producto
const ES_INSUMO = /insumo/i;

const porNombre = (lista) => {
  const m = new Map();
  for (const v of lista || []) m.set(v.nombre, (m.get(v.nombre) || 0) + (Number(v.cantidad) || 0));
  return m;
};

/**
 * Une el inventario con las ventas por producto. VectorPOS da las ventas por producto solo
 * con el nombre (sin código), así que se unen por nombre exacto.
 */
function armarDecisiones({ inventario, ventas60, ventas30, ventasMes, gastos, totalMes }) {
  const v60 = porNombre(ventas60), v30 = porNombre(ventas30), vMes = porNombre(ventasMes);
  const enInventario = new Set((inventario || []).map(p => p.nombre));
  const productos = (inventario || []).map(p => ({
    nombre: p.nombre,
    categoria: p.categoria || 'OTROS',
    saldo: Number(p.saldo) || 0,
    costoUnidad: Number(p.costoUnidad) || 0,
    vendido: v60.get(p.nombre) || 0,
    vendidoReciente: v30.get(p.nombre) || 0,
    diasDesdeCompra: null, // VectorPOS no da la fecha de la última compra por producto
  }));
  // El costo del mes incluye los insumos vendidos; la lista de Decisiones no los muestra
  let costoVendido = 0;
  for (const p of productos) costoVendido += (vMes.get(p.nombre) || 0) * p.costoUnidad;
  const gastosExcluidos = [], gastosMes = [];
  for (const g of gastos || []) (ES_MERCANCIA.test(g.concepto || '') ? gastosExcluidos : gastosMes).push({ concepto: g.concepto, valor: Number(g.valor) || 0 });
  // Ventas y costo del mes de la misma lectura de VectorPOS: si salen de lecturas distintas,
  // la venta en vivo de hoy cambia entre una y otra y la ganancia no cuadra
  const conValor = (ventasMes || []).some(v => v.valor != null);
  const ventasDelMes = conValor ? Math.round((ventasMes || []).reduce((s, v) => s + (Number(v.valor) || 0), 0)) : (Number(totalMes) || 0);
  const sinUnir = [...new Set([...v60.keys(), ...vMes.keys()])].filter(n => !enInventario.has(n));
  return {
    diasVentana: DIAS_VENTANA,
    mes: { ventas: ventasDelMes, costoVendido: Math.round(costoVendido), gastos: gastosMes.reduce((s, g) => s + g.valor, 0) },
    productos: productos.filter(p => !ES_INSUMO.test(p.categoria)),
    gastosExcluidos,
    sinUnir,
  };
}

/** Lee de VectorPOS todo lo que necesita armarDecisiones. */
async function leerDeVectorPOS(estadisticas = require('./estadisticas')) {
  const monitor = require('./monitor-pos');
  const { sumarDias } = require('./metricas');
  const hoy = monitor.fechaHoy();
  const inventario = await monitor.consultarTodoInventario() || [];
  const { datos } = await estadisticas.obtenerDatosRapido();
  const { totalMes } = estadisticas.calcularMetricas(datos);
  const { browser, page } = await monitor.crearSesionPOS();
  try {
    const ventas60 = await monitor.extraerVentasProducto(page, sumarDias(hoy, -(DIAS_VENTANA - 1)), hoy);
    const ventas30 = await monitor.extraerVentasProducto(page, sumarDias(hoy, -29), hoy);
    const ventasMes = await monitor.extraerVentasProducto(page, monitor.fechaInicioMes(), hoy);
    const gastos = await monitor.extraerGastos(page, monitor.fechaInicioMes(), hoy);
    return { inventario, ventas60, ventas30, ventasMes, gastos, totalMes };
  } finally {
    await browser.close().catch(() => {});
  }
}

function registrarRutaDecisiones(app, { soloAdmin, estadisticas, leer = () => leerDeVectorPOS(estadisticas) }) {
  let guardado = null, enCurso = null;
  app.get('/api/panel/decisiones', soloAdmin, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      if (!guardado || Date.now() - guardado.ts > GUARDAR_MS) {
        enCurso ??= leer().then(d => armarDecisiones(d)).finally(() => { enCurso = null; });
        guardado = { ts: Date.now(), datos: await enCurso };
        if (guardado.datos.sinUnir.length) console.log('🧭 Decisiones: ventas sin producto en inventario:', guardado.datos.sinUnir.join(', '));
      }
      res.json({ ...guardado.datos, edadSeg: Math.round((Date.now() - guardado.ts) / 1000) });
    } catch (e) {
      console.error('🧭 Decisiones:', e.message);
      res.status(503).json({ error: 'VectorPOS no respondió. Intenta en un minuto.' });
    }
  });
}

module.exports = { armarDecisiones, registrarRutaDecisiones, leerDeVectorPOS, DIAS_VENTANA };
