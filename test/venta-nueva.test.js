const test = require('node:test');
const assert = require('node:assert');
const { unidadDe, cantidadTexto, productosDeEstaVenta, fotoProductos } = require('../venta-nueva');

test('un original va por unidades aunque el nombre no diga «original»', () => {
  assert.strictEqual(unidadDe({ nombre: 'ASAD LATTAFA', cantidad: 1, valor: 195000 }, { 'asad lattafa': 'ORIGINALES' }), 'und');
});

test('sin catálogo, un «gramo» de $195.000 no existe: se cuenta como unidad', () => {
  assert.strictEqual(unidadDe({ nombre: 'ASAD LATTAFA', cantidad: 1, valor: 195000 }, {}), 'und');
});

test('las esencias van en gramos y los envases en unidades', () => {
  const mapa = { '212 vip black': 'ESENCIAS M', 'envase singler color 30ml': 'ENVASE' };
  assert.strictEqual(unidadDe({ nombre: '212 VIP BLACK', cantidad: 50, valor: 17500 }, mapa), 'gr');
  assert.strictEqual(unidadDe({ nombre: '212 VIP BLACK', cantidad: 50, valor: 17500 }, {}), 'gr');
  assert.strictEqual(unidadDe({ nombre: 'ENVASE SINGLER COLOR 30ML', cantidad: 8, valor: 76550 }, mapa), 'und');
});

test('cantidad en palabras: 1 unidad, 8 unidades, 50 gr', () => {
  assert.strictEqual(cantidadTexto(1, 'und'), '1 unidad');
  assert.strictEqual(cantidadTexto(8, 'und'), '8 unidades');
  assert.strictEqual(cantidadTexto(50, 'gr'), '50 gr');
});

test('solo muestra lo que se vendió en esta venta, no lo de todo el día', () => {
  const antes = fotoProductos([{ nombre: 'ASAD LATTAFA', cantidad: 1, valor: 195000 }]);
  const ahora = [
    { nombre: 'ASAD LATTAFA', cantidad: 1, valor: 195000 },
    { nombre: 'ENVASE SINGLER COLOR 30ML', cantidad: 8, valor: 76550 },
    { nombre: '212 VIP BLACK', cantidad: 50, valor: 17500 },
  ];
  assert.deepStrictEqual(productosDeEstaVenta(antes, ahora).map((p) => p.nombre), ['ENVASE SINGLER COLOR 30ML', '212 VIP BLACK']);
});

test('si un producto ya vendido se vuelve a vender, cuenta solo lo nuevo', () => {
  const antes = fotoProductos([{ nombre: 'ENVASE SINGLER COLOR 30ML', cantidad: 2, valor: 19000 }]);
  const [p] = productosDeEstaVenta(antes, [{ nombre: 'ENVASE SINGLER COLOR 30ML', cantidad: 5, valor: 47500 }]);
  assert.deepStrictEqual({ cantidad: p.cantidad, valor: p.valor }, { cantidad: 3, valor: 28500 });
});

test('sin foto anterior no se sabe qué es nuevo: devuelve null', () => {
  assert.strictEqual(productosDeEstaVenta(null, [{ nombre: 'X', cantidad: 1, valor: 1000 }]), null);
});

test('resumen del día: cada producto con su categoría, medida y valor, y el total', () => {
  const { resumenDia } = require('../venta-nueva');
  const r = resumenDia([
    { nombre: 'ASAD LATTAFA', cantidad: 1, valor: 195000 },
    { nombre: '212 VIP BLACK', cantidad: 50, valor: 17500 },
    { nombre: 'PREPARACION', cantidad: 2, valor: 10000 },
  ], { 'asad lattafa': 'ORIGINALES', '212 vip black': 'ESENCIAS M' });
  assert.match(r, /ASAD LATTAFA · ORIGINALES · 1 unidad · \$195\.000/);
  assert.match(r, /212 VIP BLACK · ESENCIAS M · 50 gr · \$17\.500/);
  assert.match(r, /Total productos: \$222\.500/);
});
