// «Descargar Excel»: arma un libro con todo lo del período elegido + inventario + clientes.
import { pedirBot } from './chu-api.js';
import { listarClientes } from './api.js';
import { crearExcel, descargar } from './excel.js';

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const mm = (n) => String(n).padStart(2, '0');
const diaSemana = (f) => DIAS[new Date(f + 'T12:00:00').getDay()];
const nombreMes = (k) => `${MESES[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}`;
const ORDEN_ESTADO = { Agotado: 0, 'Crítico': 1, Bajo: 2, OK: 3 };

/**
 * @param sel   { anio, meses: [1..12], datos (historial del año), nombre }
 * @param aviso (texto) => void — para contar en el botón qué se está preparando
 */
export async function exportarExcel(sel, aviso = () => {}) {
  const { anio, meses, datos, nombre } = sel;
  const claves = new Set(meses.map((m) => `${anio}-${mm(m)}`));

  // Inventario (VectorPOS tarda hasta ~1 min la primera vez) y clientes, en paralelo
  aviso('Leyendo inventario…');
  const [inv, cli] = await Promise.allSettled([
    pedirBot('/api/panel/inventario').then((r) => r.json()),
    listarClientes(),
  ]);
  aviso('Armando el Excel…');

  // ── Ventas por día ──
  const dias = datos.dias.filter((d) => claves.has(d[0].slice(0, 7))).sort((a, b) => a[0].localeCompare(b[0]));
  const total = dias.reduce((a, d) => a + d[1], 0);
  const tickets = dias.reduce((a, d) => a + d[2], 0);
  const conVentas = dias.filter((d) => d[1] > 0);
  const ef = dias.reduce((a, d) => a + d[3], 0), bc = dias.reduce((a, d) => a + d[4], 0), nq = dias.reduce((a, d) => a + d[5], 0);
  const mejorDia = conVentas.reduce((m, d) => (d[1] > (m?.[1] ?? -1) ? d : m), null);

  const hojaDias = {
    nombre: 'Ventas por día',
    columnas: [
      { titulo: 'Fecha', tipo: 'fecha', ancho: 12 }, { titulo: 'Día', ancho: 11 }, { titulo: 'Total vendido', tipo: 'pesos', ancho: 16 },
      { titulo: 'N.º ventas', tipo: 'entero', ancho: 11 }, { titulo: 'Ticket promedio', tipo: 'pesos', ancho: 16 },
      { titulo: 'Efectivo', tipo: 'pesos', ancho: 15 }, { titulo: 'Bancolombia', tipo: 'pesos', ancho: 15 }, { titulo: 'Nequi', tipo: 'pesos', ancho: 15 },
    ],
    filas: dias.map((d) => [d[0], diaSemana(d[0]), d[1], d[2], d[2] ? Math.round(d[1] / d[2]) : 0, d[3], d[4], d[5]]),
    total: [2, 3, 5, 6, 7],
  };

  // ── Ventas por mes ──
  const porMes = [...claves].sort().map((k) => {
    const ds = dias.filter((d) => d[0].startsWith(k));
    const t = ds.reduce((a, d) => a + d[1], 0), tk = ds.reduce((a, d) => a + d[2], 0), n = ds.filter((d) => d[1] > 0).length;
    return [nombreMes(k), t, tk, tk ? Math.round(t / tk) : 0, n, n ? Math.round(t / n) : 0,
      ds.reduce((a, d) => a + d[3], 0), ds.reduce((a, d) => a + d[4], 0), ds.reduce((a, d) => a + d[5], 0)];
  });
  const mejorMes = porMes.reduce((m, x) => (x[1] > (m?.[1] ?? -1) ? x : m), null);
  const hojaMeses = {
    nombre: 'Ventas por mes',
    columnas: [
      { titulo: 'Mes', ancho: 16 }, { titulo: 'Total vendido', tipo: 'pesos', ancho: 16 }, { titulo: 'N.º ventas', tipo: 'entero', ancho: 11 },
      { titulo: 'Ticket promedio', tipo: 'pesos', ancho: 16 }, { titulo: 'Días con ventas', tipo: 'entero', ancho: 15 },
      { titulo: 'Promedio por día', tipo: 'pesos', ancho: 16 }, { titulo: 'Efectivo', tipo: 'pesos', ancho: 15 },
      { titulo: 'Bancolombia', tipo: 'pesos', ancho: 15 }, { titulo: 'Nequi', tipo: 'pesos', ancho: 15 },
    ],
    filas: porMes,
    total: [1, 2, 4, 6, 7, 8],
  };

  // ── Cajeros ──
  const cajFilas = datos.cajeros.filter((c) => claves.has(c[0])).sort((a, b) => a[0].localeCompare(b[0]) || b[2] - a[2]);
  const cajMap = new Map();
  for (const [, cajero, t, tk, dd] of cajFilas) { const c = cajMap.get(cajero) || [0, 0, 0]; c[0] += t; c[1] += tk; c[2] += dd || 0; cajMap.set(cajero, c); }
  const notaCaj = datos.cajerosDesde && datos.cajerosDesde > `${anio}-${mm(meses[0])}-01`
    ? [`Los cajeros tienen datos desde el ${datos.cajerosDesde}; los días anteriores se siguen completando.`] : [];
  const hojaCajeros = {
    nombre: 'Cajeros',
    columnas: [
      { titulo: 'Cajero', ancho: 24 }, { titulo: 'Total vendido', tipo: 'pesos', ancho: 16 }, { titulo: 'N.º ventas', tipo: 'entero', ancho: 11 },
      { titulo: 'Ticket promedio', tipo: 'pesos', ancho: 16 }, { titulo: 'Días trabajados', tipo: 'entero', ancho: 15 }, { titulo: '% del total', tipo: 'porcentaje', ancho: 12 },
    ],
    filas: [...cajMap].sort((a, b) => b[1][0] - a[1][0]).map(([n, [t, tk, dd]]) => {
      const sumaCaj = [...cajMap.values()].reduce((a, c) => a + c[0], 0);
      return [n, t, tk, tk ? Math.round(t / tk) : 0, dd, sumaCaj ? t / sumaCaj : 0];
    }),
    total: [1, 2],
    notas: notaCaj,
  };
  const hojaCajMes = {
    nombre: 'Cajeros por mes',
    columnas: [
      { titulo: 'Mes', ancho: 16 }, { titulo: 'Cajero', ancho: 24 }, { titulo: 'Total vendido', tipo: 'pesos', ancho: 16 },
      { titulo: 'N.º ventas', tipo: 'entero', ancho: 11 }, { titulo: 'Días trabajados', tipo: 'entero', ancho: 15 }, { titulo: 'Ticket promedio', tipo: 'pesos', ancho: 16 },
    ],
    filas: cajFilas.map(([k, c, t, tk, dd]) => [nombreMes(k), c, t, tk, dd || 0, tk ? Math.round(t / tk) : 0]),
    total: [2, 3],
    notas: notaCaj,
  };

  // ── Horas ──
  const horaMap = new Map();
  for (const [k, hora, t] of datos.horas) if (claves.has(k)) horaMap.set(hora, (horaMap.get(hora) || 0) + t);
  const hojaHoras = {
    nombre: 'Ventas por hora',
    columnas: [{ titulo: 'Hora', ancho: 16 }, { titulo: 'Total vendido', tipo: 'pesos', ancho: 16 }, { titulo: 'Promedio por día', tipo: 'pesos', ancho: 16 }, { titulo: '% del total', tipo: 'porcentaje', ancho: 12 }],
    filas: [...horaMap].filter(([, t]) => t > 0).sort((a, b) => a[0] - b[0]).map(([hh, t], _, arr) => {
      const suma = arr.reduce((a, x) => a + x[1], 0);
      return [`${mm(hh)}:00 a ${mm(hh + 1)}:00`, t, Math.round(t / Math.max(1, conVentas.length)), suma ? t / suma : 0];
    }),
    total: [1],
  };

  // ── Inventario ──
  const hojas = [];
  let resumenInv = [];
  if (inv.status === 'fulfilled' && inv.value?.productos?.length) {
    const ps = inv.value.productos;
    const leido = new Date(inv.value.leido).toLocaleString('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });
    const colsInv = [
      { titulo: 'Categoría', ancho: 16 }, { titulo: 'Producto', ancho: 40 }, { titulo: 'Código', ancho: 10 }, { titulo: 'Saldo', tipo: 'decimal', ancho: 10 },
      { titulo: 'Medida', ancho: 10 }, { titulo: 'Costo unidad', tipo: 'pesos', ancho: 14 }, { titulo: 'Valor en stock', tipo: 'pesos', ancho: 16 },
      { titulo: 'Estado', ancho: 10 }, { titulo: 'Mínimo', tipo: 'decimal', ancho: 10 }, { titulo: 'Qué comprar', ancho: 22 }, { titulo: 'Costo reponer', tipo: 'pesos', ancho: 15 },
    ];
    const fila = (p) => [p.categoria, p.nombre, p.codigo, p.saldo, p.medida, p.costoUnidad, p.costoTotal, p.estado, p.minimo, p.reponer, p.costoReponer];
    const reponer = ps.filter((p) => p.estado !== 'OK').sort((a, b) => ORDEN_ESTADO[a.estado] - ORDEN_ESTADO[b.estado] || a.categoria.localeCompare(b.categoria, 'es'));
    hojas.push({ nombre: 'Inventario', columnas: colsInv, filas: ps.map(fila), total: [6, 10], notas: [`Leído de VectorPOS el ${leido}.`] });
    hojas.push({ nombre: 'Por reponer', columnas: colsInv, filas: reponer.map(fila), total: [6, 10], notas: ['Agotado = sin saldo · Crítico y Bajo según el mínimo de cada producto.'] });
    resumenInv = [
      [['Valor del inventario', ps.reduce((a, p) => a + p.costoTotal, 0)], 'pesos'],
      [['Productos en inventario', ps.length], 'entero'],
      [['Agotados', ps.filter((p) => p.estado === 'Agotado').length], 'entero'],
      [['Críticos o bajos', ps.filter((p) => p.estado === 'Crítico' || p.estado === 'Bajo').length], 'entero'],
      [['Costo de reponer lo que falta', reponer.reduce((a, p) => a + p.costoReponer, 0)], 'pesos'],
    ];
  } else {
    resumenInv = [[['Inventario', inv.reason?.message || 'No se pudo leer el inventario ahora.'], 'texto']];
  }

  // ── Clientes ──
  let resumenCli = [];
  if (cli.status === 'fulfilled' && Array.isArray(cli.value)) {
    const autoriza = (a) => (a === 1 ? 'Sí' : a === 0 ? 'No' : 'Sin preguntar');
    hojas.push({
      nombre: 'Clientes',
      columnas: [{ titulo: 'Nombre', ancho: 30 }, { titulo: 'Teléfono', ancho: 14 }, { titulo: 'Día cumpleaños', tipo: 'entero', ancho: 14 },
        { titulo: 'Mes cumpleaños', ancho: 14 }, { titulo: 'Año de nacimiento', tipo: 'entero', ancho: 16 }, { titulo: 'Autoriza mensajes', ancho: 16 }, { titulo: 'Registrado por', ancho: 18 }],
      filas: [...cli.value].sort((a, b) => (a.mes - b.mes) || (a.dia - b.dia)).map((c) => [c.nombre, c.telefono, c.dia, MESES[c.mes - 1] || '', c.anio || c.ano || '', autoriza(c.autoriza), c.registrado_por || '']),
    });
    resumenCli = [[['Clientes registrados', cli.value.length], 'entero']];
  }

  // ── Resumen (primera hoja) ──
  const generado = new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'long', timeStyle: 'short' });
  const filasResumen = [
    [['Período', nombre], 'texto'],
    [['Generado', generado], 'texto'],
    [['Total vendido', total], 'pesos'],
    [['Número de ventas', tickets], 'entero'],
    [['Ticket promedio', tickets ? Math.round(total / tickets) : 0], 'pesos'],
    [['Días con ventas', conVentas.length], 'entero'],
    [['Promedio por día', conVentas.length ? Math.round(total / conVentas.length) : 0], 'pesos'],
    [['Efectivo', ef], 'pesos'], [['Bancolombia', bc], 'pesos'], [['Nequi', nq], 'pesos'],
    mejorDia ? [[`Mejor día (${mejorDia[0].split('-').reverse().join('/')})`, mejorDia[1]], 'pesos'] : null,
    porMes.length > 1 && mejorMes ? [[`Mejor mes (${mejorMes[0]})`, mejorMes[1]], 'pesos'] : null,
    ...resumenInv, ...resumenCli,
  ].filter(Boolean);
  const resumen = {
    nombre: 'Resumen', filtro: false,
    columnas: [{ titulo: 'Dato', ancho: 34 }, { titulo: 'Valor', ancho: 30 }],
    filas: filasResumen.map(([valores, t]) => ({ valores, tipos: ['texto', t] })),
    notas: ['Ventas: histórico exacto de VectorPOS guardado en el servidor (se actualiza cada 45 min).'],
  };

  const libro = [resumen, hojaDias, ...(porMes.length > 1 ? [hojaMeses] : []), hojaCajeros, ...(porMes.length > 1 ? [hojaCajMes] : []), hojaHoras, ...hojas];
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  const slug = nombre.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  descargar(crearExcel(libro), `salma-perfum-${slug}-${hoy}.xlsx`);
  return { inventario: inv.status === 'fulfilled', clientes: cli.status === 'fulfilled' };
}
