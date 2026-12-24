// Pestaña «Decisiones» de Reportes: qué comprar, qué esperar y qué promocionar.
import { pedirBot } from './chu-api.js';
import { pesos } from './graficas.js';
import { recomendar, resultadoMes } from './recomendaciones.js';

const num = (n) => Number(n).toLocaleString('es-CO', { maximumFractionDigits: 0 });

export function montarDecisiones(h) {
  const estado = h('p', { class: 'nota', role: 'status' }, 'Calculando con tus ventas…');
  const kpis = h('div', { class: 'kpis' });
  const listas = h('div', { class: 'decisiones' });
  const vista = h('div', {}, estado, kpis, listas);
  let pedido = false;

  const tile = (t, v, d, clase = '') =>
    h(
      'div',
      { class: `kpi ${clase}` },
      h('span', { class: 'kpi-titulo' }, t),
      h('strong', { class: 'kpi-valor' }, v),
      h('span', { class: 'kpi-detalle' }, d),
    );

  function lista(titulo, ayuda, items, dato, abierta) {
    const LIMITE = 8;
    const ul = h('ul', { class: 'decision-lista' });
    const fila = (x) =>
      h(
        'li',
        {},
        h(
          'div',
          {},
          h('strong', {}, x.nombre),
          h(
            'small',
            {},
            `Vendido: ${num(x.vendido)} ${x.unidad} · Tienes: ${num(x.saldo)} ${x.unidad}` +
              (x.diasStock ? ` · Alcanza ${num(x.diasStock)} días` : ''),
          ),
        ),
        h('span', { class: 'decision-dato' }, dato(x)),
      );
    ul.append(...items.slice(0, LIMITE).map(fila));
    const mas =
      items.length > LIMITE
        ? h(
            'button',
            {
              type: 'button',
              class: 'secundario chico',
              onclick: () => {
                ul.append(...items.slice(LIMITE).map(fila));
                mas.remove();
              },
            },
            `Ver los ${items.length}`,
          )
        : null;
    return h(
      'details',
      { class: 'decision', open: abierta },
      h('summary', {}, titulo, h('span', { class: 'cuenta' }, String(items.length))),
      h('p', { class: 'nota' }, ayuda),
      items.length ? ul : h('p', { class: 'nada' }, 'Nada por ahora.'),
      mas,
    );
  }

  async function cargar() {
    if (pedido) return;
    pedido = true;
    try {
      const d = await (await pedirBot('/api/panel/decisiones')).json();
      const r = recomendar(d.productos, d.diasVentana);
      const res = resultadoMes(d.mes);
      const quietoPct = Math.round(
        (r.totales.quieto / Math.max(1, r.totales.inventario)) * 100,
      );
      kpis.replaceChildren(
        tile(
          'Vale la pena comprar',
          pesos(r.totales.comprar),
          `${r.comprar.length} productos, para 2 meses`,
        ),
        tile(
          'Plata quieta',
          pesos(r.totales.quieto),
          `${quietoPct}% del inventario, sin ventas en ${d.diasVentana} días`,
          'alerta',
        ),
        tile(
          'Ganancia bruta del mes',
          pesos(res.bruta),
          `${res.margen}% de lo vendido, antes de gastos`,
        ),
        tile(
          res.neta < 0 ? 'Faltó para cubrir gastos' : 'Te quedó',
          pesos(Math.abs(res.neta)),
          `Ventas − costo − gastos (${pesos(d.mes.gastos)})`,
          res.neta < 0 ? 'alerta' : 'bien',
        ),
      );
      listas.replaceChildren(
        lista(
          'Comprar',
          'Se vende y no alcanza para 2 meses.',
          r.comprar,
          (x) => `${num(x.cantidad)} ${x.unidad} · ${pesos(x.costo)}`,
          true,
        ),
        lista(
          'Promocionar',
          'No se vendió en este tiempo. Muévelo antes de comprar más.',
          r.promocionar,
          (x) => pesos(x.valor),
          true,
        ),
        lista(
          'Esperar',
          'Hay suficiente o se vende poco. No compres todavía.',
          r.esperar,
          (x) => (x.diasStock ? `${num(x.diasStock)} días` : 'Recién comprado'),
          false,
        ),
        lista(
          'Agotados por revisar',
          'Sin existencias y con poca venta reciente. Decide si vuelves a traerlos.',
          r.agotados,
          () => 'Agotado',
          false,
        ),
      );
      estado.textContent = `Calculado con las ventas de los últimos ${d.diasVentana} días.`;
    } catch (err) {
      pedido = false; // al volver a entrar a la pestaña se intenta otra vez
      estado.textContent = err.message;
    }
  }

  return { vista, cargar };
}
