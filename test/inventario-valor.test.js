const test = require('node:test');
const assert = require('node:assert/strict');
const { valorarInventario, textoInventarioValor, ultimoCostoCompra } = require('../inventario-valor');

// Filas de movimientos como las lee cuadre-pos: [código, nombre, cantidad, concepto, -, -, fecha, hora, costo]
const mov = (cod, nombre, cant, concepto, fecha, costo) => [cod, nombre, String(cant), concepto, '', '', fecha, '10:00:00', String(costo)];
const movimientos = [
  mov('1', 'ENVASE 30ML', 100, 'Compra', '2026-01-10', '1.500'),
  mov('1', 'ENVASE 30ML', 50, 'Compra', '2026-06-10', '1.800'),   // la última compra manda
  mov('2', 'YARA', 500, 'Compra', '2026-03-01', '350'),
  mov('1', 'ENVASE 30ML', -3, 'Vendido', '2026-06-11', '1.800'),
];
// Inventario de VectorPOS (consultarTodoInventario): saldo y costo del catálogo
const inventario = [
  { nombre: 'ENVASE 30ML', codigo: '1', saldo: 40, medida: 'Unidad', categoria: 'ENVASE', costoUnidad: 1700 },
  { nombre: 'YARA', codigo: '2', saldo: 1000, medida: 'Gramo', categoria: 'ESENCIAS F', costoUnidad: 3500 },   // catálogo 10 veces más: mal puesto
  { nombre: 'ASAD LATTAFA', codigo: '3', saldo: 2, medida: 'Unidad', categoria: 'ORIGINALES', costoUnidad: 120000 }, // nunca comprado en el período
  { nombre: 'TAPA RARA', codigo: '4', saldo: 7, medida: 'Unidad', categoria: 'ENVASE', costoUnidad: 0 },          // sin ningún costo
  { nombre: 'BHARARA', codigo: '5', saldo: -20, medida: 'Gramo', categoria: 'ESENCIAS M', costoUnidad: 400 },      // saldo negativo
  { nombre: 'VACÍO', codigo: '6', saldo: 0, medida: 'Unidad', categoria: 'ENVASE', costoUnidad: 1000 },
];

test('último costo de compra por producto (la compra más reciente)', () => {
  const u = ultimoCostoCompra(movimientos);
  assert.equal(u.get('1').costo, 1800);
  assert.equal(u.get('1').fecha, '2026-06-10');
  assert.equal(u.get('2').costo, 350);
  assert.equal(u.has('3'), false);
});

test('si el inventario no trae el código, busca la compra por el nombre', () => {
  const r = valorarInventario({ inventario: [{ nombre: 'Envase 30ml', saldo: 10, medida: 'Unidad', categoria: 'ENVASE', costoUnidad: 0 }], movimientos });
  assert.equal(r.productos[0].costo, 1800);
  assert.equal(r.productos[0].fuente, 'compra');
});

test('valor real: lo que se pagó la última vez; si nunca se compró, el costo del catálogo', () => {
  const r = valorarInventario({ inventario, movimientos });
  const de = (n) => r.productos.find((p) => p.nombre === n);
  assert.equal(de('ENVASE 30ML').costo, 1800);
  assert.equal(de('ENVASE 30ML').fuente, 'compra');
  assert.equal(de('ENVASE 30ML').valor, 72000);
  assert.equal(de('YARA').costo, 350);
  assert.equal(de('YARA').valor, 350000);
  assert.equal(de('ASAD LATTAFA').fuente, 'catalogo');
  assert.equal(de('ASAD LATTAFA').valor, 240000);
  assert.equal(r.total, 72000 + 350000 + 240000);
  assert.equal(r.totalCatalogo, 40 * 1700 + 1000 * 3500 + 2 * 120000);
  assert.equal(r.conSaldo, 4);            // los que tienen algo hoy (sin contar negativos ni ceros)
});

test('avisa lo que hay que revisar: costo del catálogo que no cuadra, sin costo y saldo negativo', () => {
  const r = valorarInventario({ inventario, movimientos });
  assert.deepEqual(r.costoNoCuadra.map((p) => p.nombre), ['YARA']);
  assert.equal(r.costoNoCuadra[0].costoCatalogo, 3500);
  assert.deepEqual(r.sinCosto.map((p) => p.nombre), ['TAPA RARA']);
  assert.deepEqual(r.negativos.map((p) => p.nombre), ['BHARARA']);
});

test('totales por tipo de producto', () => {
  const r = valorarInventario({ inventario, movimientos });
  const t = Object.fromEntries(r.porTipo.map((x) => [x.tipo, x.valor]));
  assert.equal(t.Envases, 72000);
  assert.equal(t.Esencias, 350000);
  assert.equal(t.Originales, 240000);
});

test('el texto para Telegram muestra el total, los tipos, lo más valioso y lo que hay que revisar', () => {
  const t = textoInventarioValor(valorarInventario({ inventario, movimientos }));
  assert.match(t, /VALOR REAL DEL INVENTARIO/);
  assert.match(t, /\$662\.000/);
  assert.match(t, /Esencias: \$350\.000/);
  assert.match(t, /ASAD LATTAFA/);
  assert.match(t, /YARA.*\$3\.500.*\$350/);
  assert.match(t, /TAPA RARA/);
  assert.match(t, /BHARARA.*−20/);
  assert.match(t, /VectorPOS dice \$3\.808\.000/);
});

test('valor real del inventario en Telegram y en la web: frases, /comando, menú 63 y solo para el administrador', async () => {
  const D = require('../diccionario');
  for (const f of ['valor real del inventario', 'cuánto vale el inventario', 'cuánto vale la mercancía', 'valor del inventario', 'inventario real'])
    assert.equal(D.rutaDirecta(f)?.id, 'inventario_real', f);
  assert.equal(D.rutaDirecta('plata total')?.id, 'plata');
  assert.equal(D.rutaDirecta('cuadre de inventario')?.id ?? 'cuadre', 'cuadre');
  assert.equal(D.MENU['63'], 'inventario_real');
  assert.ok(D.COMANDOS.some(c => c.command === 'mercancia' && c.id === 'inventario_real'));
  assert.ok(require('../menu-botones').SECCIONES.find(s => s.id === 'cuentas').opciones.some(([n]) => n === '63'));
  assert.match(D.textoMenu ? D.textoMenu(true) : '', /63/);
  assert.match(await D.ejecutar({ id: 'inventario_real', arg: '' }, { esAdmin: false }), /⛔/);
});

test('costos de menos de $100 por unidad se muestran con decimal para que la cuenta cuadre a la vista', () => {
  const inv = [{ nombre: 'ALCOHOL', codigo: '9', saldo: 29424, medida: 'Unidad', categoria: 'OTROS', costoUnidad: 12.5 }];
  const t = textoInventarioValor(valorarInventario({ inventario: inv, movimientos: [] }));
  assert.match(t, /ALCOHOL: 29\.424 \S+ × \$12,5 = \*\$367\.800\*/);
});
