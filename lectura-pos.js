// Lectura de las tablas de informes de VectorPOS (filas ya extraídas de la página).
// Sin navegador ni red: se prueba con filas reales. Las columnas se buscan por su nombre,
// porque VectorPOS agrega o quita columnas (p. ej. un medio de pago que no se usó en el período).

/** Monto o cantidad en formato colombiano: «1.234.567,89» → 1234567.89; «2.873» → 2873. */
function parsearMonto(str) {
  if (!str || str.trim() === '' || str.trim() === '-') return 0;
  const limpio = str.replace(/\./g, '').replace(',', '.').replace(/[^0-9.-]/g, '');
  const num = parseFloat(limpio);
  return isNaN(num) ? 0 : num;
}

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
/** Índice de la columna llamada así en la cabecera; si no hay cabecera, la posición de siempre. */
function columna(cab, nombres, porDefecto) {
  if (!cab.length) return porDefecto;
  return cab.findIndex((h) => nombres.includes(norm(h)));
}
const celda = (fila, i) => (i >= 0 ? fila[i] : undefined);

/** Informe «Ventas generales» por día. */
function filasVentasGenerales(filas) {
  let cab = [];
  const datos = [];
  for (const fila of filas) {
    if (/^d[ií]a$/i.test(fila[0] || '')) { cab = fila; continue; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fila[0] || '')) continue;
    datos.push({
      fecha: fila[0],
      totalVentas: parsearMonto(celda(fila, columna(cab, ['TOTAL VENTAS'], 1))),
      tickets: Math.round(parsearMonto(celda(fila, columna(cab, ['TICKETS'], 7)))),
      efectivo: parsearMonto(celda(fila, columna(cab, ['EFECTIVO'], 9))),
      bancolombia: parsearMonto(celda(fila, columna(cab, ['BANCOLOMBIA'], 11))),
      nequi: parsearMonto(celda(fila, columna(cab, ['NEQUI'], 12))),
    });
  }
  return datos;
}

/** Informe «Participación por producto»: nombre, cantidad y valor vendidos. */
function filasVentasProducto(filas) {
  let cab = [];
  const productos = [];
  for (const fila of filas) {
    if (norm(fila[0]) === 'NOMBRE') { cab = fila; continue; }
    if (!fila[0]) continue;
    const cantidad = parsearMonto(celda(fila, columna(cab, ['CANTIDAD'], 1)));
    const valor = parsearMonto(celda(fila, columna(cab, ['VALOR'], 2)));
    if (cantidad === 0 && valor === 0) continue;
    productos.push({ nombre: fila[0], cantidad, valor, pctCantidad: celda(fila, columna(cab, ['% CANTIDAD'], 6)) || '0%', pctValor: celda(fila, columna(cab, ['% VALOR'], 7)) || '0%' });
  }
  return productos.sort((a, b) => b.valor - a.valor);
}

/** Informe de gastos (compras → gastos). */
function filasGastos(filas) {
  let cab = [];
  const gastos = [];
  for (const fila of filas) {
    const c0 = fila[0] || '';
    if (['NOMBREPRODUCTO', 'CONCEPTO', 'GASTO'].includes(norm(c0))) { cab = fila; continue; }
    if (!c0 || norm(c0) === 'TOTAL') continue;
    const col = (nombres, i) => celda(fila, columna(cab, nombres, i)) || '';
    gastos.push({
      concepto: c0,
      valor: parsearMonto(col(['VALOR'], 1)),
      detalle: col(['DETALLE'], 2),
      proveedor: col(['PROVEEDOR'], 3),
      documento: col(['DOCUMENTO'], 4),
      medioPago: col(['MEDIO PAGO'], 5),
      fecha: col(['FECHA'], 6),
    });
  }
  return gastos;
}

/**
 * Catálogo de productos de VectorPOS → { 'nombre en minúscula': 'CATEGORÍA' }.
 * Los nombres del catálogo traen HTML pegado («NOMBRE<span class='d-none'>null</span>»): se quita.
 */
const limpiarNombre = (s) => String(s || '')
  .replace(/<(\w+)[^>]*class=['"][^'"]*d-none[^'"]*['"][^>]*>[\s\S]*?<\/\1>/gi, '') // lo oculto, con su texto
  .replace(/<[^>]*>/g, '').trim();

function mapaCategorias(catalogo) {
  const mapa = {};
  for (const p of catalogo || []) {
    const nombre = limpiarNombre(p.Nombre || p.nombre || p.NOMBRE);
    const cat = String(p.Categoria || p.categoria || p['Categoría'] || p.CATEGORIA || '').toUpperCase().trim();
    if (nombre && cat) mapa[nombre.toLowerCase()] = cat;
  }
  return mapa;
}

module.exports = { parsearMonto, filasVentasGenerales, filasVentasProducto, filasGastos, mapaCategorias, limpiarNombre };
