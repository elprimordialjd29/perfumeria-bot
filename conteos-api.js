// ════════════════════════════════════════════════════════════
// Rutas de la web para los conteos de inventario
// Trabajador (cualquier sesión): ver qué contar, guardar, terminar. NUNCA ve lo esperado.
// Dueño (admin): abrir el conteo del mes, ver resultados, aprobar y pasar a VectorPOS.
// ════════════════════════════════════════════════════════════
const express = require('express');
const C = require('./conteos');

const ID = /^\d{1,12}$/;
const nombreDe = u => String(u?.nombre || u?.usuario || u?.email || 'sin nombre').slice(0, 60);

function registrarRutasConteo(app, { soloAdmin, conSesion, db, notificar, leerInventario, quienesTrabajaron, iniciarAprobacion }) {
  const json = express.json({ limit: '4kb' });
  const fallo = (res, e, texto) => { console.error('🧮 Conteo:', e.message); res.status(503).json({ error: texto }); };
  const sinCache = res => res.set('Cache-Control', 'no-store');

  // ── Trabajador ──
  app.get('/api/panel/conteo/actual', conSesion, async (req, res) => {
    try {
      sinCache(res);
      const c = await db.conteoAbierto();
      if (!c) return res.json({ id: null });
      const lineas = (await db.lineasParaContar(c.id)).map(l => ({ producto: l.producto, categoria: l.categoria, medida: l.medida, contado: l.contado, contado_por: l.contado_por }));
      res.json({ id: c.id, tipo: c.tipo, creado: c.creado, vence: c.vence, lineas });
    } catch (e) { fallo(res, e, 'No pude cargar el conteo. Intenta de nuevo.'); }
  });

  app.post('/api/panel/conteo/:id/linea', conSesion, json, async (req, res) => {
    if (!ID.test(req.params.id)) return res.status(400).json({ error: 'Conteo no válido.' });
    const producto = String(req.body?.producto || '').slice(0, 200);
    const contado = C.leerCantidad(String(req.body?.contado ?? '').slice(0, 20));
    if (!producto) return res.status(400).json({ error: 'Falta el producto.' });
    if (contado == null) return res.status(400).json({ error: 'Escribe solo el número (por ejemplo 12 o 12,5).' });
    try {
      await db.guardarLinea(Number(req.params.id), producto, contado, nombreDe(req.usuarioPanel));
      sinCache(res);
      res.json({ ok: true, contado });
    } catch (e) {
      console.error('🧮 Conteo línea:', e.message);
      res.status(409).json({ error: 'No se guardó: ese conteo ya se cerró o venció. Recarga la página.' });
    }
  });

  app.post('/api/panel/conteo/:id/terminar', conSesion, async (req, res) => {
    if (!ID.test(req.params.id)) return res.status(400).json({ error: 'Conteo no válido.' });
    const id = Number(req.params.id), quien = nombreDe(req.usuarioPanel);
    // Lo que VectorPOS dice AL TERMINAR (si no se puede leer, se compara con lo del inicio)
    let esperadoFin = new Map();
    try { esperadoFin = new Map((await leerInventario({ fresco: true }) || []).map(p => [p.nombre, Number(p.saldo) || 0])); }
    catch (e) { console.warn('🧮 Conteo: no pude leer VectorPOS al terminar —', e.message); }
    let evaluadas;
    try { evaluadas = await db.terminar(id, quien, esperadoFin); }
    catch (e) { console.error('🧮 Conteo terminar:', e.message); return res.status(409).json({ error: 'Ese conteo ya se cerró.' }); }
    sinCache(res);
    res.json({ ok: true, mensaje: '¡Gracias! Chu ya le avisó al administrador.' });
    // El aviso al dueño va después de responder (no hace esperar al trabajador)
    try {
      const det = await db.detalle(id);
      const contadoPor = [...new Set(evaluadas.map(l => l.contado_por).filter(Boolean))];
      const trabajaron = await quienesTrabajaron(id).catch(() => []);
      const m = C.mensajeConteo({ tipo: det?.conteo?.tipo, contadoPor, lineas: evaluadas, resumen: C.resumenConteo(evaluadas), trabajaron });
      const aviso = esperadoFin.size ? '' : '⚠️ _No pude leer VectorPOS al terminar: lo que se vendió mientras contaban no se tuvo en cuenta, y este conteo no se puede pasar a VectorPOS._\n\n';
      await notificar(aviso + m.texto, m.voz);
    } catch (e) { console.error('🧮 Conteo: no pude avisar al dueño —', e.message); }
  });

  // ── Dueño ──
  app.post('/api/panel/conteo', soloAdmin, json, async (req, res) => {
    try {
      if (await db.conteoAbierto()) return res.status(409).json({ error: 'Ya hay un conteo abierto. Termínalo o cancélalo primero.' });
      const items = C.paraContar(await leerInventario({ fresco: true }));
      if (!items.length) return res.status(503).json({ error: 'No pude leer el inventario de VectorPOS. Intenta en un minuto.' });
      const vence = new Date(Date.now() + 3 * 86400000).toISOString();
      const id = await db.crearConteo({ tipo: 'mensual', vence, abiertoPor: nombreDe(req.usuarioPanel), items });
      sinCache(res);
      res.json({ id, productos: items.length, vence });
    } catch (e) { fallo(res, e, 'No pude abrir el conteo. Intenta de nuevo.'); }
  });

  app.get('/api/panel/conteos', soloAdmin, async (req, res) => {
    try { sinCache(res); res.json({ conteos: await db.listar({ limite: 30 }) }); }
    catch (e) { fallo(res, e, 'No pude cargar los conteos.'); }
  });

  app.get('/api/panel/conteo/:id', soloAdmin, async (req, res) => {
    if (!ID.test(req.params.id)) return res.status(400).json({ error: 'Conteo no válido.' });
    try {
      const d = await db.detalle(Number(req.params.id));
      if (!d) return res.status(404).json({ error: 'Ese conteo no existe.' });
      sinCache(res);
      res.json({ ...d, resumen: C.resumenConteo(d.lineas), aPasar: C.lineasParaPasar(d.lineas).length });
    } catch (e) { fallo(res, e, 'No pude cargar el conteo.'); }
  });

  app.post('/api/panel/conteo/:id/cancelar', soloAdmin, async (req, res) => {
    if (!ID.test(req.params.id)) return res.status(400).json({ error: 'Conteo no válido.' });
    try { sinCache(res); res.json({ ok: await db.cancelar(Number(req.params.id)) }); }
    catch (e) { fallo(res, e, 'No pude cancelar el conteo.'); }
  });

  app.post('/api/panel/conteo/:id/aprobar', soloAdmin, async (req, res) => {
    if (!ID.test(req.params.id)) return res.status(400).json({ error: 'Conteo no válido.' });
    if (!iniciarAprobacion) return res.status(501).json({ error: 'Pasar a VectorPOS todavía no está activo.' });
    try {
      const r = await iniciarAprobacion(Number(req.params.id), req.usuarioPanel);
      sinCache(res);
      res.status(r.error ? 409 : 200).json(r);
    } catch (e) { fallo(res, e, 'No pude empezar a pasarlo a VectorPOS.'); }
  });
}

module.exports = { registrarRutasConteo };
