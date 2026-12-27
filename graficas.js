// Gráficas del negocio como imágenes PNG (SVG dibujado a mano → PNG con sharp).
// Solo dibuja: recibe métricas ya calculadas (ver estadisticas.js, cuadre.js, plata-total.js…).
// Estilo de la marca: fondo negro, dorado para los datos, amarillo del logo para lo que resalta.
// Cada barra y cada punto importante lleva su valor escrito.
const sharp = require('sharp');

const W = 1000;
const H = 620;
const FUENTE = "Inter, 'Liberation Sans', 'DejaVu Sans', Arial, sans-serif";
const TEMAS = {
  oscuro: {
    fondo: '#0B0B0C', panel: '#161618', borde: '#26262A', texto: '#F5F5F7', texto2: '#A1A1A6', grilla: '#232326', eje: '#48484A',
    serie1: '#FFDE59', serie1Suave: '#BF9724', serie2: '#8E8E93', serie3: '#4FB286', serie4: '#338ced', marca: '#FFDE59',
    sobreBarra: '#0B0B0C', pista: '#232326', falta: '#eb6263', sobra: '#338ced',
  },
  claro: {
    fondo: '#ffffff', panel: '#f5f6f8', borde: '#e6e6e9', texto: '#191919', texto2: '#666666', grilla: '#e8e8e8', eje: '#bdbdbd',
    serie1: '#257de0', serie1Suave: '#9dc8f7', serie2: '#f47230', serie3: '#00b894', serie4: '#f2a600', marca: '#7a2e8e',
    sobreBarra: '#ffffff', pista: '#e8eef7', falta: '#ec4647', sobra: '#257de0',
  },
};
const C = { ...TEMAS[process.env.GRAFICAS_TEMA === 'claro' ? 'claro' : 'oscuro'] };
/** Cambia el tema (para vistas previas y pruebas). */
function usarTema(nombre) { Object.assign(C, TEMAS[nombre] || TEMAS.oscuro); }
const categoricos = () => [C.serie1, C.serie4, C.serie3, C.serie2];
const DIAS_CORTOS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const DIAS_LARGOS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cap = s => String(s || '').charAt(0).toUpperCase() + String(s || '').slice(1);
const recortar = (s, n) => (String(s).length > n ? String(s).slice(0, n - 1) + '…' : String(s));

function pesos(n) {
  const v = Math.round(n || 0);
  return (v < 0 ? '−$' : '$') + Math.abs(v).toLocaleString('es-CO');
}

function pesosCorto(n) {
  const v = Math.round(n || 0), a = Math.abs(v), s = v < 0 ? '−$' : '$';
  if (a >= 1e6) return s + (a / 1e6).toLocaleString('es-CO', { maximumFractionDigits: 1 }) + ' M';
  if (a >= 1e3) return s + Math.round(a / 1e3).toLocaleString('es-CO') + ' mil';
  return s + a;
}
/** Muy corto, para escribir encima de barras angostas: 1,2M · 850k · 900 */
function compacto(n) {
  const v = Math.round(n || 0), a = Math.abs(v), s = v < 0 ? '−' : '';
  if (a >= 1e6) return s + (a / 1e6).toLocaleString('es-CO', { maximumFractionDigits: a >= 1e7 ? 0 : 1 }) + 'M';
  if (a >= 1e3) return s + Math.round(a / 1e3) + 'k';
  return s + a;
}

// Máximo "redondo" del eje y sus marcas (1, 2, 2.5, 5 × 10^n)
function escala(maxValor, marcas = 4) {
  if (!maxValor || maxValor <= 0) return { max: 1, pasos: [0, 1] };
  const crudo = maxValor / marcas;
  const pot = Math.pow(10, Math.floor(Math.log10(crudo)));
  const paso = [1, 2, 2.5, 5, 10].map(f => f * pot).find(p => p >= crudo);
  const max = Math.ceil(maxValor / paso) * paso;
  const pasos = [];
  for (let v = 0; v <= max + paso / 2; v += paso) pasos.push(v);
  return { max, pasos };
}

function texto(x, y, contenido, { tam = 16, color = C.texto, peso = 400, ancla = 'start', base = 'auto', giro = 0, borde = false } = {}) {
  const t = giro ? ` transform="rotate(${giro} ${x} ${y})"` : '';
  const b = borde ? ` stroke="${C.fondo}" stroke-width="4" paint-order="stroke" stroke-linejoin="round"` : '';
  return `<text x="${x}" y="${y}" font-size="${tam}" fill="${color}" font-weight="${peso}" text-anchor="${ancla}" dominant-baseline="${base}"${t}${b}>${esc(contenido)}</text>`;
}
// Ancho aproximado de un texto (Inter/Liberation) para decidir dónde cabe
const anchoTexto = (s, tam) => String(s).length * tam * 0.56;

function lienzo(titulo, subtitulo, cuerpo, pie) {
  const brillo = C.fondo === TEMAS.oscuro.fondo
    ? `<defs><radialGradient id="brillo" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(0 0) scale(760 420)">
        <stop offset="0" stop-color="${C.marca}" stop-opacity=".10"/><stop offset="1" stop-color="${C.marca}" stop-opacity="0"/></radialGradient></defs>
      <rect width="${W}" height="${H}" fill="url(#brillo)"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FUENTE}">
  <rect width="${W}" height="${H}" fill="${C.fondo}"/>
  ${brillo}
  <rect x="40" y="30" width="28" height="4" rx="2" fill="${C.marca}"/>
  ${texto(76, 36, 'SALMA PERFUM', { tam: 13, color: C.marca, peso: 700, base: 'middle' })}
  ${texto(40, 80, titulo, { tam: 30, peso: 700 })}
  ${subtitulo ? texto(40, 110, subtitulo, { tam: 16, color: C.texto2 }) : ''}
  ${cuerpo}
  <line x1="40" x2="${W - 40}" y1="${H - 44}" y2="${H - 44}" stroke="${C.borde}" stroke-width="1"/>
  ${texto(40, H - 20, pie || '', { tam: 13, color: C.texto2 })}
</svg>`;
}

// Barra vertical con esquinas superiores redondeadas (4px) apoyada en la base
function barraV(x, yBase, ancho, alto, color) {
  if (alto <= 0) return '';
  const r = Math.min(4, ancho / 2, alto);
  const y = yBase - alto;
  return `<path d="M${x},${yBase} V${y + r} Q${x},${y} ${x + r},${y} H${x + ancho - r} Q${x + ancho},${y} ${x + ancho},${y + r} V${yBase} Z" fill="${color}"/>`;
}

function barraH(x, y, largo, alto, color) {
  if (largo <= 0) return '';
  const r = Math.min(4, alto / 2, largo);
  return `<path d="M${x},${y} H${x + largo - r} Q${x + largo},${y} ${x + largo},${y + r} V${y + alto - r} Q${x + largo},${y + alto} ${x + largo - r},${y + alto} H${x} Z" fill="${color}"/>`;
}

/**
 * Valor de una barra vertical: encima si cabe; si la barra es angosta va girado.
 * Si no cabe arriba (barra muy alta) va por dentro, en el color del fondo.
 */
function valorBarra(x, ancho, yTope, yBase, valor, { techo = 150, tam = 13, fuerte = false } = {}) {
  const t = ancho >= 34 ? pesosCorto(valor) : compacto(valor);
  const cx = x + ancho / 2;
  if (ancho >= anchoTexto(t, tam) + 6) {
    if (yTope - 8 - tam >= techo) return texto(cx, yTope - 8, t, { tam, peso: fuerte ? 700 : 600, ancla: 'middle', borde: true });
    return texto(cx, yTope + tam + 4, t, { tam, peso: 700, ancla: 'middle', color: C.sobreBarra });
  }
  const largo = anchoTexto(t, tam - 1);
  if (yTope - 6 - largo >= techo) return texto(cx + (tam - 1) * 0.35, yTope - 6, t, { tam: tam - 1, peso: fuerte ? 700 : 500, giro: -90, color: fuerte ? C.texto : C.texto2, borde: true });
  if (yBase - yTope > largo + 10) return texto(cx + (tam - 1) * 0.35, yTope + 6 + largo, t, { tam: tam - 1, peso: 700, giro: -90, color: C.sobreBarra });
  return '';
}

function ejeY(area, esc0) {
  return esc0.pasos.map(v => {
    const y = area.y + area.h - (v / esc0.max) * area.h;
    return `<line x1="${area.x}" x2="${area.x + area.w}" y1="${y}" y2="${y}" stroke="${v === 0 ? C.eje : C.grilla}" stroke-width="1"/>` +
      texto(area.x - 10, y, pesosCorto(v), { tam: 13, color: C.texto2, ancla: 'end', base: 'middle' });
  }).join('');
}

function leyenda(x, y, items) {
  let cx = x;
  return items.map(it => {
    const marca = it.linea
      ? `<line x1="${cx}" x2="${cx + 22}" y1="${y}" y2="${y}" stroke="${it.color}" stroke-width="3" stroke-linecap="round" ${it.discontinua ? 'stroke-dasharray="6 5"' : ''}/>`
      : `<rect x="${cx}" y="${y - 7}" width="14" height="14" rx="4" fill="${it.color}"/>`;
    const ancho = (it.linea ? 30 : 22) + anchoTexto(it.etiqueta, 14) + 26;
    const out = marca + texto(cx + (it.linea ? 30 : 22), y, it.etiqueta, { tam: 14, color: C.texto2, base: 'middle' });
    cx += ancho;
    return out;
  }).join('');
}

/** Tarjeta de cifra (tablero, plata, inventario). */
function tarjeta(x, y, ancho, alto, titulo, valor, detalle, { destacada = false } = {}) {
  return `<rect x="${x}" y="${y}" width="${ancho}" height="${alto}" rx="14" fill="${C.panel}" stroke="${destacada ? C.marca : C.borde}" stroke-width="${destacada ? 1.5 : 1}"/>` +
    texto(x + 16, y + 28, titulo, { tam: 13, color: C.texto2 }) +
    texto(x + 16, y + 64, valor, { tam: anchoTexto(valor, 28) > ancho - 28 ? 22 : 28, peso: 700, color: destacada ? C.marca : C.texto }) +
    (detalle ? texto(x + 16, y + alto - 18, recortar(detalle, Math.floor((ancho - 28) / 6.4)), { tam: 12, color: C.texto2 }) : '');
}

const fechaLarga = iso => {
  const [, m, d] = iso.split('-').map(Number);
  return `${d} de ${MESES[m - 1]}`;
};

function pieFuente(m) {
  return `Fuente: VectorPOS · actualizado ${m.generadoTexto}`;
}

// ── 1. Ventas por día vs meta diaria ─────────────────────────────
function svgVentasDiarias(m) {
  const dias = m.ultimos30;
  const area = { x: 100, y: 175, w: 860, h: 345 };
  const e = escala(Math.max(m.metaDiaria * 1.1, ...dias.map(d => d.total)) * 1.12);
  const paso = area.w / dias.length;
  const ancho = Math.max(4, paso - 4);
  const yDe = v => area.y + area.h - (v / e.max) * area.h;

  let barras = '', valores = '', etiquetas = '';
  dias.forEach((d, i) => {
    const x = area.x + i * paso + (paso - ancho) / 2;
    const alto = (d.total / e.max) * area.h;
    const llego = d.total >= m.metaDiaria;
    barras += barraV(x, area.y + area.h, ancho, alto, llego ? C.serie1 : C.serie1Suave);
    if (d.total > 0) valores += valorBarra(x, ancho, area.y + area.h - alto, area.y + area.h, d.total, { techo: area.y - 10, tam: 12, fuerte: llego });
    const dia = Number(d.fecha.slice(8));
    if (i % 3 === 0 || i === dias.length - 1) {
      etiquetas += texto(x + ancho / 2, area.y + area.h + 22, d.fecha === m.hoy ? 'hoy' : String(dia), { tam: 13, color: d.fecha === m.hoy ? C.texto : C.texto2, peso: d.fecha === m.hoy ? 700 : 400, ancla: 'middle' });
    }
  });

  const yMeta = yDe(m.metaDiaria);
  const lineaMeta = `<line x1="${area.x}" x2="${area.x + area.w}" y1="${yMeta}" y2="${yMeta}" stroke="${C.texto}" stroke-width="1.5" stroke-dasharray="7 6" opacity=".8"/>`;

  const cuerpo = ejeY(area, e) + barras + lineaMeta + valores + etiquetas +
    leyenda(40, 145, [
      { color: C.serie1, etiqueta: 'Llegó a la meta' },
      { color: C.serie1Suave, etiqueta: 'Debajo de la meta' },
      { color: C.texto, etiqueta: `Meta diaria ${pesosCorto(m.metaDiaria)}`, linea: true, discontinua: true },
    ]);
  const sub = `Últimos 30 días · ${m.diasSobreMeta30} de 30 llegaron a la meta · promedio ${pesosCorto(m.promedio30)} por día`;
  return lienzo('Ventas por día vs meta', sub, cuerpo, pieFuente(m));
}

// ── 2. Este mes vs mes anterior (acumulado) ──────────────────────
function svgComparativo(m) {
  const area = { x: 100, y: 175, w: 700, h: 345 };
  const n = m.diasMes;
  const maxV = Math.max(m.metaMensual, m.proyeccion, ...m.acumAnt, ...m.acumActual);
  const e = escala(maxV * 1.05);
  const xDe = dia => area.x + ((dia - 1) / (n - 1)) * area.w;
  const yDe = v => area.y + area.h - (v / e.max) * area.h;
  const ruta = arr => arr.map((v, i) => `${i ? 'L' : 'M'}${xDe(i + 1).toFixed(1)},${yDe(v).toFixed(1)}`).join(' ');

  const antRecortado = m.acumAnt.slice(0, n);
  const actual = m.acumActual.slice(0, m.diaActual);
  const ultimo = actual[actual.length - 1] || 0;

  let marcasX = '';
  for (let d = 1; d <= n; d += 5) marcasX += texto(xDe(d), area.y + area.h + 22, String(d), { tam: 13, color: C.texto2, ancla: 'middle' });

  // Etiquetas al final de cada línea, separadas para que no se pisen
  const fin = [
    { y: yDe(m.metaMensual), t: `Meta ${pesosCorto(m.metaMensual)}`, c: C.texto, p: 700 },
    antRecortado.length ? { y: yDe(antRecortado.at(-1)), t: `${cap(m.nombreMesAnt)} ${pesosCorto(antRecortado.at(-1))}`, c: C.serie2, p: 600 } : null,
    m.diaActual < n ? { y: yDe(m.proyeccion), t: `Proyección ${pesosCorto(m.proyeccion)}`, c: C.serie1, p: 600 } : null,
  ].filter(Boolean).sort((a, b) => a.y - b.y);
  for (let i = 1; i < fin.length; i++) if (fin[i].y - fin[i - 1].y < 22) fin[i].y = fin[i - 1].y + 22;

  const yMeta = yDe(m.metaMensual);
  const meta = `<line x1="${area.x}" x2="${area.x + area.w}" y1="${yMeta}" y2="${yMeta}" stroke="${C.texto}" stroke-width="1.5" stroke-dasharray="7 6" opacity=".8"/>`;
  const proy = m.diaActual < n
    ? `<line x1="${xDe(m.diaActual)}" y1="${yDe(ultimo)}" x2="${xDe(n)}" y2="${yDe(m.proyeccion)}" stroke="${C.serie1}" stroke-width="2" stroke-dasharray="3 6" stroke-linecap="round"/>` : '';
  // Área suave bajo el mes actual
  const area1 = actual.length ? `<path d="${ruta(actual)} L${xDe(actual.length).toFixed(1)},${area.y + area.h} L${xDe(1)},${area.y + area.h} Z" fill="${C.serie1}" opacity=".10"/>` : '';
  // Valor escrito cada 5 días sobre la línea del mes actual
  let hitos = '';
  actual.forEach((v, i) => {
    const d = i + 1;
    if (d % 5 === 0 && d < actual.length - 1) {
      hitos += `<circle cx="${xDe(d)}" cy="${yDe(v)}" r="4" fill="${C.serie1}" stroke="${C.fondo}" stroke-width="2"/>` +
        texto(xDe(d), yDe(v) - 12, pesosCorto(v), { tam: 12, peso: 600, ancla: 'middle', borde: true });
    }
  });
  const lineas =
    `<path d="${ruta(antRecortado)}" fill="none" stroke="${C.serie2}" stroke-width="2.5" stroke-dasharray="2 5" stroke-linecap="round" stroke-linejoin="round"/>` +
    area1 +
    `<path d="${ruta(actual)}" fill="none" stroke="${C.serie1}" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"/>` +
    hitos +
    `<circle cx="${xDe(m.diaActual)}" cy="${yDe(ultimo)}" r="7" fill="${C.serie1}" stroke="${C.fondo}" stroke-width="3"/>` +
    texto(xDe(m.diaActual) - 12, yDe(ultimo) - 16, `${pesosCorto(ultimo)} hoy`, { tam: 15, peso: 700, ancla: 'end', borde: true });

  const cuerpo = ejeY(area, e) + meta + lineas + proy + marcasX +
    fin.map(f => texto(area.x + area.w + 12, f.y, f.t, { tam: 14, color: f.c, peso: f.p, base: 'middle' })).join('') +
    leyenda(40, 145, [
      { color: C.serie1, etiqueta: cap(m.nombreMesActual), linea: true },
      { color: C.serie2, etiqueta: cap(m.nombreMesAnt), linea: true, discontinua: true },
      { color: C.serie1, etiqueta: 'Proyección', linea: true, discontinua: true },
    ]);
  const signo = m.variacionMismaFecha >= 0 ? '+' : '−';
  const sub = `Acumulado al día ${m.diaActual}: ${pesosCorto(ultimo)} · ${signo}${Math.abs(m.variacionMismaFecha)}% vs ${m.nombreMesAnt} a la misma fecha`;
  return lienzo(`${cap(m.nombreMesActual)} vs ${m.nombreMesAnt}`, sub, cuerpo, pieFuente(m));
}

// ── 3. Ranking de cajeros del mes ────────────────────────────────
function svgCajeros(m) {
  const lista = m.cajeros.slice(0, 8);
  const area = { x: 230, y: 150, w: 520, h: 410 };
  const max = Math.max(...lista.map(c => c.total), 1);
  const fila = Math.min(62, area.h / Math.max(lista.length, 1));
  const alto = Math.max(16, Math.min(30, fila - 24));
  const total = m.cajeros.reduce((s, c) => s + c.total, 0) || 1;

  const cuerpo = lista.map((c, i) => {
    const y = area.y + i * fila;
    const largo = (c.total / max) * area.w;
    const pct = Math.round((c.total / total) * 100);
    return texto(area.x - 14, y + alto / 2, recortar(c.cajero, 22), { tam: 16, peso: i === 0 ? 700 : 500, ancla: 'end', base: 'middle', color: i === 0 ? C.texto : C.texto2 }) +
      `<rect x="${area.x}" y="${y}" width="${area.w}" height="${alto}" rx="4" fill="${C.pista}"/>` +
      barraH(area.x, y, largo, alto, i === 0 ? C.serie1 : C.serie1Suave) +
      texto(area.x + area.w + 12, y + alto / 2 - 8, pesos(c.total), { tam: 15, peso: 700, base: 'middle' }) +
      texto(area.x + area.w + 12, y + alto / 2 + 11, `${pct}% · ${c.tickets} tickets`, { tam: 13, color: C.texto2, base: 'middle' });
  }).join('');
  const lider = lista[0];
  const sub = lider ? `${cap(m.nombreMesActual)} · ${lider.cajero} lidera con ${Math.round(lider.total / total * 100)}% de las ventas` : 'Sin ventas registradas';
  return lienzo('Ranking de cajeros del mes', sub, cuerpo, pieFuente(m));
}

// ── 4. Medios de pago del mes (dona) ─────────────────────────────
function svgMediosPago(m) {
  const partes = m.pagos.filter(p => p.valor > 0);
  const total = partes.reduce((s, p) => s + p.valor, 0) || 1;
  const cx = 290, cy = 355, rExt = 180, rInt = 118;
  const COLS = categoricos();
  let ang = -Math.PI / 2;
  const pt = (r, t) => `${(cx + r * Math.cos(t)).toFixed(2)},${(cy + r * Math.sin(t)).toFixed(2)}`;
  let pcts = '';
  const sectores = partes.map((p, i) => {
    const a = (p.valor / total) * Math.PI * 2;
    const a1 = ang, a2 = ang + a;
    ang = a2;
    const larga = a > Math.PI ? 1 : 0;
    if (a > 0.35) { // el porcentaje sobre el anillo si cabe
      const med = (a1 + a2) / 2, r = (rExt + rInt) / 2;
      pcts += texto(cx + r * Math.cos(med), cy + r * Math.sin(med), `${Math.round(p.valor / total * 100)}%`, { tam: 16, peso: 700, ancla: 'middle', base: 'middle', color: C.sobreBarra });
    }
    if (partes.length === 1) return `<circle cx="${cx}" cy="${cy}" r="${(rExt + rInt) / 2}" fill="none" stroke="${COLS[0]}" stroke-width="${rExt - rInt}"/>`;
    return `<path d="M${pt(rExt, a1)} A${rExt},${rExt} 0 ${larga} 1 ${pt(rExt, a2)} L${pt(rInt, a2)} A${rInt},${rInt} 0 ${larga} 0 ${pt(rInt, a1)} Z" fill="${COLS[i % COLS.length]}" stroke="${C.fondo}" stroke-width="3"/>`;
  }).join('');
  const centro = texto(cx, cy - 14, 'Total del mes', { tam: 15, color: C.texto2, ancla: 'middle' }) +
    texto(cx, cy + 20, pesosCorto(total), { tam: 32, peso: 700, ancla: 'middle' });
  const filas = partes.map((p, i) => {
    const y = 200 + i * 78;
    return `<rect x="550" y="${y - 22}" width="410" height="64" rx="12" fill="${C.panel}" stroke="${C.borde}"/>` +
      `<rect x="566" y="${y - 7}" width="16" height="16" rx="4" fill="${COLS[i % COLS.length]}"/>` +
      texto(594, y, p.nombre, { tam: 18, peso: 700, base: 'middle' }) +
      texto(594, y + 24, `${pesos(p.valor)} · ${Math.round(p.valor / total * 100)}%`, { tam: 15, color: C.texto2, base: 'middle' });
  }).join('');
  const mayor = [...partes].sort((a, b) => b.valor - a.valor)[0];
  const sub = mayor ? `${cap(m.nombreMesActual)} · ${mayor.nombre} es el ${Math.round(mayor.valor / total * 100)}% de lo cobrado` : '';
  return lienzo('Medios de pago', sub, sectores + pcts + centro + filas, pieFuente(m));
}

// ── 5. Ventas por hora (promedio diario, últimos 30 días) ────────
const horaTexto = h => (h === 0 ? '12am' : h < 12 ? `${h}am` : h === 12 ? '12pm' : `${h - 12}pm`);
function svgHoras(m) {
  const horas = m.horas;
  const area = { x: 100, y: 175, w: 860, h: 345 };
  const pico = horas.reduce((a, b) => (b.promedio > a.promedio ? b : a), horas[0] || { promedio: 0 });
  const e = escala(Math.max(...horas.map(h => h.promedio), 1) * 1.12);
  const paso = area.w / Math.max(horas.length, 1);
  const ancho = Math.max(6, paso - 6);
  const cuerpo = ejeY(area, e) + horas.map((h, i) => {
    const x = area.x + i * paso + (paso - ancho) / 2;
    const alto = (h.promedio / e.max) * area.h;
    const esPico = h.hora === pico.hora;
    return barraV(x, area.y + area.h, ancho, alto, esPico ? C.serie1 : C.serie1Suave) +
      (h.promedio > 0 ? valorBarra(x, ancho, area.y + area.h - alto, area.y + area.h, h.promedio, { techo: area.y - 10, fuerte: esPico }) : '') +
      texto(x + ancho / 2, area.y + area.h + 22, horaTexto(h.hora), { tam: 13, color: esPico ? C.texto : C.texto2, peso: esPico ? 700 : 400, ancla: 'middle' });
  }).join('') + leyenda(40, 145, [{ color: C.serie1, etiqueta: 'Hora pico' }, { color: C.serie1Suave, etiqueta: 'Otras horas' }]);
  const sub = pico.promedio ? `Promedio por día, últimos 30 días · la hora pico es ${horaTexto(pico.hora)} (${pesosCorto(pico.promedio)})` : 'Sin datos por hora';
  return lienzo('Ventas por hora del día', sub, cuerpo, pieFuente(m));
}

// ── 6. Ventas por día de la semana (promedio, 12 semanas) ────────
function svgDiasSemana(m) {
  const orden = [1, 2, 3, 4, 5, 6, 0];
  const datos = orden.map(d => m.porDiaSemana.find(x => x.dia === d) || { dia: d, promedio: 0, dias: 0 });
  const area = { x: 100, y: 175, w: 860, h: 345 };
  const mejor = datos.reduce((a, b) => (b.promedio > a.promedio ? b : a));
  const e = escala(Math.max(...datos.map(d => d.promedio), 1) * 1.1);
  const paso = area.w / 7;
  const ancho = paso * 0.6;
  const cuerpo = ejeY(area, e) + datos.map((d, i) => {
    const x = area.x + i * paso + (paso - ancho) / 2;
    const alto = (d.promedio / e.max) * area.h;
    const esMejor = d.dia === mejor.dia;
    return barraV(x, area.y + area.h, ancho, alto, esMejor ? C.serie1 : C.serie1Suave) +
      texto(x + ancho / 2, area.y + area.h + 24, DIAS_CORTOS[d.dia], { tam: 15, color: esMejor ? C.texto : C.texto2, peso: esMejor ? 700 : 500, ancla: 'middle' }) +
      valorBarra(x, ancho, area.y + area.h - alto, area.y + area.h, d.promedio, { techo: area.y - 10, tam: 15, fuerte: esMejor });
  }).join('');
  const sub = `Promedio de los días con ventas, últimas 12 semanas · el mejor día es ${DIAS_LARGOS[mejor.dia]}`;
  return lienzo('Ventas por día de la semana', sub, cuerpo, pieFuente(m));
}

// ── 7. Tablero: indicadores + barras del mes ─────────────────────
function svgTablero(m) {
  const tarjetas = [
    { t: 'Hoy', v: pesosCorto(m.totalHoy), d: `${m.ticketsHoy} tickets`, x: true },
    { t: `Mes (${m.diaActual}/${m.diasMes} días)`, v: pesosCorto(m.totalMes), d: `${m.pctMeta}% de la meta` },
    { t: 'Proyección cierre', v: pesosCorto(m.proyeccion), d: m.proyeccion >= m.metaMensual ? 'Alcanza la meta' : `Faltarían ${pesosCorto(m.metaMensual - m.proyeccion)}` },
    { t: `vs ${m.nombreMesAnt}`, v: `${m.variacionMismaFecha >= 0 ? '+' : '−'}${Math.abs(m.variacionMismaFecha)}%`, d: 'a la misma fecha' },
    { t: 'Ticket promedio', v: pesosCorto(m.ticketPromedio), d: `${m.ticketsMes} tickets del mes` },
  ];
  const ancho = 172, sep = 15, x0 = 40, y0 = 128;
  const tiles = tarjetas.map((k, i) => tarjeta(x0 + i * (ancho + sep), y0, ancho, 108, k.t, k.v, k.d, { destacada: k.x })).join('');

  const pct = Math.min(100, m.pctMeta);
  const xRitmo = 40 + 920 * Math.min(1, m.diaActual / m.diasMes);
  const barraMeta = `<rect x="40" y="260" width="920" height="14" rx="7" fill="${C.pista}"/>` +
    `<rect x="40" y="260" width="${Math.max(14, (920 * pct) / 100)}" height="14" rx="7" fill="${C.serie1}"/>` +
    `<line x1="${xRitmo}" x2="${xRitmo}" y1="254" y2="280" stroke="${C.texto}" stroke-width="2"/>` +
    texto(40, 298, `Meta del mes ${pesos(m.metaMensual)} · vas en ${m.pctMeta}% · la raya marca dónde deberías ir hoy (${Math.round(m.diaActual / m.diasMes * 100)}%)`, { tam: 13, color: C.texto2 });

  const dias = m.diasDelMes;
  const area = { x: 90, y: 345, w: 870, h: 180 };
  const e = escala(Math.max(m.metaDiaria * 1.1, ...dias.map(d => d.total)) * 1.15, 3);
  const paso = area.w / m.diasMes;
  const anchoB = Math.max(4, paso - 4);
  const yMeta = area.y + area.h - (m.metaDiaria / e.max) * area.h;
  const barras = dias.map((d, i) => {
    const x = area.x + i * paso + (paso - anchoB) / 2, alto = (d.total / e.max) * area.h;
    const llego = d.total >= m.metaDiaria;
    return barraV(x, area.y + area.h, anchoB, alto, llego ? C.serie1 : C.serie1Suave) +
      (d.total > 0 ? valorBarra(x, anchoB, area.y + area.h - alto, area.y + area.h, d.total, { techo: area.y - 22, tam: 11, fuerte: llego }) : '') +
      ((i + 1) % 5 === 0 || i === 0 ? texto(x + anchoB / 2, area.y + area.h + 20, String(i + 1), { tam: 12, color: C.texto2, ancla: 'middle' }) : '');
  }).join('') +
    `<line x1="${area.x}" x2="${area.x + area.w}" y1="${yMeta}" y2="${yMeta}" stroke="${C.texto}" stroke-width="1.5" stroke-dasharray="6 5" opacity=".8"/>` +
    texto(area.x + area.w, area.y - 24, `Meta diaria ${pesosCorto(m.metaDiaria)}`, { tam: 13, peso: 700, ancla: 'end', base: 'middle' });

  const sub = `${cap(m.nombreMesActual)} · ${fechaLarga(m.hoy)}`;
  return lienzo('Tablero del negocio', sub, tiles + barraMeta + ejeY(area, e) + barras, pieFuente(m));
}

async function aPng(svg) {
  return sharp(Buffer.from(svg), { density: 144 }).png({ compressionLevel: 9 }).toBuffer();
}

const DIBUJOS = {
  tablero: svgTablero,
  ventas: svgVentasDiarias,
  comparativo: svgComparativo,
  cajeros: svgCajeros,
  pagos: svgMediosPago,
  horas: svgHoras,
  semana: svgDiasSemana,
};

async function dibujar(tipo, metricas) {
  const fn = DIBUJOS[tipo];
  if (!fn) throw new Error(`Gráfica desconocida: ${tipo}`);
  return aPng(fn(metricas));
}

// ── Cuadre de inventario (rojo = faltó, azul = sobró; par validado para daltonismo) ──
const pieCuadre = r => `Fuente: VectorPOS · ${r.periodo} · valores al costo`;

/** Barras por mes hacia arriba (azul) o hacia abajo (rojo), con eje con signo. Cada barra con su valor. */
function svgDivergente({ titulo, subtitulo, items, arriba, abajo, pie }) {
  const area = { x: 100, y: 175, w: 860, h: 345 };
  const vals = items.map(m => m.v);
  const tope = Math.max(1, ...vals.map(Math.abs));
  const e = escala(tope * 1.15, 3);
  const cero = area.y + area.h / 2;
  const alto = v => (Math.abs(v) / e.max) * (area.h / 2);
  const paso = area.w / Math.max(1, items.length);
  const ancho = Math.min(52, paso - 8);
  let grilla = '';
  for (const v of e.pasos) for (const sgn of v === 0 ? [1] : [1, -1]) {
    const y = cero - sgn * alto(v);
    grilla += `<line x1="${area.x}" x2="${area.x + area.w}" y1="${y}" y2="${y}" stroke="${v === 0 ? C.eje : C.grilla}" stroke-width="1"/>` +
      texto(area.x - 10, y, (sgn < 0 && v ? '−' : v ? '+' : '') + pesosCorto(v), { tam: 13, color: C.texto2, ancla: 'end', base: 'middle' });
  }
  const iPeor = vals.indexOf(Math.min(...vals));
  const barras = items.map((m, i) => {
    const v = vals[i], x = area.x + i * paso + (paso - ancho) / 2, a = alto(v);
    const barra = v >= 0 ? barraV(x, cero, ancho, a, C.sobra)
      : `<g transform="translate(0 ${2 * cero}) scale(1 -1)">${barraV(x, cero, ancho, a, C.falta)}</g>`;
    const t = (v < 0 ? '−' : '+') + (ancho >= 40 ? pesosCorto(Math.abs(v)) : compacto(Math.abs(v)));
    const tam = anchoTexto(t, 12) > paso - 2 ? 10 : 12;
    const etiqueta = v ? texto(x + ancho / 2, v >= 0 ? cero - a - 8 : cero + a + 8 + tam, t, { tam, peso: i === iPeor ? 700 : 600, ancla: 'middle', borde: true }) : '';
    return barra + etiqueta + texto(x + ancho / 2, area.y + area.h + 22, m.etiqueta, { tam: 12, color: C.texto2, ancla: 'middle' });
  }).join('');
  const cuerpo = leyenda(40, 145, [{ color: abajo.color, etiqueta: abajo.etiqueta }, { color: arriba.color, etiqueta: arriba.etiqueta }]) + grilla + barras;
  return lienzo(titulo, subtitulo, cuerpo, pie);
}

function svgCuadreMeses(r) {
  return svgDivergente({
    titulo: 'Conteos mes por mes', subtitulo: 'Faltantes menos sobrantes anotados en cada conteo',
    items: r.meses.map(m => ({ etiqueta: m.etiqueta, v: -m.neto })), // + sobró, − faltó
    abajo: { color: C.falta, etiqueta: 'Faltó (neto del mes)' }, arriba: { color: C.sobra, etiqueta: 'Sobró (neto del mes)' }, pie: pieCuadre(r),
  });
}

/** Resultado real de cada mes: ventas − costo − gastos − faltantes − pagos sin anotar. */
function svgResultadoMeses(cuentas) {
  const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const ult = cuentas[cuentas.length - 1];
  return svgDivergente({
    titulo: 'Lo que quedó cada mes', subtitulo: 'Ventas − costo − gastos − faltantes − pagos fijos sin anotar',
    items: cuentas.map(c => ({ etiqueta: `${MES[+c.mes.slice(5, 7) - 1]} ${c.mes.slice(2, 4)}`, v: c.resultadoReal })),
    abajo: { color: C.falta, etiqueta: 'Se perdió' }, arriba: { color: C.sobra, etiqueta: 'Quedó' },
    pie: `Fuente: VectorPOS · ${cuentas[0]?.mes || ''} → ${ult ? ult.mes : ''}${ult && !ult.cerrado ? ` (al día ${ult.dias})` : ''}`,
  });
}

function svgCuadreTipos(r) {
  const area = { x: 190, y: 175, w: 600 };
  const tope = Math.max(1, ...r.tipos.flatMap(t => [t.falta, t.sobra]));
  const fila = 104, alto = 30;
  const cuerpo = leyenda(40, 145, [{ color: C.falta, etiqueta: 'Falta' }, { color: C.sobra, etiqueta: 'Sobra' }]) + r.tipos.map((t, i) => {
    const y = area.y + i * fila;
    const lf = (t.falta / tope) * area.w, ls = (t.sobra / tope) * area.w;
    return texto(40, y + alto + 2, t.tipo, { tam: 18, peso: 700, base: 'middle' }) +
      barraH(area.x, y, lf, alto, C.falta) + texto(area.x + lf + 10, y + alto / 2, pesos(t.falta), { tam: 15, peso: 600, base: 'middle' }) +
      barraH(area.x, y + alto + 4, ls, alto, C.sobra) + texto(area.x + ls + 10, y + alto + 4 + alto / 2, pesos(t.sobra), { tam: 15, peso: 600, base: 'middle' });
  }).join('') +
    texto(40, 520, `Neto: ${pesos(r.cifras.neto)} faltan · ${String(r.cifras.pctNeto).replace('.', ',')}% del costo de lo vendido`, { tam: 18, peso: 700 }) +
    texto(40, 548, `Merma de esencias: ${String(r.cifras.mermaEsencias).replace('.', ',')}% de los gramos vendidos`, { tam: 15, color: C.texto2 });
  return lienzo('Qué falta y qué sobra por tipo', 'Hoy contra stock anterior + compras − ventas − defectuosos', cuerpo, pieCuadre(r));
}

function svgCuadreTop(r) {
  const area = { x: 330, y: 150, w: 430 };
  const top = r.top.slice(0, 10);
  const tope = Math.max(1, ...top.map(t => t.valor));
  const fila = 40, alto = 24;
  const cuerpo = top.map((t, i) => {
    const y = area.y + i * fila, l = (t.valor / tope) * area.w;
    return texto(area.x - 12, y + alto / 2, recortar(t.nombre, 30), { tam: 14, ancla: 'end', base: 'middle' }) +
      barraH(area.x, y, l, alto, C.falta) +
      texto(area.x + l + 10, y + alto / 2 - 7, pesos(t.valor), { tam: 14, peso: 700, base: 'middle' }) +
      texto(area.x + l + 10, y + alto / 2 + 10, `${Math.round(t.cantidad).toLocaleString('es-CO')} ${t.unidad}`, { tam: 12, color: C.texto2, base: 'middle' });
  }).join('');
  return lienzo('Lo que más falta', 'Los 10 productos con más faltante, valorado al costo', cuerpo, pieCuadre(r));
}

const DIBUJOS_CUADRE = { meses: svgCuadreMeses, tipos: svgCuadreTipos, top: svgCuadreTop };
async function dibujarCuadre(tipo, resumen) {
  const fn = DIBUJOS_CUADRE[tipo];
  if (!fn) throw new Error(`Gráfica de cuadre desconocida: ${tipo}`);
  return aPng(fn(resumen));
}

async function dibujarResultado(cuentas) { return aPng(svgResultadoMeses(cuentas)); }

// ── Plata total (plata-total.js): lo que hay hoy y cómo se movió la plata ──
function svgPlata(p) {
  const tiles = tarjeta(40, 128, 300, 108, 'Hoy hay en la perfumería', pesos(p.total), 'mercancía + plata guardada', { destacada: true }) +
    tarjeta(355, 128, 295, 108, 'En mercancía (al costo)', pesos(p.mercancia), `${p.productosConValor} productos`) +
    tarjeta(665, 128, 295, 108, 'Plata guardada', pesos(p.plata), p.falto ? `faltaron ${pesosCorto(p.falto)}` : 'ventas − compras − gastos');
  // Cascada: ventas entra, compras y gastos salen, queda / falta
  const area = { x: 100, y: 300, w: 860, h: 220 };
  const pasos = [
    { t: 'Entró por ventas', v: p.ventas, desde: 0, color: C.sobra },
    { t: 'Compras de mercancía', v: -p.compras, desde: p.ventas, color: C.falta },
    { t: 'Gastos', v: -p.gastos, desde: p.ventas - p.compras, color: C.falta },
    { t: p.flujo >= 0 ? 'Quedó' : 'Faltó', v: p.flujo, desde: 0, color: p.flujo >= 0 ? C.serie1 : C.falta, total: true },
  ];
  const tops = pasos.map(s => Math.max(s.desde, s.desde + s.v, 0));
  const bajos = pasos.map(s => Math.min(s.desde, s.desde + s.v, 0));
  const maxV = Math.max(1, ...tops), minV = Math.min(0, ...bajos);
  const rango = (maxV - minV) * 1.12;
  const yDe = v => area.y + ((maxV * 1.06 - v) / rango) * area.h;
  const paso = area.w / pasos.length, ancho = paso * 0.5;
  let cuerpo = `<line x1="${area.x}" x2="${area.x + area.w}" y1="${yDe(0)}" y2="${yDe(0)}" stroke="${C.eje}"/>`;
  pasos.forEach((s, i) => {
    const x = area.x + i * paso + (paso - ancho) / 2;
    const ya = yDe(s.desde), yb = yDe(s.desde + s.v), y = Math.min(ya, yb), h = Math.max(2, Math.abs(yb - ya));
    cuerpo += `<rect x="${x}" y="${y}" width="${ancho}" height="${h}" rx="5" fill="${s.color}"/>`;
    if (i < pasos.length - 1) cuerpo += `<line x1="${x + ancho}" x2="${x + paso}" y1="${yb}" y2="${yb}" stroke="${C.texto2}" stroke-dasharray="3 4"/>`;
    const val = (s.v < 0 ? '−' : s.total ? '' : '+') + pesosCorto(Math.abs(s.v));
    cuerpo += texto(x + ancho / 2, y - 10, val, { tam: 16, peso: 700, ancla: 'middle', color: s.total ? s.color : C.texto });
    cuerpo += texto(x + ancho / 2, area.y + area.h + 24, s.t, { tam: 14, color: C.texto2, ancla: 'middle' });
  });
  const sub = `Desde ${p.desde ? MESES[+p.desde.slice(5, 7) - 1] + ' ' + p.desde.slice(0, 4) : 'que abriste'} hasta hoy · con lo anotado en VectorPOS`;
  return lienzo('Toda la plata de la perfumería', sub, tiles + texto(40, 280, 'Cómo se movió la plata', { tam: 17, peso: 700 }) + cuerpo,
    'Fuente: VectorPOS · no incluye bancos ni retiros que no estén anotados');
}

// ── Valor real del inventario (inventario-valor.js) ──
function svgInventario(v) {
  const tiles = tarjeta(40, 128, 300, 108, 'Vale hoy tu inventario', pesos(v.total), `${v.conSaldo} productos con saldo`, { destacada: true }) +
    v.porTipo.slice(0, 5).map((t, i, l) => {
      const ancho = (605 - 10 * (l.length - 1)) / l.length, x = 355 + i * (ancho + 10);
      return `<rect x="${x}" y="128" width="${ancho}" height="108" rx="14" fill="${C.panel}" stroke="${C.borde}"/>` +
        texto(x + 14, 156, t.tipo, { tam: 13, color: C.texto2 }) +
        texto(x + 14, 190, pesosCorto(t.valor), { tam: 22, peso: 700 }) +
        texto(x + 14, 218, `${Math.round(t.valor / Math.max(1, v.total) * 100)}% · ${t.productos}`, { tam: 12, color: C.texto2 });
    }).join('');
  const top = v.masValiosos.slice(0, 8);
  const area = { x: 330, y: 300, w: 420 };
  const tope = Math.max(1, ...top.map(p => p.valor));
  const fila = 31, alto = 20;
  const barras = top.map((p, i) => {
    const y = area.y + i * fila, l = (p.valor / tope) * area.w;
    return texto(area.x - 12, y + alto / 2, recortar(p.nombre, 30), { tam: 14, ancla: 'end', base: 'middle', peso: i === 0 ? 700 : 400 }) +
      `<rect x="${area.x}" y="${y}" width="${area.w}" height="${alto}" rx="4" fill="${C.pista}"/>` +
      barraH(area.x, y, l, alto, i === 0 ? C.serie1 : C.serie1Suave) +
      texto(area.x + area.w + 12, y + alto / 2, `${pesos(p.valor)}`, { tam: 14, peso: 700, base: 'middle' }) +
      texto(area.x + area.w + 110, y + alto / 2, `${Math.round(p.saldo).toLocaleString('es-CO')} ${p.unidad}`, { tam: 12, color: C.texto2, base: 'middle' });
  }).join('');
  return lienzo('Valor real del inventario', 'Lo que hay hoy en el local × lo que pagaste la última vez que lo compraste',
    tiles + texto(40, 280, 'Lo que más vale', { tam: 17, peso: 700 }) + barras,
    `Fuente: VectorPOS · con los costos del catálogo serían ${pesos(v.totalCatalogo)}`);
}

async function dibujarPlata(p) { return aPng(svgPlata(p)); }
async function dibujarInventario(v) { return aPng(svgInventario(v)); }

module.exports = {
  dibujarResultado, dibujar, TIPOS: Object.keys(DIBUJOS), pesos, pesosCorto, compacto, _svg: DIBUJOS,
  dibujarCuadre, TIPOS_CUADRE: Object.keys(DIBUJOS_CUADRE), _svgCuadre: DIBUJOS_CUADRE,
  dibujarPlata, dibujarInventario, _svgPlata: svgPlata, _svgInventario: svgInventario, usarTema,
};
