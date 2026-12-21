// Dirección del servidor (API).
// - En Vercel (*.vercel.app) la app habla con el servidor propio en Contabo.
// - Servida desde el propio servidor, usa la misma dirección.
// - Se puede cambiar en Ajustes (se guarda en este dispositivo).
export const SERVIDOR_PREDETERMINADO = 'https://207-180-243-127.sslip.io';

export function urlApi() {
  const guardada = localStorage.getItem('apiUrl');
  if (guardada) return guardada.replace(/\/+$/, '');
  return location.hostname.endsWith('.vercel.app') ? SERVIDOR_PREDETERMINADO : '';
}

// Chu (bot de Telegram en Railway): de aquí salen los reportes de ventas e inventario.
export const BOT_PREDETERMINADO = 'https://perfumeria-bot-production.up.railway.app';
export function urlBot() {
  return (localStorage.getItem('botUrl') || BOT_PREDETERMINADO).replace(/\/+$/, '');
}
