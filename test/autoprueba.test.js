const test = require('node:test');
const assert = require('node:assert');
const { pareceMalo } = require('../autoprueba');

test('autoprueba: no confunde palabras normales con errores', () => {
  assert.strictEqual(pareceMalo('*💰 CUENTAS Y FINANZAS*'), null, '«finanzas» no es NaN');
  assert.strictEqual(pareceMalo('Factura anulada por MICHELL. Motivo: error de conexion.'), null, 'una nota de VectorPOS no es un fallo de Chu');
});

test('autoprueba: sí detecta fallos de verdad', () => {
  for (const malo of ['❌ No pude leer VectorPOS', 'No pude conectar', 'Total: $NaN', 'valor undefined', '[object Object]', 'timeout esperando', 'Error: algo se rompió']) {
    assert.ok(pareceMalo(malo), malo);
  }
});

test('autoprueba: revisa todos los números del menú del contador y detecta gráficas dañadas', () => {
  const { OPCIONES, imagenRota } = require('../autoprueba');
  const D = require('../diccionario');
  const ops = new Set(OPCIONES.map(o => o[0]));
  for (const k of Object.keys(D.MENU)) assert.ok(ops.has(k), `falta el ${k} en la autoprueba`);
  const png = Buffer.concat([Buffer.from([0x89]), Buffer.from('PNG'), Buffer.alloc(2000)]);
  assert.equal(imagenRota({ tipo: 'paquete', texto: 'x', fotos: [{ buffer: png }] }), null);
  assert.match(imagenRota({ tipo: 'paquete', texto: 'x', fotos: [{ buffer: Buffer.from('nada') }] }), /dañada/);
  assert.equal(imagenRota('texto'), null);
});
