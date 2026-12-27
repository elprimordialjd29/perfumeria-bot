// Lectura para la cuenta del mes y «lo que falta» (solo lectura, con candado).
// Reutiliza la lectura completa del cuadre (movimientos, balance por producto) y suma
// gastos y ventas de VectorPOS y los días de cada cajero del histórico.
const monitor = require('./monitor-pos');
const cm = require('./cuenta-mes');

const PRIMER_MES = '2025-11';   // primera venta: 2025-11-05
const PRIMER_MES_COMPLETO = '2025-12';
// Se guarda 20 min; la página puede usar la copia de hasta un día mientras se actualiza por detrás
const _lector = require('./lector').crearLector(() => leerTodo(), { fresco: 20 * 60 * 1000, viejo: 26 * 60 * 60 * 1000, nombre: 'Cuentas' });

const mesesEntre = (desde, hasta) => {
  const out = [];
  for (let y = +desde.slice(0, 4), m = +desde.slice(5, 7); `${y}-${String(m).padStart(2, '0')}` <= hasta; m === 12 ? (y++, m = 1) : m++) out.push(`${y}-${String(m).padStart(2, '0')}`);
  return out;
};
const fechaISO = d => (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10);

/** `fresco`: leer ya mismo; `rapido`: la última copia al instante (la página). Dos pedidos a la vez leen una sola vez. */
function leerDatos({ fresco = false, rapido = false } = {}) { return _lector.obtener({ forzar: fresco, rapido }); }
const edadSeg = () => _lector.edadSeg();
const actualizando = () => _lector.actualizando();

async function leerTodo() {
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
  return { v, gastos, ventas, diasMoises, ultimoConteo, hoy };
}

function cuentaDe(d, mes, aportes) {
  const base = cm.datosDelMes({ movimientos: d.v.movimientos, porMes: d.v.h.porMes, mes });
  return cm.armarCuentaMes({ mes, hoy: d.hoy, ventas: d.ventas[mes] || 0, gastos: d.gastos, diasMoises: d.diasMoises[mes] || 0, ...base, ...(aportes ? { aportes } : {}) });
}

function armarLista(d, aportes) {
  const lista = mesesEntre(PRIMER_MES, d.hoy.slice(0, 7)).map(m => cuentaDe(d, m, aportes));
  for (const c of lista) c.consejos = cm.consejosFinancieros(c, lista.filter(x => x.mes < c.mes));
  return lista;
}

/** Las cuentas solo si ya se leyó VectorPOS hace poco (no abre el navegador). Para la IA y la inversión. */
async function cuentasSiHay() {
  const g = _lector.guardado();
  if (!g || Date.now() - g.at > 26 * 60 * 60 * 1000) return null; // la auditoría nocturna la refresca
  return { d: g.valor, lista: armarLista(g.valor, await require('./inversion').listar()) };
}

/** Sueldo de Michell que faltó en VectorPOS y pagó el dueño (null si no hay lectura reciente). */
async function sueldosPagados() {
  const c = await cuentasSiHay();
  if (!c) return null;
  return c.lista.flatMap(x => x.deTuBolsillo || []).filter(b => b.quien === 'Michell' && /^Sueldo/.test(b.concepto)).reduce((t, b) => t + b.valor, 0);
}

/** Cuentas de todos los meses desde la primera venta hasta hoy. */
async function cuentas(opciones) {
  const d = await leerDatos(opciones);
  return { d, lista: armarLista(d, await require('./inversion').listar()) };
}

/** Valor real del inventario de hoy: saldo × última compra (o costo del catálogo). Solo lee. */
async function inventarioReal(opciones = {}) {
  const [d, inventario] = await Promise.all([leerDatos(opciones), monitor.consultarTodoInventario({ fresco: !!opciones.fresco })]);
  if (!inventario || !inventario.length) throw new Error('VectorPOS no mostró el inventario');
  return require('./inventario-valor').valorarInventario({ inventario, movimientos: d.v.movimientos });
}

/** Toda tu plata en el negocio: lo puesto, lo que dejó y cómo está hoy (mercancía y plata). */
async function plataTotal(opciones) {
  const { d, lista } = await cuentas(opciones);
  const inventario = await inventarioReal(opciones).catch(e => { console.warn(`⚠️ Plata total sin inventario real: ${e.message}`); return null; });
  return require('./plata-total').armarPlataTotal({ lista, productos: d.v.b.productos, h: d.v.h, hoy: d.hoy, inventario });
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
  const c = lista.find(x => x.mes === mes) || cuentaDe(d, mes, await require('./inversion').listar());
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
  return cm.alertaFijos(cuentaDe(d, d.hoy.slice(0, 7), await require('./inversion').listar()), d.hoy);
}

/** Resumen corto de las finanzas para la IA (solo si ya hay lectura reciente; no abre VectorPOS). */
async function contextoParaIA() {
  const c = await cuentasSiHay();
  const inv = await require('./inversion').listar().catch(() => []);
  const f = n => '$' + Math.round(n || 0).toLocaleString('es-CO');
  const l = ['FINANZAS DEL NEGOCIO (datos reales; úsalos para responder, no inventes cifras):'];
  if (c) {
    for (const x of c.lista.filter(m => m.mes >= PRIMER_MES_COMPLETO).slice(-6)) {
      l.push(`- ${cm.nombreMes(x.mes)}${x.cerrado ? '' : ' (en curso)'}: ventas ${f(x.ventas)}, costo de lo vendido ${f(x.costoVendido)}, margen ${Math.round(x.pctMargen)}%, gastos anotados ${f(x.gastos.total)}, sin anotar ${f(x.totalPendiente)}, de tu bolsillo ${f(x.plataTuya)}, resultado real ${f(x.resultadoReal)}, para no perder ${f(x.equilibrio)}.`);
    }
    const b = cm.totalBolsillo(c.lista);
    l.push(`- Plata del dueño desde que abrió: ${f(b.total)} (gastos ${f(b.gastos)}, mercancía ${f(b.compras)}).`);
    const actual = c.lista[c.lista.length - 1];
    if (actual?.consejos?.length) l.push('- Recomendaciones de este mes: ' + actual.consejos.map(x => x.texto).join(' | '));
  } else {
    l.push(`- Anotado de tu bolsillo (sin el sueldo de Michell): ${f(inv.reduce((t, a) => t + a.valor, 0))}. Para ver la cuenta completa del mes, el dueño puede pedir «cuenta del mes».`);
  }
  l.push('- Chu también puede: anotar plata del dueño («puse 300 mil para envases»), ver la inversión («mi inversión»), auditar VectorPOS («auditoría») y mostrar lo que falta por arreglar («lo que falta»).');
  return l.join('\n');
}

module.exports = { inventarioReal, plataTotal, contextoParaIA, leerDatos, edadSeg, actualizando, cuentas, cuentasSiHay, sueldosPagados, pendientes, paqueteCuenta, textoPendientes, revisarFijos, mesesEntre };
