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

test('texto: como el reporte de siempre (medallas, nombre y cantidad), separado por tipo, con subtotales y total', () => {
  const t = textoPorTipo(agruparPorTipo(VENTAS, INV));
  assert.match(t, /🧴 \*ENVASES — \$276\.150\* \(24 uds\)\n🥇 \*ENVASE SINGLER COLOR 30ML\*: 21 uds · \$217\.400\n🥈 \*TAPA PLANA 50 ML\*: 3 uds · \$58\.750\n/);
  assert.match(t, /💧 \*ESENCIAS — \$29\.750\* \(85 gr\)\n🥇 \*ILMIN FEMME\*: 40 gr · \$14\.000\n🥈 \*YUM BOUJEE MARSHMELLOW\*: 30 gr · \$10\.500\n🥉 \*CLUB DE NUIT\*: 15 gr · \$5\.250\n/);
  assert.match(t, /✨ \*ORIGINALES — \$138\.333\* \(1 ud\)\n🥇 \*MANDARIN SKY ORIGINAL\*: 1 ud · \$138\.333\n/);
  assert.match(t, /💰 \*TOTAL: \$474\.343\*/);
  // Dentro de cada tipo, del que más se vendió al que menos (como antes)
  const muchos = Array.from({ length: 12 }, (_, i) => ({ nombre: `E${i}`, cantidad: 100 - i, valor: 1 }));
  const t2 = textoPorTipo(agruparPorTipo(muchos, muchos.map(m => ({ nombre: m.nombre, categoria: 'ESENCIAS' }))));
  assert.match(t2, /🔟 \*E9\*: 91 gr · \$1\n11\. \*E10\*: 90 gr · \$1\n12\. \*E11\*: 89 gr · \$1/);
});

test('«adicional gramo» son gramos de esencia; splash y aerosol son originales', () => {
  const g = agruparPorTipo([
    { nombre: 'ADICIONAL GRAMO 9PM REBEL', cantidad: 5, valor: 5000 },
    { nombre: 'SPLASH VICTORIA', cantidad: 1, valor: 45000 },
    { nombre: 'RECARGA 50ML', cantidad: 1, valor: 11000 },
  ], [{ nombre: 'SPLASH VICTORIA', categoria: 'SPLASH' }]);
  assert.deepEqual(g.map(x => [x.tipo, x.cantidad, x.unidad]), [['Originales', 1, 'uds'], ['Recargas y preparaciones', 1, 'uds'], ['Esencias', 5, 'gr']]);
});
