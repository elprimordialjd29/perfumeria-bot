// Línea de las últimas 24 h (pestaña Estado): procesador o memoria de una máquina.
// Mismo estilo que graficas.js: dorado para los datos, grilla recesiva y tooltip por puntero, toque y teclado.
const NS = 'http://www.w3.org/2000/svg';
const C = { dato: '#BF9724', fuerte: '#FFDE59', grilla: '#2C2C2E', texto: '#98989F', fondo: '#1C1C1E' };

function s(tag, attrs = {}, ...hijos) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) el.setAttribute(k, v);
  for (const h of hijos) if (h != null) el.append(typeof h === 'string' ? document.createTextNode(h) : h);
  return el;
}
const texto = (x, y, t, a = {}) => s('text', { x, y, fill: C.texto, 'font-size': 12, stroke: C.fondo, 'stroke-width': 3, 'paint-order': 'stroke', 'stroke-linejoin': 'round', ...a }, t);
const techo = (v) => {
  if (v <= 0) return 1;
  const x = v * 1.06, p = 10 ** Math.floor(Math.log10(x));
  return ([1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((k) => k * p >= x) || 10) * p;
};

// Tooltip (usa el mismo estilo .tooltip-grafica de reportes.css)
let tip;
function mostrarTip(ev, titulo, valor) {
  if (!tip) { tip = document.createElement('div'); tip.className = 'tooltip-grafica'; tip.setAttribute('role', 'status'); document.body.append(tip); }
  const sp = document.createElement('span'); sp.textContent = titulo;
  const b = document.createElement('strong'); b.textContent = valor;
  tip.replaceChildren(sp, b);
  tip.classList.add('visible');
  const w = tip.offsetWidth, hgt = tip.offsetHeight;
  tip.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, (ev.clientX ?? 0) - w / 2)) + 'px';
  tip.style.top = Math.max(8, (ev.clientY ?? 0) - hgt - 14) + 'px';
}
const ocultarTip = () => tip?.classList.remove('visible');
window.addEventListener('scroll', ocultarTip, { passive: true });
function zona(attrs, titulo, valor) {
  const r = s('rect', { ...attrs, fill: 'transparent', tabindex: '0', role: 'img', 'aria-label': `${titulo}: ${valor}` });
  const ver = (ev) => mostrarTip(ev, titulo, valor);
  r.addEventListener('pointerenter', ver);
  r.addEventListener('pointermove', ver);
  r.addEventListener('pointerleave', ocultarTip);
  r.addEventListener('focus', () => { const b = r.getBoundingClientRect(); mostrarTip({ clientX: b.left + b.width / 2, clientY: b.top + 10 }, titulo, valor); });
  r.addEventListener('blur', ocultarTip);
  return r;
}

/** puntos: [[ms, valor|null], ...]. Corta la línea donde faltan datos (equipo apagado). */
export function lineaTiempo(puntos, { max, formato, etiqueta, unidad = '' }, W = 560) {
  const H = 150, x0 = 46, x1 = W - 10, y0 = 12, y1 = H - 26;
  const fin = Date.now(), ini = fin - 24 * 3600e3;
  const datos = puntos.filter((p) => p[0] >= ini && p[1] != null);
  const tope = max ?? techo(Math.max(1, ...datos.map((p) => p[1])));
  const xDe = (t) => x0 + ((x1 - x0) * (t - ini)) / (fin - ini);
  const yDe = (v) => y1 - ((y1 - y0) * Math.min(v, tope)) / tope;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'svg-grafica', role: 'group', 'aria-label': etiqueta, preserveAspectRatio: 'xMidYMid meet' });
  for (let i = 0; i <= 2; i++) {
    const y = y1 - ((y1 - y0) * i) / 2;
    svg.append(s('line', { x1: x0, x2: x1, y1: y, y2: y, stroke: C.grilla, 'stroke-width': 1 }));
    if (i) svg.append(texto(x0 - 6, y + 4, formato((tope / 2) * i), { 'text-anchor': 'end' }));
  }
  const horaDe = (t) => new Date(t).toLocaleTimeString('es-CO', { hour: 'numeric', timeZone: 'America/Bogota' }).replace(/\s?a\.\s?m\./, ' am').replace(/\s?p\.\s?m\./, ' pm');
  for (const h of [24, 18, 12, 6]) svg.append(texto(xDe(fin - h * 3600e3), H - 8, horaDe(fin - h * 3600e3), { 'text-anchor': h === 24 ? 'start' : 'middle' }));
  svg.append(texto(x1, H - 8, 'ahora', { 'text-anchor': 'end' }));
  if (!datos.length) {
    svg.append(texto((x0 + x1) / 2, (y0 + y1) / 2, 'Aún sin datos: se llena con el tiempo', { 'text-anchor': 'middle' }));
    return svg;
  }
  // Tramos continuos (un hueco de más de 25 min = equipo apagado o sin reportar)
  const tramos = [];
  let tramo = [];
  for (const p of datos) {
    if (tramo.length && p[0] - tramo[tramo.length - 1][0] > 25 * 60e3) { tramos.push(tramo); tramo = []; }
    tramo.push(p);
  }
  tramos.push(tramo);
  for (const t of tramos) {
    const d = t.map((p, i) => `${i ? 'L' : 'M'}${xDe(p[0]).toFixed(1)},${yDe(p[1]).toFixed(1)}`).join(' ');
    if (t.length > 1) svg.append(s('path', { d: `${d} L${xDe(t[t.length - 1][0]).toFixed(1)},${y1} L${xDe(t[0][0]).toFixed(1)},${y1} Z`, fill: C.dato, opacity: .16 }));
    svg.append(s('path', { d, fill: 'none', stroke: C.dato, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
  }
  const u = datos[datos.length - 1];
  svg.append(s('circle', { cx: xDe(u[0]), cy: yDe(u[1]), r: 4, fill: C.fuerte, stroke: C.fondo, 'stroke-width': 2 }));
  const ancho = Math.max(4, (x1 - x0) / Math.max(datos.length, 1));
  for (const p of datos) {
    const cuando = new Date(p[0]).toLocaleString('es-CO', { timeZone: 'America/Bogota', weekday: 'short', hour: 'numeric', minute: '2-digit' });
    svg.append(zona({ x: xDe(p[0]) - ancho / 2, y: y0, width: ancho, height: y1 - y0 }, cuando, formato(p[1]) + unidad));
  }
  return svg;
}
