// menu-botones.js — El menú de Telegram con botones: primero las secciones, luego sus opciones.
// Cada botón es el mismo número del menú escrito (1, 61, 56…), así responde igual que si lo escribieras.
'use strict';

const SECCIONES = [
  { id: 'ventas', titulo: '📈 Ventas', opciones: [
    ['1', 'Ventas de hoy'], ['61', '🧾 Tickets de hoy'], ['50', '¿Cómo voy?'], ['4', 'Últimos 7 días'],
    ['2', 'Mes'], ['3', 'Mes anterior'], ['6', 'Reporte general'], ['5', 'Rango de fechas'],
  ] },
  { id: 'equipo', titulo: '🧑‍💼 Cajeros y caja', opciones: [
    ['7', 'Quién trabajó hoy'], ['8', 'Ranking del mes'], ['9', 'Hora pico'], ['10', 'Medios de pago'],
    ['11', 'Caja de hoy'], ['12', 'Caja 7 días'], ['13', 'Caja del mes'], ['22', 'Gastos del mes'],
  ] },
  { id: 'inventario', titulo: '📦 Inventario', opciones: [
    ['16', 'Inventario completo'], ['21', '🚨 Restock urgente'], ['17', 'Esencias'], ['18', 'Envases'],
    ['28', 'Esencias masculinas'], ['29', 'Esencias femeninas'], ['30', 'Esencias unisex'], ['19', 'Originales'],
    ['20', 'Réplicas 1.1'], ['14', 'Más vendidos'], ['15', 'Ventas vs inventario'],
  ] },
  { id: 'cuentas', titulo: '💰 Cuentas', admin: true, opciones: [
    ['62', '🏦 Plata total'], ['63', '📦 Valor del inventario'], ['51', 'Cuenta del mes'], ['52', 'Pendientes por anotar'], ['53', 'Mi inversión'],
  ] },
  { id: 'auditoria', titulo: '🕵️ Auditoría y pérdidas', admin: true, opciones: [
    ['54', 'Auditoría'], ['55', 'Auditoría completa'], ['56', '⚖️ Cuadre'], ['57', 'Pérdida por producto'],
    ['58', 'Descuadre por producto'], ['59', 'Pérdidas en conteos'], ['25', 'Faltantes'], ['26', 'Balance crítico'],
  ] },
  { id: 'graficas', titulo: '📊 Gráficas', opciones: [
    ['37', 'Todas'], ['40', 'Tablero'], ['41', 'Ventas vs meta'], ['42', 'Mes vs mes anterior'],
    ['43', 'Cajeros'], ['44', 'Medios de pago'], ['45', 'Horas pico'], ['46', 'Días de la semana'],
  ] },
  { id: 'redes', titulo: '📸 Redes sociales', opciones: [
    ['23', 'Checklist de hoy'], ['24', 'Plan de la semana'], ['31', '🔄 Plan con IA'], ['32', 'Plan actual'],
    ['33', 'Campaña clientes'], ['34', 'Ideas TikTok'], ['35', 'Difusión WhatsApp'], ['36', 'Stories de hoy'],
  ] },
  { id: 'ayuda', titulo: '📖 Ayuda', opciones: [['60', 'Diccionario de Chu'], ['27', '🧠 Análisis completo']] },
];

const SOLO_ADMIN = new Set(SECCIONES.filter((s) => s.admin).flatMap((s) => s.opciones.map(([n]) => n)));
const visibles = (esAdmin) => SECCIONES.filter((s) => esAdmin || !s.admin);
const enFilas = (botones, n = 2) => botones.reduce((filas, b, i) => (i % n ? filas[filas.length - 1].push(b) : filas.push([b]), filas), []);

function menuPrincipal({ esAdmin = false, encabezado = '' } = {}) {
  const texto = `${encabezado}✨ *SALMA PERFUM*\n¿Qué quieres ver? Toca una sección.\n_También puedes escribirme o mandarme una nota de voz, como siempre._`;
  const botones = visibles(esAdmin).map((s) => ({ text: s.titulo, callback_data: `ms:${s.id}` }));
  return { texto, reply_markup: { inline_keyboard: [...enFilas(botones), [{ text: '🔢 Menú con números', callback_data: 'mt' }]] } };
}

function menuSeccion(id, { esAdmin = false } = {}) {
  const s = visibles(esAdmin).find((x) => x.id === id);
  if (!s) return null;
  const botones = s.opciones.map(([n, nombre]) => ({ text: nombre, callback_data: `mo:${n}` }));
  return {
    texto: `*${s.titulo}*\nToca lo que quieres ver:`,
    reply_markup: { inline_keyboard: [...enFilas(botones), [{ text: '⬅️ Volver al menú', callback_data: 'mm' }]] },
  };
}

/** El número de menú de un botón «mo:N», o null si el botón no es válido. */
const opcionDeBoton = (datos) => (/^mo:\d{1,2}$/.test(String(datos || '')) ? datos.slice(3) : null);
const opcionPermitida = (n, { esAdmin = false } = {}) => esAdmin || !SOLO_ADMIN.has(String(n));
const nombreOpcion = (n) => SECCIONES.flatMap((s) => s.opciones).find(([x]) => x === String(n))?.[1] || n;

module.exports = { SECCIONES, menuPrincipal, menuSeccion, opcionDeBoton, opcionPermitida, nombreOpcion };
