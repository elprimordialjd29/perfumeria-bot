const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { registrarRutasConteo } = require('../conteos-api');

const USUARIOS = { vend: { rol: 'vendedor', nombre: 'Moises' }, admin: { rol: 'admin', nombre: 'Dueño' } };
const quien = req => USUARIOS[(req.headers.authorization || '').replace('Bearer ', '')];
const conSesion = (req, res, next) => { const u = quien(req); if (!u) return res.status(401).json({ error: 'sesión' }); req.usuarioPanel = u; next(); };
const soloAdmin = (req, res, next) => { const u = quien(req); if (!u) return res.status(401).json({}); if (u.rol !== 'admin') return res.status(403).json({ error: 'solo admin' }); req.usuarioPanel = u; next(); };

function dbFalsa() {
  const llamadas = { guardar: [], terminar: [], crear: [] };
  const lineaCompleta = { producto: 'JADORE FEM', categoria: 'ESENCIAS F', medida: 'Gramos', esperado_inicio: 300, esperado_fin: 300, costo: 100, contado: 280, contado_por: 'Moises', estado: 'faltante', diferencia: -20, valor: -2000 };
  return {
    llamadas,
    conteoAbierto: async () => ({ id: 7, tipo: 'sorpresa', creado: '2026-12-23T15:00:00Z', vence: '2026-12-24T15:00:00Z' }),
    lineasParaContar: async () => [{ producto: 'JADORE FEM', categoria: 'ESENCIAS F', medida: 'Gramos', contado: null, contado_por: null }],
    guardarLinea: async (...a) => { llamadas.guardar.push(a); },
    terminar: async (...a) => { llamadas.terminar.push(a); return [lineaCompleta]; },
    detalle: async id => (id == 7 ? { conteo: { id: 7, tipo: 'sorpresa', estado: 'terminado' }, lineas: [lineaCompleta] } : null),
    listar: async () => [{ id: 7, tipo: 'sorpresa', estado: 'terminado', terminado: '2026-12-23T16:00:00Z', faltante: 2000 }],
    crearConteo: async (o) => { llamadas.crear.push(o); return 8; },
    cancelar: async () => true,
  };
}

async function servidor(deps) {
  const app = express();
  registrarRutasConteo(app, { soloAdmin, conSesion, ...deps });
  const srv = await new Promise(ok => { const s = app.listen(0, () => ok(s)); });
  const base = `http://127.0.0.1:${srv.address().port}`;
  const pedir = async (metodo, ruta, token, cuerpo) => {
    const r = await fetch(base + ruta, { method: metodo, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    return { status: r.status, texto: await r.text() };
  };
  return { srv, pedir };
}

const PROHIBIDO = /esperado|diferencia|valor|costo|faltante|2000|300/i;

test('vendedor: ve qué contar y guarda, sin ninguna cifra esperada', async () => {
  const db = dbFalsa(), avisos = [];
  const { srv, pedir } = await servidor({ db, notificar: async t => avisos.push(t), leerInventario: async () => [{ nombre: 'JADORE FEM', saldo: 300 }], quienesTrabajaron: async () => ['Moises'] });
  try {
    const a = await pedir('GET', '/api/panel/conteo/actual', 'vend');
    assert.equal(a.status, 200);
    assert.doesNotMatch(a.texto, PROHIBIDO);
    assert.match(a.texto, /JADORE FEM/);

    const g = await pedir('POST', '/api/panel/conteo/7/linea', 'vend', { producto: 'JADORE FEM', contado: '12,5' });
    assert.equal(g.status, 200);
    assert.deepEqual(db.llamadas.guardar[0], [7, 'JADORE FEM', 12.5, 'Moises']);
    assert.doesNotMatch(g.texto, PROHIBIDO);

    const mal = await pedir('POST', '/api/panel/conteo/7/linea', 'vend', { producto: 'JADORE FEM', contado: 'doce' });
    assert.equal(mal.status, 400);

    const t = await pedir('POST', '/api/panel/conteo/7/terminar', 'vend');
    assert.equal(t.status, 200);
    assert.doesNotMatch(t.texto, PROHIBIDO);
    assert.equal(db.llamadas.terminar[0][1], 'Moises');
    assert.equal(db.llamadas.terminar[0][2].get('JADORE FEM'), 300);
    assert.equal(avisos.length, 1);
    assert.match(avisos[0], /JADORE FEM/);
  } finally { srv.close(); }
});

test('vendedor: no puede ver resultados, abrir conteos ni aprobar', async () => {
  const { srv, pedir } = await servidor({ db: dbFalsa(), notificar: async () => {}, leerInventario: async () => [], quienesTrabajaron: async () => [] });
  try {
    assert.equal((await pedir('GET', '/api/panel/conteo/7', 'vend')).status, 403);
    assert.equal((await pedir('GET', '/api/panel/conteos', 'vend')).status, 403);
    assert.equal((await pedir('POST', '/api/panel/conteo', 'vend', { tipo: 'mensual' })).status, 403);
    assert.equal((await pedir('POST', '/api/panel/conteo/7/aprobar', 'vend')).status, 403);
  } finally { srv.close(); }
});

test('admin: ve el detalle con lo esperado y la diferencia', async () => {
  const { srv, pedir } = await servidor({ db: dbFalsa(), notificar: async () => {}, leerInventario: async () => [], quienesTrabajaron: async () => [] });
  try {
    const d = await pedir('GET', '/api/panel/conteo/7', 'admin');
    assert.equal(d.status, 200);
    const j = JSON.parse(d.texto);
    assert.equal(j.lineas[0].esperado_fin, 300);
    assert.equal(j.lineas[0].valor, -2000);
    assert.equal((await pedir('GET', '/api/panel/conteo/99', 'admin')).status, 404);
  } finally { srv.close(); }
});

test('admin: abrir el conteo del mes con todo menos insumos; no si ya hay uno abierto', async () => {
  const db = dbFalsa();
  const inv = [{ nombre: 'JADORE FEM', categoria: 'ESENCIAS F', saldo: 300, medida: 'Gramos', costoUnidad: 100 }, { nombre: 'ALCOHOL', categoria: 'INSUMOS VARIOS', saldo: 9000, medida: 'Unidad', costoUnidad: 30 }];
  const { srv, pedir } = await servidor({ db, notificar: async () => {}, leerInventario: async () => inv, quienesTrabajaron: async () => [] });
  try {
    assert.equal((await pedir('POST', '/api/panel/conteo', 'admin', { tipo: 'mensual' })).status, 409);
    db.conteoAbierto = async () => null;
    const r = await pedir('POST', '/api/panel/conteo', 'admin', { tipo: 'mensual' });
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(r.texto).id, 8);
    assert.deepEqual(db.llamadas.crear[0].items.map(p => p.nombre), ['JADORE FEM']);
    assert.equal(db.llamadas.crear[0].tipo, 'mensual');
  } finally { srv.close(); }
});

test('terminar sin poder leer VectorPOS: el aviso al dueño lo dice', async () => {
  const db = dbFalsa(), avisos = [];
  const { srv, pedir } = await servidor({ db, notificar: async t => avisos.push(t), leerInventario: async () => { throw new Error('caído'); }, quienesTrabajaron: async () => [] });
  try {
    const t = await pedir('POST', '/api/panel/conteo/7/terminar', 'vend');
    assert.equal(t.status, 200);
    await new Promise(r => setTimeout(r, 50));
    assert.equal(avisos.length, 1);
    assert.match(avisos[0], /No pude leer VectorPOS al terminar/);
  } finally { srv.close(); }
});
