const test = require('node:test');
const assert = require('node:assert/strict');
const { nivelStock } = require('../nivel-stock');

const ORIGINAL = { alerta: 1, critico: 1 };
const ESENCIA = { alerta: 300, critico: 200 };

test('un original con 1 unidad no es «crítico»: está bien; solo cuenta cuando se agota', () => {
  assert.equal(nivelStock(1, ORIGINAL, 'ORIGINALES'), 'OK');
  assert.equal(nivelStock(2, ORIGINAL, 'ORIGINALES'), 'OK');
  assert.equal(nivelStock(0, ORIGINAL, 'ORIGINALES'), 'AGOTADO');
  assert.equal(nivelStock(1, ORIGINAL, 'REPLICA 1.1'), 'OK');
});

test('lo demás sigue igual: agotado, crítico, bajo u OK según su mínimo', () => {
  assert.equal(nivelStock(-3, ESENCIA, 'ESENCIAS M'), 'AGOTADO');
  assert.equal(nivelStock(150, ESENCIA, 'ESENCIAS M'), 'CRÍTICO');
  assert.equal(nivelStock(250, ESENCIA, 'ESENCIAS M'), 'BAJO');
  assert.equal(nivelStock(300, ESENCIA, 'ESENCIAS M'), 'OK');
});
