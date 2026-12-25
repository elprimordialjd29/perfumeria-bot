const test = require('node:test');
const assert = require('node:assert/strict');
const { resumenCuadre } = require('../cuadre');

const H = {
  desde: '2025-11-05', valorAnterior: 1000, valorCompras: 2000, costoVendido: 3000, totalFaltante: 500, totalSobrante: 100,
  porMes: [{ mes: '2025-11', faltante: 100, sobrante: 300 }, { mes: '2025-12', faltante: 400, sobrante: 0 }],
  raros: [{ nombre: 'HONOR AND GLORY ORIGINAL', cantidad: 286, unidad: 'uds', fecha: '2026-07-28', valor: 31886426, valorReal: 71500 }],
  conteosNegativos: [{ nombre: '212 VIP BLACK', cantidad: -50, unidad: 'gr', fecha: '2026-08-16' }],
  ventasSinInventario: [{ nombre: 'VALENTINO UOMO BIR', cantidad: 344, valor: 1 }], sinConteo: 3, noCuadran: [], revisados: 2,
};
const P = (nombre, unidad, ajuste, costo, vendido, oculto = 0) => ({ nombre, unidad, ajuste, valorAjuste: Math.round(ajuste * costo), vendido, oculto, cuadra: !oculto, merma: unidad === 'gr' && vendido ? Math.round(Math.max(0, -ajuste) / vendido * 1000) / 10 : null, inicio: 0, compras: 0, bajas: 0, hoy: 0, costoUnidad: costo });
const B = {
  mermaMax: 3, mermaTotal: 10, totalFalta: 9000, totalSobra: 400, cuadran: 2, sinRegistrar: [],
  porTipo: { esencias: { falta: 4000, sobra: 400 }, envases: { falta: 5000, sobra: 0 }, originales: { falta: 0, sobra: 0 } },
  productos: [P('HONOR AND GLORY ORIGINAL', 'uds', -309, 250, 165), P('TAPA BALA 50ML', 'uds', -1, 5000, 37), P('OMBRE NOMADE', 'gr', -20, 200, 100), P('CREED SILVER', 'gr', 2, 200, 500)],
  bajas: [{ nombre: 'PERFUMERO 5ML', cantidad: 6, unidad: 'uds', fecha: '2026-01-02', valor: 13000 }],
};

test('resumenCuadre: cifras, meses con neto, tipos y los que más faltan', () => {
  const r = resumenCuadre(H, B, { hasta: '2026-12-24' });
  assert.equal(r.periodo, '2025-11-05 → 2026-12-24');
  assert.deepEqual(r.cifras, { stockAnterior: 1000, compras: 2000, costoVendido: 3000, falta: 9000, sobra: 400, neto: 8600, pctNeto: 286.7, mermaEsencias: 10, anotadoFalta: 500, anotadoSobra: 100 });
  assert.deepEqual(r.meses, [{ mes: '2025-11', etiqueta: 'nov 25', faltante: 100, sobrante: 300, neto: -200 }, { mes: '2025-12', etiqueta: 'dic 25', faltante: 400, sobrante: 0, neto: 400 }]);
  assert.deepEqual(r.tipos.map(t => [t.tipo, t.falta, t.sobra]), [['Esencias', 4000, 400], ['Envases', 5000, 0], ['Originales', 0, 0]]);
  assert.deepEqual(r.top.map(t => [t.nombre, t.cantidad, t.unidad, t.valor]), [['TAPA BALA 50ML', 1, 'uds', 5000], ['OMBRE NOMADE', 20, 'gr', 4000]]);
  assert.equal(r.corregir.length, 3);
});

test('graficas del cuadre: tres PNG', async () => {
  const { dibujarCuadre, TIPOS_CUADRE } = require('../graficas');
  const r = resumenCuadre(H, B, { hasta: '2026-12-24' });
  assert.deepEqual(TIPOS_CUADRE, ['meses', 'tipos', 'top']);
  for (const t of TIPOS_CUADRE) {
    const png = await dibujarCuadre(t, r);
    assert.equal(png.subarray(1, 4).toString(), 'PNG', t);
  }
});

test('excelCuadre: libro con hojas de resumen, productos, meses y para corregir', async () => {
  const ExcelJS = require('exceljs');
  const { excelCuadre } = require('../cuadre-excel');
  const buf = await excelCuadre(resumenCuadre(H, B, { hasta: '2026-12-24' }), B);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  assert.deepEqual(wb.worksheets.map(w => w.name), ['Resumen', 'Producto por producto', 'Esencias (merma)', 'Envases y originales', 'Mes por mes', 'Defectuosos', 'Para corregir']);
  const prod = wb.getWorksheet('Producto por producto');
  assert.equal(prod.getRow(1).getCell(1).value, 'Producto');
  assert.equal(prod.rowCount, 5);
  const res = wb.getWorksheet('Resumen');
  const valores = []; res.eachRow(r => valores.push(r.values.slice(1)));
  assert.ok(valores.some(v => v[0] === 'Pérdida neta' && v[1] === 8600));
});
