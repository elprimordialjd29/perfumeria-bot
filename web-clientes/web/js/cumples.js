// Cálculo de cumpleaños. Sin DOM: se usa en el navegador y en las pruebas.

const esBisiesto = (a) => (a % 4 === 0 && a % 100 !== 0) || a % 400 === 0;
const DIA_MS = 24 * 3600 * 1000;

/** Fecha (UTC, sin hora) en que se celebra el cumpleaños en un año dado. */
function celebracion(c, anio) {
  const dia = c.mes === 2 && c.dia === 29 && !esBisiesto(anio) ? 28 : c.dia;
  return Date.UTC(anio, c.mes - 1, dia);
}

function proxima(c, hoy) {
  const hoyUtc = Date.UTC(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
  let anio = hoy.getFullYear();
  if (celebracion(c, anio) < hoyUtc) anio++;
  return { anio, dias: Math.round((celebracion(c, anio) - hoyUtc) / DIA_MS) };
}

export const diasHastaCumple = (c, hoy) => proxima(c, hoy).dias;

export function edadQueCumple(c, hoy) {
  if (!c.anio) return null;
  return proxima(c, hoy).anio - c.anio;
}

export function agrupar(clientes, hoy) {
  const diasRestantesMes = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0).getDate() - hoy.getDate();
  const grupos = { hoy: [], semana: [], mes: [] };
  for (const c of clientes) {
    const dias = diasHastaCumple(c, hoy);
    const item = { ...c, dias, edad: edadQueCumple(c, hoy) };
    if (dias === 0) grupos.hoy.push(item);
    else if (dias <= 7) grupos.semana.push(item);
    else if (dias <= diasRestantesMes) grupos.mes.push(item);
  }
  const orden = (a, b) => a.dias - b.dias || a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' });
  for (const g of Object.values(grupos)) g.sort(orden);
  return grupos;
}

export function linkWhatsApp(telefono, codigoPais = '57', mensaje = '') {
  let num = String(telefono).replace(/\D/g, '');
  if (num.length <= 10) num = String(codigoPais).replace(/\D/g, '') + num;
  return `https://wa.me/${num}?text=${encodeURIComponent(mensaje)}`;
}

export const mensajeCumple = (plantilla, nombre) => String(plantilla).replaceAll('{nombre}', nombre);
