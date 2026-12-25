const test = require('node:test');
const assert = require('node:assert');
const { armarCuentaMes, textoCuentaMes, arriendoDe, alertaFijos, mesDePregunta, esPreguntaCuenta } = require('../cuenta-mes');

const G = (fecha, concepto, valor, proveedor = '', detalle = '') => ({ fecha, concepto, valor, proveedor, detalle });

// Noviembre 2026 como en VectorPOS: Michell solo con la primera quincena anotada
const noviembre = () => armarCuentaMes({
  mes: '2026-11', hoy: '2026-12-25',
  ventas: 2633250, costoVendido: 1005313, faltanteNeto: 503571,
  diasMoises: 13,
  gastos: [
    G('2026-11-13', 'NOMINA', 480000, 'MICHELL INFANTE', 'primera quincena de noviembre'),
    G('2026-11-05', 'NOMINA', 60000, 'MOISES DE ALBA', 'nomina de hoy'),
    G('2026-11-06', 'NOMINA', 695000, 'MOISES DE ALBA', 'pago acumulado'),
    G('2026-11-23', 'ARRENDAMIENTO LOCAL', 627000, 'ARRENDADOR', 'arriendo mes diciembre'),
    G('2026-11-10', 'ELEMENTOS DE ASEO', 18000, 'VARIOS', 'jabón'),
    G('2026-10-30', 'NOMINA', 400000, 'MICHELL INFANTE', 'de otro mes'),
  ],
});

test('arriendo: 600 mil al inicio, 627 mil después y 1.474.000 con los 2 locales', () => {
  assert.equal(arriendoDe('2025-12'), 600000);
  assert.equal(arriendoDe('2026-05'), 627000);
  assert.equal(arriendoDe('2026-12'), 1474000);
  assert.equal(arriendoDe('2027-03'), 1474000);
});

test('cuenta del mes: agrupa gastos del mes y saca margen y resultado', () => {
  const c = noviembre();
  assert.equal(c.gastos.michell, 480000);
  assert.equal(c.gastos.moises, 755000);
  assert.equal(c.gastos.arriendo, 627000);
  assert.equal(c.gastos.otros, 18000);
  assert.equal(c.gastos.total, 1880000);
  assert.equal(c.margenBruto, 2633250 - 1005313);
  assert.equal(Math.round(c.pctMargen), 62);
  // ventas − costo − gastos anotados − faltantes de inventario
  assert.equal(c.resultadoAnotado, 2633250 - 1005313 - 1880000 - 503571);
  assert.equal(c.cerrado, true);
});

test('mes cerrado: el sueldo de Michell que no está en VectorPOS lo pagó el dueño de su bolsillo', () => {
  const c = noviembre();
  assert.equal(c.pendientes.some(p => p.quien === 'Michell'), false);
  const m = c.deTuBolsillo.find(b => b.quien === 'Michell');
  assert.equal(m.valor, 520000);
  assert.equal(m.tipo, 'gasto');
  assert.equal(c.pendientes.some(p => p.quien === 'Arriendo'), false);
  assert.equal(c.resultadoReal, c.resultadoAnotado - 520000);
  assert.equal(c.plataTuya, 520000);
});

test('aguinaldos y compra pagados de tu bolsillo en diciembre', () => {
  const aportes = [
    { mes: '2026-12', quien: 'Michell', concepto: 'Aguinaldo', valor: 500000, tipo: 'gasto' },
    { mes: '2026-12', quien: 'Moisés', concepto: 'Aguinaldo', valor: 500000, tipo: 'gasto' },
    { mes: '2026-12', quien: 'CALEÑO PROVEEDOR', concepto: 'Compra de esencias y envases', valor: 2215320, tipo: 'compra' },
    { mes: '2026-11', quien: 'Otro', concepto: 'otro mes', valor: 999, tipo: 'gasto' },
  ];
  const c = armarCuentaMes({ mes: '2026-12', hoy: '2026-12-25', ventas: 4644000, costoVendido: 1590620, gastos: [G('2026-12-15', 'ARRENDAMIENTO', 1474000)], aportes });
  // mes en curso: Michell sigue pendiente (falta anotar o pagar)
  assert.equal(c.pendientes.find(p => p.quien === 'Michell').falta, 1000000);
  assert.equal(c.gastosBolsillo, 1000000);              // los aguinaldos son gasto
  assert.equal(c.plataTuya, 1000000 + 2215320);          // la compra es plata tuya pero no gasto (queda en inventario)
  assert.equal(c.resultadoReal, c.resultadoAnotado - 1000000 - 1000000);
  const t = textoCuentaMes(c);
  assert.match(t, /bolsillo/i);
  assert.match(t, /Aguinaldo/);
  assert.match(t, /2\.215\.320/);
});

test('los aportes de diciembre 2026 están registrados (aguinaldos y compra de noviembre)', () => {
  const { APORTES } = require('../cuenta-mes');
  const dic = APORTES.filter(a => a.mes === '2026-12');
  assert.equal(dic.filter(a => /aguinaldo/i.test(a.concepto)).reduce((t, a) => t + a.valor, 0), 1000000);
  assert.ok(dic.some(a => a.tipo === 'compra' && a.valor === 2215320));
});

test('Moisés: se compara con sus días como cajero a $60.000, sin sumarlo como pendiente', () => {
  const c = noviembre();
  assert.equal(c.moises.dias, 13);
  assert.equal(c.moises.esperado, 780000);
  assert.equal(c.pendientes.some(p => p.quien === 'Moisés'), false);
});

test('punto de equilibrio con los gastos fijos del mes y el margen', () => {
  const c = noviembre();
  const fijos = 1000000 + 780000 + 627000 + 18000;
  assert.equal(c.fijosMes, fijos);
  assert.equal(c.equilibrio, Math.round(fijos / (c.pctMargen / 100)));
  assert.equal(c.equilibrioDia, Math.round(c.equilibrio / 30));
});

test('arriendo anotado de más: avisa posible doble registro', () => {
  const c = armarCuentaMes({
    mes: '2026-12', hoy: '2026-12-25', ventas: 4644000, costoVendido: 1590620, faltanteNeto: 575157, diasMoises: 13,
    gastos: [
      G('2026-12-13', 'ARRENDAMIENTO LOCAL', 470000, 'VARIOS', 'Administración del local'),
      G('2026-12-14', 'ARRENDAMIENTO LOCAL', 1000000, 'ARRENDADOR', 'arriendo de 2 locales'),
      G('2026-12-18', 'ARRENDAMIENTO LOCAL', 1000000, 'VARIOS', 'Arriendo del local (14 dic)'),
    ],
  });
  assert.equal(c.cerrado, false);
  assert.equal(c.dias, 25);
  assert.ok(c.avisos.some(a => /arriendo/i.test(a) && /dos veces|de más/i.test(a)));
  // mes en curso: proyección de ventas al ritmo de hoy
  assert.equal(c.proyeccionVentas, Math.round(4644000 / 25 * 31));
  // Michell sin nada anotado aún en diciembre: pendiente completo
  assert.equal(c.pendientes.find(p => p.quien === 'Michell').falta, 1000000);
});

test('texto: muestra ventas, gastos, resultado real y lo que falta para no perder', () => {
  const t = textoCuentaMes(noviembre());
  assert.match(t, /CUENTA DEL MES/);
  assert.match(t, /noviembre 2026/i);
  assert.match(t, /Ventas/);
  assert.match(t, /Michell/);
  assert.match(t, /520\.000/);
  assert.match(t, /equilibrio|no perder/i);
});

test('alerta de pagos fijos: el 16 sin quincena de Michell, y fin de mes sin el mes completo', () => {
  const base = { mes: '2026-12', ventas: 1, costoVendido: 0, faltanteNeto: 0, diasMoises: 0 };
  const sinNada = armarCuentaMes({ ...base, hoy: '2026-12-16', gastos: [] });
  assert.match(alertaFijos(sinNada, '2026-12-16'), /Michell/);
  assert.match(alertaFijos(sinNada, '2026-12-16'), /Arriendo/);
  const soloQuincena = armarCuentaMes({ ...base, hoy: '2026-12-16', gastos: [G('2026-12-15', 'NOMINA', 500000, 'MICHELL INFANTE')] });
  assert.match(alertaFijos(soloQuincena, '2026-12-16'), /Arriendo/);
  assert.doesNotMatch(alertaFijos(soloQuincena, '2026-12-16'), /Michell/);
  const conQuincena = armarCuentaMes({ ...base, hoy: '2026-12-16', gastos: [G('2026-12-15', 'NOMINA', 500000, 'MICHELL INFANTE'), G('2026-12-15', 'ARRENDAMIENTO LOCAL', 1474000)] });
  assert.equal(alertaFijos(conQuincena, '2026-12-16'), null);
  const finMes = armarCuentaMes({ ...base, hoy: '2026-12-31', gastos: [G('2026-12-15', 'NOMINA', 500000, 'MICHELL INFANTE')] });
  assert.match(alertaFijos(finMes, '2026-12-31'), /Michell/);
  assert.equal(alertaFijos(conQuincena, '2026-12-10'), null);
});

test('preguntas: reconoce la cuenta del mes y el mes pedido', () => {
  assert.ok(esPreguntaCuenta('cuenta del mes'));
  assert.ok(esPreguntaCuenta('cuánto me quedó en noviembre'));
  assert.ok(esPreguntaCuenta('cuál es el punto de equilibrio'));
  assert.ok(esPreguntaCuenta('ganancia de octubre'));
  assert.ok(!esPreguntaCuenta('cuadre del mes'));
  assert.ok(!esPreguntaCuenta('ventas de hoy'));
  assert.ok(!esPreguntaCuenta('cuál es la ganancia de un perfume de 100ml'));
  assert.equal(mesDePregunta('cuenta del mes', '2026-12-25'), '2026-12');
  assert.equal(mesDePregunta('cuánto me quedó en noviembre', '2026-12-25'), '2026-11');
  assert.equal(mesDePregunta('ganancia de diciembre', '2027-01-05'), '2026-12');
  assert.equal(mesDePregunta('cuenta del mes pasado', '2026-12-25'), '2026-11');
});

const { datosDelMes, listaPendientes, textoPendientes } = require('../cuenta-mes');

test('datos del mes: costo de lo vendido de las filas y faltante neto de los conteos', () => {
  const M = (fecha, concepto, cant, costo) => ['1', 'X', String(cant), concepto, '', 'Admin', fecha, '10:00', String(costo), '1'];
  const r = datosDelMes({
    movimientos: [M('2026-11-02', 'Producto Vendido', -2, 5000), M('2026-11-20', 'Producto Vendido', -1, 2500), M('2026-10-30', 'Producto Vendido', -1, 9999), M('2026-11-05', 'Compra', 10, 1000)],
    porMes: [{ mes: '2026-11', faltante: 510614, sobrante: 7043 }, { mes: '2026-10', faltante: 1, sobrante: 0 }],
    mes: '2026-11',
  });
  assert.equal(r.costoVendido, 7500);
  assert.equal(r.faltanteNeto, 503571);
});

test('lo que falta: pagos sin anotar, para corregir, productos sin contar y merma alta', () => {
  const cuentas = [
    armarCuentaMes({ mes: '2026-10', hoy: '2026-12-25', ventas: 1, gastos: [G('2026-10-14', 'NOMINA', 400000, 'MICHELL INFANTE'), G('2026-10-23', 'ARRENDAMIENTO', 627000)] }),
    armarCuentaMes({ mes: '2026-11', hoy: '2026-12-25', ventas: 1, gastos: [G('2026-11-13', 'NOMINA', 1000000, 'MICHELL INFANTE'), G('2026-11-23', 'ARRENDAMIENTO', 627000)] }),
  ];
  const p = listaPendientes({
    cuentas, hoy: '2026-12-25',
    corregir: [{ tipo: 'Conteo negativo', producto: '212 VIP BLACK', fecha: '2026-08-16', detalle: 'quedó en −50 gr' }],
    productos: [
      { nombre: 'ALCOHOL', unidad: 'gr', hoy: 29000, costoUnidad: 12.7, merma: 1 },
      { nombre: 'YARA ORIGINAL', unidad: 'uds', hoy: 2, costoUnidad: 133913, merma: null },
      { nombre: 'CONTADO HOY', unidad: 'uds', hoy: 5, costoUnidad: 1000, merma: null },
      { nombre: 'OMBRE NOMADE', unidad: 'gr', hoy: 100, costoUnidad: 246, merma: 124.2 },
    ],
    ultimoConteo: { 'ALCOHOL': '2025-11-13', 'CONTADO HOY': '2026-12-20', 'OMBRE NOMADE': '2026-12-20' },
  });
  const grupo = (t) => p.grupos.find(g => g.clave === t);
  // octubre ya cerró: lo que falta de Michell lo pagó el dueño, no es algo por arreglar
  assert.equal(grupo('pagos').total, 0);
  assert.equal(cuentas[0].deTuBolsillo[0].valor, 600000);
  assert.equal(grupo('corregir').items.length, 1);
  assert.deepEqual(grupo('contar').items.map(i => i.nombre), ['ALCOHOL', 'YARA ORIGINAL']);
  assert.match(grupo('contar').items[1].texto, /nunca/);
  assert.deepEqual(grupo('merma').items.map(i => i.nombre), ['OMBRE NOMADE']);
  const t = textoPendientes(p);
  assert.match(t, /LO QUE FALTA/);
  assert.match(t, /ALCOHOL/);
});

test('gráfica: lo que quedó cada mes en PNG', async () => {
  const { dibujarResultado } = require('../graficas');
  const png = await dibujarResultado([noviembre(), armarCuentaMes({ mes: '2026-12', hoy: '2026-12-25', ventas: 4644000, costoVendido: 1590620, gastos: [] })]);
  assert.ok(Buffer.isBuffer(png) && png.slice(1, 4).toString() === 'PNG');
});

test('Excel de cuentas: mes por mes y lo que falta', async () => {
  const ExcelJS = require('exceljs');
  const { excelCuentas } = require('../cuadre-excel');
  const lista = [noviembre(), armarCuentaMes({ mes: '2026-12', hoy: '2026-12-25', ventas: 1, gastos: [] })];
  const p = listaPendientes({ cuentas: lista, hoy: '2026-12-25', corregir: [], productos: [], ultimoConteo: {} });
  const buf = await excelCuentas(lista, p);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf);
  assert.deepEqual(wb.worksheets.map(w => w.name), ['Cuenta mes por mes', 'Lo que falta']);
  const ws = wb.getWorksheet('Cuenta mes por mes');
  assert.equal(ws.getRow(1).getCell(1).value, 'Mes');
  assert.equal(ws.getRow(2).getCell(2).value, 2633250);
  const ultima = ws.getRow(2).values.slice(-1)[0];
  assert.equal(ultima, noviembre().resultadoReal);
  const titulos = ws.getRow(1).values;
  assert.ok(titulos.includes('De tu bolsillo (gasto)') && titulos.includes('Plata tuya'));
  assert.equal(ws.getRow(2).getCell(titulos.indexOf('Plata tuya')).value, 520000);
  assert.equal(wb.getWorksheet('Lo que falta').getRow(2).getCell(1).value, 'Pagos sin anotar o anotados de más');
});

test('preguntas: «lo que falta» y la auditoría', () => {
  const { esPreguntaPendientes } = require('../cuenta-mes');
  for (const t of ['lo que falta', 'qué falta por arreglar', 'Que falta por anotar?', 'pendientes', 'auditoría', 'audita las cuentas', 'qué hay que corregir'])
    assert.ok(esPreguntaPendientes(t), t);
  for (const t of ['qué falta en inventario', 'qué productos faltan', 'cuenta del mes'])
    assert.ok(!esPreguntaPendientes(t), t);
});

test('auditoría: costo mayor que las ventas se marca como costo sospechoso', () => {
  const c = armarCuentaMes({ mes: '2025-12', hoy: '2026-12-25', ventas: 6898000, costoVendido: 9263428, gastos: [] });
  assert.ok(c.avisos.some(a => /costo/i.test(a) && /VectorPOS/.test(a)));
  assert.equal(c.costoSospechoso, true);
  assert.equal(noviembre().costoSospechoso, false);
});

test('sueldo de Michell por fechas: si antes ganaba menos, no se cuenta como faltante', () => {
  const { FIJOS, michellDe } = require('../cuenta-mes');
  const antes = FIJOS.michell;
  FIJOS.michell = [{ desde: '2025-01', valor: 800000 }, { desde: '2026-09', valor: 1000000 }];
  try {
    assert.equal(michellDe('2026-02'), 800000);
    assert.equal(michellDe('2026-10'), 1000000);
    const feb = armarCuentaMes({ mes: '2026-02', hoy: '2026-12-25', ventas: 1, gastos: [G('2026-02-25', 'NOMINA', 800000, 'MICHELL INFANTE'), G('2026-02-27', 'ARRENDAMIENTO', 627000)] });
    assert.equal(feb.pendientes.length, 0);
  } finally { FIJOS.michell = antes; }
});

test('auditoría: costo absurdo del alcohol ($800 el gr) se corrige con el costo de compra ($9)', () => {
  const M = (fecha, nombre, concepto, cant, costo) => ['1', nombre, String(cant), concepto, '', 'Admin', fecha, '10:00', String(costo), '1'];
  const movimientos = [
    M('2025-10-20', 'ALCOHOL', 'Compra', 20000, 9), M('2026-02-01', 'ALCOHOL', 'Compra', 20000, 9), M('2026-05-01', 'ALCOHOL', 'Compra', 20000, 10),
    M('2025-12-10', 'ALCOHOL', 'Producto Vendido', -180, 144000), // 800 el gr: absurdo
    M('2025-12-11', 'ALCOHOL', 'Producto Vendido', -100, 900),    // 9 el gr: normal
    M('2025-12-12', 'TAPA BALA 50ML', 'Producto Vendido', -1, 5000),
  ];
  const r = datosDelMes({ movimientos, porMes: [], mes: '2025-12' });
  assert.equal(r.costoVendido, 180 * 9 + 900 + 5000);
  assert.equal(r.correcciones.length, 1);
  assert.equal(r.correcciones[0].nombre, 'ALCOHOL');
  assert.equal(r.correcciones[0].antes, 144000);
  assert.equal(r.correcciones[0].despues, 1620);
  const c = armarCuentaMes({ mes: '2025-12', hoy: '2026-12-25', ventas: 100000, gastos: [], ...r });
  assert.ok(c.avisos.some(a => /ALCOHOL/.test(a) && /corregido/i.test(a)));
});

test('total de plata tuya desde el inicio', () => {
  const { totalBolsillo } = require('../cuenta-mes');
  const c = [noviembre(), armarCuentaMes({ mes: '2026-12', hoy: '2026-12-25', ventas: 1, gastos: [] })];
  const t = totalBolsillo(c);
  assert.equal(t.total, 520000 + 1000000 + 2215320);
  assert.equal(t.gastos, 520000 + 1000000);
  assert.equal(t.compras, 2215320);
});

test('asesor: recomendaciones ordenadas por plata, con cifras concretas', () => {
  const { consejosFinancieros } = require('../cuenta-mes');
  const prev = ['2026-09', '2026-10', '2026-11'].map(mes => armarCuentaMes({ mes, hoy: '2026-12-25', ventas: 4000000, costoVendido: 1400000, gastos: [G(`${mes}-15`, 'ARRENDAMIENTO', 627000), G(`${mes}-15`, 'NOMINA', 1000000, 'MICHELL')] }));
  const dic = armarCuentaMes({
    mes: '2026-12', hoy: '2026-12-25', ventas: 4000000, costoVendido: 1720000, faltanteNeto: 575157, diasMoises: 13,
    gastos: [G('2026-12-15', 'ARRENDAMIENTO', 1474000), G('2026-12-15', 'NOMINA', 600000, 'MOISES')],
    aportes: [{ mes: '2026-12', quien: 'Michell', concepto: 'Aguinaldo', valor: 500000, tipo: 'gasto' }],
  });
  const k = consejosFinancieros(dic, prev);
  assert.ok(k.length >= 4 && k.length <= 5);
  const claves = k.map(x => x.clave);
  for (const c of ['equilibrio', 'arriendo', 'faltantes', 'margen', 'bolsillo']) assert.ok(claves.includes(c), c);
  for (let i = 1; i < k.length; i++) assert.ok(k[i - 1].impacto >= k[i].impacto);
  const eq = k.find(x => x.clave === 'equilibrio');
  assert.match(eq.texto, /por día/);
  const arr = k.find(x => x.clave === 'arriendo');
  assert.match(arr.texto, /\d+%/);
  // Es un solo local más grande (dos espacios unidos, dos dueños), no dos locales
  assert.doesNotMatch(arr.texto, /segundo local|dos locales|2 locales/i);
  assert.match(arr.texto, /el local es más grande/);
  assert.match(arr.texto, /dos dueños/);
  assert.match(arr.texto, /vender al menos \$[\d.]+ más al mes/);
  const mg = k.find(x => x.clave === 'margen');
  assert.match(mg.texto, /65%.*57%|bajó/);
  // un mes sano no inventa problemas
  const sano = armarCuentaMes({ mes: '2026-05', hoy: '2026-12-25', ventas: 9000000, costoVendido: 3000000, gastos: [G('2026-05-15', 'ARRENDAMIENTO', 627000), G('2026-05-15', 'NOMINA', 1000000, 'MICHELL')] });
  const ks = consejosFinancieros(sano, []);
  assert.ok(ks.every(x => x.clave !== 'equilibrio' && x.clave !== 'faltantes'));
  assert.ok(ks.some(x => x.clave === 'bien'));
  assert.match(textoCuentaMes({ ...dic, consejos: k }), /Lo que te recomiendo/);
});
