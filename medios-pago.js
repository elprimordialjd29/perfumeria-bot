// Medios de pago sin confundir la venta de hoy (caja abierta) con un medio de pago «Otros».
// pagosClaros hace lo mismo que el de web-clientes/web/js/recomendaciones.js (una prueba lo compara).

/** La venta de hoy sin cerrar no es un medio de pago «Otros»: se muestra con su nombre. */
function pagosClaros(m) {
  const pagos = (m.pagos || []).map((p) => ({ ...p }));
  const otros = pagos.find((p) => p.nombre === 'Otros');
  if (otros && !m.ticketsHoy && m.totalHoy > 0 && otros.valor >= m.totalHoy) {
    otros.valor -= m.totalHoy;
    pagos.push({ nombre: 'Hoy abierto', valor: m.totalHoy });
  }
  return pagos.filter((p) => p.valor > 0);
}

/** Con la caja abierta VectorPOS aún no reparte la venta por medio de pago. */
function sinCierreHoy(totalHoy) {
  if (!(totalHoy > 0)) return null;
  return `💳 *MEDIOS DE PAGO — HOY*\n\nHoy van *$${Math.round(totalHoy).toLocaleString('es-CO')}*, aún sin clasificar: ` +
    'la caja está abierta y VectorPOS reparte efectivo y transferencias al cerrarla.';
}

module.exports = { pagosClaros, sinCierreHoy };
