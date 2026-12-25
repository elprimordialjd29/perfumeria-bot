const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { armarDecisiones, registrarRutaDecisiones } = require('../decisiones');

const INV = [
  { nombre: 'CREED SILVER', codigo: 'E1', categoria: 'ESENCIAS M', saldo: 182, costoUnidad: 173.18 },
  { nombre: 'TAPA PLANA 10 ML', codigo: 'V1', categoria: 'ENVASES', saldo: 0, costoUnidad: 1221.08 },
  { nombre: 'QUIETO', codigo: 'E2', categoria: 'ESENCIAS F', saldo: -3, costoUnidad: 100 },
];

test('armarDecisiones: todos los productos del inventario, con lo vendido en 60 y 30 días', () => {
  const d = armarDecisiones({
    inventario: INV,
    ventas60: [{ nombre: 'CREED SILVER', cantidad: 333 }, { nombre: 'TAPA PLANA 10 ML', cantidad: 40 }, { nombre: 'SERVICIO X', cantidad: 2 }],
    ventas30: [{ nombre: 'CREED SILVER', cantidad: 197 }],
    ventasMes: [{ nombre: 'CREED SILVER', cantidad: 100 }, { nombre: 'TAPA PLANA 10 ML', cantidad: 10 }],
    gastos: [{ concepto: 'ARRIENDO', valor: 4000000 }, { concepto: 'SERVICIOS', valor: 344000 }, { concepto: 'COMPRA MERCANCIA', valor: 900000 }],
    totalMes: 3621000,
  });
  assert.equal(d.diasVentana, 60);
  assert.equal(d.productos.length, 3);
  assert.deepEqual(d.productos[0], { nombre: 'CREED SILVER', categoria: 'ESENCIAS M', saldo: 182, costoUnidad: 173.18, vendido: 333, vendidoReciente: 197, diasDesdeCompra: null });
  assert.equal(d.productos[1].vendido, 40);
  assert.equal(d.productos[1].vendidoReciente, 0);
  assert.equal(d.productos[2].vendido, 0);
  // costo de lo vendido en el mes = 100 × 173,18 + 10 × 1221,08
  assert.deepEqual(d.mes, { ventas: 3621000, costoVendido: 29529, gastos: 4344000 });
  // la compra de mercancía no es gasto: su costo ya va en costoVendido
  assert.deepEqual(d.gastosExcluidos, [{ concepto: 'COMPRA MERCANCIA', valor: 900000 }]);
  assert.deepEqual(d.sinUnir, ['SERVICIO X']);
});

const quien = req => ({ vend: { rol: 'vendedor' }, admin: { rol: 'admin' } })[(req.headers.authorization || '').replace('Bearer ', '')];
const soloAdmin = (req, res, next) => { const u = quien(req); if (!u) return res.status(401).json({}); if (u.rol !== 'admin') return res.status(403).json({ error: 'solo admin' }); next(); };

async function servidor(leer) {
  const app = express();
  registrarRutaDecisiones(app, { soloAdmin, leer });
  const srv = await new Promise(ok => { const s = app.listen(0, () => ok(s)); });
  const pedir = async (token) => {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/panel/decisiones`, { headers: { Authorization: `Bearer ${token}` } });
    return { status: r.status, cuerpo: await r.json() };
  };
  return { srv, pedir };
}

test('GET /api/panel/decisiones: solo administrador, y se guarda 10 minutos', async () => {
  let lecturas = 0;
  const { srv, pedir } = await servidor(async () => { lecturas++; return { inventario: INV, ventas60: [], ventas30: [], ventasMes: [], gastos: [], totalMes: 0 }; });
  try {
    assert.equal((await pedir('vend')).status, 403);
    const a = await pedir('admin');
    assert.equal(a.status, 200);
    assert.equal(a.cuerpo.productos.length, 3);
    await pedir('admin');
    assert.equal(lecturas, 1);
  } finally { srv.close(); }
});

test('GET /api/panel/decisiones: si VectorPOS falla, responde un error claro', async () => {
  const { srv, pedir } = await servidor(async () => { throw new Error('caído'); });
  try {
    const r = await pedir('admin');
    assert.equal(r.status, 503);
    assert.match(r.cuerpo.error, /VectorPOS/);
  } finally { srv.close(); }
});

test('armarDecisiones: ventas y costo del mes salen del mismo informe (misma foto de VectorPOS)', () => {
  const d = armarDecisiones({
    inventario: INV, ventas60: [], ventas30: [],
    ventasMes: [{ nombre: 'CREED SILVER', cantidad: 100, valor: 35000.02 }, { nombre: 'RECARGA 30ML', cantidad: 2, valor: 9999.99 }],
    gastos: [], totalMes: 1,
  });
  assert.equal(d.mes.ventas, 45000);
});

test('gastos: las bolsas («Envases y empaques») son gasto; solo se aparta la compra de mercancía', () => {
  const d = armarDecisiones({ inventario: INV, ventas60: [], ventas30: [], ventasMes: [], totalMes: 0,
    gastos: [{ concepto: 'Envases y empaques', valor: 150000 }, { concepto: 'NOMINA', valor: 60000 }, { concepto: 'COMPRA DE MERCANCÍA', valor: 900000 }] });
  assert.equal(d.mes.gastos, 210000);
  assert.deepEqual(d.gastosExcluidos, [{ concepto: 'COMPRA DE MERCANCÍA', valor: 900000 }]);
});

test('armarDecisiones: los insumos (alcohol, etc.) no salen en Decisiones, pero su costo sí cuenta', () => {
  const d = armarDecisiones({
    inventario: [...INV, { nombre: 'ALCOHOL', codigo: 'I1', categoria: 'INSUMOS', saldo: 5000, costoUnidad: 10 }],
    ventas60: [{ nombre: 'ALCOHOL', cantidad: 900 }],
    ventas30: [],
    ventasMes: [{ nombre: 'ALCOHOL', cantidad: 300 }],
    gastos: [],
    totalMes: 0,
  });
  assert.deepEqual(d.productos.map(p => p.nombre), ['CREED SILVER', 'TAPA PLANA 10 ML', 'QUIETO']);
  assert.equal(d.mes.costoVendido, 3000); // 300 × 10: el alcohol vendido sigue siendo costo
  assert.deepEqual(d.sinUnir, []);
});
