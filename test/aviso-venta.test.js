// Aviso de NUEVA VENTA de punta a punta, con VectorPOS y la base de datos simulados.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const HOY = '2026-12-26';
const MAPA = { 'asad lattafa': 'ORIGINALES', 'yara': 'ESENCIAS F', '212 vip black': 'ESENCIAS M', 'tapa plana 100ml': 'ENVASE', 'envase singler color 30ml': 'ENVASE' };
const ANTES = [ // lo del día antes de la venta de las 5 p. m. (seis ventas pequeñas: $195.000)
  { nombre: 'ENVASE SINGLER COLOR 30ML', cantidad: 8, valor: 76550 },
  { nombre: '212 VIP BLACK', cantidad: 50, valor: 17500 },
  { nombre: 'YARA', cantidad: 15, valor: 5250 },
  { nombre: 'TAPA PLANA 100ML', cantidad: 1, valor: 5000 },
  { nombre: 'OTROS', cantidad: 1, valor: 90700 },
];
const AHORA = [...ANTES.filter((p) => p.nombre !== 'TAPA PLANA 100ML'),
  { nombre: 'TAPA PLANA 100ML', cantidad: 2, valor: 10000 },
  { nombre: 'ASAD LATTAFA', cantidad: 1, valor: 195000 }];

function simular(mod, valor) { require.cache[require.resolve(mod)] = { id: mod, filename: mod, loaded: true, exports: valor }; }

test('el aviso dice solo lo de esta venta, agrupado y con la medida correcta', async () => {
  const config = {
    foto_productos_ventas: JSON.stringify({ fecha: HOY, foto: Object.fromEntries(ANTES.map((p) => [p.nombre, { cantidad: p.cantidad, valor: p.valor }])) }),
  };
  simular('node-cron', { schedule: () => {} });
  simular(path.join(__dirname, '../email'), { enviarEmail: async () => {} });
  simular(path.join(__dirname, '../database'), {
    obtenerConfig: async () => ({ ultimo_total_ventas: '195000', ultima_fecha_ventas: HOY }),
    leerConfig: async (k) => config[k] || null,
    guardarConfig: async (k, v) => { config[k] = v; },
    actualizarConfig: async () => {},
    listarUsuarios: async () => [],
  });
  simular(path.join(__dirname, '../monitor-pos'), {
    fechaHoy: () => HOY,
    crearSesionPOS: async () => ({ browser: { close: async () => {} }, page: {} }),
    extraerVentasCajero: async () => [{ total: 395000, efectivo: 300000, bancolombia: 95000 }],
    extraerVentasProducto: async () => AHORA,
    obtenerCategoriaProductos: async () => MAPA,
    mapaCategoriasEnMemoria: () => MAPA,
    inferirCategoria: () => '',
  });
  const enviados = [];
  const reportes = require('../reportes');
  process.env.TELEGRAM_ADMIN_ID = '1';
  reportes.iniciar({ sendMessage: async (id, t) => { enviados.push(t); } });
  await reportes.detectarNuevaVenta();

  assert.strictEqual(enviados.length, 1);
  const t = enviados[0];
  assert.match(t, /NUEVA VENTA · \$200\.000/);
  assert.match(t, /Originales\* — \$195\.000\n• ASAD LATTAFA: 1 unidad — \$195\.000/);
  assert.match(t, /TAPA PLANA 100ML: 1 unidad — \$5\.000/);
  assert.doesNotMatch(t, /YARA|212 VIP|SINGLER/, 'lo de ventas anteriores no sale en este aviso');
  assert.doesNotMatch(t, /\b1 gr\b/);
  assert.match(t, /Hoy llevas \$395\.000\* \(antes \$195\.000\)/);
  // la foto nueva queda guardada para el próximo aviso
  assert.strictEqual(JSON.parse(config.foto_productos_ventas).foto['ASAD LATTAFA'].valor, 195000);
});
