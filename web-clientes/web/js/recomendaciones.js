// Decide qué comprar, qué esperar y qué promocionar. Solo cálculos: sin pantalla ni red.

export const REGLAS = {
  diasObjetivo: 60, // se compra para tener 2 meses de venta
  porTipo: {
    // minimo = lo menos que debe haberse vendido para merecer compra; multiplo = de a cuánto se compra
    esencia: { minimo: 30, multiplo: 100, unidad: 'g' },
    envase: { minimo: 10, multiplo: 50, unidad: 'und' },
    original: { minimo: 1, multiplo: 1, unidad: 'und' },
    otro: { minimo: 10, multiplo: 1, unidad: 'und' },
  },
};

export function tipoDe(categoria = '') {
  if (/^ESENCIA/i.test(categoria)) return 'esencia';
  if (/^ENVASE/i.test(categoria)) return 'envase';
  if (/^ORIGINAL/i.test(categoria)) return 'original';
  return 'otro';
}

/**
 * @param productos lista de { nombre, categoria, saldo, costoUnidad,
 *   vendido, vendidoReciente, diasDesdeCompra }
 *   vendido = cantidad vendida en la ventana; vendidoReciente = en los últimos 30 días;
 *   diasDesdeCompra = días desde la última compra (null si no se sabe)
 * @param diasVentana días que cubre «vendido»
 */
export function recomendar(productos, diasVentana, reglas = REGLAS) {
  const r = { comprar: [], esperar: [], promocionar: [], agotados: [] };
  for (const p of productos) {
    const tipo = tipoDe(p.categoria);
    const regla = reglas.porTipo[tipo];
    const saldo = Math.max(0, Number(p.saldo) || 0);
    const vendido = Math.max(0, Number(p.vendido) || 0);
    const porDia = vendido / Math.max(1, diasVentana);
    const diasStock = porDia > 0 ? Math.round(saldo / porDia) : null;
    const item = {
      nombre: p.nombre,
      tipo,
      unidad: regla.unidad,
      saldo,
      vendido,
      diasStock,
      valor: Math.round(saldo * p.costoUnidad),
    };

    const seMueve =
      vendido >= regla.minimo && (tipo !== 'original' || p.vendidoReciente > 0);
    // Un original se repone solo cuando se acaba; lo demás, cuando no alcanza para el objetivo
    const falta =
      tipo === 'original' ? (saldo === 0 ? 1 : 0) : porDia * reglas.diasObjetivo - saldo;

    if (seMueve && falta > 0) {
      const cantidad = Math.ceil(falta / regla.multiplo) * regla.multiplo;
      r.comprar.push({ ...item, cantidad, costo: Math.round(cantidad * p.costoUnidad) });
    } else if (saldo === 0) r.agotados.push(item);
    else if (vendido === 0 && !(p.diasDesdeCompra != null && p.diasDesdeCompra < 45))
      r.promocionar.push(item);
    else r.esperar.push(item);
  }
  r.comprar.sort(
    (a, b) => (a.diasStock ?? 0) - (b.diasStock ?? 0) || b.vendido - a.vendido,
  );
  r.promocionar.sort((a, b) => b.valor - a.valor);
  r.esperar.sort((a, b) => (a.diasStock ?? Infinity) - (b.diasStock ?? Infinity));
  r.totales = {
    comprar: r.comprar.reduce((a, x) => a + x.costo, 0),
    quieto: r.promocionar.reduce((a, x) => a + x.valor, 0),
    inventario: productos.reduce(
      (a, p) => a + Math.max(0, p.saldo || 0) * p.costoUnidad,
      0,
    ),
  };
  return r;
}

/** Lo que quedó del mes. Es aproximado: depende de que costos y gastos estén bien. */
export function resultadoMes({ ventas, costoVendido, gastos }) {
  const bruta = ventas - costoVendido;
  return {
    bruta,
    neta: bruta - gastos,
    margen: ventas ? Math.round((bruta / ventas) * 100) : 0,
  };
}

/** Con la caja abierta hay plata de hoy pero no número de ventas: se usa solo lo cerrado. */
export function ticketPromedio(m) {
  if (!m.ticketsMes) return 0;
  return (m.ticketsHoy ? m.totalMes : m.cerrado) / m.ticketsMes;
}

/** La venta de hoy sin cerrar no es un medio de pago «Otros»: se muestra con su nombre. */
export function pagosClaros(m) {
  const pagos = (m.pagos || []).map((p) => ({ ...p }));
  const otros = pagos.find((p) => p.nombre === 'Otros');
  if (otros && !m.ticketsHoy && m.totalHoy > 0 && otros.valor >= m.totalHoy) {
    otros.valor -= m.totalHoy;
    pagos.push({ nombre: 'Hoy abierto', valor: m.totalHoy });
  }
  return pagos.filter((p) => p.valor > 0);
}

/** Ventas del año pasado hasta el mismo día. dias = [['2025-12-01', total], ...]; hoy = '2026-12-23' */
export function mismoCorteAnioPasado(dias, hoy) {
  const [a, m, d] = hoy.split('-');
  const mes = `${a - 1}-${m}`;
  const delMes = (dias || []).filter((x) => x[0].startsWith(mes));
  return delMes.length
    ? delMes.filter((x) => x[0] <= `${mes}-${d}`).reduce((s, x) => s + x[1], 0)
    : null;
}
