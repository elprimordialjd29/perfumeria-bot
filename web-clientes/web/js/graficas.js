// Gráficas dibujadas en la página (SVG), en el mismo modo oscuro. Sin librerías.
// Color de datos: dorado (#BF9724, validado contra el fondo oscuro); el amarillo del logo
// resalta hoy / lo mejor; gris punteado para el mes anterior y la meta (solo contexto).

const NS = 'http://www.w3.org/2000/svg';
const C = { dato: '#BF9724', fuerte: '#FFDE59', contexto: '#8E8E93', grilla: '#2C2C2E', texto: '#98989F', tinta: '#F5F5F7', fondo: '#1C1C1E' };
const pesos = (n) => '$' + Math.round(n || 0).toLocaleString('es-CO');
const pesosCorto = (n) => (n >= 1e6 ? `$${(n / 1e6).toLocaleString('es-CO', { maximumFractionDigits: 1 })} M` : n >= 1e3 ? `$${Math.round(n / 1e3)} mil` : pesos(n));
const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const DIAS_LARGO = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const hora = (h) => (h === 0 ? '12 am' : h < 12 ? `${h} am` : h === 12 ? '12 pm' : `${h - 12} pm`);
const fechaCorta = (f) => { const [, m, d] = f.split('-').map(Number); return `${d}/${m}`; };
const fechaLarga = (f) => new Date(f + 'T12:00:00').toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' });

function s(tag, attrs = {}, ...hijos) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) el.setAttribute(k, v);
  for (const h of hijos.flat()) if (h != null && h !== false) el.append(typeof h === 'string' ? document.createTextNode(h) : h);
  return el;
}

/** Barra con el extremo de datos redondeado (4px) y la base plana. */
function barraV(x, y, w, h, r = 4) {
  if (h <= 0) return `M${x},${y} h${w}`;
  r = Math.min(r, w / 2, h);
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}
function barraH(x, y, w, h, r = 4) {
  if (w <= 0) return `M${x},${y} v${h}`;
  r = Math.min(r, h / 2, w);
  return `M${x},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h - r} Q${x + w},${y + h} ${x + w - r},${y + h} H${x} Z`;
}

// ── Tooltip compartido ──
let tip;
function tooltip() {
  if (!tip) { tip = document.createElement('div'); tip.className = 'tooltip-grafica'; tip.setAttribute('role', 'status'); document.body.append(tip); }
  return tip;
}
function mostrarTip(ev, titulo, valor, detalle) {
  const t = tooltip();
  t.replaceChildren();
  const b = document.createElement('strong'); b.textContent = valor;
  const sp = document.createElement('span'); sp.textContent = titulo;
  t.append(sp, b);
  if (detalle) { const d = document.createElement('small'); d.textContent = detalle; t.append(d); }
  t.classList.add('visible');
  const x = ev.clientX ?? 0, y = ev.clientY ?? 0;
  const w = t.offsetWidth, hgt = t.offsetHeight;
  t.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, x - w / 2)) + 'px';
  t.style.top = Math.max(8, y - hgt - 14) + 'px';
}
function ocultarTip() { tip?.classList.remove('visible'); }
window.addEventListener('scroll', ocultarTip, { passive: true });

/** Zona sensible (más grande que la marca) con tooltip por puntero, toque y teclado. */
function zona(attrs, titulo, valor, detalle) {
  const r = s('rect', { ...attrs, fill: 'transparent', tabindex: '0', role: 'img', 'aria-label': `${titulo}: ${valor}${detalle ? ', ' + detalle : ''}` });
  const ver = (ev) => mostrarTip(ev, titulo, valor, detalle);
  r.addEventListener('pointerenter', ver);
  r.addEventListener('pointermove', ver);
  r.addEventListener('pointerleave', ocultarTip);
  r.addEventListener('focus', () => { const b = r.getBoundingClientRect(); mostrarTip({ clientX: b.left + b.width / 2, clientY: b.top + 10 }, titulo, valor, detalle); });
  r.addEventListener('blur', ocultarTip);
  return r;
}

function lienzo(ancho, alto, etiqueta) {
  return s('svg', { viewBox: `0 0 ${ancho} ${alto}`, class: 'svg-grafica', role: 'group', 'aria-label': etiqueta, preserveAspectRatio: 'xMidYMid meet' });
}
// Texto con un borde del color del fondo para que se lea aunque pase sobre una barra
const texto = (x, y, t, a = {}) => s('text', { x, y, fill: C.texto, 'font-size': 12, stroke: C.fondo, 'stroke-width': 3, 'paint-order': 'stroke', 'stroke-linejoin': 'round', ...a }, t);
const altoPara = (W) => Math.round(Math.min(250, Math.max(190, W * 0.42)));

/** Eje Y recesivo: 3 líneas de grilla con valores abreviados. */
function ejeY(svg, max, x0, x1, y0, y1) {
  for (let i = 0; i <= 3; i++) {
    const v = (max / 3) * i;
    const y = y1 - ((y1 - y0) * i) / 3;
    svg.append(s('line', { x1: x0, x2: x1, y1: y, y2: y, stroke: C.grilla, 'stroke-width': 1 }));
    if (i) svg.append(texto(x0 - 6, y + 4, pesosCorto(v), { 'text-anchor': 'end' }));
  }
}
// Tope «redondo» del eje: 1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8 × potencia de 10
const techo = (v) => {
  if (v <= 0) return 1;
  const x = v * 1.06, p = 10 ** Math.floor(Math.log10(x));
  return ([1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((k) => k * p >= x) || 10) * p;
};

// ─────────────────────────────────────────────

/** Ventas de los últimos 30 días contra la meta diaria. */
export function ventasPorDia(m, W = 560) {
  const H = altoPara(W), x0 = 58, x1 = W - 8, y0 = 16, y1 = H - 28;
  const datos = m.ultimos30 || [];
  const max = techo(Math.max(m.metaDiaria * 1.15, ...datos.map((d) => d.total)));
  const svg = lienzo(W, H, `Ventas por día de los últimos 30 días frente a la meta diaria de ${pesos(m.metaDiaria)}`);
  ejeY(svg, max, x0, x1, y0, y1);
  const paso = (x1 - x0) / datos.length, ancho = Math.max(3, paso - 2);
  const yDe = (v) => y1 - ((y1 - y0) * v) / max;
  datos.forEach((d, i) => {
    const x = x0 + i * paso + 1, y = yDe(d.total);
    const esHoy = d.fecha === m.hoy;
    svg.append(s('path', { d: barraV(x, y, ancho, y1 - y), fill: esHoy ? C.fuerte : C.dato }));
    if ((i % (W < 420 ? 7 : 5) === 4 && i < datos.length - 3) || esHoy) svg.append(texto(x + ancho / 2, H - 10, esHoy ? 'Hoy' : fechaCorta(d.fecha), { 'text-anchor': 'middle', fill: esHoy ? C.tinta : C.texto }));
  });
  const ym = yDe(m.metaDiaria);
  svg.append(s('line', { x1: x0, x2: x1, y1: ym, y2: ym, stroke: C.tinta, 'stroke-width': 1.5, 'stroke-dasharray': '5 4', opacity: .75 }));
  svg.append(texto(x0 + 4, ym - 7, `Meta diaria ${pesosCorto(m.metaDiaria)}`, { fill: C.tinta, 'font-weight': 600 }));
  datos.forEach((d, i) => svg.append(zona({ x: x0 + i * paso, y: y0, width: paso, height: y1 - y0 }, fechaLarga(d.fecha), pesos(d.total),
    d.fecha === m.hoy ? 'hoy, el día sigue abierto' : d.total >= m.metaDiaria ? 'llegó a la meta' : `faltaron ${pesos(m.metaDiaria - d.total)}`)));
  return svg;
}

/** Acumulado del mes vs mes anterior y la línea de la meta. */
export function acumulado(m, W = 560) {
  const H = altoPara(W), x0 = 58, x1 = W - 92, y0 = 16, y1 = H - 28;
  const dias = Math.max(m.diasMes, m.acumAnt?.length || 0);
  const max = techo(Math.max(m.metaMensual, ...(m.acumAnt || []), ...(m.acumActual || [])));
  const xDe = (d) => x0 + ((x1 - x0) * (d - 1)) / Math.max(1, dias - 1);
  const yDe = (v) => y1 - ((y1 - y0) * v) / max;
  const svg = lienzo(W, H, `Acumulado de ${m.nombreMesActual} frente a ${m.nombreMesAnt} y la meta`);
  ejeY(svg, max, x0, x1 + 84, y0, y1);
  for (const d of [1, 10, 20, dias]) svg.append(texto(xDe(d), H - 10, `día ${d}`, { 'text-anchor': 'middle' }));
  const linea = (arr) => arr.map((v, i) => `${i ? 'L' : 'M'}${xDe(i + 1).toFixed(1)},${yDe(v).toFixed(1)}`).join(' ');
  // meta: recta de 0 a la meta el último día
  svg.append(s('line', { x1: xDe(1), y1: yDe(m.metaMensual / m.diasMes), x2: xDe(m.diasMes), y2: yDe(m.metaMensual), stroke: C.tinta, 'stroke-width': 1.5, 'stroke-dasharray': '5 4', opacity: .6 }));
  if (m.acumAnt?.length) svg.append(s('path', { d: linea(m.acumAnt), fill: 'none', stroke: C.contexto, 'stroke-width': 2, 'stroke-dasharray': '2 4', 'stroke-linecap': 'round' }));
  if (m.acumActual?.length) {
    svg.append(s('path', { d: linea(m.acumActual), fill: 'none', stroke: C.fuerte, 'stroke-width': 2.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    const ux = xDe(m.acumActual.length), uy = yDe(m.acumActual.at(-1));
    svg.append(s('circle', { cx: ux, cy: uy, r: 5, fill: C.fuerte, stroke: C.fondo, 'stroke-width': 2 }));
  }
  // etiquetas directas al final de cada línea (separadas para que no se pisen)
  const fin = [
    { y: yDe(m.metaMensual), t: 'Meta', c: C.tinta },
    m.acumAnt?.length ? { y: yDe(m.acumAnt.at(-1)), t: m.nombreMesAnt, c: C.contexto } : null,
    m.acumActual?.length ? { y: yDe(m.acumActual.at(-1)), t: m.nombreMesActual, c: C.fuerte, x: xDe(m.acumActual.length) } : null,
  ].filter(Boolean).sort((a, b) => a.y - b.y);
  for (let i = 1; i < fin.length; i++) if (fin[i].y - fin[i - 1].y < 14) fin[i].y = fin[i - 1].y + 14;
  for (const f of fin) svg.append(texto((f.x ?? x1) + 8, f.y + 4, f.t[0].toUpperCase() + f.t.slice(1), { fill: f.c, 'font-weight': 600 }));
  for (let d = 1; d <= dias; d++) {
    const act = m.acumActual?.[d - 1], ant = m.acumAnt?.[d - 1];
    if (act == null && ant == null) continue;
    const det = [act != null ? `${m.nombreMesActual}: ${pesos(act)}` : null, ant != null ? `${m.nombreMesAnt}: ${pesos(ant)}` : null].filter(Boolean).join(' · ');
    svg.append(zona({ x: xDe(d) - (x1 - x0) / dias / 2, y: y0, width: (x1 - x0) / dias, height: y1 - y0 }, `Día ${d}`, pesos(act ?? ant), det));
  }
  return svg;
}

/** Barras horizontales (cajeros, medios de pago). */
export function barrasHorizontales(filas, { etiqueta, total }, W = 560) {
  const alto = 36, H = Math.max(1, filas.length) * alto + 8, xNom = Math.min(130, Math.round(W * 0.3)), x1 = W - 96;
  const maxLetras = Math.max(6, Math.floor((xNom - 12) / 7));
  const max = Math.max(1, ...filas.map((f) => f.valor));
  const suma = total || filas.reduce((a, f) => a + f.valor, 0) || 1;
  const svg = lienzo(W, H, etiqueta);
  filas.forEach((f, i) => {
    const y = 4 + i * alto, w = ((x1 - xNom) * f.valor) / max;
    svg.append(texto(xNom - 10, y + 20, f.nombre.length > maxLetras ? f.nombre.slice(0, maxLetras - 1) + '…' : f.nombre, { 'text-anchor': 'end', fill: C.tinta, 'font-size': 12 }));
    svg.append(s('path', { d: barraH(xNom, y + 6, w, alto - 14), fill: i === 0 ? C.fuerte : C.dato }));
    svg.append(texto(xNom + w + 8, y + 20, `${pesosCorto(f.valor)} · ${Math.round((f.valor / suma) * 100)}%`, { fill: C.tinta, 'font-size': 12, 'font-weight': 600 }));
    svg.append(zona({ x: 0, y, width: W, height: alto }, f.nombre, pesos(f.valor), f.detalle || `${Math.round((f.valor / suma) * 100)}% del total`));
  });
  return svg;
}

/** Columnas por categoría (horas, días de la semana); resalta las 3 mejores. */
function columnas(filas, etiqueta, nota, W = 560) {
  const H = altoPara(W) - 20, x0 = 58, x1 = W - 8, y0 = 16, y1 = H - 28;
  const max = techo(Math.max(...filas.map((f) => f.valor), 1));
  const svg = lienzo(W, H, etiqueta);
  ejeY(svg, max, x0, x1, y0, y1);
  const top = [...filas].sort((a, b) => b.valor - a.valor).slice(0, 3).map((f) => f.nombre);
  const paso = (x1 - x0) / filas.length, ancho = Math.min(46, paso - 2);
  filas.forEach((f, i) => {
    const x = x0 + i * paso + (paso - ancho) / 2, y = y1 - ((y1 - y0) * f.valor) / max;
    svg.append(s('path', { d: barraV(x, y, ancho, y1 - y), fill: top.includes(f.nombre) ? C.fuerte : C.dato }));
    svg.append(texto(x + ancho / 2, H - 10, f.corto ?? f.nombre, { 'text-anchor': 'middle' }));
    svg.append(zona({ x: x0 + i * paso, y: y0, width: paso, height: y1 - y0 }, f.largo ?? f.nombre, pesos(f.valor), nota));
  });
  return svg;
}
export const horasPico = (m, W) => columnas((m.horas || []).map((h) => ({ nombre: String(h.hora), corto: hora(h.hora).replace(' ', ''), largo: hora(h.hora), valor: h.promedio })),
  'Venta promedio por hora en los últimos 30 días', 'promedio por día (30 días)', W);
export const diasSemana = (m, W) => {
  const orden = [1, 2, 3, 4, 5, 6, 0];
  const por = new Map((m.porDiaSemana || []).map((d) => [d.dia, d]));
  return columnas(orden.filter((d) => por.has(d)).map((d) => ({ nombre: DIAS[d], largo: DIAS_LARGO[d], valor: por.get(d).promedio })),
    'Venta promedio por día de la semana (12 semanas)', 'promedio de 12 semanas', W);
};

/** Ventas por día de un período elegido (sin meta: línea del promedio). Resalta el mejor día. */
export function ventasPeriodo(serie, W = 560) {
  const H = altoPara(W), x0 = 58, x1 = W - 8, y0 = 16, y1 = H - 28;
  const prom = serie.reduce((a, d) => a + d.total, 0) / Math.max(1, serie.length);
  const max = techo(Math.max(prom * 1.2, ...serie.map((d) => d.total)));
  const svg = lienzo(W, H, `Ventas por día del período, promedio ${pesos(prom)}`);
  ejeY(svg, max, x0, x1, y0, y1);
  const paso = (x1 - x0) / Math.max(1, serie.length), ancho = Math.max(1.5, paso - (paso > 6 ? 2 : 0.5));
  const yDe = (v) => y1 - ((y1 - y0) * v) / max;
  const mejor = serie.reduce((m, d) => (d.total > (m?.total ?? -1) ? d : m), null);
  const cada = Math.max(1, Math.ceil(serie.length / (W < 420 ? 5 : 8)));
  serie.forEach((d, i) => {
    const x = x0 + i * paso + (paso - ancho) / 2, y = yDe(d.total);
    svg.append(s('path', { d: barraV(x, y, ancho, y1 - y, Math.min(4, ancho / 2)), fill: d === mejor ? C.fuerte : C.dato }));
    if (i % cada === 0) svg.append(texto(x + ancho / 2, H - 10, fechaCorta(d.fecha), { 'text-anchor': 'middle' }));
  });
  const ym = yDe(prom);
  svg.append(s('line', { x1: x0, x2: x1, y1: ym, y2: ym, stroke: C.tinta, 'stroke-width': 1.5, 'stroke-dasharray': '5 4', opacity: .75 }));
  svg.append(texto(x0 + 4, ym - 7, `Promedio ${pesosCorto(prom)}`, { fill: C.tinta, 'font-weight': 600 }));
  serie.forEach((d, i) => svg.append(zona({ x: x0 + i * paso, y: y0, width: paso, height: y1 - y0 }, fechaLarga(d.fecha), pesos(d.total),
    `${d.tickets} ${d.tickets === 1 ? 'venta' : 'ventas'}${d === mejor ? ' · mejor día' : ''}`)));
  return svg;
}

/** Ventas por mes (columnas); resalta los 3 mejores. */
export const ventasPorMes = (filas, W) => columnas(filas.map((f) => ({ nombre: f.mes, corto: f.corto, largo: f.largo, valor: f.total })),
  'Ventas por mes', 'total del mes', W);

export { pesos, pesosCorto, fechaLarga };

// ── Cuadre de inventario: rojo = faltó, azul = sobró (par validado en oscuro y para daltonismo) ──
const FALTA = '#eb6263', SOBRA = '#338ced';

/** Barras por mes: hacia arriba azul (v > 0), hacia abajo rojo (v < 0). items: [{etiqueta, v, valor, detalle}] */
function divergente(items, W, etiquetaSvg) {
  const H = 240, x0 = 52, x1 = W - 8, y0 = 16, y1 = H - 26, cero = (y0 + y1) / 2;
  const svg = lienzo(W, H, etiquetaSvg);
  const tope = techo(Math.max(1, ...items.map((m) => Math.abs(m.v))));
  const alto = (v) => (Math.abs(v) / tope) * (cero - y0);
  for (const v of [tope, tope / 2, 0, -tope / 2, -tope]) {
    const y = cero - (v / tope) * (cero - y0);
    svg.append(s('line', { x1: x0, x2: x1, y1: y, y2: y, stroke: v === 0 ? '#48484A' : C.grilla, 'stroke-width': 1 }));
    svg.append(texto(x0 - 6, y + 4, v === 0 ? '$0' : (v > 0 ? '+' : '−') + pesosCorto(Math.abs(v)), { 'text-anchor': 'end' }));
  }
  const paso = (x1 - x0) / Math.max(1, items.length), ancho = Math.max(6, Math.min(30, paso - 6));
  const peor = items.reduce((a, m, i) => (m.v < items[a].v ? i : a), 0);
  items.forEach((m, i) => {
    const x = x0 + i * paso + (paso - ancho) / 2, a = alto(m.v), abajo = m.v < 0;
    svg.append(s('path', { d: barraV(x, cero - a, ancho, a), fill: abajo ? FALTA : SOBRA, transform: abajo ? `translate(0 ${2 * cero}) scale(1 -1)` : null }));
    if (i % Math.ceil(items.length / Math.max(3, Math.floor((x1 - x0) / 62))) === 0 || i === items.length - 1) svg.append(texto(x + ancho / 2, H - 8, m.etiqueta, { 'text-anchor': 'middle' }));
    if (i === peor && abajo) svg.append(texto(x + ancho / 2, cero + a + 14, '−' + pesosCorto(Math.abs(m.v)), { 'text-anchor': 'middle', fill: C.tinta, 'font-weight': 600 }));
    svg.append(zona({ x: x0 + i * paso, y: y0, width: paso, height: y1 - y0 }, m.etiqueta, m.valor, m.detalle));
  });
  return svg;
}

/** Faltantes menos sobrantes de los conteos, mes por mes (barras hacia abajo = faltó). */
export function cuadreMeses(meses, W = 560) {
  return divergente(meses.map((m) => ({ etiqueta: m.etiqueta, v: -m.neto, valor: (m.neto > 0 ? 'Faltó ' : 'Sobró ') + pesos(Math.abs(m.neto)), detalle: `Faltantes ${pesos(m.faltante)} · sobrantes ${pesos(m.sobrante)}` })), W, 'Conteos mes por mes: faltó y sobró');
}

/** Lo que quedó cada mes (resultado real): arriba quedó, abajo se perdió. */
export function resultadoMeses(cuentas, W = 560) {
  const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  return divergente(cuentas.map((c) => ({
    etiqueta: `${MES[+c.mes.slice(5, 7) - 1]} ${c.mes.slice(2, 4)}`, v: c.resultadoReal,
    valor: (c.resultadoReal >= 0 ? 'Quedó ' : 'Se perdió ') + pesos(Math.abs(c.resultadoReal)),
    detalle: `Ventas ${pesos(c.ventas)} · gastos ${pesos(c.gastos.total)}${c.totalPendiente ? ` · sin anotar ${pesos(c.totalPendiente)}` : ''}`,
  })), W, 'Lo que quedó cada mes');
}

/** Falta y sobra por tipo (esencias, envases, originales). */
export function cuadreTipos(tipos, W = 560) {
  const fila = 64, H = tipos.length * fila + 8, x0 = 96, ancho = W - x0 - 110;
  const svg = lienzo(W, H, 'Falta y sobra por tipo');
  const tope = Math.max(1, ...tipos.flatMap((t) => [t.falta, t.sobra]));
  tipos.forEach((t, i) => {
    const y = 6 + i * fila;
    svg.append(texto(0, y + 26, t.tipo, { fill: C.tinta, 'font-size': 14, 'font-weight': 600 }));
    [[t.falta, FALTA, 'Falta'], [t.sobra, SOBRA, 'Sobra']].forEach(([v, color, nombre], j) => {
      const yy = y + j * 26, l = (v / tope) * ancho;
      svg.append(s('path', { d: barraH(x0, yy, l, 22), fill: color }));
      svg.append(texto(x0 + l + 8, yy + 16, pesos(v), { fill: C.tinta }));
      svg.append(zona({ x: x0, y: yy, width: ancho + 100, height: 24 }, `${t.tipo} · ${nombre}`, pesos(v)));
    });
  });
  return svg;
}

/** Los productos con más faltante, valorado al costo. */
export function cuadreTop(top, W = 560) {
  const fila = 30, H = top.length * fila + 4, x0 = Math.min(210, W * 0.42), ancho = W - x0 - 120;
  const svg = lienzo(W, H, 'Lo que más falta');
  const tope = Math.max(1, ...top.map((t) => t.valor));
  top.forEach((t, i) => {
    const y = 2 + i * fila, l = (t.valor / tope) * ancho;
    const cabe = Math.floor((x0 - 10) / 7), nombre = t.nombre.length > cabe ? t.nombre.slice(0, cabe - 1) + '…' : t.nombre;
    svg.append(texto(x0 - 8, y + 16, nombre, { 'text-anchor': 'end', fill: C.tinta }));
    svg.append(s('path', { d: barraH(x0, y + 2, l, 20), fill: FALTA }));
    svg.append(texto(x0 + l + 8, y + 16, pesosCorto(t.valor)));
    svg.append(zona({ x: 0, y, width: W, height: fila }, t.nombre, pesos(t.valor), `${Math.round(t.cantidad).toLocaleString('es-CO')} ${t.unidad}${t.merma != null ? ` · ${String(t.merma).replace('.', ',')}% de lo vendido` : ''}`));
  });
  return svg;
}
