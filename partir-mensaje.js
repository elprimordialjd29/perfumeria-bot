// Telegram no acepta mensajes de más de 4.096 caracteres: se parten en saltos de línea.
function partirMensaje(texto, max = 3900) {
  const partes = [];
  let actual = '';
  for (const linea of String(texto).split('\n')) {
    let l = linea;
    while (l.length > max) { if (actual) { partes.push(actual); actual = ''; } partes.push(l.slice(0, max)); l = l.slice(max); }
    if (!actual) actual = l;
    else if (actual.length + 1 + l.length <= max) actual += '\n' + l;
    else { partes.push(actual); actual = l; }
  }
  if (actual || !partes.length) partes.push(actual);
  return partes;
}
module.exports = { partirMensaje };
