// Lectura para la cuenta del mes y «lo que falta» (solo lectura, con candado).
// Reutiliza la lectura completa del cuadre (movimientos, balance por producto) y suma
// gastos y ventas de VectorPOS y los días de cada cajero del histórico.
const monitor = require('./monitor-pos');
const cm = require('./cuenta-mes');

const PRIMER_MES = '2025-11';   // primera venta: 2025-11-05
const PRIMER_MES_COMPLETO = '2025-12';
let _datos = null;

const mesesEntre = (desde, hasta) => {
  const out = [];
  for (let y = +desde.slice(0, 4), m = +desde.slice(5, 7); `${y}-${String(m).padStart(2, '0')}` <= hasta; m === 12 ? (y++, m = 1) : m++) out.push(`${y}-${String(m).padStart(2, '0')}`);
  return out;
};
const fechaISO = d => (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10);

async function leerDatos({ fresco = false } = {}) {
  if (!fresco && _datos && Date.now() - _datos.at < 20 * 60 * 1000) return _datos.valor;
  const hoy = monitor.fechaHoy(), mesHoy = hoy.slice(0, 7);
  const v = await require('./cuadre-pos').validacionDesdeInicio();
  const { browser, page } = await monitor.crearSesionPOS();
  let gastos = [], ventasHoyMes = [];
  try {
    await require('./explorar-pos').ponerCandado(page, []);
    gastos = await monitor.extraerGastos(page, `${PRIMER_MES}-01`, hoy);
    ventasHoyMes = await monitor.extraerVentasGenerales(page, `${mesHoy}-01`, hoy);
  } finally {
    await browser.close().catch(() => {});
  }
  const ventas = {}, diasMoises = {};
  const h = require('./historico');
  for (let anio = +PRIMER_MES.slice(0, 4); anio <= +hoy.slice(0, 4); anio++) {
    try {
      const d = await h.datosAnio(anio);
      for (const x of d.dias) { const m = fechaISO(x[0]).slice(0, 7); ventas[m] = (ventas[m] || 0) + (Number(x[1]) || 0); }
      for (const c of d.cajeros) if (/mois[eé]s/i.test(c[1])) diasMoises[c[0]] = (diasMoises[c[0]] || 0) + Number(c[4] || 0);
    } catch (e) { console.log('💰 Cuenta: histórico', anio, e.message); }
  }
  const vivo = ventasHoyMes.reduce((t, x) => t + (Number(x.totalVentas) || 0), 0);
  if (vivo > 0) ventas[mesHoy] = vivo; // el mes en curso, en vivo desde VectorPOS
  const ultimoConteo = {};
  for (const m of v.movimientos) {
    const nombre = String(m[1] || '').trim(), fecha = String(m[6] || '').trim();
    if (/registro inventario/i.test(String(m[3] || '')) && fecha > (ultimoConteo[nombre] || '')) ultimoConteo[nombre] = fecha;
  }
  const valor = { v, gastos, ventas, diasMoises, ultimoConteo, hoy };
  _datos = { at: Date.now(), valor };
  return valor;
}

function cuentaDe(d, mes) {
  const base = cm.datosDelMes({ movimientos: d.v.movimientos, porMes: d.v.h.porMes, mes });
  return cm.armarCuentaMes({ mes, hoy: d.hoy, ventas: d.ventas[mes] || 0, gastos: d.gastos, diasMoises: d.diasMoises[mes] || 0, ...base });
}

/** Cuentas de todos los meses desde la primera venta hasta hoy. */
async function cuentas(opciones) {
  const d = await leerDatos(opciones);
  const lista = mesesEntre(PRIMER_MES, d.hoy.slice(0, 7)).map(m => cuentaDe(d, m));
  for (const c of lista) c.consejos = cm.consejosFinancieros(c, lista.filter(x => x.mes < c.mes));
  return { d, lista };
}

async function pendientes(opciones) {
  const { d, lista } = await cuentas(opciones);
  return cm.listaPendientes({
    cuentas: lista.filter(c => c.mes >= PRIMER_MES_COMPLETO).map(c => ({ ...c, avisos: c.avisos.filter(a => !/Moisés/.test(a)) })),
    corregir: d.v.resumen.corregir, productos: d.v.b.productos, ultimoConteo: d.ultimoConteo, hoy: d.hoy,
  });
}

/** Para Telegram: la cuenta del mes pedido + gráfica de todos los meses + Excel. */
async function paqueteCuenta(mes) {
  const { d, lista } = await cuentas();
  mes = mes || d.hoy.slice(0, 7);
  const c = lista.find(x => x.mes === mes) || cuentaDe(d, mes);
  const p = await pendientes();
  const foto = await require('./graficas').dibujarResultado(lista.filter(x => x.mes >= PRIMER_MES_COMPLETO));
  const excel = await require('./cuadre-excel').excelCuentas(lista, p);
  const total = p.grupos.reduce((t, g) => t + g.items.length, 0);
  const bolsillo = cm.totalBolsillo(lista.filter(x => x.mes <= mes));
  return {
    tipo: 'paquete',
    texto: cm.textoCuentaMes(c) + (bolsillo.total ? `\n💳 Desde que abriste has puesto de tu bolsillo *$${bolsillo.total.toLocaleString('es-CO')}* ($${bolsillo.gastos.toLocaleString('es-CO')} en gastos y $${bolsillo.compras.toLocaleString('es-CO')} en mercancía).\n` : '') + `\n📋 Hay *${total}* cosas por arreglar para que todo cuadre. Escribe *lo que falta* para verlas.`,
    fotos: [{ buffer: foto, caption: '' }],
    documento: { buffer: excel, nombre: `cuentas-salma-${d.hoy}.xlsx`, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', caption: '📊 Cuentas mes por mes y lo que falta por arreglar.' },
  };
}

async function textoPendientes() { return cm.textoPendientes(await pendientes()); }

/** Aviso automático de pagos fijos (día 16 y último día del mes). */
async function revisarFijos() {
  const d = await leerDatos({ fresco: true });
  return cm.alertaFijos(cuentaDe(d, d.hoy.slice(0, 7)), d.hoy);
}

module.exports = { leerDatos, cuentas, pendientes, paqueteCuenta, textoPendientes, revisarFijos, mesesEntre };
