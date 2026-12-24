const test = require('node:test');
const assert = require('node:assert/strict');
const { pagosClaros, sinCierreHoy } = require('../medios-pago');
const { cargarWeb } = require('../web-modulo');

test('caja abierta: «Hoy van $X, aún sin clasificar», no «sin ventas»', () => {
  assert.match(sinCierreHoy(210000), /Hoy van \*\$210\.000\*, aún sin clasificar/);
  assert.equal(sinCierreHoy(0), null);
});

test('pagosClaros de Chu da lo mismo que el de la página', async () => {
  const web = await cargarWeb('recomendaciones.js');
  for (const m of [
    { ticketsHoy: 0, totalHoy: 210000, pagos: [{ nombre: 'Efectivo', valor: 1000000 }, { nombre: 'Otros', valor: 210000 }] },
    { ticketsHoy: 4, totalHoy: 210000, pagos: [{ nombre: 'Efectivo', valor: 1000000 }, { nombre: 'Otros', valor: 300000 }] },
    { ticketsHoy: 0, totalHoy: 0, pagos: [{ nombre: 'Nequi', valor: 5 }] },
  ]) assert.deepEqual(pagosClaros(m), web.pagosClaros(m));
});

test('el texto de medios de pago del mes no muestra la venta de hoy como «Otros»', () => {
  // monitor-pos deja temporizadores al cargarse; para el texto no se necesita
  const Module = require('module'), ruta = require.resolve('../monitor-pos');
  const falso = new Module(ruta); falso.exports = {}; falso.loaded = true; require.cache[ruta] = falso;
  const { ANALISIS } = require('../estadisticas');
  const t = ANALISIS.pagos({ nombreMesActual: 'diciembre', ticketsHoy: 0, totalHoy: 210000, pagos: [{ nombre: 'Efectivo', valor: 1000000 }, { nombre: 'Otros', valor: 210000 }] });
  assert.doesNotMatch(t, /Otros/);
  assert.match(t, /Hoy abierto: \$210\.000/);
});
