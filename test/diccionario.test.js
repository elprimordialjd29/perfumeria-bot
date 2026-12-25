const test = require('node:test');
const assert = require('node:assert');
const D = require('../diccionario');

test('cada frase del diccionario llega a su respuesta', () => {
  const malas = [];
  for (const e of D.ENTRADAS) for (const f of e.frases) {
    const r = D.rutaDirecta(f);
    if (r?.id !== e.id) malas.push(`«${f}» → ${r?.id || 'nada'} (debía ser ${e.id})`);
  }
  assert.deepEqual(malas, []);
});

test('cada función tiene su etiqueta para la IA y la IA la conoce', () => {
  const prompt = D.accionesParaIA();
  for (const e of D.ENTRADAS) {
    assert.match(e.tag, /^\[[A-Z_]+\]$/, e.id);
    assert.ok(prompt.includes(e.tag.slice(0, -1)), `${e.tag} no está en las instrucciones de la IA`);
    assert.ok(e.otras.length >= 2, `${e.id}: faltan otras formas de preguntar para la IA`);
  }
});

test('lee la etiqueta que devuelve la IA, con o sin corchetes, y el mes de la cuenta', () => {
  assert.deepEqual(D.leerTag('[CUADRE]'), { id: 'cuadre', arg: '' });
  assert.deepEqual(D.leerTag('  [CUENTA_MES:2026-11]'), { id: 'cuenta', arg: '2026-11' });
  assert.deepEqual(D.leerTag('PERDIDA_PRODUCTO'), { id: 'perdida', arg: '' });
  assert.equal(D.leerTag('Hola, ¿cómo estás?'), null);
  assert.equal(D.leerTag('[REPORTE_HOY]'), null); // las de siempre las sigue manejando el agente
});

test('el diccionario se muestra por grupos, con frases y lo que responde', () => {
  const t = D.textoDiccionario();
  for (const e of D.ENTRADAS) { assert.ok(t.includes(e.frases[0]), e.id); assert.ok(t.includes(e.responde), e.id); }
  for (const g of ['CUENTAS Y FINANZAS', 'AUDITORÍA', 'INVENTARIO Y PÉRDIDAS', 'VENTAS Y CAJA']) assert.ok(t.includes(g), g);
});

test('pedir el diccionario', () => {
  for (const f of ['diccionario', 'qué te puedo preguntar', 'que le puedo preguntar a chu', 'lista de preguntas', 'qué preguntas entiendes', 'cómo te pregunto las cosas'])
    assert.equal(D.rutaDirecta(f)?.id, 'diccionario', f);
});

test('solo el administrador ve cuentas, auditoría e inventario', async () => {
  for (const id of ['cuenta', 'auditoria', 'perdida', 'cuadre', 'inversion'])
    assert.match(await D.ejecutar({ id, arg: '' }, { esAdmin: false, texto: '' }), /⛔/, id);
});

test('lo que no es del diccionario sigue su camino normal', () => {
  for (const f of ['hola', 'ventas de hoy', 'inventario de esencias', 'puse 500 mil de mi bolsillo para envases', 'se pagó el arriendo, 1 millón', 'borra la inversión 3', 'elimina la inversión 12', 'abre el conteo'])
    assert.equal(D.rutaDirecta(f), null, f);
});

test('para el administrador, el informe viejo de faltantes que escoja la IA se cambia por el cuadre exacto', () => {
  assert.deepEqual(D.leerTag('[FALTANTES]', { admin: true }), { id: 'cuadre', arg: '' });
  assert.equal(D.leerTag('[FALTANTES]'), null);   // los demás usuarios siguen con el de siempre
  assert.equal(D.rutaDirecta('dame el valor de cada producto perdido')?.id, 'perdida');
});

test('menú de Telegram: cada comando «/» y cada número del contador llegan a su función', () => {
  assert.ok(D.COMANDOS.length >= 8);
  for (const c of D.COMANDOS) {
    assert.match(c.command, /^[a-z]{3,32}$/, c.command);         // lo que Telegram acepta
    assert.ok(c.description.length > 3 && c.description.length <= 256, c.command);
    assert.equal(D.rutaDirecta(c.frase)?.id, c.id, `/${c.command}`);
  }
  for (const [n, id] of Object.entries(D.MENU)) {
    assert.ok(D.ENTRADAS.some(e => e.id === id), n);
    assert.ok(D.textoMenu().includes(`${n}·`), n);
  }
  const tag = D.tagDeMenu('54');
  assert.deepEqual(D.leerTag(tag), { id: D.MENU['54'], arg: '' });
});
