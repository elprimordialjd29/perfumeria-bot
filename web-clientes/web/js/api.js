import { urlApi } from './config.js';

const CLAVE_TOKEN = 'token';
const CLAVE_USUARIO = 'usuario';
export const token = () => localStorage.getItem(CLAVE_TOKEN);
export function cerrarSesion() {
  localStorage.removeItem(CLAVE_TOKEN);
  localStorage.removeItem(CLAVE_USUARIO);
}
/** Usuario de la sesión actual ({id, nombre, usuario, rol}) o null. */
export function sesion() {
  try {
    return JSON.parse(localStorage.getItem(CLAVE_USUARIO));
  } catch {
    return null;
  }
}
export const esAdmin = () => sesion()?.rol === 'admin';

export class ErrorApi extends Error {
  constructor(mensaje, estado) {
    super(mensaje);
    this.estado = estado;
  }
}

async function pedir(ruta, { metodo = 'GET', cuerpo } = {}) {
  let res;
  try {
    res = await fetch(urlApi() + ruta, {
      method: metodo,
      headers: {
        ...(cuerpo ? { 'Content-Type': 'application/json' } : {}),
        ...(token() ? { Authorization: `Bearer ${token()}` } : {}),
      },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    });
  } catch {
    throw new ErrorApi('No hay conexión con el servidor. Revisa tu internet o la dirección del servidor en Ajustes.', 0);
  }
  if (res.status === 401 && ruta !== '/api/login') {
    cerrarSesion();
    window.dispatchEvent(new Event('sesion-vencida'));
  }
  if (!res.ok) {
    const datos = await res.json().catch(() => ({}));
    throw new ErrorApi(datos.error ?? `Error del servidor (${res.status})`, res.status);
  }
  return res;
}

export async function entrar(usuario, password) {
  const r = await (await pedir('/api/login', { metodo: 'POST', cuerpo: { usuario, password } })).json();
  localStorage.setItem(CLAVE_TOKEN, r.token);
  localStorage.setItem(CLAVE_USUARIO, JSON.stringify(r.usuario));
}
/** Refresca los datos del usuario de la sesión (nombre o rol pudieron cambiar). */
export async function cargarSesion() {
  const u = await (await pedir('/api/yo')).json();
  localStorage.setItem(CLAVE_USUARIO, JSON.stringify(u));
  return u;
}
export const listarUsuarios = async () => (await pedir('/api/usuarios')).json();
export const crearUsuario = async (u) => (await pedir('/api/usuarios', { metodo: 'POST', cuerpo: u })).json();
export const actualizarUsuario = async (id, cambios) => (await pedir(`/api/usuarios/${id}`, { metodo: 'PUT', cuerpo: cambios })).json();
export const listarClientes = async () => (await pedir('/api/clientes')).json();
export const crearCliente = async (c) => (await pedir('/api/clientes', { metodo: 'POST', cuerpo: c })).json();
export const actualizarCliente = async (id, c) => (await pedir(`/api/clientes/${id}`, { metodo: 'PUT', cuerpo: c })).json();
export const borrarCliente = (id) => pedir(`/api/clientes/${id}`, { metodo: 'DELETE' });
export const descargarCsv = async () => (await pedir('/api/clientes/export.csv')).blob();
