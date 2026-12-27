// Tickets de VectorPOS uno por uno: qué se vendió en cada factura, a qué hora y quién.
// Fuentes (solo lectura): «Lista de facturas» (ventas/relacionFacturas) y
// «Productos x Factura» (ventas/productoFactura). Las columnas se buscan por nombre.
const { parsearMonto } = require('./lectura-pos');
const { ventaOrganizada } = require('./venta-nueva');

const N = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();

/** Convierte una tabla (fila 0 = encabezados) en objetos con las columnas pedidas. */
function porColumnas(filas, pedidas) {
  const iCab = (filas || []).findIndex((f) => f.some((c) => N(c) === 'FACTURA'));
  if (iCab < 0) return [];
  const cab = filas[iCab].map(N);
  const idx = Object.fromEntries(Object.entries(pedidas).map(([k, nombre]) => [k, cab.indexOf(N(nombre))]));
  return filas.slice(iCab + 1)
    .filter((f) => /^\d+$/.test(String(f[idx.numero] || '').trim()))
    .map((f) => Object.fromEntries(Object.entries(idx).map(([k, i]) => [k, i >= 0 ? String(f[i] ?? '').trim() : ''])));
}

function leerFacturas(filas) {
  return porColumnas(filas, { numero: 'Factura', estado: 'Estado', total: 'Total', hora: 'Hrs', fecha: 'Fecha', vendedor: 'Vendedor', cajero: 'Cajero' })
    .map((f) => ({ ...f, numero: +f.numero, total: parsearMonto(f.total) }));
}

function leerLineas(filas) {
  return porColumnas(filas, { numero: 'Factura', nombre: 'Producto', cantidad: 'Cantidad', valor: 'Total', categoria: 'Categoria' })
    .map((l) => ({ numero: +l.numero, nombre: l.nombre, cantidad: parsearMonto(l.cantidad), valor: parsearMonto(l.valor), categoria: l.categoria.toUpperCase() }));
}

/** Une facturas y líneas: [{ numero, hora, vendedor, total, anulada, items, cuadra }] ordenados por número. */
function armarTickets(facturas, lineas) {
  const porNumero = new Map();
  for (const l of lineas || []) {
    if (!porNumero.has(l.numero)) porNumero.set(l.numero, []);
    porNumero.get(l.numero).push(l);
  }
  return (facturas || []).map((f) => {
    const items = porNumero.get(f.numero) || [];
    const suma = items.reduce((s, i) => s + i.valor, 0);
    return { ...f, anulada: /anulad/i.test(f.estado), items, suma, cuadra: Math.abs(suma - f.total) < 1 };
  }).sort((a, b) => a.numero - b.numero);
}

const fp = (v) => Math.round(v || 0).toLocaleString('es-CO');
const nombrePropio = (s) => String(s || '').toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
function horaBonita(hms) {
  const [h, m] = String(hms || '').split(':').map(Number);
  if (Number.isNaN(h)) return hms || '';
  return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${h < 12 ? 'a. m.' : 'p. m.'}`;
}

/** Texto de Telegram de un ticket: encabezado y productos agrupados con su medida y subtotales. */
function textoTicket(t) {
  const mapa = Object.fromEntries(t.items.map((i) => [i.nombre.toLowerCase(), i.categoria]));
  let txt = `🧾 *Ticket ${t.numero}* · ${horaBonita(t.hora)} · ${nombrePropio(t.vendedor)}\n`;
  txt += t.anulada ? `❌ *ANULADO* — $${fp(t.total)} (no cuenta en las ventas)\n` : `💰 *$${fp(t.total)}*\n`;
  if (t.items.length) txt += '\n' + ventaOrganizada(t.items, mapa) + '\n';
  if (!t.anulada && !t.cuadra) txt += `\n⚠️ Los productos suman $${fp(t.suma)} y el ticket dice $${fp(t.total)}: revísalo en VectorPOS.\n`;
  return txt;
}

/**
 * Tickets que todavía no se han avisado. Con `ultimo` (último número avisado), los posteriores.
 * Sin él (primera vez), los que vienen después de cubrir `totalAvisado` (lo ya avisado por total).
 */
function ticketsNuevos(tickets, { ultimo = null, totalAvisado = 0 } = {}) {
  if (ultimo != null) return tickets.filter((t) => t.numero > ultimo);
  let acumulado = 0;
  return tickets.filter((t) => {
    if (t.anulada) return false;
    acumulado += t.total;
    return acumulado > totalAvisado;
  });
}

const esPreguntaTickets = (t) => /\b(tickets?|tiquetes?)\b|factura por factura|ventas? discriminad|discriminad[oa]s? (las )?ventas/i.test(String(t || ''));

/** Día que pide: «ayer», «anteayer», una fecha AAAA-MM-DD, o hoy. */
function diaDePregunta(texto, hoy) {
  const t = String(texto || '');
  const iso = t.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso) return iso[1];
  const menos = /anteayer|antier/i.test(t) ? 2 : /\bayer\b/i.test(t) ? 1 : 0;
  const d = new Date(`${hoy}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - menos);
  return d.toISOString().slice(0, 10);
}

/** Todos los tickets de un día: resumen arriba y cada ticket con lo suyo (varios mensajes si es largo). */
function textoTickets(tickets, fecha) {
  if (!tickets?.length) return `🧾 No hay tickets el ${fecha} en VectorPOS.`;
  const pagados = tickets.filter((t) => !t.anulada);
  const total = pagados.reduce((s, t) => s + t.total, 0);
  const anulados = tickets.length - pagados.length;
  const malos = pagados.filter((t) => !t.cuadra).length;
  let cab = `🧾 *TICKETS DEL ${fecha}*\n${pagados.length} tickets · $${fp(total)}`;
  if (anulados) cab += ` · ❌ ${anulados} anulado${anulados === 1 ? '' : 's'}`;
  if (malos) cab += `\n⚠️ ${malos} ticket${malos === 1 ? '' : 's'} no cuadra${malos === 1 ? '' : 'n'} con sus productos`;
  const partes = [];
  let actual = cab + '\n';
  for (const t of tickets) {
    const bloque = '\n─────────────\n' + textoTicket(t);
    if ((actual + bloque).length > 3800) { partes.push(actual); actual = bloque.trimStart(); } else actual += bloque;
  }
  partes.push(actual);
  return { tipo: 'mensajes', partes };
}

// Perfumes primero (originales, réplicas, esencias), después envases y lo demás; dentro, por valor
const rango = (c) => (/^ORIGINAL/.test(c) ? 0 : /^R[EÉ]PLICA/.test(c) ? 1 : /^ESENCIA/.test(c) ? 2 : 3);
function nombresCortos(items, max = 2) {
  const orden = [...items].sort((a, b) => rango(a.categoria) - rango(b.categoria) || b.valor - a.valor).map((i) => i.nombre);
  return orden.slice(0, max).join(', ') + (orden.length > max ? ` y ${orden.length - max} más` : '');
}

/**
 * Aviso de una venta (formato de siempre): ticket, +valor, antes, total del día, meta,
 * productos de ESTA venta y todas las ventas del día hasta ella.
 */
function textoAvisoTicket(t, dia, { fecha, metaDiaria = 0, meta = null, pagos = '' } = {}) {
  if (t.anulada) return textoTicket(t);
  const hasta = (dia || []).filter((x) => !x.anulada && x.numero <= t.numero);
  const total = hasta.reduce((s, x) => s + x.total, 0);
  const antes = total - t.total;
  const pct = metaDiaria > 0 ? Math.min(100, Math.round((total / metaDiaria) * 100)) : 0;
  const barra = Math.min(Math.round(pct / 10), 10);
  const mapa = Object.fromEntries(t.items.map((i) => [i.nombre.toLowerCase(), i.categoria]));

  let msg = `🛍️ *NUEVA VENTA — ${fecha}*\n🧾 Ticket ${t.numero} · ${horaBonita(t.hora)} · ${nombrePropio(t.vendedor)}\n\n`;
  msg += `💰 *+$${fp(t.total)}*\n`;
  if (antes > 0) msg += `📊 Antes: *$${fp(antes)}*\n`;
  msg += `📊 Total del día: *$${fp(total)}*\n`;
  if (pagos) msg += `${pagos}\n`;
  // La meta explicada (normal del día + atrasado) y el mes; sin detalle, la barra de siempre
  if (meta) msg += '\n' + require('./metricas').textoMetaCorta(meta, total);
  else if (metaDiaria > 0) msg += `\n${'🟩'.repeat(barra)}${'⬜'.repeat(10 - barra)} ${pct}% meta\n`;
  if (t.items.length) msg += `\n📦 *Productos de esta venta:*\n${ventaOrganizada(t.items, mapa)}\n`;
  if (!t.cuadra) msg += `\n⚠️ Los productos suman $${fp(t.suma)} y el ticket dice $${fp(t.total)}: revísalo en VectorPOS.\n`;
  msg += `\n🗓️ *Ventas del día (${hasta.length}):*\n`;
  msg += hasta.map((x) => `${x.numero === t.numero ? '👉' : '•'} ${horaBonita(x.hora)} · $${fp(x.total)}${x.items.length ? ` — ${nombresCortos(x.items)}` : ''}`).join('\n') + '\n';
  return msg;
}

/** La caja del día ticket por ticket: un bloque por ticket (el que llama los reparte en mensajes). */
function bloquesTicketsCaja(tickets) {
  const vn = require('./venta-nueva');
  return (tickets || []).map((t) => {
    if (t.anulada) return `❌ *${t.numero}* · ${horaBonita(t.hora)} · ANULADO $${fp(t.total)} _(no cuenta)_`;
    const mapa = Object.fromEntries(t.items.map((i) => [i.nombre.toLowerCase(), i.categoria]));
    const items = [...t.items].sort((a, b) => rango(a.categoria) - rango(b.categoria) || b.valor - a.valor);
    let b = `🧾 *${t.numero}* · ${horaBonita(t.hora)} · $${fp(t.total)}`;
    for (const i of items) b += `\n   • ${i.nombre}: ${vn.cantidadTexto(i.cantidad, vn.unidadDe(i, mapa))} — $${fp(i.valor)}`;
    if (!t.cuadra) b += `\n   ⚠️ _Los productos suman $${fp(t.suma)}_`;
    return b;
  });
}

/** Ventas por vendedor desde los tickets (sirve con la caja abierta, cuando VectorPOS aún no reparte por cajero). */
function porVendedor(tickets) {
  const m = new Map();
  for (const t of tickets || []) {
    if (t.anulada) continue;
    const nombre = nombrePropio(String(t.vendedor || 'Sin nombre').trim());
    const x = m.get(nombre) || { cajero: nombre, tickets: 0, total: 0 };
    x.tickets += 1; x.total += t.total || 0;
    m.set(nombre, x);
  }
  return [...m.values()].sort((a, b) => b.total - a.total);
}

/** Ventas por hora desde los tickets: [{ hora, total }] en orden. */
function porHora(tickets) {
  const m = new Map();
  for (const t of tickets || []) {
    const h = parseInt(String(t.hora || '').split(':')[0], 10);
    if (t.anulada || Number.isNaN(h)) continue;
    m.set(h, (m.get(h) || 0) + (t.total || 0));
  }
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([hora, total]) => ({ hora, total }));
}

module.exports = { porVendedor, porHora, bloquesTicketsCaja, textoAvisoTicket, leerFacturas, leerLineas, armarTickets, textoTicket, textoTickets, ticketsNuevos, horaBonita, esPreguntaTickets, diaDePregunta };
