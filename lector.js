// Lectura lenta de VectorPOS con copia guardada:
// - dos pedidos al mismo tiempo comparten una sola lectura (un solo navegador);
// - dentro de `fresco` se devuelve la copia sin leer;
// - con `rapido` (la página web) una copia de menos de `viejo` se entrega al instante
//   y se actualiza por detrás, para no dejar a nadie mirando una pantalla vacía.
function crearLector(leer, { fresco, viejo, ahora = Date.now, nombre = 'lectura', avisar = console.log } = {}) {
  let guardado = null, enCurso = null;

  function refrescar() {
    if (!enCurso) {
      enCurso = Promise.resolve()
        .then(leer)
        .then((valor) => { guardado = { at: ahora(), valor }; return valor; })
        .finally(() => { enCurso = null; });
    }
    return enCurso;
  }

  async function obtener({ forzar = false, rapido = false } = {}) {
    const edad = guardado ? ahora() - guardado.at : Infinity;
    if (!forzar && edad < fresco) return guardado.valor;
    if (!forzar && rapido && edad < viejo) {
      refrescar().catch((e) => avisar(`🔄 ${nombre}: no pude actualizar por detrás — ${e.message}`));
      return guardado.valor;
    }
    return refrescar();
  }

  return {
    obtener,
    refrescar,
    guardado: () => guardado,
    edadSeg: () => (guardado ? Math.round((ahora() - guardado.at) / 1000) : null),
    actualizando: () => enCurso !== null,
  };
}

module.exports = { crearLector };
