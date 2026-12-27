const test = require('node:test');
const assert = require('node:assert/strict');
const tk = require('../tickets');

// Tickets de ejemplo (no son ventas reales)
const T = [
  { numero: 1, hora: '10:51:00', vendedor: 'ANA PEREZ', total: 60000, anulada: false },
  { numero: 2, hora: '11:38:00', vendedor: 'ana perez', total: 20000, anulada: false },
  { numero: 3, hora: '11:59:00', vendedor: 'LUIS', total: 5000, anulada: false },
  { numero: 4, hora: '12:10:00', vendedor: 'LUIS', total: 99000, anulada: true },
];

test('tickets: quién vendió hoy sale de los tickets (sin anulados, sin duplicar por mayúsculas)', () => {
  const v = tk.porVendedor(T);
  assert.deepEqual(v, [{ cajero: 'Ana Perez', tickets: 2, total: 80000 }, { cajero: 'Luis', tickets: 1, total: 5000 }]);
});

test('tickets: ventas por hora salen de los tickets', () => {
  assert.deepEqual(tk.porHora(T), [{ hora: 10, total: 60000 }, { hora: 11, total: 25000 }]);
});
