// Menú de Telegram con botones: secciones → opciones; cada botón llega a algo que Chu sabe hacer.
const test = require('node:test');
const assert = require('node:assert');
const MB = require('../menu-botones');

const fs = require('fs');
const numerosAgente = new Set([...fs.readFileSync(require.resolve('../agente'), 'utf8').matchAll(/^\s+'(\d+)':\s+'\[/gm)].map((m) => m[1]));
const numerosDicc = new Set(Object.keys(require('../diccionario').MENU));

test('el menú principal son botones de secciones, 2 por fila', () => {
  const m = MB.menuPrincipal({ esAdmin: true });
  assert.match(m.texto, /SALMA PERFUM/);
  const filas = m.reply_markup.inline_keyboard;
  assert.ok(filas.every((f) => f.length <= 2));
  const datos = filas.flat().map((b) => b.callback_data);
  for (const s of MB.SECCIONES) assert.ok(datos.includes(`ms:${s.id}`), s.id);
});

test('cada sección muestra sus opciones como botones y un botón para volver', () => {
  for (const s of MB.SECCIONES) {
    const v = MB.menuSeccion(s.id, { esAdmin: true });
    const botones = v.reply_markup.inline_keyboard.flat();
    assert.strictEqual(botones.at(-1).callback_data, 'mm', s.id);
    for (const [n] of s.opciones) assert.ok(botones.some((b) => b.callback_data === `mo:${n}`), `${s.id}: ${n}`);
  }
});

test('cada botón es un número que Chu ya entiende, y cabe en lo que Telegram permite', () => {
  for (const s of MB.SECCIONES) for (const [n, nombre] of s.opciones) {
    assert.ok(numerosAgente.has(n) || numerosDicc.has(n), `${n} (${nombre}) no existe en el menú`);
    assert.ok(Buffer.byteLength(`mo:${n}`) <= 64 && nombre.length <= 30, n);
  }
  assert.strictEqual(MB.opcionDeBoton('mo:61'), '61');
  assert.strictEqual(MB.opcionDeBoton('mo:61; rm'), null);
});

test('los demás usuarios no ven cuentas ni auditoría', () => {
  const datos = MB.menuPrincipal({ esAdmin: false }).reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
  assert.ok(!datos.includes('ms:cuentas') && !datos.includes('ms:auditoria'));
  assert.strictEqual(MB.menuSeccion('cuentas', { esAdmin: false }), null);
  assert.strictEqual(MB.opcionPermitida('51', { esAdmin: false }), false);
  assert.strictEqual(MB.opcionPermitida('1', { esAdmin: false }), true);
});

test('los tickets de hoy están en Ventas', () => {
  assert.ok(MB.SECCIONES.find((s) => s.id === 'ventas').opciones.some(([n]) => n === '61'));
});
