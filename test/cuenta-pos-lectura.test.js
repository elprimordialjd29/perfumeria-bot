// La página pide «cuenta del mes» y «lo que falta» a la vez: debe abrirse VectorPOS una sola vez.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const falso = (mod, exp) => { const f = require.resolve(path.join('..', mod)); require.cache[f] = { id: f, filename: f, loaded: true, exports: exp }; };
let sesiones = 0;
falso('monitor-pos', {
  fechaHoy: () => '2026-12-25',
  crearSesionPOS: async () => { sesiones++; await new Promise(r => setTimeout(r, 30)); return { browser: { close: async () => {} }, page: {} }; },
  extraerGastos: async () => [],
  extraerVentasGenerales: async () => [],
});
falso('cuadre-pos', { validacionDesdeInicio: async () => ({ movimientos: [] }) });
falso('explorar-pos', { ponerCandado: async () => {} });
falso('historico', { datosAnio: async () => ({ dias: [], cajeros: [] }) });

const cp = require('../cuenta-pos');

test('dos pedidos a la vez abren VectorPOS una sola vez y el siguiente usa la copia', async () => {
  const [a, b] = await Promise.all([cp.leerDatos({ rapido: true }), cp.leerDatos({ rapido: true })]);
  assert.strictEqual(sesiones, 1);
  assert.strictEqual(a, b);
  await cp.leerDatos({ rapido: true });
  assert.strictEqual(sesiones, 1, 'la copia fresca no vuelve a abrir el navegador');
  assert.strictEqual(cp.actualizando(), false);
  assert.ok(cp.edadSeg() >= 0);
  await cp.leerDatos({ fresco: true });
  assert.strictEqual(sesiones, 2, '«fresco» (la auditoría nocturna) sí lee de nuevo');
});
