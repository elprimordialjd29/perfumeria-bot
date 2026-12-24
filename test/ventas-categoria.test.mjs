import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { cargarWeb } = require('../web-modulo.js');
const { agruparPorTipo, textoPorTipo } = require('../ventas-tipo.js');
const { leerPorCategoria } = await cargarWeb('ventas-categoria.js');

const INV = [{ nombre: 'ENVASE SINGLER COLOR 30ML', categoria: 'ENVASE' }, { nombre: 'TAPA PLANA 50 ML', categoria: 'ENVASE' }, { nombre: 'ILMIN FEMME', categoria: 'ESENCIAS' }];
const VENTAS = [
  { nombre: 'ENVASE SINGLER COLOR 30ML', cantidad: 21, valor: 217400 },
  { nombre: 'TAPA PLANA 50 ML', cantidad: 3, valor: 58750 },
  { nombre: 'ILMIN FEMME', cantidad: 40, valor: 14000 },
  { nombre: 'RECARGA 30ML', cantidad: 1, valor: 5640 },
];
const informe = '📊 *REPORTE — HOY*\n\n💰 *Total: $295.790*\n\n🧾 *4 productos vendidos*\n' + textoPorTipo(agruparPorTipo(VENTAS, INV)) + '\n🎯 Meta del día: $775.875\n';

test('la página lee del informe de Chu las categorías, sus artículos y el total, sin perder un peso', () => {
  const r = leerPorCategoria(informe);
  assert.ok(r.antes.includes('Total: $295.790'));
  assert.ok(r.despues.includes('Meta del día'));
  assert.equal(r.total, 295790);
  assert.deepEqual(r.grupos.map(g => [g.icono, g.nombre, g.valor, g.pct, g.detalle]), [
    ['🫙', 'Envases', 276150, '93%', '24 uds · 2 productos'],
    ['💧', 'Esencias', 14000, '5%', '40 gr · 1 producto'],
    ['🔄', 'Recargas y preparaciones', 5640, '2%', '1 ud · 1 producto'],
  ]);
  assert.deepEqual(r.grupos[0].items, [
    { puesto: 1, nombre: 'ENVASE SINGLER COLOR 30ML', cantidad: '21 uds', valor: 217400 },
    { puesto: 2, nombre: 'TAPA PLANA 50 ML', cantidad: '3 uds', valor: 58750 },
  ]);
  assert.equal(r.grupos.reduce((s, g) => s + g.valor, 0), r.total);
  for (const g of r.grupos) assert.equal(g.items.reduce((s, i) => s + i.valor, 0), g.valor);
});

test('un informe sin categorías se deja como está', () => {
  assert.equal(leerPorCategoria('📊 *REPORTE*\nTotal: $1'), null);
});
