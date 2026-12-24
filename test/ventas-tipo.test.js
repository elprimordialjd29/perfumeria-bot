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
    ['Envases', 24, 'und', 276150],
    ['Originales', 1, 'und', 138333],
    ['Recargas y preparaciones', 6, 'und', 29760],
    ['Esencias', 85, 'g', 29750],
    ['Insumos', 35, 'g', 350],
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

test('texto: cada tipo con su subtotal, sus artículos con cantidad y valor, y el total que cuadra', () => {
  const t = textoPorTipo(agruparPorTipo(VENTAS, INV));
  assert.match(t, /\*Envases\* · 24 und · \$276\.150/);
  assert.match(t, /ENVASE SINGLER COLOR 30ML: 21 und · \$217\.400/);
  assert.match(t, /\*Esencias\* · 85 g · \$29\.750/);
  assert.match(t, /ILMIN FEMME: 40 g · \$14\.000/);
  assert.match(t, /Suma de los tipos: \$474\.343/);
});

test('«adicional gramo» son gramos de esencia; splash y aerosol son originales', () => {
  const g = agruparPorTipo([
    { nombre: 'ADICIONAL GRAMO 9PM REBEL', cantidad: 5, valor: 5000 },
    { nombre: 'SPLASH VICTORIA', cantidad: 1, valor: 45000 },
    { nombre: 'RECARGA 50ML', cantidad: 1, valor: 11000 },
  ], [{ nombre: 'SPLASH VICTORIA', categoria: 'SPLASH' }]);
  assert.deepEqual(g.map(x => [x.tipo, x.cantidad, x.unidad]), [['Originales', 1, 'und'], ['Recargas y preparaciones', 1, 'und'], ['Esencias', 5, 'g']]);
});
