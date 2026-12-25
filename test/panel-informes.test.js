const test = require('node:test');
const assert = require('node:assert/strict');
const { vigenciaInforme } = require('../panel-api');

test('los informes de hoy se guardan 1 minuto (la caja sigue vendiendo); los demás, 10', () => {
  for (const op of ['1', '7', '10']) assert.equal(vigenciaInforme(op), 60 * 1000, op);
  for (const op of ['2', '3', '14', '16']) assert.equal(vigenciaInforme(op), 10 * 60 * 1000, op);
});

test('la página tiene los informes del contador y auditor (los mismos números del menú de Telegram)', () => {
  const { INFORMES } = require('../panel-api');
  const D = require('../diccionario');
  for (const n of Object.keys(D.MENU)) assert.ok(INFORMES[n], `falta el informe ${n}`);
  assert.equal(INFORMES['57'], 'Pérdida por producto');
});

test('un informe con Excel le llega a la página para descargar', () => {
  const { aPartes } = require('../panel-api');
  const r = aPartes({ tipo: 'paquete', texto: 'hola', fotos: [], documento: { buffer: Buffer.from('xlsx'), nombre: 'perdida.xlsx', contentType: 'application/x' } });
  assert.deepEqual(r.textos, ['hola']);
  assert.deepEqual(r.documento, { base64: Buffer.from('xlsx').toString('base64'), nombre: 'perdida.xlsx', tipo: 'application/x' });
});

test('si el informe tarda, se responde «pendiente» y se sigue armando por detrás', async () => {
  const { conEspera } = require('../panel-api');
  let listo; const lento = new Promise(r => { listo = r; });
  assert.deepEqual(await conEspera(lento, 20), { pendiente: true });
  listo({ textos: ['ya'] });
  assert.deepEqual(await conEspera(lento, 20), { textos: ['ya'] });
});
