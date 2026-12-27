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
const h = { valorAnterior: 2000000, valorCompras: 1200000 };

test('plata total: la plata sale de lo que entró y salió de verdad, más la mercancía de hoy', () => {
  const p = armarPlataTotal({ lista, productos, h, hoy: '2025-12-20' });
  assert.equal(p.desde, '2025-11');
  assert.equal(p.ventas, 3000000);
  assert.equal(p.compras, 1200000);
  assert.equal(p.gastos, 1200000);
  assert.equal(p.flujo, 600000);              // 3.000.000 − 1.200.000 − 1.200.000
  assert.equal(p.plata, 600000);
  assert.equal(p.falto, 0);
  assert.equal(p.mercancia, 1500000);
  assert.equal(p.productosConValor, 2);
  assert.equal(p.total, 2100000);             // mercancía + plata
  assert.deepEqual(p.bolsillo, { total: 1500000, gastos: 500000, compras: 1000000 });
  assert.equal(p.puesto, 3500000);            // mercancía con la que abrió + bolsillo
  assert.equal(p.resultadoMeses, 100000);
  assert.equal(p.confiable, true);
});

test('plata total: el texto lo explica claro para Telegram', () => {
  const t = textoPlataTotal(armarPlataTotal({ lista, productos, h, hoy: '2025-12-20' }));
  assert.match(t, /TODA LA PLATA DE LA PERFUMERÍA/);
  assert.match(t, /HOY HAY: \$2\.100\.000/);
  assert.match(t, /En mercancía \(al costo\): \*\$1\.500\.000\*/);
  assert.match(t, /En plata guardada: \*\$600\.000\*/);
  assert.match(t, /Entró por ventas: \$3\.000\.000/);
  assert.match(t, /Salió en compras de mercancía: −\$1\.200\.000/);
  assert.match(t, /Salió en gastos: −\$1\.200\.000/);
  assert.match(t, /Quedó: \*\$600\.000\*/);
  assert.match(t, /Tu inversión anotada: \$3\.500\.000/);
  assert.match(t, /Mercancía con la que abriste: \$2\.000\.000/);
  assert.match(t, /Resultado de las cuentas mes a mes: \*\+\$100\.000\*/);
  assert.match(t, /no sabe cuánto hay en el banco/i);
});

test('plata total: si compras y gastos pasan las ventas, la plata guardada queda en $0 y dice cuánto faltó', () => {
  const p = armarPlataTotal({ lista: [mes('2025-11', { ventas: 1000000, gastos: { total: 800000 } })], productos: [{ hoy: 5, costoUnidad: 100000 }], h: { valorCompras: 700000 }, hoy: '2025-11-30' });
  assert.equal(p.flujo, -500000);
  assert.equal(p.plata, 0);
  assert.equal(p.falto, 500000);
  assert.equal(p.total, 500000);
  const t = textoPlataTotal(p);
  assert.match(t, /Faltó: \*\$500\.000\*/);
  assert.match(t, /esos \$500\.000 salieron de tu bolsillo/);
  assert.match(t, /En plata guardada: \*\$0\*/);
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

test('la mercancía de la plata total es el valor real del inventario cuando Chu lo tiene', () => {
  const p = armarPlataTotal({ lista, productos, h, hoy: '2025-12-20', inventario: { total: 1234000, conSaldo: 7 } });
  assert.equal(p.mercancia, 1234000);
  assert.equal(p.productosConValor, 7);
  assert.equal(p.total, 1234000 + p.plata);
});
