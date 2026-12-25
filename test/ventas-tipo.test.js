const test = require('node:test');
const assert = require('node:assert/strict');
const { agruparPorTipo, textoPorTipo } = require('../ventas-tipo');

// Ventas reales del 24-dic-2026 (parte) y su categoría en el inventario de VectorPOS
const INV = [
  { nombre: 'ENVASE SINGLER COLOR 30ML', categoria: 'ENVASE', medida: 'u' },
  { nombre: 'TAPA PLANA 50 ML', categoria: 'ENVASE', medida: 'u' },
  { nombre: 'ILMIN FEMME', categoria: 'ESENCIAS', medida: 'gr' },
  { nombre: 'YUM BOUJEE MARSHMELLOW', categoria: 'ESENCIAS F', medida: 'gr' },
  { nombre: 'CLUB DE NUIT', categoria: 'ESENCIAS U', medida: 'gr' },
  { nombre: 'ALCOHOL', categoria: 'INSUMOS VARIOS', medida: 'gr' },
  { nombre: 'MANDARIN SKY ORIGINAL', categoria: 'ORIGINALES', medida: 'u' },
];
const VENTAS = [
  { nombre: 'ENVASE SINGLER COLOR 30ML', cantidad: 21, valor: 217400 },
  { nombre: 'TAPA PLANA 50 ML', cantidad: 3, valor: 58750 },
  { nombre: 'RECARGA 30ML', cantidad: 4, valor: 22560 },
  { nombre: 'ILMIN FEMME', cantidad: 40, valor: 14000 },
  { nombre: 'YUM BOUJEE MARSHMELLOW', cantidad: 30, valor: 10500 },
  { nombre: 'CLUB DE NUIT', cantidad: 15, valor: 5250 },
  { nombre: 'PREPARACIÓN SINGLER COLOR 30ML', cantidad: 2, valor: 7200 },
  { nombre: 'ALCOHOL', cantidad: 35, valor: 350 },
  { nombre: 'MANDARIN SKY ORIGINAL', cantidad: 1, valor: 138333 },
];

test('agrupa cada artículo con los de su tipo; las esencias M, F y U van juntas', () => {
  const g = agruparPorTipo(VENTAS, INV);
  assert.deepEqual(g.map(x => [x.tipo, x.cantidad, x.unidad, x.valor]), [
    ['Envases', 24, 'uds', 276150],
    ['Originales', 1, 'uds', 138333],
    ['Recargas y preparaciones', 6, 'uds', 29760],
    ['Esencias', 85, 'gr', 29750],
    ['Insumos', 35, 'gr', 350],
  ]);
  assert.deepEqual(g.find(x => x.tipo === 'Esencias').productos.map(p => p.nombre), ['ILMIN FEMME', 'YUM BOUJEE MARSHMELLOW', 'CLUB DE NUIT']);
});

test('la suma de los tipos es exactamente el total vendido: no se esconde ni se reparte nada', () => {
  const g = agruparPorTipo(VENTAS, INV);
  assert.equal(g.reduce((s, x) => s + x.valor, 0), VENTAS.reduce((s, x) => s + x.valor, 0));
  assert.equal(g.reduce((s, x) => s + x.productos.length, 0), VENTAS.length);
});

test('un artículo que no está en el inventario ni es recarga/preparación va a «Otros», no se adivina', () => {
  const g = agruparPorTipo([{ nombre: 'BOLSA REGALO', cantidad: 2, valor: 4000 }], INV);
  assert.deepEqual(g.map(x => [x.tipo, x.valor]), [['Otros', 4000]]);
});

test('texto pro: resumen con barras por categoría, cada categoría con su %, artículos con cantidad y valor, y total', () => {
  const t = textoPorTipo(agruparPorTipo(VENTAS, INV));
  // Resumen: barra de 10, %, ícono, categoría y valor (276.150 / 474.343 = 58%)
  assert.match(t, /\*POR CATEGORÍA\*\n▰▰▰▰▰▰▱▱▱▱ 58% · 🫙 Envases · \$276\.150\n▰▰▰▱▱▱▱▱▱▱ 29% · 💎 Originales · \$138\.333\n/);
  assert.match(t, /▱▱▱▱▱▱▱▱▱▱ <1% · ⚗️ Insumos · \$350\n/);
  // Detalle de una categoría
  assert.match(t, /━+\n🫙 \*ENVASES\* · \$276\.150 · 58%\n_24 uds · 2 productos_\n🥇 \*ENVASE SINGLER COLOR 30ML\* — 21 uds · \$217\.400\n🥈 \*TAPA PLANA 50 ML\* — 3 uds · \$58\.750\n/);
  assert.match(t, /💎 \*ORIGINALES\* · \$138\.333 · 29%\n_1 ud · 1 producto_\n🥇 \*MANDARIN SKY ORIGINAL\* — 1 ud · \$138\.333\n/);
  assert.match(t, /💧 \*ESENCIAS\* · \$29\.750 · 6%\n_85 gr · 3 productos_\n🥇 \*ILMIN FEMME\* — 40 gr · \$14\.000\n🥈 \*YUM BOUJEE MARSHMELLOW\* — 30 gr · \$10\.500\n🥉 \*CLUB DE NUIT\* — 15 gr · \$5\.250\n/);
  assert.match(t, /━+\n💰 \*TOTAL: \$474\.343\*\n$/);
  // Del 4 en adelante, número simple
  const muchos = Array.from({ length: 5 }, (_, i) => ({ nombre: `E${i}`, cantidad: 100 - i, valor: 1 }));
  // Dentro de cada categoría, del que más dinero dejó al que menos (como las categorías)
  const orden = agruparPorTipo([{ nombre: 'TAPA PLANA 10 ML', cantidad: 4, valor: 13550 }, { nombre: 'TAPA PLANA 50 ML', cantidad: 3, valor: 58750 }], [{ nombre: 'TAPA PLANA 10 ML', categoria: 'ENVASE' }, { nombre: 'TAPA PLANA 50 ML', categoria: 'ENVASE' }]);
  assert.deepEqual(orden[0].productos.map(p => p.nombre), ['TAPA PLANA 50 ML', 'TAPA PLANA 10 ML']);
  const t2 = textoPorTipo(agruparPorTipo(muchos, muchos.map(m => ({ nombre: m.nombre, categoria: 'ESENCIAS' }))));
  assert.match(t2, /🥉 \*E2\* — 98 gr · \$1\n4\. \*E3\* — 97 gr · \$1\n5\. \*E4\* — 96 gr · \$1\n/);
});

test('«adicional gramo» son gramos de esencia; splash y aerosol son originales', () => {
  const g = agruparPorTipo([
    { nombre: 'ADICIONAL GRAMO 9PM REBEL', cantidad: 5, valor: 5000 },
    { nombre: 'SPLASH VICTORIA', cantidad: 1, valor: 45000 },
    { nombre: 'RECARGA 50ML', cantidad: 1, valor: 11000 },
  ], [{ nombre: 'SPLASH VICTORIA', categoria: 'SPLASH' }]);
  assert.deepEqual(g.map(x => [x.tipo, x.cantidad, x.unidad]), [['Originales', 1, 'uds'], ['Recargas y preparaciones', 1, 'uds'], ['Esencias', 5, 'gr']]);
});

test('con el catálogo real de VectorPOS (nombres con HTML) los envases van en uds y las esencias en gr', () => {
  const { mapaCategorias } = require('../lectura-pos');
  const { agruparPorTipo, textoPorTipo } = require('../ventas-tipo');
  const mapa = mapaCategorias([
    { Nombre: "212 VIP BLACK<span class='d-none'>null</span>", Categoria: 'ESENCIAS M' },
    { Nombre: "ENVASE SINGLER COLOR 30ML<span class='d-none'>null</span>", Categoria: 'ENVASE' },
    { Nombre: "YARA CANDY ORIGINAL<span class='d-none'>null</span>", Categoria: 'ORIGINALES' },
  ]);
  const inv = Object.entries(mapa).map(([nombre, categoria]) => ({ nombre, categoria }));
  const txt = textoPorTipo(agruparPorTipo([
    { nombre: 'ENVASE SINGLER COLOR 30ML', cantidad: 21, valor: 217400 },
    { nombre: 'YARA CANDY ORIGINAL', cantidad: 1, valor: 200000 },
    { nombre: '212 VIP BLACK', cantidad: 15, valor: 5250 },
  ], inv));
  assert.match(txt, /ENVASE SINGLER COLOR 30ML\* — 21 uds/);
  assert.match(txt, /212 VIP BLACK\* — 15 gr/);
  assert.match(txt, /YARA CANDY ORIGINAL\* — 1 ud/);
  assert.doesNotMatch(txt, /Otros/);
});
