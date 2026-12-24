// Carga en el bot un módulo de la página web (ESM sin imports), para que la página y Chu
// usen exactamente las mismas reglas sin copiar el código.
const fs = require('fs');
const path = require('path');

const _cache = new Map();
function cargarWeb(nombre) {
  if (!_cache.has(nombre)) {
    const codigo = fs.readFileSync(path.join(__dirname, 'web-clientes', 'web', 'js', nombre), 'utf8');
    _cache.set(nombre, import('data:text/javascript;base64,' + Buffer.from(codigo).toString('base64')));
  }
  return _cache.get(nombre);
}

module.exports = { cargarWeb };
