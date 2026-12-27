// «11 · Caja de hoy»: los tickets uno por uno (no el top 10 por cantidad) y la misma meta del día del panel.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const tk = require('../tickets');

const HOY = '2026-12-26';
const F = (numero, hora, total, estado = 'Pagada') => ({ numero, hora, total, estado, vendedor: 'MOISES DE ALBA', fecha: HOY });
const L = (numero, nombre, cantidad, valor, categoria) => ({ numero, nombre, cantidad, valor, categoria });
const TICKETS = tk.armarTickets([F(2303, '09:43:04', 35000), F(2309, '16:55:10', 200000), F(2311, '17:40:00', 10000, 'Anulada')], [
  L(2303, 'HAYA', 15, 5250, 'ESENCIAS F'), L(2303, 'ENVASE SINGLER COLOR 30ML', 2, 29750, 'ENVASE'),
  L(2309, 'ASAD LATTAFA', 1, 195000, 'ORIGINALES'), L(2309, 'PERFUMERO 5ML', 1, 5000, 'ENVASE'),
  L(2311, 'YARA', 15, 10000, 'ESENCIAS F'),
]);

const vacio = (extra) => new Proxy(extra, { get: (o, k) => (k in o ? o[k] : /^(parece|es[A-Z])/.test(k) ? () => false : /^(extraer|ventas|consultar)/.test(k) ? async () => [] : async () => null) });
function simular(mod, valor) { const f = require.resolve(mod); require.cache[f] = { id: f, filename: f, loaded: true, exports: valor }; }
const raiz = (m) => path.join(__dirname, '..', m);
simular(raiz('monitor-pos'), vacio({
  fechaHoy: () => HOY, fechaInicioMes: () => '2026-12-01', formatPesos: (v) => Math.round(v || 0).toLocaleString('es-CO'),
  crearSesionPOS: async () => ({ browser: { close: async () => {} }, page: {} }),
  extraerCierresCaja: async () => [], extraerVentasPorHora: async () => [], extraerFacturasConSesion: async () => [],
  extraerVentasCajero: async () => [{ cajero: 'MOISES DE ALBA', total: 235000, tickets: 2, efectivo: 235000 }],
  extraerVentasProducto: async () => [{ nombre: 'HAYA', cantidad: 15, valor: 5250 }, { nombre: 'ENVASE SINGLER COLOR 30ML', cantidad: 2, valor: 29750 }, { nombre: 'ASAD LATTAFA', cantidad: 1, valor: 195000 }, { nombre: 'PERFUMERO 5ML', cantidad: 1, valor: 5000 }],
  extraerTickets: async () => TICKETS, obtenerCategoriaProductos: async () => ({}),
}));
simular(raiz('estadisticas'), vacio({ obtenerDatosRapido: async () => ({ datos: {} }), calcularMetricas: () => ({ metaHoy: 892667, diasQuedan: 6 }) }));
for (const m of ['database', 'ia', 'registros', 'memoria']) simular(raiz(m), vacio({}));
simular('groq-sdk', function Groq() { return vacio({}); });

test('la caja de hoy muestra cada ticket con sus productos y la meta del panel', async () => {
  const r = await require('../agente').procesarMensaje('11', true);
  const t = typeof r === 'string' ? r : r.partes.join('\n');
  assert.match(t, /MOVIMIENTO DE CAJA/);
  assert.match(t, /Total: \*\$235\.000\*/);
  assert.match(t, /META DE HOY: \$892\.667/);
  assert.match(t, /Atrasado del mes: \$570\.086/);
  assert.match(t, /Ventas del día \(2 tickets\)/);
  assert.match(t, /🧾 \*2309\* · 4:55 p\. m\. · \$200\.000\n {3}• ASAD LATTAFA: 1 unidad — \$195\.000/);
  assert.match(t, /🧾 \*2303\* · 9:43 a\. m\. · \$35\.000\n {3}• HAYA: 15 gr/);
  assert.match(t, /❌ \*2311\*.*ANULADO/);
  assert.doesNotMatch(t, /Productos vendidos|🥇/, 'ya no el top 10 por cantidad');
});

test('«ventas de hoy» usa la misma meta del día que la caja', async () => {
  const r = await require('../agente').procesarMensaje('1', true);
  const t = typeof r === 'string' ? r : (r.partes || [r.texto || '']).join('\n');
  assert.match(t, /META DE HOY: \$892\.667/);
  assert.doesNotMatch(t, /1 día ×/);
});
