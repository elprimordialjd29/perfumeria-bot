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
