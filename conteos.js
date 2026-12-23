// ════════════════════════════════════════════════════════════
// Conteos de inventario a ciegas (fase 2)
// Los trabajadores cuentan en la web sin ver lo esperado; Chu compara con
// VectorPOS y avisa al dueño. Aquí solo va la lógica pura (con pruebas).
// ════════════════════════════════════════════════════════════

const pesos = n => '$' + Math.round(Math.abs(n || 0)).toLocaleString('es-CO');
const redondo = n => Math.round(n * 100) / 100;
const esGramos = medida => /^g/i.test(String(medida || '').trim());
const unidad = medida => (esGramos(medida) ? 'g' : 'und');
const cifra = (n, medida) => `${Number(n).toLocaleString('es-CO')} ${unidad(medida)}`;
const NO_SE_CUENTA = p => p.categoria === 'INSUMOS VARIOS' || /\balcohol\b/i.test(p.nombre || '');

/** Lo que escribe el trabajador en el celular → número (o null si no es una cantidad). */
function leerCantidad(texto) {
  let t = String(texto ?? '').trim().replace(/\s+/g, '');
  if (!t) return null;
  if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');            // 1.000 → 1000
  else if (t.includes('.') && t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else t = t.replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Cuánto se acepta de diferencia: esencias max(3 g, 1 %); unidades nada. */
function tolerancia(medida, esperado) {
  return esGramos(medida) ? Math.max(3, Math.abs(esperado || 0) * 0.01) : 0;
}

/**
 * Compara lo contado con lo que VectorPOS esperaba al abrir y al terminar.
 * Si cuadra con cualquiera de los dos, está bien; si VectorPOS cambió en medio
 * (se vendió mientras contaban) y no cuadra con ninguno, queda «revisar».
 */
function evaluarLinea({ medida, esperadoInicio, esperadoFin, contado, costoUnidad }) {
  if (contado == null) return { estado: 'sin contar', diferencia: 0, valor: 0 };
  const fin = Number(esperadoFin ?? esperadoInicio ?? 0);
  const inicio = Number(esperadoInicio ?? fin);
  const diferencia = redondo(contado - fin);
  const valor = Math.round(diferencia * (costoUnidad || 0));
  const cuadra = esp => Math.abs(contado - esp) <= tolerancia(medida, esp) + 1e-9;
  if (cuadra(fin) || cuadra(inicio)) return { estado: 'ok', diferencia, valor };
  if (inicio !== fin) return { estado: 'revisar', diferencia, valor };
  return { estado: diferencia < 0 ? 'faltante' : 'sobrante', diferencia, valor };
}

const item = p => ({ nombre: p.nombre, categoria: p.categoria || '', saldo: Number(p.saldo) || 0, medida: p.medida || '', costoUnidad: Number(p.costoUnidad) || 0 });

/** Lo que entra al conteo mensual: todo menos insumos (el alcohol no se mide). */
function paraContar(inventario) {
  return (inventario || []).filter(p => p && p.nombre && !NO_SE_CUENTA(p)).map(item);
}

/** Saca uno al azar, con más probabilidad para los de más peso. */
function sacar(lista, peso, azar) {
  const total = lista.reduce((s, p) => s + peso(p), 0);
  let r = azar() * total;
  for (let i = 0; i < lista.length; i++) {
    r -= peso(lista[i]);
    if (r <= 0) return lista.splice(i, 1)[0];
  }
  return lista.pop();
}

/**
 * Productos del conteo sorpresa: 3 originales de los de más valor (rotando,
 * sin repetir los de las 2 sorpresas anteriores) y 2 a 7 más al azar,
 * con más probabilidad para lo que vale más y lo que ya salió mal antes.
 */
function elegirSorpresa(inventario, historial = [], azar = Math.random) {
  const con = paraContar(inventario).filter(p => p.saldo > 0);
  const recientes = new Set(historial.slice(-2).flatMap(h => h.productos || []));
  const malos = new Set(historial.flatMap(h => h.malas || []));
  const valor = p => Math.max(1, p.saldo * p.costoUnidad);

  let originales = con.filter(p => p.categoria === 'ORIGINALES');
  const frescos = originales.filter(p => !recientes.has(p.nombre));
  if (frescos.length >= 3) originales = frescos;
  const poolOrig = originales.sort((a, b) => valor(b) - valor(a)).slice(0, 6);
  const elegidos = [];
  while (elegidos.length < 3 && poolOrig.length) elegidos.push(sacar(poolOrig, valor, azar));

  const resto = con.filter(p => p.categoria !== 'ORIGINALES');
  const extra = 2 + Math.floor(azar() * 6);
  const peso = p => Math.sqrt(valor(p)) * (malos.has(p.nombre) ? 3 : 1);
  for (let i = 0; i < extra && resto.length; i++) elegidos.push(sacar(resto, peso, azar));
  return elegidos;
}

/** Totales del conteo para el dueño. */
function resumenConteo(lineas) {
  const r = { faltante: 0, sobrante: 0, revisar: 0, malas: [] };
  for (const l of lineas || []) {
    if (l.estado === 'faltante') r.faltante += -l.valor;
    else if (l.estado === 'sobrante') r.sobrante += l.valor;
    else if (l.estado === 'revisar') r.revisar++;
    if (['faltante', 'sobrante', 'revisar'].includes(l.estado)) r.malas.push(l);
  }
  r.malas.sort((a, b) => Math.abs(b.valor) - Math.abs(a.valor));
  return r;
}

const linea = l => `• ${l.producto}: contaron ${cifra(l.contado, l.medida)}, debía haber ${cifra(l.esperado_fin, l.medida)} → ${pesos(l.valor)}${l.contado_por ? ` _(${l.contado_por})_` : ''}`;

/** Aviso al dueño cuando terminan un conteo. */
function mensajeConteo({ tipo, contadoPor = [], lineas = [], resumen, trabajaron = [] }) {
  const r = resumen || resumenConteo(lineas);
  const nombre = tipo === 'sorpresa' ? 'Conteo sorpresa' : 'Conteo del mes';
  const partes = [`🧮 *${nombre} terminado*`, `Contó: ${contadoPor.join(', ') || 'sin nombre'} · ${lineas.length} productos`, ''];
  const voz = [`Terminaron el ${nombre.toLowerCase()}.`];
  const de = estado => r.malas.filter(l => l.estado === estado);
  if (!r.malas.length) {
    partes.push('✅ Lo contado cuadró: sin diferencias con VectorPOS.');
    voz.push('Lo contado cuadró, sin diferencias.');
  }
  if (de('faltante').length) {
    partes.push(`🔴 *Faltan ${pesos(r.faltante)}*`, ...de('faltante').slice(0, 12).map(linea), '');
    voz.push(`Faltan ${pesos(r.faltante).replace('$', '')} pesos en ${de('faltante').length} ${de('faltante').length === 1 ? 'producto' : 'productos'}.`);
  }
  if (de('sobrante').length) {
    partes.push(`🟡 *Sobran ${pesos(r.sobrante)}*`, ...de('sobrante').slice(0, 8).map(linea), '');
    voz.push(`Sobran ${pesos(r.sobrante).replace('$', '')} pesos.`);
  }
  if (de('revisar').length) {
    partes.push('🟠 *Revisar* (VectorPOS cambió mientras contaban):', ...de('revisar').slice(0, 8).map(linea), '');
    voz.push(`Hay ${de('revisar').length} para revisar.`);
  }
  const sinContar = lineas.filter(l => l.estado === 'sin contar' || l.contado == null).length;
  if (sinContar) {
    partes.push(`⚪ Sin contar: ${sinContar} ${sinContar === 1 ? 'producto' : 'productos'}`);
    voz.push(`Quedaron ${sinContar} sin contar.`);
  }
  if (trabajaron.length) partes.push(`👥 Trabajaron desde el conteo anterior: ${trabajaron.join(', ')}`);
  if (r.malas.length) partes.push('Revísalo y apruébalo en la web (pestaña Conteo).');
  return { texto: partes.join('\n').replace(/\n{3,}/g, '\n\n').trim(), voz: voz.join(' ').replace(/[*_]/g, '') };
}

// ── Sorpresa semanal (hora de Bogotá = UTC−5, sin horario de verano) ──
const BOGOTA_MS = 5 * 3600000;
const enBogota = d => new Date(new Date(d).getTime() - BOGOTA_MS); // sus campos UTC son la hora de Bogotá

/** Momento al azar de la semana que empieza en `lunes`: cualquier día, de 10:00 a 17:59. */
function proximaSorpresa(lunes, azar = Math.random) {
  const b = enBogota(lunes);
  const dia = Math.floor(azar() * 7), minuto = Math.floor(azar() * 480);
  return new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate() + dia, 10, minuto) + BOGOTA_MS);
}

/** ¿Toca crear la sorpresa ya? Solo en horario de tienda (10:00 a 18:59) y si no hay otro conteo abierto. */
function debeCrearSorpresa({ ahora = new Date(), proxima, abierto }) {
  if (!proxima || abierto || new Date(ahora) < new Date(proxima)) return false;
  const h = enBogota(ahora).getUTCHours();
  return h >= 10 && h < 19;
}

/** Lo que el dueño pide por chat sobre los conteos: 'abrir', 'estado' o null. */
function pedidoConteo(t) {
  const x = String(t || '');
  if (/\b(abr[eaií]\w*|abramos)\b.{0,25}\b(conteo|inventario)\b/i.test(x) && !/\bcaja\b/i.test(x)) return 'abrir';
  if (/c[oó]mo\s+va\s+(el\s+)?(conteo|inventario)|estado\s+del\s+conteo|qui[eé]n\s+(est[aá]\s+)?contando/i.test(x)) return 'estado';
  return null;
}

/**
 * Lo que se pasa a VectorPOS al aprobar: faltantes, sobrantes y lo que cuadró sin moverse.
 * «Revisar» (se vendió mientras contaban) y lo que cuadró solo con el inicio no se pasan:
 * escribir esa cantidad crearía un faltante o sobrante falso en VectorPOS.
 */
function lineasParaPasar(lineas) {
  return lineas.filter(l => l.contado != null && (l.estado === 'faltante' || l.estado === 'sobrante'
    || (l.estado === 'ok' && Number(l.esperado_inicio) === Number(l.esperado_fin))));
}

module.exports = { proximaSorpresa, debeCrearSorpresa, pedidoConteo, leerCantidad, tolerancia, evaluarLinea, paraContar, elegirSorpresa, resumenConteo, mensajeConteo, esGramos, lineasParaPasar };
