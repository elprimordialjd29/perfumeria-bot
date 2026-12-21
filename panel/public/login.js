const e = new URLSearchParams(location.search).get('e');
if (e) {
  const el = document.getElementById('error');
  el.textContent = e === 'bloqueado'
    ? 'Demasiados intentos. Espera 15 minutos.'
    : 'Contraseña incorrecta.';
  el.hidden = false;
}
