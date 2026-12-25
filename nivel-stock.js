// Una sola regla para decir si un producto está agotado, crítico, bajo o bien.
// Los originales y las réplicas se reponen cuando se acaban: con 1 unidad están bien.
const SE_REPONE_AL_AGOTARSE = /ORIGINAL|REPLICA/i;

/** @returns 'AGOTADO' | 'CRÍTICO' | 'BAJO' | 'OK' */
function nivelStock(saldo, umbral, categoria = '') {
  if (saldo <= 0) return 'AGOTADO';
  if (SE_REPONE_AL_AGOTARSE.test(categoria)) return 'OK';
  if (saldo <= umbral.critico) return 'CRÍTICO';
  if (saldo >= umbral.alerta) return 'OK';
  return 'BAJO';
}

module.exports = { nivelStock, SE_REPONE_AL_AGOTARSE };
