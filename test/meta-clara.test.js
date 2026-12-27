// La meta de hoy explicada (la normal del día + lo atrasado) y el mes completo:
// vendido, lo que falta para los 10 millones, promedio por día y lo necesario por día.
const test = require('node:test');
const assert = require('node:assert');
const { detalleMetaHoy, textoMetaHoy, textoMetaCorta } = require('../metricas');

const est = (m) => ({ obtenerDatosRapido: async () => ({ datos: {} }), calcularMetricas: () => m });
// 26 de diciembre: meta 10.000.000, se llevaban 4.644.000 al cierre de ayer (25 días cerrados)
const dic26 = { metaHoy: 3743106, metaDiaria: 322581, necesarioPorDia: 892667, diasQuedan: 6, metaMensual: 10000000,
  cerrado: 4644000, diaActual: 26, diasMes: 31, nombreMesActual: 'diciembre' };
const opc = { meta: 10000000, diasEnMes: 31 };

test('detalleMetaHoy separa la meta normal, lo atrasado y trae los datos del mes', async () => {
  const d = await detalleMetaHoy(est(dic26), opc);
  assert.deepStrictEqual(d, { metaHoy: 3743106, base: 322581, atrasado: 3420525, adelantado: 0, diasQuedan: 6,
    metaMensual: 10000000, cerrado: 4644000, diasCerrados: 25, nombreMes: 'diciembre' });
});

test('detalleMetaHoy sin datos usa la meta del mes ÷ días y no inventa el mes', async () => {
  const falla = { obtenerDatosRapido: async () => { throw new Error('x'); } };
  const d = await detalleMetaHoy(falla, opc);
  assert.strictEqual(d.metaHoy, 322581);
  assert.strictEqual(d.atrasado, 0);
  assert.strictEqual(d.cerrado, null);
  assert.doesNotMatch(textoMetaHoy(d, 100000), /Promedio/);
});

test('textoMetaHoy explica la meta de hoy, sin «1 día ×» ni «Faltó» a mitad del día', async () => {
  const t = textoMetaHoy(await detalleMetaHoy(est(dic26), opc), 515000);
  assert.match(t, /META DE HOY: \$3\.743\.106/);
  assert.match(t, /Meta normal del día: \$322\.581/);
  assert.match(t, /Atrasado del mes: \$3\.420\.525/);
  assert.match(t, /Faltan \*\$3\.228\.106\* para ponerte al día/);
  assert.match(t, /meta normal del día ya se pasó/i);
  assert.doesNotMatch(t, /1 día ×/);
  assert.doesNotMatch(t, /Faltó/);
});

test('textoMetaHoy muestra el mes: vendido, falta para los 10 millones, promedio y necesario por día', async () => {
  const t = textoMetaHoy(await detalleMetaHoy(est(dic26), opc), 515000);
  assert.match(t, /DICIEMBRE · META \$10\.000\.000/);
  assert.match(t, /Vendido: \*\$5\.159\.000\* \(52%\)/);
  assert.match(t, /Falta para \$10\.000\.000: \*\$4\.841\.000\*/);
  assert.match(t, /Promedio por día: \$185\.760/);
  assert.match(t, /25 días cerrados/);
  assert.match(t, /Necesario por día: \*\$806\.833\*/);
  assert.match(t, /6 días, contando hoy/);
});

test('textoMetaHoy de un día ya cerrado dice «Faltaron»', async () => {
  const t = textoMetaHoy(await detalleMetaHoy(est(dic26), opc), 515000, { cerrado: true });
  assert.match(t, /Faltaron \*\$3\.228\.106\*/);
});

test('textoMetaHoy sin atraso y con la meta cumplida', async () => {
  const t = textoMetaHoy(await detalleMetaHoy(est({ ...dic26, metaHoy: 322581 }), opc), 400000);
  assert.doesNotMatch(t, /Atrasado/);
  assert.match(t, /Meta de hoy cumplida/);
});

test('textoMetaHoy cuando se va adelantado', async () => {
  const d = await detalleMetaHoy(est({ ...dic26, metaHoy: 122581 }), opc);
  assert.strictEqual(d.adelantado, 200000);
  assert.match(textoMetaHoy(d, 0), /adelantado \$200\.000/);
});

test('textoMetaHoy con el mes ya cumplido', async () => {
  const d = await detalleMetaHoy(est({ ...dic26, metaHoy: 0, cerrado: 10200000 }), opc);
  assert.match(textoMetaHoy(d, 50000), /Meta del mes cumplida/);
});

test('textoMetaCorta para el aviso de cada venta', async () => {
  const t = textoMetaCorta(await detalleMetaHoy(est(dic26), opc), 515000);
  assert.match(t, /14% de la meta de hoy \(\$3\.743\.106\)/);
  assert.match(t, /\$3\.420\.525 atrasados/);
  assert.match(t, /Mes: \$5\.159\.000 de \$10\.000\.000 · faltan \$4\.841\.000/);
});
