// Pestaña «Conteo»: los trabajadores cuentan el inventario A CIEGAS (no ven lo que dice
// VectorPOS) y el administrador ve las diferencias y aprueba pasarlo a VectorPOS.
import { pedirBot } from './chu-api.js';

const pesos = (n) => '$' + Math.round(Math.abs(n || 0)).toLocaleString('es-CO');
const unidad = (m) => (/^g/i.test(m || '') ? 'g' : 'und');
const cifra = (n, m) => (n == null ? '—' : `${Number(n).toLocaleString('es-CO')} ${unidad(m)}`);
const cuando = (d) => (d ? new Date(d).toLocaleString('es-CO', { weekday: 'long', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '');
const fecha = (d) => (d ? new Date(d).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const TIPO = { sorpresa: 'Conteo sorpresa', mensual: 'Conteo del mes' };
const ESTADO = { abierto: 'Abierto', terminado: 'Por aprobar', aprobando: 'Pasando a VectorPOS', aprobado: 'Aprobado', vencido: 'Venció sin hacerse', cancelado: 'Cancelado' };
const LINEA = { ok: 'Bien', faltante: 'Faltante', sobrante: 'Sobrante', revisar: 'Revisar', 'sin contar': 'Sin contar' };

export function vistaConteo(h, avisar, esAdmin) {
  const raiz = h('section', { class: 'conteo-vista' });
  const zonaContar = h('div', { class: 'conteo-zona', 'aria-live': 'polite' }, h('div', { class: 'esqueleto conteo-esqueleto' }));
  const zonaAdmin = esAdmin ? h('div', { class: 'conteo-zona' }) : null;
  const detalle = h('div', { class: 'conteo-detalle-zona' }); // se conserva al recargar la lista
  raiz.append(
    h('header', { class: 'rep-cabecera' }, h('h1', {}, 'Conteo')),
    h('p', { class: 'nota conteo-intro' }, esAdmin
      ? 'Los trabajadores cuentan sin ver lo que dice VectorPOS. Aquí ves las diferencias y apruebas pasarlas a VectorPOS.'
      : 'Cuenta lo que hay en físico y escríbelo. No ves lo que dice el sistema: así el conteo es honesto.'),
    zonaContar, zonaAdmin);

  // ── Contar (trabajador; el administrador también puede contar) ──
  async function cargarContar() {
    let d;
    try { d = await (await pedirBot('/api/panel/conteo/actual')).json(); }
    catch (e) { zonaContar.replaceChildren(h('p', { class: 'conteo-vacio' }, e.message)); return; }
    if (!d.id) { zonaContar.replaceChildren(h('div', { class: 'conteo-vacio' }, h('strong', {}, 'No hay conteos pendientes 👌'), h('p', {}, 'Cuando Chu o el administrador pidan un conteo, aparece aquí.'))); return; }
    pintarContar(d);
  }

  function pintarContar(d) {
    const total = d.lineas.length;
    let hechos = d.lineas.filter((l) => l.contado != null).length;
    const guardando = new Set();
    const barra = h('span');
    const textoProgreso = h('strong');
    const progreso = h('div', { class: 'conteo-progreso' }, textoProgreso, h('div', { class: 'conteo-barra', role: 'img' }, barra));
    const actualizar = () => {
      textoProgreso.textContent = `${hechos} de ${total} contados`;
      barra.style.width = `${total ? Math.round((hechos / total) * 100) : 0}%`;
      progreso.lastChild.setAttribute('aria-label', `${hechos} de ${total} contados`);
    };
    actualizar();

    const entradas = [];
    const fila = (l) => {
      const estado = h('span', { class: 'conteo-estado' }, l.contado != null ? `✓ guardado${l.contado_por ? ` (${l.contado_por})` : ''}` : '');
      const entrada = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', enterkeyhint: 'next', 'aria-label': `Cantidad de ${l.producto} en ${unidad(l.medida) === 'g' ? 'gramos' : 'unidades'}`, placeholder: unidad(l.medida) === 'g' ? 'gramos' : 'unidades' });
      if (l.contado != null) entrada.value = String(l.contado).replace('.', ',');
      let ultimo = entrada.value;
      const guardar = async () => {
        const valor = entrada.value.trim();
        if (!valor || valor === ultimo) return;
        estado.textContent = 'Guardando…'; estado.className = 'conteo-estado';
        const tarea = pedirBot(`/api/panel/conteo/${d.id}/linea`, { metodo: 'POST', cuerpo: { producto: l.producto, contado: valor } })
          .then(() => {
            if (l.contado == null) { hechos++; actualizar(); }
            l.contado = valor; ultimo = valor;
            estado.textContent = '✓ guardado'; estado.className = 'conteo-estado ok';
          })
          .catch((e) => { estado.textContent = e.message; estado.className = 'conteo-estado error'; })
          .finally(() => guardando.delete(tarea));
        guardando.add(tarea);
      };
      entrada.addEventListener('blur', guardar);
      entrada.addEventListener('keydown', (ev) => {
        if (ev.key !== 'Enter') return;
        ev.preventDefault();
        const i = entradas.indexOf(entrada);
        (entradas[i + 1] || entrada).focus();
        if (!entradas[i + 1]) entrada.blur();
      });
      entradas.push(entrada);
      return h('li', { class: 'conteo-fila' },
        h('div', { class: 'conteo-nombre' }, h('span', {}, l.producto), estado),
        h('label', { class: 'conteo-campo' }, entrada, h('span', { 'aria-hidden': 'true' }, unidad(l.medida))));
    };

    const grupos = new Map();
    for (const l of d.lineas) { const k = l.categoria || 'Otros'; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(l); }
    const listas = [...grupos].map(([cat, ls]) => h('div', { class: 'conteo-grupo' }, h('h3', {}, cat), h('ul', { class: 'conteo-filas' }, ls.map(fila))));

    const termine = h('button', { type: 'button', class: 'primario conteo-termine' }, 'Terminé');
    termine.addEventListener('click', async () => {
      if (document.activeElement?.tagName === 'INPUT') document.activeElement.blur();
      await Promise.all([...guardando]);
      const faltan = total - hechos;
      if (!confirm(faltan ? `Faltan ${faltan} ${faltan === 1 ? 'producto' : 'productos'} por contar. ¿Terminar igual? Lo que no contaste queda «sin contar».` : '¿Terminaste el conteo? Después ya no se puede cambiar.')) return;
      termine.disabled = true; termine.textContent = 'Enviando…';
      try {
        const r = await (await pedirBot(`/api/panel/conteo/${d.id}/terminar`, { metodo: 'POST' })).json();
        zonaContar.replaceChildren(h('div', { class: 'conteo-vacio' }, h('strong', {}, r.mensaje || '¡Gracias!'), h('p', {}, 'El conteo quedó cerrado.')));
        if (esAdmin) cargarAdmin();
      } catch (e) { avisar(e.message); termine.disabled = false; termine.textContent = 'Terminé'; }
    });

    zonaContar.replaceChildren(
      h('div', { class: 'conteo-cabeza' },
        h('div', {}, h('h2', {}, TIPO[d.tipo] || 'Conteo'), d.vence ? h('p', { class: 'nota' }, `Hazlo antes del ${cuando(d.vence)}`) : null),
        progreso),
      ...listas,
      h('div', { class: 'conteo-pie' }, termine));
  }

  // ── Administrador: abrir, historial, detalle y aprobar ──
  async function cargarAdmin() {
    if (!zonaAdmin) return;
    const abrir = h('button', { type: 'button', class: 'secundario chico' }, 'Abrir conteo del mes');
    abrir.addEventListener('click', async () => {
      if (!confirm('¿Abrir el conteo del mes? Los trabajadores lo verán en esta pestaña (todo el inventario menos el alcohol e insumos).')) return;
      abrir.disabled = true;
      try { const r = await (await pedirBot('/api/panel/conteo', { metodo: 'POST', cuerpo: { tipo: 'mensual' } })).json(); avisar(`Conteo abierto: ${r.productos} productos.`); cargarContar(); cargarAdmin(); }
      catch (e) { avisar(e.message); abrir.disabled = false; }
    });
    let lista;
    try { lista = (await (await pedirBot('/api/panel/conteos')).json()).conteos || []; }
    catch (e) { zonaAdmin.replaceChildren(h('p', { class: 'nota' }, e.message)); return; }
    const items = lista.map((c) => {
      const ver = h('button', { type: 'button', class: 'secundario chico' }, 'Ver');
      ver.addEventListener('click', () => verDetalle(c.id, detalle));
      return h('li', {},
        h('div', { class: 'conteo-item' },
          h('strong', {}, `${TIPO[c.tipo] || 'Conteo'} · ${fecha(c.creado)}`),
          h('span', { class: `chip-conteo ${c.estado}` }, ESTADO[c.estado] || c.estado),
          h('small', {}, c.estado === 'abierto' ? `${c.contados} de ${c.productos} contados` : [c.faltante > 0 ? `Faltan ${pesos(c.faltante)}` : 'Sin faltantes', c.revisar ? ` · ${c.revisar} por revisar` : ''].join(''))),
        ver);
    });
    zonaAdmin.replaceChildren(
      h('div', { class: 'conteo-cabeza' }, h('h2', {}, 'Resultados'), abrir),
      items.length ? h('ul', { class: 'conteo-lista' }, items) : h('p', { class: 'nota' }, 'Todavía no hay conteos.'),
      detalle);
  }

  async function verDetalle(id, zona) {
    zona.replaceChildren(h('div', { class: 'esqueleto conteo-esqueleto' }));
    let d;
    try { d = await (await pedirBot(`/api/panel/conteo/${id}`)).json(); }
    catch (e) { zona.replaceChildren(h('p', { class: 'nota' }, e.message)); return; }
    const { conteo: c, lineas, resumen: r } = d;
    const cerrado = c.estado !== 'abierto';
    const ordenadas = [...lineas].sort((a, b) => Math.abs(b.valor || 0) - Math.abs(a.valor || 0));
    const tabla = h('table', { class: 'conteo-tabla' },
      h('thead', {}, h('tr', {}, ['Producto', 'VectorPOS', 'Contado', 'Diferencia', 'Valor', 'Estado', 'Contó'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, ordenadas.map((l) => h('tr', { class: l.estado || '' },
        h('th', { scope: 'row' }, l.producto),
        h('td', {}, cifra(cerrado ? l.esperado_fin : l.esperado_inicio, l.medida)),
        h('td', {}, cifra(l.contado, l.medida)),
        h('td', {}, l.diferencia ? `${l.diferencia > 0 ? '+' : '−'}${cifra(Math.abs(l.diferencia), l.medida)}` : '—'),
        h('td', {}, l.valor ? `${l.valor > 0 ? '+' : '−'}${pesos(l.valor)}` : '—'),
        h('td', {}, h('span', { class: `chip-linea ${(l.estado || '').replace(' ', '-')}` }, LINEA[l.estado] || 'Contando')),
        h('td', {}, l.contado_por || '—')))));
    const acciones = h('div', { class: 'conteo-acciones' });
    const pasos = h('ol', { class: 'conteo-pasos', 'aria-live': 'polite' });
    if (c.estado === 'terminado') {
      const aprobar = h('button', { type: 'button', class: 'primario conteo-aprobar' }, 'Aprobar y pasar a VectorPOS');
      aprobar.addEventListener('click', async () => {
        const n = d.aPasar ?? lineas.filter((l) => l.contado != null).length;
        if (!confirm(`Chu va a registrar en VectorPOS (Registro de saldo) ${n} ${n === 1 ? 'producto' : 'productos'} con la cantidad contada. Los que quedaron «revisar» o sin contar no se pasan. ¿Seguir?`)) return;
        aprobar.disabled = true;
        try {
          const res = await (await pedirBot(`/api/panel/conteo/${id}/aprobar`, { metodo: 'POST' })).json();
          if (res.trabajo) seguir(res.trabajo, pasos, () => { cargarAdmin(); });
        } catch (e) { avisar(e.message); aprobar.disabled = false; }
      });
      acciones.append(aprobar);
    }
    if (c.estado === 'abierto') {
      const cancelar = h('button', { type: 'button', class: 'peligro' }, 'Cancelar este conteo');
      cancelar.addEventListener('click', async () => {
        if (!confirm('¿Cancelar el conteo? Lo contado hasta ahora se descarta.')) return;
        try { await pedirBot(`/api/panel/conteo/${id}/cancelar`, { metodo: 'POST' }); avisar('Conteo cancelado.'); cargarContar(); cargarAdmin(); }
        catch (e) { avisar(e.message); }
      });
      acciones.append(cancelar);
    }
    zona.replaceChildren(h('article', { class: 'conteo-detalle' },
      h('h2', {}, `${TIPO[c.tipo] || 'Conteo'} · ${fecha(c.creado)}`),
      h('p', { class: 'nota' }, [ESTADO[c.estado] || c.estado, c.terminado_por ? ` · terminó ${c.terminado_por}` : '', c.abierto_por ? ` · lo abrió ${c.abierto_por}` : ''].join('')),
      cerrado ? h('div', { class: 'conteo-resumen' },
        h('div', { class: r.faltante ? 'malo' : '' }, h('small', {}, 'Faltante'), h('strong', {}, pesos(r.faltante))),
        h('div', {}, h('small', {}, 'Sobrante'), h('strong', {}, pesos(r.sobrante))),
        h('div', {}, h('small', {}, 'Por revisar'), h('strong', {}, String(r.revisar)))) : null,
      h('div', { class: 'conteo-tabla-caja' }, tabla),
      acciones, pasos));
    zona.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // Pasos en vivo mientras Chu escribe en VectorPOS
  function seguir(t, lista, alTerminar) {
    const pintar = (x) => {
      lista.replaceChildren(...x.pasos.map((p) => h('li', { class: p.estado }, p.texto, p.detalle ? h('small', {}, ` ${p.detalle}`) : null)));
      if (x.listo) {
        lista.append(h('li', { class: x.ok === false ? 'error' : 'hecho' }, (x.resultado?.textos || []).join('\n').replace(/[*_]/g, '')));
        alTerminar?.();
      }
    };
    pintar(t);
    const sondeo = setInterval(async () => {
      try {
        const x = await (await pedirBot(`/api/panel/trabajo/${t.id}`)).json();
        pintar(x);
        if (x.listo || !lista.isConnected) clearInterval(sondeo);
      } catch { clearInterval(sondeo); }
    }, 1500);
  }

  cargarContar();
  cargarAdmin();
  return raiz;
}
