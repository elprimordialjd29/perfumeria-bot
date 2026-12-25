// Fotos de facturas, recibos, cotizaciones o transferencias: Chu las lee y las vuelve una
// frase («registra la compra de…», «registra el gasto…», «puse de mi bolsillo…»), que sigue
// el mismo camino que un texto. Así siempre muestra el resumen y espera tu confirmación:
// nada se guarda solo por mandar la foto.
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const pesos = n => '$' + Math.round(n || 0).toLocaleString('es-CO');
const MAX_BYTES = 8 * 1024 * 1024;

const INSTRUCCION = `Eres el contador de una perfumería en Colombia. La imagen debería ser un comprobante: factura, recibo, cotización, tirilla de pago o pantallazo de una transferencia.
Responde SOLO con un JSON, sin texto antes ni después:
{"esComprobante": true|false, "tipo": "compra"|"gasto", "proveedor": "a quién se le pagó", "fecha": "AAAA-MM-DD" o "", "total": número en pesos, "concepto": "para qué fue, en pocas palabras", "medioPago": "efectivo"|"transferencia"|"tarjeta"|"nequi"|"bancolombia"|"", "items": [{"nombre": "", "cantidad": número, "unidad": "und"|"gr"|"ml"|"", "valor": número total de la línea}]}
"compra" = mercancía para vender o para hacer perfumes (esencias, envases, alcohol, fijador, tapas, cajas, bolsas). "gasto" = todo lo demás (arriendo, servicios, nómina, aseo, papelería, transporte, comida, arreglos).
Los números van sin puntos ni signo: 45000, no "$45.000". Si no se lee un dato, déjalo vacío; no inventes. Si la imagen no es un comprobante, esComprobante = false.`;

function leerJSON(t) {
  const m = String(t || '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

const fechaLarga = f => (/^\d{4}-\d{2}-\d{2}$/.test(f || '') ? `${+f.slice(8, 10)} de ${MESES[+f.slice(5, 7) - 1]}${f.slice(0, 4) !== String(new Date().getFullYear()) ? ' de ' + f.slice(0, 4) : ''}` : '');

/** De lo leído en la foto a una frase que entienden los flujos de compras, gastos o inversión. */
function armarTexto(d, leyenda = '', hoy) {
  if (!d || !d.esComprobante || !(Number(d.total) > 0)) return null;
  const total = Number(d.total);
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(d.fecha || '') && d.fecha <= hoy ? d.fecha : '';
  const items = (d.items || []).filter(i => i && i.nombre).map(i => `${i.cantidad ? `${i.cantidad} ${i.unidad || ''} `.replace(/\s+/g, ' ') : ''}${i.nombre}${i.valor ? ` por ${pesos(i.valor)}` : ''}`);
  const nota = String(leyenda || '').trim();
  const delBolsillo = /lo\s+pagu[eé]\s+yo|yo\s+lo\s+pagu[eé]|de\s+mi\s+bolsillo|mi\s+plata|pagu[eé]\s+yo/i.test(nota);
  const queFue = d.tipo === 'compra' ? `compra${d.proveedor ? ' a ' + d.proveedor : ''}${items.length ? ': ' + items.join(', ') : ''}` : (d.concepto || 'gasto') + (d.proveedor ? ` a ${d.proveedor}` : '');
  if (delBolsillo) {
    const mes = fecha && fecha.slice(0, 7) !== hoy.slice(0, 7) ? ` en ${MESES[+fecha.slice(5, 7) - 1]}` : '';
    return `puse de mi bolsillo ${pesos(total)}${mes} para ${queFue}`;
  }
  const cuando = fecha ? `, el ${fechaLarga(fecha)}` : '';
  const medio = d.medioPago ? `, pagado en ${d.medioPago}` : '';
  const extra = nota ? `. ${nota}` : '';
  if (d.tipo === 'compra') return `registra la compra de ${d.proveedor || 'proveedor sin nombre'}${items.length ? ': ' + items.join(', ') : ''}, total ${pesos(total)}${cuando}${medio}${extra}`;
  return `registra el gasto: ${d.concepto || 'gasto'}${d.proveedor ? ' a ' + d.proveedor : ''} por ${pesos(total)}${cuando}${medio}${extra}`;
}

/** Descarga la foto (o imagen enviada como archivo) del mensaje y la lee. */
async function textoDeFoto(bot, msg, hoy) {
  const foto = msg.photo?.length ? msg.photo[msg.photo.length - 1] : (/^image\//.test(msg.document?.mime_type || '') ? msg.document : null);
  if (!foto) return null;
  if (foto.file_size > MAX_BYTES) return { error: '📷 La foto es muy pesada. Mándala más liviana (menos de 8 MB).' };
  try {
    const url = await bot.getFileLink(foto.file_id);
    const r = await fetch(url);
    if (!r.ok) throw new Error(`Telegram respondió ${r.status}`);
    const base64 = Buffer.from(await r.arrayBuffer()).toString('base64');
    const mime = msg.document?.mime_type || 'image/jpeg';
    const leido = leerJSON(await require('./ia').verImagen({ base64, mime, instruccion: INSTRUCCION }));
    const texto = armarTexto(leido, msg.caption, hoy);
    if (!texto) return { error: '📷 No vi un recibo o una factura con total en la foto. Mándala más cerca y derecha, o escríbeme qué se pagó.' };
    return { texto, leido };
  } catch (e) {
    console.error('❌ Foto:', e.message);
    return { error: `📷 No pude leer la foto (${e.message}). Intenta de nuevo o escríbeme qué se pagó.` };
  }
}

module.exports = { armarTexto, leerJSON, textoDeFoto, INSTRUCCION };
