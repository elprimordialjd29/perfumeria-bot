const test = require('node:test');
const assert = require('node:assert/strict');
const { vigenciaInforme } = require('../panel-api');

test('los informes de hoy se guardan 1 minuto (la caja sigue vendiendo); los demás, 10', () => {
  for (const op of ['1', '7', '10']) assert.equal(vigenciaInforme(op), 60 * 1000, op);
  for (const op of ['2', '3', '14', '16']) assert.equal(vigenciaInforme(op), 10 * 60 * 1000, op);
});
