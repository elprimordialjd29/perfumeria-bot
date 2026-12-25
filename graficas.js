// Gráficas del negocio como imágenes PNG (SVG dibujado a mano → PNG con sharp).
// Solo dibuja: recibe métricas ya calculadas (ver estadisticas.js).
const sharp = require('sharp');

const W = 1000;
const H = 620;
const FUENTE = "'Liberation Sans', 'DejaVu Sans', Arial, sans-serif";
const C = {
  fondo: '#ffffff',
  texto: '#191919',
  texto2: '#666666',
  grilla: '#e8e8e8',
  eje: '#bdbdbd',
  serie1: '#257de0',
  serie1Suave: '#9dc8f7',
  serie2: '#f47230',
  serie3: '#00b894',
  serie4: '#f2a600',
  marca: '#7a2e8e',
};
const CATEGORICOS = [C.serie1, C.serie2, C.serie3, C.serie4];
const DIAS_CORTOS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function pesos(n) {
  return '$' + Math.round(n || 0).toLocaleString('es-CO');
}

function pesosCorto(n) {
  const v = Math.round(n || 0);
  if (Math.abs(v) >= 1e6) return '$' + (v / 1e6).toLocaleString('es-CO', { maximumFractionDigits: 1 }) + ' M';
  if (Math.abs(v) >= 1e3) return '$' + Math.round(v / 1e3).toLocaleString('es-CO') + ' mil';
  return '$' + v;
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

function texto(x, y, contenido, { tam = 16, color = C.texto, peso = 400, ancla = 'start', base = 'auto' } = {}) {
  return `<text x="${x}" y="${y}" font-size="${tam}" fill="${color}" font-weight="${peso}" text-anchor="${ancla}" dominant-baseline="${base}">${esc(contenido)}</text>`;
}

function lienzo(titulo, subtitulo, cuerpo, pie) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FUENTE}">
  <rect width="${W}" height="${H}" fill="${C.fondo}"/>
  ${texto(40, 44, 'SALMA PERFUM', { tam: 14, color: C.marca, peso: 700 })}
  ${texto(40, 80, titulo, { tam: 28, peso: 700 })}
  ${subtitulo ? texto(40, 110, subtitulo, { tam: 17, color: C.texto2 }) : ''}
  ${cuerpo}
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
      ? `<line x1="${cx}" x2="${cx + 22}" y1="${y}" y2="${y}" stroke="${it.color}" stroke-width="3" ${it.discontinua ? 'stroke-dasharray="6 5"' : ''}/>`
      : `<rect x="${cx}" y="${y - 7}" width="14" height="14" rx="3" fill="${it.color}"/>`;
    const ancho = (it.linea ? 30 : 22) + it.etiqueta.length * 8.2 + 26;
    const out = marca + texto(cx + (it.linea ? 30 : 22), y, it.etiqueta, { tam: 14, color: C.texto, base: 'middle' });
    cx += ancho;
    return out;
  }).join('');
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
  const area = { x: 110, y: 160, w: 850, h: 370 };
  const e = escala(Math.max(m.metaDiaria * 1.1, ...dias.map(d => d.total)));
  const paso = area.w / dias.length;
  const ancho = Math.max(4, paso - 2); // 2px de separación entre barras
  const yDe = v => area.y + area.h - (v / e.max) * area.h;

  let barras = '';
  let etiquetas = '';
  dias.forEach((d, i) => {
    const x = area.x + i * paso + (paso - ancho) / 2;
    const alto = (d.total / e.max) * area.h;
    barras += barraV(x, area.y + area.h, ancho, alto, d.total >= m.metaDiaria ? C.serie1 : C.serie1Suave);
    const dia = Number(d.fecha.slice(8));
    if (i % 3 === 0 || i === dias.length - 1) {
      etiquetas += texto(x + ancho / 2, area.y + area.h + 22, d.fecha === m.hoy ? 'hoy' : String(dia), { tam: 13, color: C.texto2, ancla: 'middle' });
    }
  });

  const yMeta = yDe(m.metaDiaria);
  const lineaMeta = `<line x1="${area.x}" x2="${area.x + area.w}" y1="${yMeta}" y2="${yMeta}" stroke="${C.texto}" stroke-width="2" stroke-dasharray="7 6"/>`;

  const cuerpo = ejeY(area, e) + barras + lineaMeta + etiquetas +
    leyenda(area.x, 140, [
      { color: C.serie1, etiqueta: 'Llegó a la meta' },
      { color: C.serie1Suave, etiqueta: 'Debajo de la meta' },
      { color: C.texto, etiqueta: `Meta diaria ${pesosCorto(m.metaDiaria)}`, linea: true, discontinua: true },
    ]);
  const sub = `Últimos 30 días · ${m.diasSobreMeta30} de 30 días llegaron a la meta · promedio ${pesosCorto(m.promedio30)} por día`;
  return lienzo('Ventas por día vs meta', sub, cuerpo, pieFuente(m));
}

// ── 2. Este mes vs mes anterior (acumulado) ──────────────────────
function svgComparativo(m) {
  const area = { x: 110, y: 170, w: 700, h: 360 };
  const n = m.diasMes;
  const maxV = Math.max(m.metaMensual, m.proyeccion, ...m.acumAnt, ...m.acumActual);
  const e = escala(maxV);
  const xDe = dia => area.x + ((dia - 1) / (n - 1)) * area.w;
  const yDe = v => area.y + area.h - (v / e.max) * area.h;
  const ruta = arr => arr.map((v, i) => `${i ? 'L' : 'M'}${xDe(i + 1).toFixed(1)},${yDe(v).toFixed(1)}`).join(' ');

  const antRecortado = m.acumAnt.slice(0, n);
  const actual = m.acumActual.slice(0, m.diaActual);
  const ultimo = actual[actual.length - 1] || 0;

  let marcasX = '';
  for (let d = 1; d <= n; d += 5) marcasX += texto(xDe(d), area.y + area.h + 22, String(d), { tam: 13, color: C.texto2, ancla: 'middle' });

  const yMeta = yDe(m.metaMensual);
  const meta = `<line x1="${area.x}" x2="${area.x + area.w}" y1="${yMeta}" y2="${yMeta}" stroke="${C.texto}" stroke-width="2" stroke-dasharray="7 6"/>` +
    texto(area.x + area.w + 10, yMeta, `Meta ${pesosCorto(m.metaMensual)}`, { tam: 14, peso: 700, base: 'middle' });

  const proy = m.diaActual < n
    ? `<line x1="${xDe(m.diaActual)}" y1="${yDe(ultimo)}" x2="${xDe(n)}" y2="${yDe(m.proyeccion)}" stroke="${C.serie1}" stroke-width="2" stroke-dasharray="3 6" stroke-linecap="round"/>` +
      texto(area.x + area.w + 10, yDe(m.proyeccion) + (Math.abs(yDe(m.proyeccion) - yMeta) < 22 ? 22 : 0), `Proyección ${pesosCorto(m.proyeccion)}`, { tam: 14, color: C.serie1, base: 'middle' })
    : '';

  const yAntFin = yDe(antRecortado[antRecortado.length - 1] || 0);
  const lineas =
    `<path d="${ruta(antRecortado)}" fill="none" stroke="${C.serie2}" stroke-width="3" stroke-linejoin="round"/>` +
    `<path d="${ruta(actual)}" fill="none" stroke="${C.serie1}" stroke-width="3" stroke-linejoin="round"/>` +
    `<circle cx="${xDe(m.diaActual)}" cy="${yDe(ultimo)}" r="6" fill="${C.serie1}" stroke="${C.fondo}" stroke-width="2"/>` +
    texto(xDe(m.diaActual) - 10, yDe(ultimo) - 14, `${pesosCorto(ultimo)} hoy`, { tam: 14, peso: 700, ancla: 'end' }) +
    texto(area.x + area.w + 10, yAntFin + (Math.abs(yAntFin - yMeta) < 22 ? 22 : 0), cap(m.nombreMesAnt), { tam: 14, color: C.serie2, base: 'middle' });

  const cuerpo = ejeY(area, e) + meta + lineas + proy + marcasX +
    leyenda(area.x, 145, [
      { color: C.serie1, etiqueta: cap(m.nombreMesActual), linea: true },
      { color: C.serie2, etiqueta: cap(m.nombreMesAnt), linea: true },
      { color: C.serie1, etiqueta: 'Proyección', linea: true, discontinua: true },
    ]);
  const signo = m.variacionMismaFecha >= 0 ? '+' : '';
  const sub = `Acumulado al día ${m.diaActual}: ${pesosCorto(ultimo)} · ${signo}${m.variacionMismaFecha}% vs ${m.nombreMesAnt} a la misma fecha`;
  return lienzo(`${cap(m.nombreMesActual)} vs ${m.nombreMesAnt}`, sub, cuerpo, pieFuente(m));
}

const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

// ── 3. Ranking de cajeros del mes ────────────────────────────────
function svgCajeros(m) {
  const lista = m.cajeros.slice(0, 8);
  const area = { x: 230, y: 150, w: 560, h: 400 };
  const max = Math.max(...lista.map(c => c.total), 1);
  const fila = Math.min(60, area.h / Math.max(lista.length, 1));
  const alto = Math.max(14, Math.min(30, fila - 24));
  const total = m.cajeros.reduce((s, c) => s + c.total, 0) || 1;

  const cuerpo = lista.map((c, i) => {
    const y = area.y + i * fila;
    const largo = (c.total / max) * area.w;
    const pct = Math.round((c.total / total) * 100);
    return texto(area.x - 14, y + alto / 2, recortar(c.cajero, 22), { tam: 16, peso: i === 0 ? 700 : 400, ancla: 'end', base: 'middle' }) +
      barraH(area.x, y, largo, alto, C.serie1) +
      texto(area.x + largo + 10, y + alto / 2 - 8, pesos(c.total), { tam: 15, peso: 700, base: 'middle' }) +
      texto(area.x + largo + 10, y + alto / 2 + 11, `${pct}% · ${c.tickets} tickets`, { tam: 13, color: C.texto2, base: 'middle' });
  }).join('');
  const lider = lista[0];
  const sub = lider ? `${cap(m.nombreMesActual)} · ${lider.cajero} lidera con ${Math.round(lider.total / total * 100)}% de las ventas` : 'Sin ventas registradas';
  return lienzo('Ranking de cajeros del mes', sub, cuerpo, pieFuente(m));
}

const recortar = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

// ── 4. Medios de pago del mes (dona) ─────────────────────────────
function svgMediosPago(m) {
  const partes = m.pagos.filter(p => p.valor > 0);
  const total = partes.reduce((s, p) => s + p.valor, 0) || 1;
  const cx = 300, cy = 360, rExt = 175, rInt = 110;
  let ang = -Math.PI / 2;
  const sectores = partes.map((p, i) => {
    const a = (p.valor / total) * Math.PI * 2;
    const a1 = ang, a2 = ang + a;
    ang = a2;
    const larga = a > Math.PI ? 1 : 0;
    const pt = (r, t) => `${(cx + r * Math.cos(t)).toFixed(2)},${(cy + r * Math.sin(t)).toFixed(2)}`;
    if (partes.length === 1) {
      return `<circle cx="${cx}" cy="${cy}" r="${(rExt + rInt) / 2}" fill="none" stroke="${CATEGORICOS[i]}" stroke-width="${rExt - rInt}"/>`;
    }
    return `<path d="M${pt(rExt, a1)} A${rExt},${rExt} 0 ${larga} 1 ${pt(rExt, a2)} L${pt(rInt, a2)} A${rInt},${rInt} 0 ${larga} 0 ${pt(rInt, a1)} Z" fill="${p.color || CATEGORICOS[i]}" stroke="${C.fondo}" stroke-width="2"/>`;
  }).join('');
  const centro = texto(cx, cy - 12, 'Total del mes', { tam: 15, color: C.texto2, ancla: 'middle' }) +
    texto(cx, cy + 18, pesosCorto(total), { tam: 30, peso: 700, ancla: 'middle' });
  const filas = partes.map((p, i) => {
    const y = 230 + i * 72;
    return `<rect x="560" y="${y - 9}" width="18" height="18" rx="4" fill="${CATEGORICOS[i]}"/>` +
      texto(590, y, p.nombre, { tam: 18, peso: 700, base: 'middle' }) +
      texto(590, y + 26, `${pesos(p.valor)} · ${Math.round(p.valor / total * 100)}%`, { tam: 16, color: C.texto2, base: 'middle' });
  }).join('');
  const mayor = [...partes].sort((a, b) => b.valor - a.valor)[0];
  const sub = mayor ? `${cap(m.nombreMesActual)} · ${mayor.nombre} es el ${Math.round(mayor.valor / total * 100)}% de lo cobrado` : '';
  return lienzo('Medios de pago', sub, sectores + centro + filas, pieFuente(m));
}

// ── 5. Ventas por hora (promedio diario, últimos 30 días) ────────
function svgHoras(m) {
  const horas = m.horas;
  const area = { x: 110, y: 160, w: 850, h: 370 };
  const pico = horas.reduce((a, b) => (b.promedio > a.promedio ? b : a), horas[0] || { promedio: 0 });
  const e = escala(Math.max(...horas.map(h => h.promedio), 1));
  const paso = area.w / Math.max(horas.length, 1);
  const ancho = Math.max(6, paso - 2);
  const cuerpo = ejeY(area, e) + horas.map((h, i) => {
    const x = area.x + i * paso + (paso - ancho) / 2;
    const alto = (h.promedio / e.max) * area.h;
    const esPico = h.hora === pico.hora;
    return barraV(x, area.y + area.h, ancho, alto, esPico ? C.serie1 : C.serie1Suave) +
      texto(x + ancho / 2, area.y + area.h + 22, horaTexto(h.hora), { tam: 13, color: C.texto2, ancla: 'middle' }) +
      (esPico ? texto(x + ancho / 2, area.y + area.h - alto - 10, pesosCorto(h.promedio), { tam: 14, peso: 700, ancla: 'middle' }) : '');
  }).join('') + leyenda(area.x, 140, [{ color: C.serie1, etiqueta: 'Hora pico' }, { color: C.serie1Suave, etiqueta: 'Otras horas' }]);
  const sub = pico.promedio ? `Promedio por día, últimos 30 días · la hora pico es ${horaTexto(pico.hora)} (${pesosCorto(pico.promedio)})` : 'Sin datos por hora';
  return lienzo('Ventas por hora del día', sub, cuerpo, pieFuente(m));
}

const horaTexto = h => (h === 0 ? '12am' : h < 12 ? `${h}am` : h === 12 ? '12pm' : `${h - 12}pm`);

// ── 6. Ventas por día de la semana (promedio, 12 semanas) ────────
function svgDiasSemana(m) {
  const orden = [1, 2, 3, 4, 5, 6, 0];
  const datos = orden.map(d => m.porDiaSemana.find(x => x.dia === d) || { dia: d, promedio: 0, dias: 0 });
  const area = { x: 110, y: 160, w: 850, h: 370 };
  const mejor = datos.reduce((a, b) => (b.promedio > a.promedio ? b : a));
  const e = escala(Math.max(...datos.map(d => d.promedio), 1));
  const paso = area.w / 7;
  const ancho = paso * 0.62;
  const cuerpo = ejeY(area, e) + datos.map((d, i) => {
    const x = area.x + i * paso + (paso - ancho) / 2;
    const alto = (d.promedio / e.max) * area.h;
    const esMejor = d.dia === mejor.dia;
    return barraV(x, area.y + area.h, ancho, alto, esMejor ? C.serie1 : C.serie1Suave) +
      texto(x + ancho / 2, area.y + area.h + 24, DIAS_CORTOS[d.dia], { tam: 15, color: C.texto, ancla: 'middle' }) +
      texto(x + ancho / 2, area.y + area.h - alto - 10, pesosCorto(d.promedio), { tam: 14, peso: esMejor ? 700 : 400, color: esMejor ? C.texto : C.texto2, ancla: 'middle' });
  }).join('');
  const sub = `Promedio de los días con ventas, últimas 12 semanas · el mejor día es ${DIAS_LARGOS[mejor.dia]}`;
  return lienzo('Ventas por día de la semana', sub, cuerpo, pieFuente(m));
}

const DIAS_LARGOS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

// ── 7. Tablero: indicadores + barras del mes ─────────────────────
function svgTablero(m) {
  const tarjetas = [
    { t: 'Hoy', v: pesosCorto(m.totalHoy), d: `${m.ticketsHoy} tickets` },
    { t: `Mes (${m.diaActual}/${m.diasMes} días)`, v: pesosCorto(m.totalMes), d: `${m.pctMeta}% de la meta` },
    { t: 'Proyección cierre', v: pesosCorto(m.proyeccion), d: m.proyeccion >= m.metaMensual ? 'Alcanza la meta' : `Faltarían ${pesosCorto(m.metaMensual - m.proyeccion)}` },
    { t: `vs ${m.nombreMesAnt}`, v: `${m.variacionMismaFecha >= 0 ? '+' : ''}${m.variacionMismaFecha}%`, d: 'a la misma fecha' },
    { t: 'Ticket promedio', v: pesosCorto(m.ticketPromedio), d: `${m.ticketsMes} tickets en el mes` },
  ];
  const ancho = 172, sep = 12, x0 = 40, y0 = 135;
  const tiles = tarjetas.map((k, i) => {
    const x = x0 + i * (ancho + sep);
    return `<rect x="${x}" y="${y0}" width="${ancho}" height="112" rx="10" fill="#f5f6f8"/>` +
      texto(x + 14, y0 + 28, k.t, { tam: 14, color: C.texto2 }) +
      texto(x + 14, y0 + 66, k.v, { tam: 27, peso: 700 }) +
      texto(x + 14, y0 + 94, k.d, { tam: 13, color: C.texto2 });
  }).join('');

  const pct = Math.min(100, m.pctMeta);
  const barraMeta = `<rect x="40" y="272" width="920" height="14" rx="7" fill="#e8eef7"/>` +
    `<rect x="40" y="272" width="${(920 * pct) / 100}" height="14" rx="7" fill="${C.serie1}"/>` +
    `<line x1="${40 + 920 * Math.min(1, m.diaActual / m.diasMes)}" x2="${40 + 920 * Math.min(1, m.diaActual / m.diasMes)}" y1="266" y2="292" stroke="${C.texto}" stroke-width="2"/>` +
    texto(40, 312, `Meta del mes ${pesos(m.metaMensual)} · la raya marca dónde deberías ir hoy (${Math.round(m.diaActual / m.diasMes * 100)}%)`, { tam: 13, color: C.texto2 });

  const dias = m.diasDelMes;
  const area = { x: 100, y: 345, w: 860, h: 190 };
  const e = escala(Math.max(m.metaDiaria * 1.1, ...dias.map(d => d.total)), 3);
  const paso = area.w / m.diasMes;
  const anchoB = Math.max(4, paso - 2);
  const yMeta = area.y + area.h - (m.metaDiaria / e.max) * area.h;
  const barras = dias.map((d, i) => {
    const x = area.x + i * paso + (paso - anchoB) / 2;
    return barraV(x, area.y + area.h, anchoB, (d.total / e.max) * area.h, d.total >= m.metaDiaria ? C.serie1 : C.serie1Suave) +
      ((i + 1) % 5 === 0 || i === 0 ? texto(x + anchoB / 2, area.y + area.h + 20, String(i + 1), { tam: 12, color: C.texto2, ancla: 'middle' }) : '');
  }).join('') +
    `<line x1="${area.x}" x2="${area.x + area.w}" y1="${yMeta}" y2="${yMeta}" stroke="${C.texto}" stroke-width="1.5" stroke-dasharray="6 5"/>` +
    (() => {
      const etiqueta = `Meta diaria ${pesosCorto(m.metaDiaria)}`;
      const fin = area.x + area.w - etiqueta.length * 7.6 - 8;
      return `<line x1="${fin - 24}" x2="${fin}" y1="${area.y - 14}" y2="${area.y - 14}" stroke="${C.texto}" stroke-width="2" stroke-dasharray="6 5"/>` +
        texto(area.x + area.w, area.y - 14, etiqueta, { tam: 13, peso: 700, ancla: 'end', base: 'middle' });
    })();

  const sub = `${cap(m.nombreMesActual)} · ${fechaLarga(m.hoy)}`;
  return lienzo('Tablero del negocio', sub, tiles + barraMeta + ejeY(area, e) + barras, pieFuente(m));
}

async function aPng(svg) {
  return sharp(Buffer.from(svg), { density: 115 }).png({ compressionLevel: 9 }).toBuffer();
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
const FALTA = '#ec4647', SOBRA = '#257de0';
const pieCuadre = r => `Fuente: VectorPOS · ${r.periodo} · valores al costo`;

/** Barras por mes hacia arriba (azul) o hacia abajo (rojo), con eje con signo. */
function svgDivergente({ titulo, subtitulo, items, arriba, abajo, pie }) {
  const area = { x: 110, y: 170, w: 850, h: 360 };
  const vals = items.map(m => m.v);
  const tope = Math.max(1, ...vals.map(Math.abs));
  const e = escala(tope, 3);
  const cero = area.y + area.h / 2;
  const alto = v => (Math.abs(v) / e.max) * (area.h / 2);
  const paso = area.w / Math.max(1, items.length);
  const ancho = Math.min(46, paso - 6);
  let grilla = '';
  for (const v of e.pasos) for (const sgn of v === 0 ? [1] : [1, -1]) {
    const y = cero - sgn * alto(v);
    grilla += `<line x1="${area.x}" x2="${area.x + area.w}" y1="${y}" y2="${y}" stroke="${v === 0 ? C.eje : C.grilla}" stroke-width="1"/>` +
      texto(area.x - 10, y, (sgn < 0 && v ? '−' : v ? '+' : '') + pesosCorto(v), { tam: 13, color: C.texto2, ancla: 'end', base: 'middle' });
  }
  const iPeor = vals.indexOf(Math.min(...vals));
  const barras = items.map((m, i) => {
    const v = vals[i], x = area.x + i * paso + (paso - ancho) / 2, a = alto(v);
    const barra = v >= 0 ? barraV(x, cero, ancho, a, SOBRA)
      : `<g transform="translate(0 ${2 * cero}) scale(1 -1)">${barraV(x, cero, ancho, a, FALTA)}</g>`;
    const etiqueta = (i === iPeor || i === items.length - 1) && v
      ? texto(x + ancho / 2, v >= 0 ? cero - a - 8 : cero + a + 18, (v < 0 ? '−' : '+') + pesosCorto(Math.abs(v)), { tam: 13, peso: 700, ancla: 'middle' }) : '';
    return barra + etiqueta + texto(x + ancho / 2, area.y + area.h + 22, m.etiqueta, { tam: 12, color: C.texto2, ancla: 'middle' });
  }).join('');
  const cuerpo = leyenda(40, 140, [{ color: abajo.color, etiqueta: abajo.etiqueta }, { color: arriba.color, etiqueta: arriba.etiqueta }]) + grilla + barras;
  return lienzo(titulo, subtitulo, cuerpo, pie);
}

function svgCuadreMeses(r) {
  return svgDivergente({
    titulo: 'Conteos mes por mes', subtitulo: 'Faltantes menos sobrantes anotados en cada conteo',
    items: r.meses.map(m => ({ etiqueta: m.etiqueta, v: -m.neto })), // + sobró, − faltó
    abajo: { color: FALTA, etiqueta: 'Faltó (neto del mes)' }, arriba: { color: SOBRA, etiqueta: 'Sobró (neto del mes)' }, pie: pieCuadre(r),
  });
}

/** Resultado real de cada mes: ventas − costo − gastos − faltantes − pagos sin anotar. */
function svgResultadoMeses(cuentas) {
  const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const ult = cuentas[cuentas.length - 1];
  return svgDivergente({
    titulo: 'Lo que quedó cada mes', subtitulo: 'Ventas − costo − gastos − faltantes − pagos fijos sin anotar',
    items: cuentas.map(c => ({ etiqueta: `${MES[+c.mes.slice(5, 7) - 1]} ${c.mes.slice(2, 4)}`, v: c.resultadoReal })),
    abajo: { color: FALTA, etiqueta: 'Se perdió' }, arriba: { color: SOBRA, etiqueta: 'Quedó' },
    pie: `Fuente: VectorPOS · ${cuentas[0]?.mes || ''} → ${ult ? ult.mes : ''}${ult && !ult.cerrado ? ` (al día ${ult.dias})` : ''}`,
  });
}

function svgCuadreTipos(r) {
  const area = { x: 190, y: 175, w: 640 };
  const tope = Math.max(1, ...r.tipos.flatMap(t => [t.falta, t.sobra]));
  const fila = 110, alto = 30;
  const cuerpo = leyenda(40, 140, [{ color: FALTA, etiqueta: 'Falta' }, { color: SOBRA, etiqueta: 'Sobra' }]) + r.tipos.map((t, i) => {
    const y = area.y + i * fila;
    const lf = (t.falta / tope) * area.w, ls = (t.sobra / tope) * area.w;
    return texto(40, y + alto + 2, t.tipo, { tam: 18, peso: 700, base: 'middle' }) +
      barraH(area.x, y, lf, alto, FALTA) + texto(area.x + lf + 10, y + alto / 2, pesos(t.falta), { tam: 14, base: 'middle' }) +
      barraH(area.x, y + alto + 4, ls, alto, SOBRA) + texto(area.x + ls + 10, y + alto + 4 + alto / 2, pesos(t.sobra), { tam: 14, base: 'middle' });
  }).join('') +
    texto(40, 520, `Neto: ${pesos(r.cifras.neto)} faltan · ${String(r.cifras.pctNeto).replace('.', ',')}% del costo de lo vendido`, { tam: 18, peso: 700 }) +
    texto(40, 548, `Merma de esencias: ${String(r.cifras.mermaEsencias).replace('.', ',')}% de los gramos vendidos`, { tam: 15, color: C.texto2 });
  return lienzo('Qué falta y qué sobra por tipo', 'Hoy contra stock anterior + compras − ventas − defectuosos', cuerpo, pieCuadre(r));
}

function svgCuadreTop(r) {
  const area = { x: 330, y: 150, w: 470 };
  const top = r.top.slice(0, 10);
  const tope = Math.max(1, ...top.map(t => t.valor));
  const fila = 40, alto = 24;
  const cuerpo = top.map((t, i) => {
    const y = area.y + i * fila, l = (t.valor / tope) * area.w;
    const nombre = t.nombre.length > 30 ? t.nombre.slice(0, 29) + '…' : t.nombre;
    return texto(area.x - 12, y + alto / 2, nombre, { tam: 14, ancla: 'end', base: 'middle' }) +
      barraH(area.x, y, l, alto, FALTA) +
      texto(area.x + l + 10, y + alto / 2, `${pesos(t.valor)} · ${Math.round(t.cantidad).toLocaleString('es-CO')} ${t.unidad}`, { tam: 13, color: C.texto2, base: 'middle' });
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

module.exports = { dibujarResultado, dibujar, TIPOS: Object.keys(DIBUJOS), pesos, pesosCorto, _svg: DIBUJOS, dibujarCuadre, TIPOS_CUADRE: Object.keys(DIBUJOS_CUADRE), _svgCuadre: DIBUJOS_CUADRE };
