// Excel del cuadre: un libro con el resumen y el detalle, listo para filtrar y ordenar.
const ExcelJS = require('exceljs');

const NEGRO = 'FF111111', DORADO = 'FFC9A227', GRIS = 'FFF3F3F3';
const PESOS = '"$"#,##0;[Red]-"$"#,##0';
const NUM = '#,##0.#;[Red]-#,##0.#';

function hoja(wb, nombre, columnas, filas) {
  const ws = wb.addWorksheet(nombre, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = columnas.map(c => ({ header: c.t, key: c.k, width: c.w || 14, style: c.f ? { numFmt: c.f } : {} }));
  const cab = ws.getRow(1);
  cab.font = { bold: true, color: { argb: DORADO } };
  cab.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NEGRO } };
  cab.alignment = { vertical: 'middle' };
  cab.height = 22;
  for (const f of filas) ws.addRow(f);
  if (filas.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columnas.length } };
  return ws;
}

/** @returns {Promise<Buffer>} */
async function excelCuadre(r, b) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Chu · SALMA PERFUM';
  wb.created = new Date();
  const k = r.cifras;

  const res = wb.addWorksheet('Resumen');
  res.columns = [{ width: 44 }, { width: 18 }];
  res.addRow(['SALMA PERFUM · Cuadre de inventario']).font = { bold: true, size: 14 };
  res.addRow([`Período: ${r.periodo} · valores al costo · fuente VectorPOS`]).font = { italic: true, color: { argb: 'FF666666' } };
  res.addRow([]);
  const filas = [
    ['Stock anterior (contado antes de la primera venta)', k.stockAnterior, PESOS],
    ['Compras', k.compras, PESOS],
    ['Costo de lo vendido', k.costoVendido, PESOS],
    ['Falta (hoy contra lo que debería haber)', k.falta, PESOS],
    ['Sobra', k.sobra, PESOS],
    ['Pérdida neta', k.neto, PESOS],
    ['Pérdida neta / costo de lo vendido (%)', k.pctNeto, '0.0'],
    ['Merma de esencias (% de los gramos vendidos)', k.mermaEsencias, '0.0'],
    ['Faltantes anotados en los conteos', k.anotadoFalta, PESOS],
    ['Sobrantes anotados en los conteos', k.anotadoSobra, PESOS],
    ['Productos sin cambios escondidos en conteos', `${r.productosCuadran} de ${r.productosTotal}`, null],
    ['Productos vendidos que nunca se han contado', r.sinConteo, null],
  ];
  for (const [t, v, f] of filas) {
    const row = res.addRow([t, v]);
    if (f) row.getCell(2).numFmt = f;
    if (t === 'Pérdida neta') row.font = { bold: true };
  }
  res.addRow([]);
  res.addRow(['Por tipo', 'Falta', 'Sobra']).font = { bold: true };
  res.getColumn(3).width = 18;
  for (const t of r.tipos) { const row = res.addRow([t.tipo, t.falta, t.sobra]); row.getCell(2).numFmt = PESOS; row.getCell(3).numFmt = PESOS; }

  const tipo = p => (/original/i.test(p.nombre) ? 'Original' : p.unidad === 'gr' ? 'Esencia' : 'Envase');
  const prodCols = [
    { t: 'Producto', k: 'nombre', w: 36 }, { t: 'Tipo', k: 'tipo', w: 11 }, { t: 'Unidad', k: 'unidad', w: 8 },
    { t: 'Stock anterior', k: 'inicio', f: NUM }, { t: 'Compras', k: 'compras', f: NUM }, { t: 'Vendido', k: 'vendido', f: NUM },
    { t: 'Defectuosos', k: 'bajas', f: NUM }, { t: 'Hoy en VectorPOS', k: 'hoy', f: NUM, w: 17 },
    { t: 'Diferencia (− falta / + sobra)', k: 'ajuste', f: NUM, w: 26 }, { t: 'Costo por unidad', k: 'costoUnidad', f: PESOS, w: 16 },
    { t: 'Valor diferencia', k: 'valorAjuste', f: PESOS, w: 16 }, { t: 'Merma %', k: 'merma', f: '0.0', w: 10 },
    { t: 'Cambio sin anotar en conteos', k: 'oculto', f: NUM, w: 26 },
  ];
  const fila = p => ({ ...p, tipo: tipo(p), costoUnidad: Math.round(p.costoUnidad || 0) });
  const orden = [...b.productos].sort((x, y) => x.valorAjuste - y.valorAjuste);
  hoja(wb, 'Producto por producto', prodCols, orden.map(fila));
  hoja(wb, 'Esencias (merma)', prodCols, orden.filter(p => p.unidad === 'gr' && !/original/i.test(p.nombre)).map(fila));
  hoja(wb, 'Envases y originales', prodCols, orden.filter(p => p.unidad !== 'gr' || /original/i.test(p.nombre)).map(fila));
  hoja(wb, 'Mes por mes', [{ t: 'Mes', k: 'mes', w: 10 }, { t: 'Faltantes anotados', k: 'faltante', f: PESOS, w: 20 }, { t: 'Sobrantes anotados', k: 'sobrante', f: PESOS, w: 20 }, { t: 'Neto (+ faltó)', k: 'neto', f: PESOS, w: 18 }], r.meses);
  hoja(wb, 'Defectuosos', [{ t: 'Fecha', k: 'fecha', w: 12 }, { t: 'Producto', k: 'nombre', w: 36 }, { t: 'Cantidad', k: 'cantidad', f: NUM }, { t: 'Unidad', k: 'unidad', w: 8 }, { t: 'Valor', k: 'valor', f: PESOS }], b.bajas);
  hoja(wb, 'Para corregir', [{ t: 'Qué pasa', k: 'tipo', w: 24 }, { t: 'Producto', k: 'producto', w: 34 }, { t: 'Fecha', k: 'fecha', w: 12 }, { t: 'Detalle', k: 'detalle', w: 80 }], r.corregir);
  for (const ws of wb.worksheets) ws.eachRow((row, n) => { if (n > 1 && n % 2 === 0 && ws.name !== 'Resumen') row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: GRIS } }; });
  return Buffer.from(await wb.xlsx.writeBuffer());
}


/** Libro de cuentas: resultado mes por mes y la lista de lo que falta por arreglar. */
async function excelCuentas(lista, pendientes) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Chu · SALMA PERFUM';
  wb.created = new Date();
  hoja(wb, 'Cuenta mes por mes', [
    { t: 'Mes', k: 'mes', w: 10 }, { t: 'Ventas', k: 'ventas', f: PESOS }, { t: 'Costo de lo vendido', k: 'costoVendido', f: PESOS, w: 18 },
    { t: 'Margen', k: 'margenBruto', f: PESOS }, { t: 'Michell', k: 'michell', f: PESOS }, { t: 'Moisés', k: 'moises', f: PESOS },
    { t: 'Días Moisés', k: 'diasMoises', w: 11 }, { t: 'Otra nómina', k: 'nominaOtro', f: PESOS }, { t: 'Arriendo y adm.', k: 'arriendo', f: PESOS, w: 16 },
    { t: 'Otros gastos', k: 'otros', f: PESOS }, { t: 'Faltantes inventario', k: 'faltanteNeto', f: PESOS, w: 19 },
    { t: 'Resultado con lo anotado', k: 'resultadoAnotado', f: PESOS, w: 22 }, { t: 'Pagos fijos sin anotar', k: 'totalPendiente', f: PESOS, w: 21 },
    { t: 'De tu bolsillo (gasto)', k: 'gastosBolsillo', f: PESOS, w: 20 },
    { t: 'Plata tuya', k: 'plataTuya', f: PESOS, w: 14 }, { t: 'Resultado real', k: 'resultadoReal', f: PESOS, w: 16 },
  ], lista.map(c => ({ ...c, ...c.gastos, diasMoises: c.moises.dias, mes: c.cerrado ? c.mes : `${c.mes} (al día ${c.dias})` })));
  const filas = [];
  for (const g of pendientes.grupos) for (const i of g.items) filas.push({ grupo: g.titulo, detalle: i.texto, valor: i.valor ?? null });
  hoja(wb, 'Lo que falta', [{ t: 'Qué', k: 'grupo', w: 38 }, { t: 'Detalle', k: 'detalle', w: 100 }, { t: 'Valor', k: 'valor', f: PESOS }], filas);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

module.exports = { excelCuadre, excelCuentas };
