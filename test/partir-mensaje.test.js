const test = require('node:test');
const assert = require('node:assert/strict');
const { partirMensaje } = require('../partir-mensaje');

test('partirMensaje: corta en saltos de línea sin pasar el máximo', () => {
  const lineas = Array.from({ length: 300 }, (_, i) => `• línea ${i} con algo de texto para ocupar espacio`);
  const partes = partirMensaje(lineas.join('\n'), 3900);
  assert.ok(partes.length > 1);
  for (const p of partes) assert.ok(p.length <= 3900);
  assert.equal(partes.join('\n'), lineas.join('\n'));
});

test('partirMensaje: un texto corto queda igual y una línea gigante se corta', () => {
  assert.deepEqual(partirMensaje('hola', 3900), ['hola']);
  const p = partirMensaje('x'.repeat(9000), 3900);
  assert.deepEqual(p.map(x => x.length), [3900, 3900, 1200]);
});
