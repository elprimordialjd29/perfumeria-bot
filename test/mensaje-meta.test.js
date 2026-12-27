const test = require('node:test');
const assert = require('node:assert/strict');
const { generarMensajeMeta } = require('../monitor-pos');
// monitor-pos deja temporizadores al cargarse: se cierra al terminar (process.exit respeta el código de fallas)
test.after(() => setImmediate(() => process.exit()));

// Cifras de ejemplo (no son ventas reales)
const datos = {
  hoy: { fecha: '2026-06-28', total: 90000, tickets: 0, enVivo: true },
  totalMes: 2090000,
  cajerosMes: [{ cajero: 'ANA', total: 1500000, tickets: 40 }, { cajero: 'LUIS', total: 500000, tickets: 10 }],
  meta: 3000000, porcentajeMeta: '69.7', faltan: 910000,
  diasTranscurridos: 28, diasRestantes: 3, promedioNecesario: 303333, promedioAlcanzado: 2090000 / 28,
};

test('ventas del mes: el promedio por día usa los días cerrados cuando la caja de hoy está abierta', () => {
  const t = generarMensajeMeta(datos);
  assert.match(t, /Promedio\/día: \$74\.074 \(27 días cerrados\)/); // 2.000.000 ÷ 27
});

test('ventas del mes: el % de cada cajero suma 100 y explica lo de hoy sin repartir', () => {
  const t = generarMensajeMeta(datos);
  assert.match(t, /\$1\.500\.000 \(75%\)/);
  assert.match(t, /\$500\.000 \(25%\)/);
  assert.match(t, /\$90\.000 de hoy se reparten por cajero al cerrar la caja/);
});
