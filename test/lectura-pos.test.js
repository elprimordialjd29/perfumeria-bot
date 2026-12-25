const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../lectura-pos');

// Filas tal como las mostró VectorPOS el 24-dic-2026 (recorrido 12)
const CAB_GEN = ['Dia', 'Total Ventas', 'Propinas', 'SubTotal', 'Descuentos', 'Ocupacion', 'Consumo Promedio', 'Tickets', 'Ticket promedio', 'Efectivo', 'NINGUNO', 'BANCOLOMBIA'];

test('ventas generales: columnas por nombre; sin columna NEQUI, Nequi es 0', () => {
  const d = L.filasVentasGenerales([CAB_GEN, ['2026-12-02', '60.000', '0', '60.000', '0', '3', '20.000', '3', '20.000', '45.000', '0', '15.000'], ['Total', '60.000']]);
  assert.deepEqual(d, [{ fecha: '2026-12-02', totalVentas: 60000, tickets: 3, efectivo: 45000, bancolombia: 15000, nequi: 0 }]);
});

test('ventas generales: si VectorPOS agrega o reordena medios de pago, cada uno sigue en su lugar', () => {
  const cab = ['Dia', 'Total Ventas', 'Propinas', 'SubTotal', 'Descuentos', 'Ocupacion', 'Consumo Promedio', 'Tickets', 'Ticket promedio', 'Efectivo', 'DATAFONO', 'NEQUI', 'BANCOLOMBIA'];
  const d = L.filasVentasGenerales([cab, ['2026-12-03', '100.000', '0', '100.000', '0', '4', '25.000', '4', '25.000', '10.000', '20.000', '30.000', '40.000']]);
  assert.deepEqual(d[0], { fecha: '2026-12-03', totalVentas: 100000, tickets: 4, efectivo: 10000, bancolombia: 40000, nequi: 30000 });
});

test('ventas por producto: «2.873» son 2.873 y «12,5» son 12,5', () => {
  const d = L.filasVentasProducto([
    ['Nombre', 'Cantidad', 'Valor', '% Descuento', 'Valor Neto', 'Impuesto', '% Cantidad', '% Valor'],
    ['ALCOHOL', '2.873', '35.469,81', '0,3700', '35.469,81', '0', '25.89%', '0.43%'],
    ['CREED SILVER', '12,5', '4.375', '0', '4.375', '0', '1%', '1%'],
  ]);
  assert.deepEqual(d.map(p => [p.nombre, p.cantidad, p.valor]), [['ALCOHOL', 2873, 35469.81], ['CREED SILVER', 12.5, 4375]]);
});

test('gastos: lee cada fila por el nombre de su columna', () => {
  const d = L.filasGastos([
    ['NombreProducto', 'Valor', 'Detalle', 'Proveedor', 'Documento', 'Medio Pago', 'Fecha', 'Hora', 'Responsable', 'sucursal', 'Opciones'],
    ['NOMINA', '60.000', 'NOMINA', 'MOISES DE ALBA', '1043666681', 'Efectivo', '2026-12-04', '16:34:39', 'MOISES DE ALBA', 'PRINCIPAL', ''],
    ['Total', '60.000'],
  ]);
  assert.deepEqual(d, [{ concepto: 'NOMINA', valor: 60000, detalle: 'NOMINA', proveedor: 'MOISES DE ALBA', documento: '1043666681', medioPago: 'Efectivo', fecha: '2026-12-04' }]);
});

test('mapaCategorias: nombre limpio (sin el HTML que trae VectorPOS) → categoría', () => {
  const { mapaCategorias } = require('../lectura-pos');
  const catalogo = [
    { Nombre: "212 VIP BLACK<span class='d-none'>null</span>", Categoria: 'ESENCIAS M', Medida: 'Gramos' },
    { Nombre: 'ENVASE SINGLER COLOR 30ML', Categoria: 'ENVASE' },
    { Nombre: 'Yara Candy Original', Categoria: 'ORIGINALES' },
    { Nombre: 'SIN CATEGORIA', Categoria: '' },
  ];
  assert.deepEqual(mapaCategorias(catalogo), {
    '212 vip black': 'ESENCIAS M',
    'envase singler color 30ml': 'ENVASE',
    'yara candy original': 'ORIGINALES',
  });
  assert.deepEqual(mapaCategorias(null), {});
});
