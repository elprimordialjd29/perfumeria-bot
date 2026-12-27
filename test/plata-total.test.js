const test = require('node:test');
const assert = require('node:assert/strict');
const { armarPlataTotal, textoPlataTotal } = require('../plata-total');

// Dos meses de cuentas (como las arma cuenta-mes.armarCuentaMes) y el inventario de hoy
const mes = (m, o) => ({ mes: m, nombre: m, ventas: 0, costoVendido: 0, gastos: { total: 0 }, resultadoReal: 0, deTuBolsillo: [], costoSospechoso: false, ...o });
const lista = [
  mes('2025-11', { ventas: 1000000, costoVendido: 400000, gastos: { total: 300000 }, resultadoReal: 300000 }),
  mes('2025-12', { ventas: 2000000, costoVendido: 800000, gastos: { total: 900000 }, resultadoReal: -200000,
    deTuBolsillo: [{ quien: 'Michell', concepto: 'Aguinaldo', valor: 500000, tipo: 'gasto' }, { quien: 'X', concepto: 'Mercancía', valor: 1000000, tipo: 'compra' }] }),
];
const productos = [
  { nombre: 'A', hoy: 10, costoUnidad: 100000 },   // $1.000.000
  { nombre: 'B', hoy: 500, costoUnidad: 1000 },    // $500.000
  { nombre: 'C', hoy: -3, costoUnidad: 1000 },     // negativo: no suma
  { nombre: 'D', hoy: 4, costoUnidad: 0 },         // sin costo: no suma
];
const h = { valorAnterior: 2000000 };

test('plata total: lo que pusiste, lo que dejó el negocio y cómo está repartido hoy', () => {
  const p = armarPlataTotal({ lista, productos, h, hoy: '2025-12-20' });
  assert.equal(p.desde, '2025-11');
  assert.equal(p.ventas, 3000000);
  assert.equal(p.stockInicial, 2000000);
  assert.deepEqual(p.bolsillo, { total: 1500000, gastos: 500000, compras: 1000000 });
  assert.equal(p.puesto, 3500000);            // mercancía con la que abrió + bolsillo
  assert.equal(p.ganancia, 100000);           // 300.000 − 200.000
  assert.equal(p.total, 3600000);             // lo puesto + lo que dejó
  assert.equal(p.mercancia, 1500000);
  assert.equal(p.productosConValor, 2);
  assert.equal(p.plata, 2100000);             // total − mercancía
  assert.equal(p.rendimiento, 2.9);           // % sobre lo puesto, 1 decimal
  assert.equal(p.confiable, true);
});

test('plata total: el texto lo explica claro para Telegram', () => {
  const t = textoPlataTotal(armarPlataTotal({ lista, productos, h, hoy: '2025-12-20' }));
  assert.match(t, /TU PLATA EN SALMA PERFUM/);
  assert.match(t, /TOTAL QUE TIENES: \$3\.600\.000/);
  assert.match(t, /En mercancía \(al costo\): \$1\.500\.000/);
  assert.match(t, /En plata \(caja, banco y Nequi\): \$2\.100\.000/);
  assert.match(t, /Lo que has puesto: \$3\.500\.000/);
  assert.match(t, /Mercancía con la que abriste: \$2\.000\.000/);
  assert.match(t, /De tu bolsillo después: \$1\.500\.000/);
  assert.match(t, /Lo que ha dejado el negocio: \*\+\$100\.000\*/);
  assert.match(t, /\+2,9% sobre lo que pusiste/);
  assert.match(t, /sacaste plata para ti/i);
});

test('plata total: si el negocio va perdiendo lo dice con signo menos', () => {
  const l = [mes('2025-11', { ventas: 500000, resultadoReal: -700000 })];
  const p = armarPlataTotal({ lista: l, productos: [], h: { valorAnterior: 1000000 }, hoy: '2025-11-30' });
  assert.equal(p.ganancia, -700000);
  assert.equal(p.total, 300000);
  assert.match(textoPlataTotal(p), /Lo que ha dejado el negocio: \*−\$700\.000\*/);
  assert.match(textoPlataTotal(p), /−70% sobre lo que pusiste/);
});

test('plata total: si la plata da negativa, avisa que falta algo por anotar', () => {
  const p = armarPlataTotal({ lista: [mes('2025-11', { resultadoReal: 0 })], productos: [{ nombre: 'A', hoy: 10, costoUnidad: 300000 }], h: { valorAnterior: 1000000 }, hoy: '2025-11-30' });
  assert.equal(p.plata, -2000000);
  assert.match(textoPlataTotal(p), /da negativa/);
});

test('plata total: avisa cuando algún mes tiene costos mal puestos en VectorPOS', () => {
  const l = [mes('2025-11', { ventas: 100, costoSospechoso: true, nombre: 'noviembre 2025' })];
  const p = armarPlataTotal({ lista: l, productos: [], h: {}, hoy: '2025-11-30' });
  assert.equal(p.confiable, false);
  assert.deepEqual(p.mesesDudosos, ['noviembre 2025']);
  assert.match(textoPlataTotal(p), /noviembre 2025/);
});

test('plata total en Telegram: las preguntas del dueño llegan a la plata total, no a otra cosa', () => {
  const D = require('../diccionario');
  for (const f of ['cuánto tengo en plata total', 'Quiero saber cuánto tengo en plata total', 'plata total', 'cuánta plata tengo',
    'cuánto tengo en plata de mi inversión o mercancía', 'cuánto tengo en mercancía', 'cuánto vale mi negocio', 'mi plata'])
    assert.equal(D.rutaDirecta(f)?.id, 'plata', f);
  // Lo que ya era de otro sigue igual
  assert.equal(D.rutaDirecta('mi inversión')?.id, 'inversion');
  assert.equal(D.rutaDirecta('cuánto he invertido')?.id, 'inversion');
  assert.equal(D.rutaDirecta('cuánto gané')?.id, 'cuenta');
  assert.equal(D.MENU['62'], 'plata');
  assert.ok(D.COMANDOS.some(c => c.command === 'plata' && c.id === 'plata'));
  assert.ok(require('../menu-botones').SECCIONES.find(s => s.id === 'cuentas').opciones.some(([n]) => n === '62'));
});

test('plata total: solo la ve el administrador', async () => {
  assert.match(await require('../diccionario').ejecutar({ id: 'plata', arg: '' }, { esAdmin: false }), /⛔/);
});
