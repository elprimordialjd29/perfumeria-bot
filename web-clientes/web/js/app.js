import * as api from './api.js';
import { urlApi, SERVIDOR_PREDETERMINADO } from './config.js';
import { agrupar, linkWhatsApp, mensajeCumple, diasHastaCumple } from './cumples.js';
import { vistaReportes } from './reportes.js';
import { vistaEstado } from './estado.js';
import { vistaConteo } from './conteo.js';
import { vistaCuentas } from './cuentas.js';

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DIAS_SEMANA = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const MENSAJE_PREDETERMINADO = '¡Feliz cumpleaños, {nombre}! 🎉 En Perfumería Salma queremos celebrarte con un regalo especial. Te esperamos.';

const ajustes = {
  get codigoPais() { return localStorage.getItem('codigoPais') || '57'; },
  get mensaje() { return localStorage.getItem('mensaje') || MENSAJE_PREDETERMINADO; },
};

const app = document.getElementById('app');
const barra = document.querySelector('.barra');
const dialogo = document.getElementById('dialogo-cliente');
const form = document.getElementById('form-cliente');
let clientes = null;

/** Crea un elemento. Los textos siempre van como texto (nunca como HTML). */
function h(tag, attrs = {}, ...hijos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...hijos.flat().filter((x) => x != null && x !== false));
  return el;
}

function avisar(texto) {
  const aviso = document.getElementById('aviso');
  aviso.textContent = texto;
  aviso.classList.add('visible');
  clearTimeout(avisar.t);
  avisar.t = setTimeout(() => aviso.classList.remove('visible'), 2800);
}

const fechaCorta = (c) => `${c.dia} de ${MESES[c.mes - 1]}`;
const sinAcentos = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function telefonoBonito(t) {
  const m = /^(57)?(\d{3})(\d{3})(\d{4})$/.exec(t);
  return m ? `${m[1] ? '+57 ' : ''}${m[2]} ${m[3]} ${m[4]}` : t;
}

function cuando(dias) {
  if (dias === 0) return 'hoy';
  if (dias === 1) return 'mañana';
  return `en ${dias} días`;
}

function botonWhatsApp(c, conTexto) {
  const nombre = c.nombre.split(' ')[0];
  return h('a', {
    class: conTexto ? 'wa' : 'wa wa-icono',
    href: linkWhatsApp(c.telefono, ajustes.codigoPais, mensajeCumple(ajustes.mensaje, c.nombre)),
    target: '_blank',
    rel: 'noopener',
    'aria-label': conTexto ? null : `Felicitar a ${nombre} por WhatsApp`,
  }, iconoWhatsApp(), conTexto ? `Felicitar a ${nombre}` : null);
}

/** Botón de WhatsApp según la autorización: No → sin botón; sin preguntar → botón y aviso. */
function contacto(c, conTexto) {
  if (c.autoriza === 0) return { boton: null, nota: 'No desea mensajes' };
  return { boton: botonWhatsApp(c, conTexto), nota: c.autoriza === 1 ? null : 'Falta preguntar autorización' };
}

/** Etiqueta de la autorización para la lista de clientes. */
function estadoAutoriza(c) {
  if (c.autoriza === 1) return h('span', { class: 'estado activo' }, 'Autoriza');
  if (c.autoriza === 0) return h('span', { class: 'estado no' }, 'No desea mensajes');
  return h('span', { class: 'estado apagado' }, 'Sin preguntar');
}

function fechaLarga(iso) {
  const d = new Date(iso);
  return `${d.getDate()} de ${MESES[d.getMonth()]} de ${d.getFullYear()}`;
}

function iconoWhatsApp() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', 'M12 3a9 9 0 0 0-7.8 13.5L3 21l4.6-1.2A9 9 0 1 0 12 3zm4.6 12.6c-.2.6-1.1 1.1-1.6 1.2-.4 0-.9.1-2.9-.7-2.4-1-4-3.5-4.1-3.7-.1-.2-1-1.3-1-2.5s.6-1.8.9-2c.2-.3.5-.3.6-.3h.5c.2 0 .4 0 .6.4l.8 2c.1.2.1.3 0 .5l-.3.5-.4.4c-.1.1-.3.3-.1.6.2.3.7 1.2 1.6 1.9 1.1 1 2 1.3 2.3 1.4.3.1.4.1.6-.1l.8-1c.2-.3.4-.2.6-.1l1.9.9c.3.1.5.2.5.3.1.1.1.6-.1 1.2z');
  svg.append(p);
  return svg;
}

async function cargarClientes(forzar = false) {
  if (!clientes || forzar) clientes = await api.listarClientes();
  return clientes;
}

/* ---------- Vistas ---------- */

function vistaEntrada() {
  const error = h('p', { class: 'error', role: 'alert', hidden: true });
  const usuario = h('input', { name: 'usuario', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', required: true });
  const input = h('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: true });
  const boton = h('button', { class: 'primario', type: 'submit' }, 'Entrar');
  const formEntrada = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      boton.disabled = true;
      error.hidden = true;
      try {
        await api.entrar(usuario.value, input.value);
        location.hash = '#inicio';
        mostrar();
      } catch (err) {
        error.textContent = err.message;
        error.hidden = false;
        input.select();
      } finally {
        boton.disabled = false;
      }
    },
  }, h('label', {}, 'Usuario', usuario), h('label', {}, 'Contraseña', input), error, boton);
  return h('section', { class: 'entrada' },
    h('div', { class: 'frasco', 'aria-hidden': 'true' }),
    h('h1', {}, 'Perfumería Salma'),
    h('p', { class: 'sub' }, 'Clientes y cumpleaños'),
    formEntrada);
}

async function vistaInicio() {
  const lista = await cargarClientes(true);
  const hoy = new Date();
  const g = agrupar(lista, hoy);
  const fechaHoy = `${hoy.getDate()} de ${MESES[hoy.getMonth()]}`;

  let contenidoHoy;
  if (g.hoy.length) {
    contenidoHoy = h('ul', { class: 'festejados' }, g.hoy.map((c) => {
      const { boton, nota } = contacto(c, true);
      return h('li', {},
        h('p', { class: 'nombre-grande' }, c.nombre),
        h('p', { class: 'detalle' }, [c.edad ? `Cumple ${c.edad} años` : 'Cumple años hoy', c.notas ? ` · ${c.notas}` : ''].join('')),
        nota ? h('p', { class: 'nota-autoriza' }, nota) : null,
        boton);
    }));
  } else {
    const proximos = lista.map((c) => ({ ...c, dias: diasHastaCumple(c, hoy) })).sort((a, b) => a.dias - b.dias);
    const p = proximos[0];
    contenidoHoy = h('div', {},
      h('p', { class: 'nombre-grande vacio' }, 'Hoy nadie cumple años'),
      p ? h('p', { class: 'detalle' }, `El próximo es ${p.nombre}, ${cuando(p.dias)} (${fechaCorta(p)}).`)
        : h('p', { class: 'detalle' }, h('a', { href: '#clientes' }, 'Agrega tu primer cliente'), ' para empezar a recibir los cumpleaños aquí.'));
  }

  const filas = (items) => h('ul', { class: 'proximos' }, items.map((c) => {
    const fecha = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() + c.dias);
    const { boton, nota } = contacto(c, false);
    return h('li', {},
      h('span', { class: 'dia' }, h('small', {}, DIAS_SEMANA[fecha.getDay()]), String(fecha.getDate())),
      h('span', { class: 'quien' }, h('strong', {}, c.nombre), h('small', {}, [cuando(c.dias), c.edad ? `cumple ${c.edad}` : null].filter(Boolean).join(' · ')),
        nota ? h('small', { class: 'nota-autoriza' }, nota) : null),
      boton);
  }));

  const seccion = (clase, titulo, items, vacio) => h('section', { class: `grupo ${clase}` },
    h('h2', {}, titulo, h('span', { class: 'cuenta' }, String(items.length))),
    items.length ? filas(items) : h('p', { class: 'nada' }, vacio));

  return h('div', { class: 'inicio' },
    h('section', { class: 'hoy', 'aria-labelledby': 'titulo-hoy' },
      h('div', { class: 'etiqueta' },
        h('h1', { id: 'titulo-hoy' }, h('span', { class: 'lazo', 'aria-hidden': 'true' }), `Hoy, ${fechaHoy}`),
        contenidoHoy)),
    h('div', { class: 'columnas' },
      seccion('semana', 'Esta semana', g.semana, 'Nadie cumple en los próximos 7 días.'),
      seccion('mes', `Resto de ${MESES[hoy.getMonth()]}`, g.mes, `Nadie más cumple en ${MESES[hoy.getMonth()]}.`)));
}

async function vistaClientes() {
  const lista = await cargarClientes();
  const contenedor = h('ul', { class: 'lista-clientes' });
  const titulo = h('h1', {}, 'Clientes', h('span', { class: 'cuenta' }, String(lista.length)));
  const buscar = h('input', { type: 'search', placeholder: 'Nombre o teléfono', autocomplete: 'off', oninput: () => pintar() });

  function pintar() {
    const q = sinAcentos(buscar.value.trim());
    const qDigitos = buscar.value.replace(/\D/g, '');
    const visibles = lista.filter((c) => !q || sinAcentos(c.nombre).includes(q) || (qDigitos.length >= 3 && c.telefono.includes(qDigitos)));
    contenedor.replaceChildren(...visibles.map((c) => h('li', {},
      h('button', { class: 'cliente', type: 'button', onclick: () => abrirDialogo(c) },
        h('strong', {}, c.nombre),
        h('span', {}, telefonoBonito(c.telefono)),
        h('span', { class: 'cumple' }, fechaCorta(c)),
        c.registrado_por ? h('span', { class: 'registro' }, `Registrado por ${c.registrado_por}`) : null,
        estadoAutoriza(c)))));
    if (!lista.length) contenedor.replaceChildren(h('li', { class: 'nada' }, 'Aún no tienes clientes. Agrega el primero con el botón «Agregar cliente».'));
    else if (!visibles.length) contenedor.replaceChildren(h('li', { class: 'nada' }, `Ningún cliente coincide con «${buscar.value}».`));
  }
  pintar();

  return h('div', { class: 'clientes' },
    h('div', { class: 'cabecera' }, titulo,
      h('button', { class: 'primario', type: 'button', onclick: () => abrirDialogo(null) }, '+ Agregar cliente')),
    h('label', { class: 'buscar' }, h('span', { class: 'oculto' }, 'Buscar'), buscar),
    contenedor);
}

function vistaAjustes() {
  const codigo = h('input', { name: 'codigo', inputmode: 'numeric', value: ajustes.codigoPais, maxlength: '4' });
  const mensaje = h('textarea', { name: 'mensaje', rows: '4' }, ajustes.mensaje);
  const servidor = h('input', { name: 'servidor', type: 'url', value: localStorage.getItem('apiUrl') ?? '', placeholder: urlApi() || SERVIDOR_PREDETERMINADO });

  const guardar = (e) => {
    e.preventDefault();
    localStorage.setItem('codigoPais', codigo.value.replace(/\D/g, '') || '57');
    localStorage.setItem('mensaje', mensaje.value.trim() || MENSAJE_PREDETERMINADO);
    if (servidor.value.trim()) localStorage.setItem('apiUrl', servidor.value.trim());
    else localStorage.removeItem('apiUrl');
    avisar('Ajustes guardados');
  };

  const descargar = async () => {
    try {
      const blob = await api.descargarCsv();
      const a = h('a', { href: URL.createObjectURL(blob), download: `clientes-salma-${new Date().toISOString().slice(0, 10)}.csv` });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch (err) {
      avisar(err.message);
    }
  };

  const yo = api.sesion();
  return h('div', { class: 'ajustes' },
    h('h1', {}, 'Ajustes'),
    yo ? h('p', { class: 'sesion' }, `Sesión: ${yo.nombre} (${yo.rol === 'admin' ? 'administrador' : 'vendedor'})`) : null,
    h('form', { onsubmit: guardar },
      h('label', {}, 'Código de país para WhatsApp', codigo,
        h('small', {}, 'Colombia es 57. Se agrega a los teléfonos de 10 dígitos.')),
      h('label', {}, 'Mensaje de cumpleaños', mensaje,
        h('small', {}, '{nombre} se reemplaza por el nombre del cliente.')),
      h('details', {}, h('summary', {}, 'Servidor'),
        h('label', {}, 'Dirección del servidor', servidor,
          h('small', {}, 'Déjalo vacío para usar la dirección de siempre.'))),
      h('button', { class: 'primario', type: 'submit' }, 'Guardar ajustes')),
    !api.esAdmin() ? null : h('section', { class: 'bloque' },
      h('h2', {}, 'Respaldo'),
      h('p', {}, 'Descarga todos tus clientes en un archivo que se abre con Excel.'),
      h('button', { class: 'secundario', type: 'button', onclick: descargar }, 'Descargar clientes (Excel)')),
    h('section', { class: 'bloque' },
      h('button', { class: 'secundario', type: 'button', onclick: () => { api.cerrarSesion(); clientes = null; location.hash = '#login'; mostrar(); } }, 'Cerrar sesión')));
}

/* ---------- Vendedores (solo administrador) ---------- */

async function vistaVendedores() {
  const lista = await api.listarUsuarios();
  const yo = api.sesion();

  function dialogoVendedor(u) {
    // u = null: crear vendedor; u = usuario: cambiar su contraseña.
    const error = h('p', { class: 'error', role: 'alert', hidden: true });
    const campos = u
      ? [h('p', { class: 'detalle-dialogo' }, `${u.nombre} (${u.usuario})`),
        h('label', {}, 'Nueva contraseña', h('input', { name: 'password', type: 'password', autocomplete: 'new-password', required: true }))]
      : [h('label', {}, 'Nombre', h('input', { name: 'nombre', autocomplete: 'off', required: true, maxlength: '100' })),
        h('label', {}, 'Usuario', h('input', { name: 'usuario', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', required: true }),
          h('small', {}, 'Lo usará para entrar. Solo letras, números, punto o guion.')),
        h('label', {}, 'Contraseña inicial', h('input', { name: 'password', type: 'text', autocomplete: 'off', required: true }),
          h('small', {}, 'Mínimo 8 caracteres. Entrégasela al vendedor.'))];
    const d = h('dialog', { id: 'dialogo-vendedor', 'aria-labelledby': 'titulo-vendedor' });
    const f = h('form', {
      novalidate: true,
      onsubmit: async (e) => {
        e.preventDefault();
        const datos = Object.fromEntries(new FormData(f));
        try {
          if (u) await api.actualizarUsuario(u.id, { password: datos.password });
          else await api.crearUsuario(datos);
          d.close();
          avisar(u ? 'Contraseña cambiada' : 'Vendedor creado');
          mostrar();
        } catch (err) {
          error.textContent = err.message;
          error.hidden = false;
        }
      },
    },
    h('h2', { id: 'titulo-vendedor' }, u ? 'Cambiar contraseña' : 'Agregar vendedor'),
    ...campos, error,
    h('div', { class: 'acciones' }, h('span', { class: 'espacio' }),
      h('button', { type: 'button', class: 'secundario', onclick: () => d.close() }, 'Cancelar'),
      h('button', { type: 'submit', class: 'primario' }, u ? 'Guardar contraseña' : 'Guardar vendedor')));
    d.append(f);
    d.addEventListener('close', () => d.remove());
    document.body.append(d);
    d.showModal();
    f.querySelector('input').focus();
  }

  async function cambiarEstado(u) {
    const activar = !u.activo;
    if (!activar && !confirm(`¿Desactivar a ${u.nombre}? Ya no podrá entrar. Sus clientes se conservan.`)) return;
    try {
      await api.actualizarUsuario(u.id, { activo: activar });
      avisar(activar ? 'Vendedor reactivado' : 'Vendedor desactivado');
      mostrar();
    } catch (err) {
      avisar(err.message);
    }
  }

  return h('div', { class: 'vendedores' },
    h('div', { class: 'cabecera' },
      h('h1', {}, 'Vendedores', h('span', { class: 'cuenta' }, String(lista.filter((u) => u.rol === 'vendedor').length))),
      h('button', { class: 'primario', type: 'button', onclick: () => dialogoVendedor(null) }, '+ Agregar vendedor')),
    h('ul', { class: 'lista-vendedores' }, lista.map((u) => h('li', { class: `vendedor${u.activo ? '' : ' inactivo'}` },
      h('div', { class: 'quien' },
        h('strong', {}, u.nombre, u.id === yo?.id ? ' (tú)' : ''),
        h('small', {}, `${u.usuario} · ${u.rol === 'admin' ? 'Administrador' : 'Vendedor'}`)),
      h('span', { class: `estado ${u.activo ? 'activo' : 'apagado'}` }, u.activo ? 'Activo' : 'Inactivo'),
      h('div', { class: 'botones' },
        h('button', { type: 'button', class: 'secundario chico', onclick: () => dialogoVendedor(u) }, 'Cambiar contraseña'),
        u.rol === 'admin' ? null : h('button', { type: 'button', class: 'secundario chico', onclick: () => cambiarEstado(u) }, u.activo ? 'Desactivar' : 'Reactivar'))))),
    lista.length === 1 ? h('p', { class: 'nada' }, 'Aún no tienes vendedores. Crea el primero con «Agregar vendedor».') : null);
}

/* ---------- Formulario de cliente ---------- */

form.dia.append(...Array.from({ length: 31 }, (_, i) => h('option', { value: String(i + 1) }, String(i + 1))));
form.mes.append(...MESES.map((m, i) => h('option', { value: String(i + 1) }, m)));
let editando = null;
const errorForm = form.querySelector('.error');
const botonBorrar = form.querySelector('[data-accion="borrar"]');

function abrirDialogo(c) {
  editando = c;
  form.reset();
  errorForm.hidden = true;
  document.getElementById('titulo-dialogo').textContent = c ? 'Editar cliente' : 'Agregar cliente';
  botonBorrar.hidden = !c || !api.esAdmin();
  const registro = form.querySelector('.registro-dialogo');
  registro.hidden = !c?.registrado_por;
  registro.textContent = c?.registrado_por ? `Registrado por ${c.registrado_por}` : '';
  const textoAutoriza = form.querySelector('.autoriza-dialogo');
  const marcada = c?.autoriza === 1 ? 'si' : c?.autoriza === 0 ? 'no' : null;
  for (const r of form.querySelectorAll('[name="autoriza"]')) r.checked = r.value === marcada;
  textoAutoriza.hidden = !(marcada && c.autoriza_fecha);
  textoAutoriza.textContent = textoAutoriza.hidden ? ''
    : [`${marcada === 'si' ? 'Autorizó' : 'No autorizó'} el ${fechaLarga(c.autoriza_fecha)}`, c.autoriza_por_nombre].filter(Boolean).join(' · ');
  if (c) {
    form.nombre.value = c.nombre;
    form.telefono.value = telefonoBonito(c.telefono);
    form.dia.value = String(c.dia);
    form.mes.value = String(c.mes);
    form.anio.value = c.anio ?? '';
    form.notas.value = c.notas ?? '';
  }
  dialogo.showModal();
  form.nombre.focus();
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const datos = Object.fromEntries(new FormData(form));
  const boton = form.querySelector('[type="submit"]');
  boton.disabled = true;
  try {
    if (editando) await api.actualizarCliente(editando.id, datos);
    else await api.crearCliente(datos);
    dialogo.close();
    avisar('Cliente guardado');
    await cargarClientes(true);
    mostrar();
  } catch (err) {
    errorForm.textContent = err.message;
    errorForm.hidden = false;
  } finally {
    boton.disabled = false;
  }
});

form.querySelector('[data-accion="cancelar"]').addEventListener('click', () => dialogo.close());
botonBorrar.addEventListener('click', async () => {
  if (!editando || !confirm(`¿Borrar a ${editando.nombre}? Esta acción no se puede deshacer.`)) return;
  try {
    await api.borrarCliente(editando.id);
    dialogo.close();
    avisar('Cliente borrado');
    await cargarClientes(true);
    mostrar();
  } catch (err) {
    errorForm.textContent = err.message;
    errorForm.hidden = false;
  }
});

/* ---------- Navegación ---------- */

const VISTAS = { inicio: vistaInicio, clientes: vistaClientes, reportes: () => vistaReportes(h, avisar), vendedores: vistaVendedores, estado: () => vistaEstado(h, avisar), cuentas: () => vistaCuentas(h, avisar), conteo: () => vistaConteo(h, avisar, api.esAdmin()), ajustes: vistaAjustes };
const SOLO_ADMIN = ['vendedores', 'reportes', 'estado', 'cuentas'];

async function mostrar() {
  let conSesion = Boolean(api.token());
  if (conSesion && !api.sesion()) {
    // Sesión de antes de existir los usuarios, o datos borrados: se piden de nuevo.
    try {
      await api.cargarSesion();
    } catch {
      api.cerrarSesion();
      conSesion = false;
    }
  }
  let vista = location.hash.slice(1);
  if (!conSesion) vista = 'login';
  else if (!VISTAS[vista] || (SOLO_ADMIN.includes(vista) && !api.esAdmin())) vista = 'inicio';
  barra.hidden = !conSesion;
  for (const a of document.querySelectorAll('[data-solo-admin]')) a.hidden = !api.esAdmin();
  // La entrada ya visible no se vuelve a dibujar: borraría lo que la persona está escribiendo.
  if (vista === 'login' && document.body.dataset.vista === 'login' && app.querySelector('.entrada')) return;
  document.body.dataset.vista = vista;
  for (const a of document.querySelectorAll('.pestanas a')) {
    if (a.dataset.vista === vista) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  try {
    const nodo = vista === 'login' ? vistaEntrada() : await VISTAS[vista]();
    app.replaceChildren(nodo);
  } catch (err) {
    if (!api.token()) return mostrar();
    app.replaceChildren(h('div', { class: 'falla' },
      h('h1', {}, 'No se pudieron cargar los datos'),
      h('p', {}, err.message),
      h('button', { class: 'primario', type: 'button', onclick: () => { clientes = null; mostrar(); } }, 'Reintentar')));
  }
}

window.addEventListener('hashchange', mostrar);
window.addEventListener('sesion-vencida', () => { clientes = null; avisar('Tu sesión venció. Ingresa de nuevo.'); location.hash = '#login'; });
mostrar();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
