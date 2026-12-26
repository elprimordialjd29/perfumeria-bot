// Después de abrir el menú, cada número hace lo que dice el menú (1 = ventas de hoy), no vuelve a mostrar el menú.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

// Cualquier función de estos módulos responde vacío: aquí solo importa a dónde lleva cada número
const vacio = new Proxy({}, { get: (_, k) => (k === '__esModule' ? false : k === 'fechaHoy' ? () => '2026-12-26' : k === 'fechaInicioMes' ? () => '2026-12-01' : /^(parece|es[A-Z])/.test(k) ? () => false : async () => null) });
function simular(mod, valor) { const f = require.resolve(mod); require.cache[f] = { id: f, filename: f, loaded: true, exports: valor }; }
for (const m of ['monitor-pos', 'database', 'ia', 'registros', 'memoria', 'estadisticas']) simular(path.join(__dirname, '..', m), vacio);
simular('groq-sdk', function Groq() { return vacio; });

test('menú y luego 1: llega a las ventas de hoy, no al menú otra vez', async () => {
  const agente = require('../agente');
  const menu = await agente.procesarMensaje('menu', true);
  assert.match(String(menu), /SALMA PERFUM/);
  const r = await agente.procesarMensaje('1', true);
  assert.doesNotMatch(typeof r === 'string' ? r : JSON.stringify(r), /SALMA PERFUM|Pregúntame lo que necesites/);
  const r2 = await agente.procesarMensaje('menu', true).then(() => agente.procesarMensaje('2', true));
  assert.doesNotMatch(typeof r2 === 'string' ? r2 : JSON.stringify(r2), /Pregúntame lo que necesites/);
});

test('«qué puedes hacer» o «cómo te uso» muestran el menú (antes fallaba con «Tuve un problema»)', async () => {
  const agente = require('../agente');
  for (const f of ['qué puedes hacer', 'cómo te uso', 'qué comandos tienes']) {
    const r = await agente.procesarMensaje(f, true);
    assert.match(String(r), /SALMA PERFUM/, f);
  }
});
