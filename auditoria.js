// Auditor de Chu: revisa VectorPOS buscando lo que no cuadra y dice cómo arreglarlo.
// Reglas puras (sin navegador). Los umbrales salen de los datos reales de la tienda:
// en un año el descuento más grande de un día fue $55.000 y la anulación más grande $23.100.
const GRAVEDAD = { alta: 0, media: 1, baja: 2 };
const ICONO = { alta: '🔴', media: '🟠', baja: '🟡' };
const pesos = n => (n < 0 ? '−$' : '$') + Math.abs(Math.round(n || 0)).toLocaleString('es-CO');
const num = s => { const x = String(s ?? '').replace(/[^0-9,.-]/g, ''); return x ? Number(x.replace(/\./g, '').replace(',', '.')) || 0 : 0; };
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const fechaCorta = f => { const [a, m, d] = f.split('-'); return `${+d}/${+m}/${a}`; };
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const nombreMes = m => `${MESES[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;

/** Informe «Ventas general» por día: total, descuentos, tickets y cada medio de pago. */
function filasVentasDia(filas) {
  let cab = null;
  const out = [];
  for (const f of filas) {
    if (/^d[ií]a$/i.test(f[0] || '')) { cab = f; continue; }
    if (!cab || !/^\d{4}-\d{2}-\d{2}$/.test(f[0] || '')) continue;
    const i = re => cab.findIndex(c => re.test(c));
    const desde = i(/ticket promedio/i) + 1;
    const pagos = {};
    if (desde > 0) cab.slice(desde).forEach((n, k) => { pagos[n] = num(f[desde + k]); });
    out.push({ fecha: f[0], total: num(f[i(/total ventas/i)]), descuentos: num(f[i(/descuento/i)]), tickets: num(f[i(/^tickets$/i)]), pagos });
  }
  return out;
}

const hallazgo = (clave, gravedad, titulo, detalle, solucion, valor = 0) => ({ clave, gravedad, titulo, detalle, solucion, valor });
const mediana = l => { const a = [...l].sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : 0; };

/**
 * Revisa todo y devuelve los hallazgos, de lo más grave a lo menos.
 * ventasDias: filasVentasDia · cierres: Set de fechas con cierre · gastos: filasGastos ·
 * anulaciones: parsearAnulaciones · extras: { cortesias: [{fecha, detalle, valor}], reversiones: [...] } ·
 * inventario: [{ nombre, saldo, medida, costoUnidad }]
 */
function auditar({ hoy, ventasDias = [], cierres = new Set(), gastos = [], anulaciones = [], extras = {}, inventario = [] }) {
  const h = [];
  // 1. Ventas contra medios de pago, descuentos y cierres de caja
  for (const d of ventasDias) {
    const suma = Object.values(d.pagos).reduce((t, v) => t + v, 0);
    if (Math.abs(suma - d.total) > 1000) h.push(hallazgo(`cruce|${d.fecha}`, 'alta', `Las ventas del ${fechaCorta(d.fecha)} no cruzan con los pagos`,
      `Ventas ${pesos(d.total)} y medios de pago ${pesos(suma)}: diferencia de ${pesos(suma - d.total)}.`,
      `Abre en VectorPOS Ventas › Cierre diario del ${fechaCorta(d.fecha)} y busca la factura con el pago mal puesto; corrígela en Caja › Histórico.`, Math.abs(suma - d.total)));
    const ninguno = Object.entries(d.pagos).find(([n]) => /ninguno/i.test(n));
    if (ninguno && ninguno[1] > 0) h.push(hallazgo(`ninguno|${d.fecha}`, 'alta', `Venta sin medio de pago el ${fechaCorta(d.fecha)}`,
      `${pesos(ninguno[1])} quedaron cobrados como «NINGUNO»: no se sabe si entró en efectivo o por transferencia.`,
      'Mira Ventas › Facturas por medio pago de ese día, pregunta a quien vendió cómo pagó el cliente y corrige el medio de pago.', ninguno[1]));
    if (d.descuentos >= 50000 || (d.descuentos >= 15000 && d.total > 0 && d.descuentos / d.total >= 0.2)) h.push(hallazgo(`descuento|${d.fecha}`, 'media', `Descuento fuera de lo normal el ${fechaCorta(d.fecha)}`,
      `${pesos(d.descuentos)} en descuentos sobre ${pesos(d.total)} vendidos (${Math.round((d.descuentos / Math.max(1, d.total + d.descuentos)) * 100)}%). Lo normal es menos de $10.000 al día.`,
      `Revisa Correcciones › Descuentos del ${fechaCorta(d.fecha)}: quién lo dio y por qué. Si no lo autorizaste, habla con esa persona.`, d.descuentos));
    if (d.total > 0 && d.fecha < hoy && !cierres.has(d.fecha)) h.push(hallazgo(`cierre|${d.fecha}`, 'media', `Día sin cierre de caja: ${fechaCorta(d.fecha)}`,
      `Se vendieron ${pesos(d.total)} y nadie cerró la caja ese día.`, 'Haz el cierre de ese turno en VectorPOS y cuenta la plata de la caja contra lo vendido.', d.total));
  }
  // 2. Gastos repetidos o sin proveedor
  const grupos = new Map();
  for (const g of gastos) { const k = `${g.fecha}|${g.valor}|${norm(g.concepto)}`; grupos.set(k, [...(grupos.get(k) || []), g]); }
  for (const [k, l] of grupos) if (l.length > 1) h.push(hallazgo(`gastodup|${k}`, 'alta', `Gasto anotado ${l.length} veces: ${l[0].concepto}`,
    `${l.length} gastos iguales de ${pesos(l[0].valor)} el ${fechaCorta(l[0].fecha)}${l[0].detalle ? ` (${l[0].detalle})` : ''}.`,
    `Si fue un solo pago, borra uno en VectorPOS › Compras › Gastos: hoy te sobran ${pesos(l[0].valor * (l.length - 1))} en gastos.`, l[0].valor * (l.length - 1)));
  for (const g of gastos) if (!String(g.proveedor || '').trim() && g.valor >= 100000) h.push(hallazgo(`gastosinprov|${g.fecha}|${g.valor}|${norm(g.concepto)}`, 'baja', `Gasto sin proveedor: ${g.concepto}`,
    `${pesos(g.valor)} el ${fechaCorta(g.fecha)} sin decir a quién se le pagó.`, 'Edita el gasto en VectorPOS y pon el proveedor, para saber a quién se le pagó.', g.valor));
  // 3. Anulaciones
  const claveA = a => `${a.fecha}|${a.hora}|${a.factura}|${a.producto}`;
  for (const a of anulaciones) {
    if (a.valor >= 50000) h.push(hallazgo(`anul|${claveA(a)}`, 'alta', `Anulación grande: ${pesos(a.valor)}`,
      `${a.tipo || 'Anulación'} de ${a.producto} (factura ${a.factura || '—'}) el ${fechaCorta(a.fecha)} por ${a.anulo}. Motivo: ${a.motivo || 'sin motivo'}.`,
      `Confirma con ${a.anulo} que esa venta de verdad no se hizo y que el producto volvió al estante.`, a.valor));
    if (a.anulo && !/admin/i.test(a.anulo)) h.push(hallazgo(`anulcaj|${claveA(a)}`, 'media', `${a.anulo} anuló una venta`,
      `${a.tipo || 'Anulación'} de ${a.producto} por ${pesos(a.valor)} el ${fechaCorta(a.fecha)} a las ${String(a.hora).slice(0, 5)} (factura ${a.factura || '—'}). Motivo: ${a.motivo || 'sin motivo'}.`,
      `Pregúntale a ${a.anulo} por esa factura. Lo más seguro: que solo el administrador pueda anular en VectorPOS.`, a.valor));
  }
  const porDia = new Map();
  for (const a of anulaciones) porDia.set(a.fecha, [...(porDia.get(a.fecha) || []), a]);
  for (const [f, l] of porDia) if (l.length >= 5) h.push(hallazgo(`anuldia|${f}`, 'media', `${l.length} anulaciones el ${fechaCorta(f)}`,
    `Se anularon ${pesos(l.reduce((t, a) => t + a.valor, 0))} en un solo día (lo normal son 1 o 2).`, 'Revisa Correcciones › Anulaciones de ese día: quién anuló, a qué hora y si el cliente se llevó algo.', l.reduce((t, a) => t + a.valor, 0)));
  const porMes = {};
  for (const a of anulaciones) { const m = a.fecha.slice(0, 7); porMes[m] = (porMes[m] || 0) + a.valor; }
  const meses = Object.keys(porMes).sort();
  meses.forEach((m, i) => {
    const antes = meses.slice(0, i).map(x => porMes[x]);
    if (antes.length >= 3 && porMes[m] >= 100000 && porMes[m] > 2 * mediana(antes)) h.push(hallazgo(`anulmes|${m}`, 'media', `Muchas anulaciones en ${nombreMes(m)}`,
      `${pesos(porMes[m])} anulados, más del doble de un mes normal (${pesos(mediana(antes))}).`, 'Mira quién anuló más ese mes y por qué. Si son errores al facturar, vale la pena repasar con el equipo cómo se cobra.', porMes[m]));
  });
  // 4. Cortesías y reversiones (regalos y devoluciones)
  const NOMBRE = { cortesias: ['Cortesía (regalo)', 'Confirma que tú autorizaste ese regalo; si no, pregunta a quien lo hizo.'], reversiones: ['Reversión de venta', 'Confirma que el cliente devolvió el producto y que la plata salió de la caja.'] };
  for (const [tipo, l] of Object.entries(extras)) for (const x of l || []) {
    const [titulo, solucion] = NOMBRE[tipo] || [tipo, 'Revísalo en VectorPOS.'];
    h.push(hallazgo(`${tipo}|${x.fecha}|${norm(x.detalle)}|${x.valor}`, 'media', `${titulo} el ${fechaCorta(x.fecha.slice(0, 10))}`, `${x.detalle}${x.valor ? ` · ${pesos(x.valor)}` : ''}.`, solucion, x.valor));
  }
  // 5. Inventario
  for (const p of inventario) {
    const saldo = Number(p.saldo), costo = Number(p.costoUnidad);
    if (saldo < 0) h.push(hallazgo(`neg|${p.nombre}`, 'media', `Saldo negativo: ${p.nombre}`, `VectorPOS dice que hay ${saldo} ${p.medida || ''}: se vendió más de lo que entró.`.replace(/\s+:/, ':'),
      'Seguramente falta anotar una compra. Búscala y anótala en Compras › Facturas, o haz un conteo de ese producto.'));
    else if (saldo > 0 && !(costo > 0)) h.push(hallazgo(`costo0|${p.nombre}`, 'baja', `Producto sin costo: ${p.nombre}`, `Hay ${saldo} ${p.medida || ''} pero el costo está en $0, así que el inventario y la ganancia salen mal.`,
      'Pon el costo del producto en VectorPOS (Inventario › Insumos) con el precio de la última compra.'));
  }
  return h.sort((a, b) => GRAVEDAD[a.gravedad] - GRAVEDAD[b.gravedad] || b.valor - a.valor);
}

/** Tabla de VectorPOS sin formato fijo: busca las columnas por nombre. */
function filasGenericas(filas) {
  const cab = (filas || []).find(f => f.some(c => /^fecha/i.test(c)));
  if (!cab) return [];
  const iF = cab.findIndex(c => /^fecha/i.test(c)), iV = cab.findIndex(c => /valor|total|precio/i.test(c));
  const iD = cab.map((c, i) => (/producto|art[ií]culo|usuario|motivo|cliente|factura|detalle/i.test(c) ? i : -1)).filter(i => i >= 0);
  return filas.filter(f => f !== cab && /^\d{4}-\d{2}-\d{2}/.test(f[iF] || '')).map(f => ({
    fecha: f[iF].slice(0, 10), detalle: iD.map(i => String(f[i] || '').trim()).filter(Boolean).join(' · '), valor: iV >= 0 ? num(f[iV]) : 0,
  }));
}

const nuevos = (hallazgos, vistos = []) => { const s = new Set(vistos); return hallazgos.filter(x => !s.has(x.clave)); };

function textoAuditoria(hallazgos, { titulo = 'AUDITORÍA', max = 15, nota = '' } = {}) {
  if (!hallazgos.length) return `🕵️ *${titulo}*\n\n✅ Todo cuadra: ventas contra pagos, cierres de caja, gastos, anulaciones, cortesías e inventario.${nota ? '\n\n' + nota : ''}`;
  const cuenta = g => hallazgos.filter(x => x.gravedad === g).length;
  const resumen = ['alta', 'media', 'baja'].filter(cuenta).map(g => `${ICONO[g]} ${cuenta(g)}`).join(' · ');
  const l = [`🕵️ *${titulo}*`, `_${hallazgos.length} ${hallazgos.length === 1 ? 'cosa' : 'cosas'} para revisar · ${resumen}_`, ''];
  for (const x of hallazgos.slice(0, max)) l.push(`${ICONO[x.gravedad]} *${x.titulo}*`, x.detalle, `👉 ${x.solucion}`, '');
  if (hallazgos.length > max) l.push(`_…y ${hallazgos.length - max} más: pídeme «auditoría completa» para verlas todas._`);
  if (nota) l.push(nota);
  return l.join('\n').trim();
}

const esPreguntaAuditoria = t => /audit|no cuadra|no cruza|anomal[ií]a|cosas?\s+(raras|extra[ñn]as)|revisa\s+todo|qu[eé]\s+(est[aá]|hay)\s+mal|errores\s+(del?\s+)?(sistema|pos|vectorpos)/i.test(String(t || ''));

module.exports = { filasGenericas, filasVentasDia, auditar, nuevos, textoAuditoria, esPreguntaAuditoria, num };
