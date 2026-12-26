// Aviso por ticket de punta a punta, con VectorPOS y la base de datos simulados.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const tk = require('../tickets');

const HOY = '2026-12-26';
const T = (numero, hora, total, items, estado = 'Pagada') => ({ numero, hora, total, estado, vendedor: 'MOISES DE ALBA', cajero: 'MOISES DE ALBA', fecha: HOY, items });
const TICKETS = tk.armarTickets([
  T(2308, '16:29:47', 30000),
  T(2309, '17:00:10', 200000),
  T(2310, '17:05:00', 15000),
], [
  { numero: 2308, nombre: 'COCO MADEMOISELLE', cantidad: 15, valor: 5250, categoria: 'ESENCIAS F' },
  { numero: 2308, nombre: 'ENVASE SINGLER COLOR 30ML', cantidad: 2, valor: 24750, categoria: 'ENVASE' },
  { numero: 2309, nombre: 'ASAD LATTAFA', cantidad: 1, valor: 195000, categoria: 'ORIGINALES' },
  { numero: 2309, nombre: 'TAPA PLANA 100ML', cantidad: 1, valor: 5000, categoria: 'ENVASE' },
  { numero: 2310, nombre: 'YARA', cantidad: 15, valor: 5250, categoria: 'ESENCIAS F' },
  { numero: 2310, nombre: 'PERFUMERO 5ML', cantidad: 1, valor: 9750, categoria: 'ENVASE' },
]);

function simular(mod, valor) { require.cache[require.resolve(mod)] = { id: mod, filename: mod, loaded: true, exports: valor }; }

test('un mensaje por cada ticket nuevo, con sus productos; el día al final del último', async () => {
  const config = { ultimo_ticket_avisado: JSON.stringify({ fecha: HOY, numero: 2308 }) };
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
    extraerVentasCajero: async () => [{ total: 245000, efectivo: 245000 }],
    extraerTickets: async () => TICKETS,
    extraerVentasProducto: async () => [],
    inferirCategoria: () => '',
  });
  const enviados = [];
  const reportes = require('../reportes');
  process.env.TELEGRAM_ADMIN_ID = '1';
  reportes.iniciar({ sendMessage: async (id, t) => { enviados.push(t); } });
  await reportes.detectarNuevaVenta();

  assert.strictEqual(enviados.length, 2, 'tickets 2309 y 2310');
  assert.match(enviados[0], /NUEVA VENTA — 2026-12-26/);
  assert.match(enviados[0], /Ticket 2309 · 5:00 p\. m\. · Moises De Alba/);
  assert.match(enviados[0], /\+\$200\.000/);
  assert.match(enviados[0], /Antes: \*\$30\.000\*/);
  assert.match(enviados[0], /Total del día: \*\$230\.000\*/);
  assert.match(enviados[0], /ASAD LATTAFA: 1 unidad — \$195\.000/);
  assert.match(enviados[0], /Ventas del día \(2\)/);
  assert.doesNotMatch(enviados[0], /YARA|PERFUMERO/, 'cada venta solo con lo suyo y lo que iba hasta ahí');
  assert.match(enviados[1], /Ticket 2310/);
  assert.match(enviados[1], /YARA: 15 gr — \$5\.250/);
  assert.match(enviados[1], /Total del día: \*\$245\.000\*/);
  assert.match(enviados[1], /Ventas del día \(3\)/);
  assert.match(enviados[1], /Efectivo \$245\.000/);
  assert.strictEqual(JSON.parse(config.ultimo_ticket_avisado).numero, 2310, 'no se vuelven a avisar');

  enviados.length = 0;
  await reportes.detectarNuevaVenta();
  assert.strictEqual(enviados.length, 0, 'en la siguiente revisión no repite nada');
});
