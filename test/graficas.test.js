const test = require('node:test');
const assert = require('node:assert/strict');
const g = require('../graficas');

// Cifras de ejemplo (no son datos del negocio)
const dias = Array.from({ length: 30 }, (_, i) => ({ fecha: `2026-12-${String(i + 1).padStart(2, '0')}`, total: 100000 + i * 20000 }));
const m = {
  ultimos30: dias, hoy: '2026-12-30', metaDiaria: 333000, diasSobreMeta30: 18, promedio30: 390000, generadoTexto: 'prueba',
  diasMes: 31, diaActual: 30, metaMensual: 10000000, proyeccion: 12000000,
  acumAnt: dias.map((_, i) => (i + 1) * 300000), acumActual: dias.map((_, i) => (i + 1) * 350000),
  nombreMesActual: 'diciembre', nombreMesAnt: 'noviembre', variacionMismaFecha: -6,
  cajeros: [{ cajero: 'A', total: 500000, tickets: 10 }], pagos: [{ nombre: 'Efectivo', valor: 700000 }, { nombre: 'Nequi', valor: 300000 }],
  horas: [{ hora: 10, promedio: 50000 }, { hora: 17, promedio: 90000 }],
  porDiaSemana: [0, 1, 2, 3, 4, 5, 6].map(d => ({ dia: d, promedio: 200000 + d * 10000 })),
  totalHoy: 680000, ticketsHoy: 9, totalMes: 10500000, pctMeta: 105, ticketPromedio: 42000, ticketsMes: 250, diasDelMes: dias,
};
const svgValido = s => { assert.match(s, /^<svg[\s\S]*<\/svg>$/); assert.doesNotMatch(s, /NaN|undefined|Infinity/); };

test('gráficas: todas dibujan un SVG válido sin NaN', () => {
  for (const t of g.TIPOS) svgValido(g._svg[t](m));
});

test('gráficas: cada barra de ventas por día lleva su valor', () => {
  const s = g._svg.ventas(m);
  for (const d of dias) assert.ok(s.includes(`>${g.compacto(d.total)}<`), `falta el valor ${g.compacto(d.total)}`);
});

test('gráficas: horas y días de la semana con todos sus valores', () => {
  const h = g._svg.horas(m);
  assert.ok(h.includes('$50 mil') && h.includes('$90 mil'));
  const s = g._svg.semana(m);
  for (const d of m.porDiaSemana) assert.ok(s.includes(g.pesosCorto(d.promedio)), g.pesosCorto(d.promedio));
});

test('gráficas: variación negativa con el signo menos tipográfico', () => {
  assert.ok(g._svg.tablero(m).includes('−6%'));
  assert.ok(g._svg.comparativo(m).includes('−6% vs'));
});

test('gráficas: compacto para barras angostas', () => {
  assert.equal(g.compacto(1250000), '1,3M');
  assert.equal(g.compacto(850000), '850k');
  assert.equal(g.compacto(-15000000), '−15M');
  assert.equal(g.compacto(900), '900');
});

test('gráficas: plata total con la cascada y sus valores', async () => {
  const p = { desde: '2025-11', ventas: 6000000, compras: 3000000, gastos: 3500000, flujo: -500000, plata: 0, falto: 500000, mercancia: 1400000, productosConValor: 20, total: 1400000 };
  const s = g._svgPlata(p);
  svgValido(s);
  for (const t of ['$1.400.000', '+$6 M', '−$3 M', '−$3,5 M', '−$500 mil', 'Faltó']) assert.ok(s.includes(t), t);
  const png = await g.dibujarPlata(p);
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
});

test('gráficas: valor del inventario por tipo y los que más valen', async () => {
  const v = { total: 1000000, conSaldo: 3, totalCatalogo: 990000, porTipo: [{ tipo: 'Esencias', valor: 700000, productos: 2 }, { tipo: 'Envases', valor: 300000, productos: 1 }],
    masValiosos: [{ nombre: 'Esencia X', valor: 400000, saldo: 100, unidad: 'gr' }, { nombre: 'Tapa & <Y>', valor: 300000, saldo: 50, unidad: 'und' }] };
  const s = g._svgInventario(v);
  svgValido(s);
  for (const t of ['$1.000.000', 'Esencias', '70%', '$400.000', 'Tapa &amp; &lt;Y&gt;']) assert.ok(s.includes(t), t);
  assert.equal((await g.dibujarInventario(v)).subarray(1, 4).toString(), 'PNG');
});

test('gráficas: el tema claro sigue disponible', () => {
  g.usarTema('claro');
  try { assert.ok(g._svg.ventas(m).includes('#ffffff')); } finally { g.usarTema('oscuro'); }
  assert.ok(g._svg.ventas(m).includes('#0B0B0C'));
});

test('gráficas: inventario con los 5 tipos los muestra todos dentro de la imagen', () => {
  const tipos = ['Esencias', 'Envases', 'Originales', 'Réplicas', 'Otros'].map((tipo, i) => ({ tipo, valor: 100000 * (5 - i), productos: i + 1 }));
  const s = g._svgInventario({ total: 1500000, conSaldo: 15, totalCatalogo: 1500000, porTipo: tipos, masValiosos: [] });
  for (const t of tipos) assert.ok(s.includes(`>${t.tipo}<`), t.tipo);
  const bordes = [...s.matchAll(/<rect x="([\d.]+)" y="128" width="([\d.]+)"/g)].map(m => +m[1] + +m[2]);
  assert.ok(Math.max(...bordes) <= 960, `se sale: ${Math.max(...bordes)}`);
});
