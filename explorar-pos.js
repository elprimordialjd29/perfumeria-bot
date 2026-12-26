/**
 * Recorrido de SOLO LECTURA por VectorPOS para aprender cómo están hechas sus pantallas
 * (menús, formularios de venta, compras, gastos e inventario).
 *
 * - Nunca hace clic en guardar/enviar ni llena campos.
 * - Solo abre enlaces del mismo sitio y salta cualquiera que pueda cambiar algo
 *   (borrar, anular, abrir o cerrar caja, salir, etc.).
 * - Deja todo en el log con el prefijo 🧭 y lo guarda en config `mapa_vectorpos`
 *   para que Chu lo use después.
 */
// monitor-pos se carga al correr (así leerPantalla se puede probar sin navegador)
const monitor = new Proxy({}, { get: (_, k) => require('./monitor-pos')[k] });

const PELIGRO = /delete|borrar|elimin|anular|cerrar|cierre|apertura|abrir|logout|salir|cancel|desactiv|activar|reset|restaur|import|enviar|send|pagar|aprobar|confirm|generar|duplicar|clonar|vaciar|sincron|recalcul|procesar|ejecutar|masiv|backup|respaldo/i;
const INTERES = /venta|vender|factur|pos|caja|gasto|egreso|compra|ingreso|inventar|ajuste|entrada|salida|traslado|kardex|producto|receta|insumo|proveedor|cliente|costo|precio|movimiento|bodega|create|crear|nuevo|cuenta|pago|categor|medida|combo|adicion|conteo/i;
const MAX_PAGINAS = 45;

const corto = (s, n = 900) => String(s).replace(/\s+/g, ' ').slice(0, n);
function log(...partes) {
  const linea = partes.map(p => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ');
  for (let i = 0; i < linea.length; i += 900) console.log('🧭 ' + linea.slice(i, i + 900));
}

/** Lee la estructura visible de la página (sin tocar nada). */
async function leerPantalla(page) {
  return page.evaluate(() => {
    const txt = el => (el?.innerText || el?.value || el?.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 70);
    const etiqueta = el => {
      if (el.id) { const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l) return txt(l); }
      const l = el.closest('label'); if (l) return txt(l);
      const g = el.closest('.form-group, .input-group, td, .col, .field');
      const l2 = g && g.querySelector('label, .control-label, th');
      return l2 ? txt(l2) : (el.placeholder || el.title || '');
    };
    const campo = e => {
      const c = { t: e.tagName === 'INPUT' ? e.type : e.tagName.toLowerCase(), n: e.name || undefined, id: e.id || undefined, l: etiqueta(e) || undefined };
      if (e.required) c.req = 1;
      if (e.readOnly || e.disabled) c.ro = 1;
      if (e.tagName === 'SELECT') {
        const ops = [...e.options].map(o => o.text.trim()).filter(Boolean);
        c.op = ops.slice(0, 12).join('|') + (ops.length > 12 ? `|…(${ops.length})` : '');
      }
      if (e.type === 'hidden' && e.value && !/csrf/i.test(e.name)) c.v = String(e.value).slice(0, 30);
      return c;
    };
    const visibles = el => !/csrf/i.test(el.name || '');
    const forms = [...document.querySelectorAll('form')].map(f => ({
      accion: f.getAttribute('action'), metodo: f.method, id: f.id || undefined,
      campos: [...f.querySelectorAll('input, select, textarea')].filter(visibles).map(campo).slice(0, 60),
      botones: [...f.querySelectorAll('button, input[type=submit], input[type=button]')].map(txt).filter(Boolean).slice(0, 15),
    })).filter(f => f.campos.length);
    const sueltos = [...document.querySelectorAll('input, select, textarea')]
      .filter(e => !e.closest('form') && e.type !== 'hidden' && visibles(e)).map(campo).slice(0, 40);
    const botones = [...document.querySelectorAll('button, a.btn, [role=button], input[type=button]')]
      .map(txt).filter(Boolean);
    return {
      titulo: document.title,
      encabezados: [...document.querySelectorAll('h1, h2, h3, .panel-title, .box-title, .card-title')].map(txt).filter(Boolean).slice(0, 8),
      forms, sueltos,
      botones: [...new Set(botones)].slice(0, 40),
      tablas: [...document.querySelectorAll('table')].map(t => [...t.querySelectorAll('th')].map(txt).join('|')).filter(Boolean).slice(0, 4),
    };
  });
}

/** Todos los enlaces del menú: texto + destino */
async function leerEnlaces(page) {
  return page.evaluate(() => [...document.querySelectorAll('a[href]')].map(a => {
    // texto del menú padre (para saber en qué sección está)
    const padre = a.closest('li.dropdown, li.treeview, .nav-item, .submenu, ul')?.parentElement?.querySelector(':scope > a, :scope > span');
    return {
      texto: (a.innerText || a.title || '').trim().replace(/\s+/g, ' ').slice(0, 60),
      href: a.href,
      seccion: padre ? (padre.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 40) : '',
    };
  }).filter(x => x.href && !x.href.startsWith('javascript')));
}

const ruta = href => { try { const u = new URL(href); return u.searchParams.get('r') || u.pathname + u.hash; } catch { return href; } };

async function recorrerSitio(page, base, nombre) {
  const hallazgos = { sitio: nombre, menu: [], pantallas: {} };
  await page.goto(base + '/', { waitUntil: 'networkidle2', timeout: 30000 }).catch(() => {});
  await new Promise(r => setTimeout(r, 1500));
  log(`== ${nombre}: inicio ${page.url()}`);

  const enlaces = await leerEnlaces(page);
  const host = new URL(base).host;
  const vistos = new Set();
  for (const e of enlaces) {
    let h; try { h = new URL(e.href); } catch { continue; }
    if (h.host !== host) continue;
    const r = ruta(e.href);
    if (vistos.has(r)) continue;
    vistos.add(r);
    hallazgos.menu.push({ texto: e.texto, seccion: e.seccion, ruta: r });
  }
  log(`${nombre} MENU (${hallazgos.menu.length}):`, hallazgos.menu.map(m => `${m.seccion ? m.seccion + ' › ' : ''}${m.texto || '?'} = ${m.ruta}`).join(' ; '));

  // Pantalla de inicio
  hallazgos.pantallas['(inicio)'] = await leerPantalla(page).catch(e => ({ error: e.message }));
  log(`${nombre} PANTALLA (inicio):`, hallazgos.pantallas['(inicio)']);

  const candidatos = hallazgos.menu
    .filter(m => !PELIGRO.test(m.ruta) && !PELIGRO.test(m.texto) && (INTERES.test(m.ruta) || INTERES.test(m.texto)))
    .slice(0, MAX_PAGINAS);
  for (const m of candidatos) {
    const url = /^[a-z0-9_-]+\/[a-z0-9_-]+/i.test(m.ruta) ? `${base}/index.php?r=${m.ruta}` : base + m.ruta;
    try {
      await page.goto(url, { waitUntil: 'networkidle2', timeout: 25000 });
      await new Promise(r => setTimeout(r, 800));
      const p = await leerPantalla(page);
      hallazgos.pantallas[m.ruta] = { texto: m.texto, ...p };
      log(`${nombre} PANTALLA ${m.ruta} «${m.texto}»:`, p);
      // Enlaces nuevos dentro de la pantalla (p. ej. botón "Crear gasto"): solo se registran
      const internos = (await leerEnlaces(page))
        .filter(x => { try { return new URL(x.href).host === host; } catch { return false; } })
        .map(x => `${x.texto}=${ruta(x.href)}`)
        .filter(x => /create|crear|nuevo|agregar|registrar/i.test(x));
      if (internos.length) log(`${nombre} ENLACES-CREAR en ${m.ruta}:`, [...new Set(internos)].slice(0, 15).join(' ; '));
    } catch (e) {
      log(`${nombre} PANTALLA ${m.ruta}: error ${e.message}`);
    }
  }
  return hallazgos;
}

/** Solo lo visible en pantalla (para ventanas que abre la caja). */
async function leerVisible(page) {
  return page.evaluate(() => {
    const vis = el => !!(el.offsetParent || el.getClientRects().length) && getComputedStyle(el).visibility !== 'hidden';
    const txt = el => (el?.innerText || el?.value || el?.textContent || el?.placeholder || '').trim().replace(/\s+/g, ' ').slice(0, 70);
    const etiqueta = el => {
      if (el.id) { const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l) return txt(l); }
      const g = el.closest('label, .form-group, .input-group, td, .col, .field, div');
      const l2 = g && g.querySelector('label, .control-label, span');
      return (l2 && l2 !== el ? txt(l2) : '') || el.placeholder || el.title || '';
    };
    const campos = [...document.querySelectorAll('input, select, textarea')].filter(e => e.type !== 'hidden' && vis(e)).map(e => {
      const c = { t: e.tagName === 'INPUT' ? e.type : e.tagName.toLowerCase(), n: e.name || undefined, id: e.id || undefined, l: etiqueta(e) || undefined };
      if (e.tagName === 'SELECT') { const ops = [...e.options].map(o => o.text.trim()).filter(Boolean); c.op = ops.slice(0, 15).join('|') + (ops.length > 15 ? `|…(${ops.length})` : ''); }
      return c;
    });
    const botones = [...new Set([...document.querySelectorAll('button, a, [role=button], input[type=button], .btn')].filter(vis).map(txt).filter(Boolean))];
    const titulos = [...document.querySelectorAll('h1, h2, h3, h4, .modal-title, .panel-title, legend')].filter(vis).map(txt).filter(Boolean);
    const tablas = [...document.querySelectorAll('table')].filter(vis).map(t => [...t.querySelectorAll('th')].map(txt).join('|')).filter(Boolean);
    return { titulos: titulos.slice(0, 10), campos: campos.slice(0, 50), botones: botones.slice(0, 120), tablas: tablas.slice(0, 5) };
  });
}

/** Hace clic SOLO en un botón de navegación con ese texto exacto (abre una ventana, no guarda nada). */
async function clicTexto(page, texto) {
  return page.evaluate((t) => {
    const vis = el => !!(el.offsetParent || el.getClientRects().length);
    const el = [...document.querySelectorAll('button, a, [role=button], .btn, li, span, div')]
      .find(e => vis(e) && (e.innerText || '').trim() === t && e.children.length <= 2);
    if (!el) return false;
    el.click();
    return true;
  }, texto);
}

/** Segunda vuelta: páginas del back office y ventanas de la caja. */
async function correrCaja() {
  log('Recorrido 2 (solo lectura): back office extra y ventanas de la caja…');
  const { browser, page } = await monitor.crearSesionPOS();
  const base = monitor.BASE || 'https://pos.vectorpos.com.co';
  try {
    for (const r of ['api/index', 'api/ia', 'movinv/registro', 'insumos/produccion', 'insumos/costos', 'insumos/admin', 'insumos/consumo',
      'insumos/movimientos', 'konta/IngresosEgresos', 'compras/gastos', 'entrega/index', 'cxpg/index']) {
      try {
        await page.goto(`${base}/index.php?r=${r}`, { waitUntil: 'networkidle2', timeout: 25000 });
        await new Promise(res => setTimeout(res, 800));
        log(`POS2 ${r}:`, await leerVisible(page));
      } catch (e) { log(`POS2 ${r}: error ${e.message}`); }
    }
    const app = await browser.newPage();
    await app.setViewport({ width: 1366, height: 900 });
    await monitor._loginApp(app, process.env.VECTORPOS_USER, process.env.VECTORPOS_PASS);
    const casa = 'https://app.vectorpos.com.co/';
    const volver = async () => { await app.goto(casa, { waitUntil: 'networkidle2', timeout: 30000 }).catch(() => {}); await new Promise(r => setTimeout(r, 2500)); };
    await volver();
    log('APP2 inicio:', await leerVisible(app));
    // Ventanas de la barra (solo abrirlas y leerlas)
    for (const b of ['Gastos', 'Compras', 'Inventario', 'Terceros', 'Estadisticas']) {
      await volver();
      const ok = await clicTexto(app, b);
      await new Promise(r => setTimeout(r, 3000));
      log(`APP2 [${b}] clic=${ok} url=${app.url()}:`, ok ? await leerVisible(app) : '');
    }
    // Categorías de productos: solo filtran la lista (no agregan nada a la cuenta)
    await volver();
    for (const c of ['ADICIONAL', 'ENVASE', 'PREPARACIÓN', 'RECARGA', 'INSUMOS VARIOS', 'ESENCIAS M', 'ESENCIAS F', 'ESENCIAS U', 'SPLASH', 'CREMA CORPORAL', 'PERFUMES EN AEROSOL', 'ORIGINALES']) {
      const ok = await clicTexto(app, c);
      await new Promise(r => setTimeout(r, 1500));
      const v = ok ? await leerVisible(app) : null;
      log(`APP2 categoría ${c} clic=${ok}:`, v ? v.botones.filter(t => /\$\s?[\d.]+/.test(t)) : '');
    }
  } finally {
    await browser.close().catch(() => {});
  }
  log('Recorrido 2 terminado.');
}

/** Filas visibles de la tabla principal (solo lectura). */
async function leerTabla(page, max = 25) {
  return page.evaluate((max) => {
    const vis = el => !!(el.offsetParent || el.getClientRects().length);
    const t = [...document.querySelectorAll('table')].filter(vis).sort((a, b) => b.rows.length - a.rows.length)[0];
    if (!t) return [];
    return [...t.rows].slice(0, max).map(r => [...r.cells].map(c => (c.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 40)).join(' | '));
  }, max);
}

/** Datos del elemento clicable con ese texto exacto (el más interno), sin hacer clic. */
async function describirBoton(page, texto) {
  return page.evaluate((t) => {
    const vis = el => !!(el.offsetParent || el.getClientRects().length);
    const c = [...document.querySelectorAll('a, button, input[type=button], input[type=submit], [onclick], [role=button], .btn')]
      .filter(e => vis(e) && ((e.innerText || e.value || '').trim() === t));
    const el = c[c.length - 1];
    if (!el) return null;
    return { tag: el.tagName, id: el.id || undefined, cls: (el.className || '').toString().slice(0, 60), href: el.getAttribute('href') || undefined,
      onclick: (el.getAttribute('onclick') || '').slice(0, 160) || undefined, data: Object.keys(el.dataset || {}).join(',') || undefined };
  }, texto);
}
async function clicExacto(page, texto) {
  return page.evaluate((t) => {
    const vis = el => !!(el.offsetParent || el.getClientRects().length);
    const c = [...document.querySelectorAll('a, button, input[type=button], input[type=submit], [onclick], [role=button], .btn')]
      .filter(e => vis(e) && ((e.innerText || e.value || '').trim() === t));
    const el = c[c.length - 1];
    if (!el) return false;
    el.click();
    return true;
  }, texto);
}

/**
 * Prueba REAL de 1 producto (solo con el dueño presente y su «sí»): SALDO_PRUEBA="NOMBRE|cantidad".
 * Escribe un Registro de saldo de verdad con ese producto y esa cantidad.
 */
async function correrSaldoReal() {
  const prueba = require('./saldo-pos').leerPrueba(process.env.SALDO_PRUEBA);
  if (!prueba) { log('Prueba real de saldo: falta SALDO_PRUEBA="NOMBRE|cantidad" o la cantidad no es clara. No se hizo nada.'); return null; }
  const { producto, cantidad } = prueba;
  const p = (await monitor.consultarTodoInventario({ fresco: true })).find(x => x.nombre === producto);
  if (!p) { log(`Prueba real de saldo: no encontré «${producto}» en el inventario. No se hizo nada.`); return null; }
  log(`Prueba REAL de saldo: ${producto} — ${cantidad} (VectorPOS dice ${p.saldo} ${p.medida})`);
  const estado = {};
  const P = { paso: t => log(`SR paso: ${t}`), error: t => log(`SR error: ${t}`) };
  try {
    const r = await require('./saldo-pos').registrarSaldo([{ producto, medida: p.medida, cantidad }], estado, P, { simulacro: false });
    log('SR resultado:', JSON.stringify(r));
    return { ok: true, producto, cantidad, antes: p.saldo, medida: p.medida, r };
  } catch (e) {
    log(`SR falló (${estado.clic ? 'DESPUÉS de tocar Guardar: revisar VectorPOS' : 'antes de guardar: no se guardó nada'}): ${e.message}`);
    return { ok: false, producto, cantidad, clic: !!estado.clic, error: e.message };
  }
}

/** Recorrido 11: ensayo del Registro de saldo con candado: llena 2 productos y NO toca «Guardar registro». */
async function correrSaldo() {
  log('Recorrido 11: ensayo del Registro de saldo (con candado, no se guarda)…');
  const C = require('./conteos');
  const inv = C.paraContar(await monitor.consultarTodoInventario({ fresco: true })).filter(p => p.saldo > 0);
  const esencia = inv.find(p => C.esGramos(p.medida) && Number.isInteger(Number(p.saldo)));
  const envase = inv.find(p => !C.esGramos(p.medida));
  const lineas = [esencia, envase].filter(Boolean).map(p => ({ producto: p.nombre, medida: p.medida, cantidad: Number(p.saldo) }));
  log('I11 productos (con su cantidad actual):', JSON.stringify(lineas));
  const trozos = (t, x) => { const s = typeof x === 'string' ? x : JSON.stringify(x); for (let i = 0; i < Math.min(s.length, 4200); i += 700) log(`I11 ${t} [${i / 700 | 0}]`, s.slice(i, i + 700)); };
  const P = { paso: t => log(`I11 paso: ${t}`), error: t => log(`I11 error: ${t}`) };
  const { registrarSaldo } = require('./saldo-pos');
  const dia = d => new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  for (const [nombre, ls, fecha] of [['hoy', lineas, dia(Date.now())], ['ayer', lineas.slice(0, 1), dia(Date.now() - 86400000)]]) {
    try {
      const r = await registrarSaldo(ls, {}, P, { simulacro: true, fecha, diagnostico: trozos });
      trozos(`resultado ${nombre}`, r);
    } catch (e) { log(`I11 ${nombre}: falló: ${e.message}`); }
  }
  // Qué manda «Guardar registro» y cómo se llena la fecha oculta (solo lectura: se leen los scripts de la página)
  try {
    const { browser, page } = await monitor.crearSesionPOS({ background: true });
    try {
      await ponerCandado(page, []);
      const base = monitor.BASE || 'https://pos.vectorpos.com.co';
      await page.goto(`${base}/index.php?r=movinv/editarRegistroInventario&modo=crear&idSyA=A21431100100001`, { waitUntil: 'networkidle2', timeout: 30000 });
      const r = await page.evaluate(async () => {
        const claves = ['txtFechaRegistroInventario', 'txtFechaVisibleRegistroInventario', 'btnGuardarRegistroInventario', 'hidRegistroNuevo', 'txtCantidadRegistro'];
        const fuentes = [...document.scripts].map(s => ({ src: s.src || 'inline', txt: s.src ? null : s.textContent }));
        for (const f of fuentes) if (f.src !== 'inline' && f.src.startsWith(location.origin) && !/jquery|bootstrap|fontawesome|datatables|select2|sweetalert/i.test(f.src)) { try { f.txt = await (await fetch(f.src)).text(); } catch { /* sin acceso */ } }
        const trozos = [];
        for (const f of fuentes) for (const [k, antes, despues] of [['var items = obtenerItemsRegistro();', 200, 4200], ['confirmar', 200, 2600], ['function cerrar', 100, 800]]) { const i = (f.txt || '').indexOf(k); if (i >= 0) trozos.push({ src: f.src.slice(-60), k, t: f.txt.slice(Math.max(0, i - antes), i + despues).replace(/\s+/g, ' ') }); }
        return { scripts: fuentes.map(f => f.src.slice(-70)), trozos };
      });
      const s = JSON.stringify(r);
      for (let i = 0; i < Math.min(s.length, 14000); i += 700) log(`I11 scripts [${i / 700 | 0}]`, s.slice(i, i + 700));
    } finally { await browser.close().catch(() => {}); }
  } catch (e) { log(`I11 scripts: ${e.message}`); }
  log('Recorrido 11 terminado: no se guardó ni cambió nada.');
}

/** Tercera vuelta: abrir (sin guardar) los formularios de gasto, compra e inventario. */
async function correrFormularios() {
  log('Recorrido 3 (solo lectura): formularios de gasto, compra e inventario…');
  const { browser, page } = await monitor.crearSesionPOS();
  const base = monitor.BASE || 'https://pos.vectorpos.com.co';
  const esperar = ms => new Promise(r => setTimeout(r, ms));
  browser.on('targetcreated', t => log('🔔 nueva pestaña/ventana:', t.url()));
  try {
    for (const [r, boton] of [['compras/gastos', 'Nuevo gasto'], ['movinv/registro', 'Crear registro'], ['compras/facturas', null], ['insumos/admin', null]]) {
      try {
        await page.goto(`${base}/index.php?r=${r}`, { waitUntil: 'networkidle2', timeout: 25000 });
        await esperar(800);
        log(`F3 ${r} filas:`, await leerTabla(page, r === 'insumos/admin' ? 40 : 30));
        const botonesCrear = (await leerVisible(page)).botones.filter(b => /nuev|crear|registrar|agregar/i.test(b));
        log(`F3 ${r} botones de crear:`, botonesCrear);
        const objetivo = boton || botonesCrear[0];
        if (!objetivo) continue;
        log(`F3 ${r} botón «${objetivo}»:`, await describirBoton(page, objetivo));
        if (!/gasto|compra/i.test(objetivo)) continue; // inventario y productos: solo se mira a dónde lleva
        const antes = page.url();
        await clicExacto(page, objetivo);
        await esperar(3000);
        log(`F3 ${r} tras abrir «${objetivo}» url=${page.url()}${page.url() !== antes ? ' (cambió)' : ''}:`, await leerVisible(page));
        if (page.url() === antes) log(`F3 ${r} formularios:`, (await leerPantalla(page)).forms.map(f => ({ accion: f.accion, campos: f.campos.filter(c => c.n !== 'r' && c.n !== 'idSyA'), botones: f.botones })).filter(f => f.campos.length));
      } catch (e) { log(`F3 ${r}: error ${e.message}`); }
    }
    // Caja (app): a dónde lleva cada botón de la barra, sin hacer clic
    const app = await browser.newPage();
    await app.setViewport({ width: 1366, height: 900 });
    await monitor._loginApp(app, process.env.VECTORPOS_USER, process.env.VECTORPOS_PASS);
    await app.goto('https://app.vectorpos.com.co/', { waitUntil: 'networkidle2', timeout: 30000 }).catch(() => {});
    await esperar(2500);
    for (const b of ['Vender', 'Compras', 'Gastos', 'Inventario', 'Caja', 'Terceros', 'Admin', 'Cambiar Modo Uso']) log(`F3 APP botón ${b}:`, await describirBoton(app, b));
    // Abrir solo «Gastos» y «Compras» con el elemento correcto y leer lo que aparece
    for (const b of ['Gastos', 'Compras', 'Inventario']) {
      await app.goto('https://app.vectorpos.com.co/', { waitUntil: 'networkidle2', timeout: 30000 }).catch(() => {});
      await esperar(2000);
      const ok = await clicExacto(app, b);
      await esperar(3500);
      const v = await leerVisible(app);
      log(`F3 APP tras ${b} clic=${ok} url=${app.url()}:`, { titulos: v.titulos, campos: v.campos, botones: v.botones.filter(x => !/\$/.test(x)).slice(0, 60), tablas: v.tablas });
    }
  } finally {
    await browser.close().catch(() => {});
  }
  log('Recorrido 3 terminado.');
}

// Recorrido 4 (solo lectura): el modal «Registrar gasto» completo — conceptos, botones e ids. No escribe ni guarda.
async function correrGasto() {
  log('Recorrido 4 (solo lectura): modal de gasto…');
  const { browser, page } = await monitor.crearSesionPOS();
  const base = monitor.BASE || 'https://pos.vectorpos.com.co';
  const esperar = ms => new Promise(r => setTimeout(r, ms));
  const trozos = (t, x) => { const s = JSON.stringify(x); for (let i = 0; i < s.length; i += 1200) log(`F4 ${t} [${i / 1200 | 0}]`, s.slice(i, i + 1200)); };
  try {
    await page.goto(`${base}/index.php?r=compras/gastos`, { waitUntil: 'networkidle2', timeout: 25000 });
    await esperar(800);
    trozos('filas', await leerTabla(page, 40));
    await page.click('#btnNuevoGasto');
    await esperar(2500);
    const modal = await page.evaluate(() => {
      const vis = el => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden'; };
      const caja = [...document.querySelectorAll('.modal.show, .modal.in, [role=dialog]')].find(vis) || document.body;
      const desc = el => ({ tag: el.tagName, id: el.id || undefined, cls: (el.className || '').toString().slice(0, 60) || undefined, n: el.name || undefined, t: (el.innerText || el.value || '').trim().replace(/\s+/g, ' ').slice(0, 90), data: Object.keys(el.dataset || {}).map(k => k + '=' + String(el.dataset[k]).slice(0, 40)).join(',') || undefined, onclick: (el.getAttribute('onclick') || '').slice(0, 80) || undefined, vis: vis(el) || undefined });
      return {
        modal: caja === document.body ? 'body' : (caja.id || caja.className),
        botones: [...caja.querySelectorAll('button, a.btn, input[type=submit], input[type=button]')].map(desc),
        conceptos: [...caja.querySelectorAll('li, .list-group-item, [data-concepto], [data-id], option')].map(desc).filter(x => x.t),
        campos: [...caja.querySelectorAll('input, select, textarea')].map(desc),
      };
    });
    log('F4 modal:', modal.modal);
    trozos('botones', modal.botones);
    trozos('conceptos', modal.conceptos);
    trozos('campos', modal.campos);
    const scripts = await page.evaluate(() => [...document.scripts].map(s => s.src || s.textContent).filter(t => /gasto/i.test(t)).map(t => t.length > 200 && !/^http/.test(t) ? t.match(/[^;{}]*gasto[^;{}]*/gi)?.slice(0, 40) : t));
    trozos('scripts', scripts);
  } finally {
    await browser.close().catch(() => {});
  }
  log('Recorrido 4 terminado.');
}

// Recorrido 5 (solo lectura): formulario «Nueva factura de compra». Agrega una fila vacía y escribe en el
// buscador de productos para ver la lista, pero NUNCA toca «Registrar compra»; cierra sin guardar.
async function correrCompra() {
  log('Recorrido 5 (solo lectura): factura de compra…');
  const { browser, page } = await monitor.crearSesionPOS();
  const base = monitor.BASE || 'https://pos.vectorpos.com.co';
  const esperar = ms => new Promise(r => setTimeout(r, ms));
  const trozos = (t, x) => { const s = typeof x === 'string' ? x : JSON.stringify(x); for (let i = 0; i < s.length; i += 800) log(`F5 ${t} [${i / 800 | 0}]`, s.slice(i, i + 800)); };
  const describir = () => page.evaluate(() => {
    const vis = el => !!(el.offsetParent || el.getClientRects().length);
    const d = el => ({ tag: el.tagName, id: el.id || undefined, n: el.name || undefined, type: el.type || undefined, cls: (el.className || '').toString().slice(0, 50) || undefined,
      t: (el.innerText || el.value || el.placeholder || '').trim().replace(/\s+/g, ' ').slice(0, 50) || undefined,
      data: Object.keys(el.dataset || {}).map(k => k + '=' + String(el.dataset[k]).slice(0, 30)).join(',') || undefined,
      onclick: (el.getAttribute('onclick') || el.getAttribute('onchange') || '').slice(0, 90) || undefined, vis: vis(el) || undefined,
      op: el.tagName === 'SELECT' ? [...el.options].map(o => o.value + '=' + o.text).slice(0, 15).join('|') : undefined });
    const main = document.querySelector('form#frmFactura, form[id*=actura], .content, main, body');
    return {
      campos: [...document.querySelectorAll('input, select, textarea')].filter(e => e.type !== 'hidden' || /factura|compra|prov|pago|medio/i.test(e.name + e.id)).map(d),
      botones: [...document.querySelectorAll('button, a.btn, input[type=button], input[type=submit]')].filter(vis).map(d),
      filas: [...document.querySelectorAll('table')].filter(vis).map(t => t.outerHTML.replace(/\s+/g, ' ').slice(0, 1600)),
      modales: [...document.querySelectorAll('.modal')].map(m => m.id + ':' + (m.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 300)),
      main: !!main,
    };
  });
  try {
    // 1. Historial de compras y el detalle de la última (solo «ver»)
    await page.goto(`${base}/index.php?r=compras/facturas`, { waitUntil: 'networkidle2', timeout: 25000 });
    await esperar(800);
    const enlaces = await page.evaluate(() => [...document.querySelectorAll('table a, table button')].map(a => ({ t: (a.innerText || a.title || '').trim().slice(0, 30), href: a.getAttribute('href'), onclick: (a.getAttribute('onclick') || '').slice(0, 100), cls: (a.className || '').toString().slice(0, 40), data: Object.keys(a.dataset || {}).map(k => k + '=' + a.dataset[k]).join(',') })));
    trozos('enlaces facturas', enlaces);
    const ver = enlaces.filter(e => e.href && /ver|view|detalle|factura/i.test(e.href) && !PELIGRO.test(e.href + e.t)).pop();
    if (ver) {
      await page.goto(new URL(ver.href, base).href, { waitUntil: 'networkidle2', timeout: 25000 });
      await esperar(1000);
      log('F5 detalle url', page.url());
      trozos('detalle tabla', await leerTabla(page, 60));
    }
    // 2. Formulario nuevo
    await page.goto(`${base}/index.php?r=compras/nuevaFactura&idSyA=A21431100100001`, { waitUntil: 'networkidle2', timeout: 25000 });
    await esperar(1500);
    trozos('form', await describir());
    const scripts = await page.evaluate(() => [...document.scripts].filter(s => !s.src).map(s => s.textContent).join('\n')
      .split('\n').map(l => l.trim()).filter(l => /function |\$\.(get|post|ajax)|url:|r=compras|\.on\(|#\w+/.test(l)).slice(0, 220).join('\n'));
    trozos('scripts', scripts);
    // 3. «Agregar producto» o «Nueva fila» (solo agrega una fila en pantalla) y buscar un producto
    for (const b of ['Agregar producto', 'Nueva fila']) {
      const ok = await clicExacto(page, b);
      await esperar(1500);
      log(`F5 tras «${b}» clic=${ok}`);
      trozos(`tras ${b}`, await describir());
      if (ok) break;
    }
    const buscador = await page.evaluate(() => {
      const vis = el => !!(el.offsetParent || el.getClientRects().length);
      const i = [...document.querySelectorAll('input[type=text], input:not([type])')].filter(vis).find(e => /prod|buscar|insumo|nombre/i.test(e.id + e.name + e.className + e.placeholder) && !/proveedor/i.test(e.id + e.name));
      return i ? (i.id ? '#' + i.id : null) : null;
    });
    log('F5 buscador de producto:', buscador);
    if (buscador) {
      await page.type(buscador, '9PM', { delay: 90 });
      await esperar(2500);
      trozos('opciones 9PM', await page.evaluate(() => [...document.querySelectorAll('ul.ui-autocomplete li, .dropdown-menu.show *, .list-group-item, .tt-suggestion')].filter(e => e.offsetParent).map(e => (e.innerText || '').trim()).filter(Boolean).slice(0, 30)));
      trozos('tras buscar', await describir());
    }
  } finally {
    await browser.close().catch(() => {});
  }
  log('Recorrido 5 terminado (no se guardó nada).');
}

// Recorrido 6 (solo lectura): filas de producto de una factura existente (solo se mira, sin guardar)
// y la fila nueva que crea «Agregar producto» en una factura en blanco (no se guarda).
async function correrCompraFilas() {
  log('Recorrido 6 (solo lectura): filas de la factura de compra…');
  const { browser, page } = await monitor.crearSesionPOS();
  const base = monitor.BASE || 'https://pos.vectorpos.com.co';
  const esperar = ms => new Promise(r => setTimeout(r, ms));
  const trozos = (t, x) => { const s = (typeof x === 'string' ? x : JSON.stringify(x)).replace(/\s*\n\s*/g, ' ⏎ '); for (let i = 0; i < s.length; i += 700) log(`F6 ${t} [${i / 700 | 0}]`, s.slice(i, i + 700)); };
  const filas = () => page.evaluate(() => {
    const t = document.querySelector('#tEditarFactura tbody');
    if (!t) return { n: 0 };
    const rows = [...t.rows];
    return {
      n: rows.length,
      html: rows.slice(0, 2).map(r => r.outerHTML.replace(/\s+/g, ' ').slice(0, 2500)),
      valores: rows.slice(0, 25).map(r => [...r.querySelectorAll('input, select')].map(e => `${e.name || e.id || e.className.toString().slice(0, 20)}=${e.tagName === 'SELECT' ? e.options[e.selectedIndex]?.text : e.value}`).join(' ; ')),
      total: document.querySelector('#tEditarFacturaTotales')?.innerText.replace(/\s+/g, ' '),
    };
  });
  try {
    await page.goto(`${base}/index.php?r=compras/editarFactura&idFactura=10122026&idSyA=A21431100100001&tercero=504&fecha=2026-12-11`, { waitUntil: 'networkidle2', timeout: 25000 });
    await esperar(2500);
    trozos('existente', await filas());
    trozos('cabecera existente', await page.evaluate(() => ({ prov: document.querySelector('#txtProveedor')?.value, fact: document.querySelector('#idFactura')?.value, medio: document.querySelector('#medioPago')?.value })));
    // Factura en blanco: «Agregar producto» y ver la fila (no se guarda)
    await page.goto(`${base}/index.php?r=compras/nuevaFactura&idSyA=A21431100100001`, { waitUntil: 'networkidle2', timeout: 25000 });
    await esperar(1500);
    const js = await page.evaluate(() => [...document.scripts].filter(s => !s.src).map(s => s.textContent).join('\n'));
    const trozosJs = ['btnNuevaFila', 'btnGrabarFactura', 'agregarFila', 'autocomplete', 'nuevaFila', 'guardar', 'medida', 'ajax', 'url'].flatMap(k => {
      const out = []; let i = -1; while ((i = js.indexOf(k, i + 1)) >= 0 && out.length < 3) out.push(js.slice(Math.max(0, i - 150), i + 450)); return out.map(x => `«${k}» ${x}`);
    });
    for (const [n, x] of trozosJs.entries()) trozos(`js${n}`, x);
    await page.click('#btnNuevaFila');
    await esperar(3000);
    trozos('nueva fila', await filas());
    trozos('modal', await page.evaluate(() => { const m = document.querySelector('#dlgFactura'); return m ? { visible: !!(m.offsetParent || m.classList.contains('show')), html: m.innerHTML.replace(/\s+/g, ' ').slice(0, 2000) } : null; }));
    const inp = await page.$('#tEditarFactura tbody input[type=text], #tEditarFactura tbody input:not([type])');
    if (inp) {
      await inp.type('9PM', { delay: 90 });
      await esperar(2500);
      trozos('opciones 9PM', await page.evaluate(() => [...document.querySelectorAll('ul.ui-autocomplete li')].filter(e => e.offsetParent).map(e => e.innerText.trim()).slice(0, 20)));
    }
  } finally {
    await browser.close().catch(() => {});
  }
  log('Recorrido 6 terminado (no se guardó nada).');
}

// Recorrido 7 (solo lectura): cómo funciona la pantalla «Vender» de app.vectorpos.com.co.
// NO toca productos, mesas ni botones de cobrar: solo lee el HTML y el código de la página.
async function correrVenta() {
  log('Recorrido 7 (solo lectura): pantalla de venta…');
  const { browser } = await monitor.crearSesionPOS();
  const trozos = (t, x) => { const s = (typeof x === 'string' ? x : JSON.stringify(x)).replace(/\s*\n\s*/g, ' ⏎ '); for (let i = 0; i < Math.min(s.length, 14000); i += 700) log(`V7 ${t} [${i / 700 | 0}]`, s.slice(i, i + 700)); };
  try {
    const app = await browser.newPage();
    await app.setViewport({ width: 1366, height: 900 });
    const pedidos = [];
    app.on('request', (r) => { if (r.resourceType() === 'xhr' || r.resourceType() === 'fetch') pedidos.push(`${r.method()} ${r.url().replace(/^https:\/\/app\.vectorpos\.com\.co/, '')}`); });
    await monitor._loginApp(app, process.env.VECTORPOS_USER, process.env.VECTORPOS_PASS);
    await app.goto('https://app.vectorpos.com.co/', { waitUntil: 'networkidle2', timeout: 30000 }).catch(() => {});
    await new Promise(r => setTimeout(r, 3500));
    trozos('pedidos al cargar', [...new Set(pedidos)].slice(0, 60));

    // Panel de la cuenta, mesas/mostradores y el botón de un producto (sin hacer clic)
    trozos('estructura', await app.evaluate(() => {
      const corto = (el, n = 1800) => el ? el.outerHTML.replace(/\s+/g, ' ').slice(0, n) : null;
      const prod = [...document.querySelectorAll('button, a, div, span')].find(e => /SINGLER COLOR 30ML/.test(e.textContent || '') && e.children.length < 4);
      const ids = [...document.querySelectorAll('[id]')].map(e => `${e.tagName.toLowerCase()}#${e.id}${e.offsetParent ? '' : '(oculto)'}`);
      return {
        url: location.href,
        ids: ids.filter(i => /cuenta|pedido|orden|factur|pag|cobr|total|mesa|mostr|venta|carr|detalle|cliente|medio|efect|vuelt|cambio|dlg|modal|btn/i.test(i)).slice(0, 160),
        producto: corto(prod?.closest('button, a, [onclick]') || prod, 1200),
        mesas: [...document.querySelectorAll('*')].filter(e => /^MOSTRADOR \d/.test((e.textContent || '').trim()) && e.children.length === 0).slice(0, 3).map(e => corto(e.parentElement, 600)),
      };
    }));

    // Paneles de la cuenta y la vista de cobro (ocultos; solo se lee su HTML)
    trozos('paneles', await app.evaluate(() => Object.fromEntries(['opcionesPedido', 'totalesCuenta', 'tablaPedido', 'vistaPagar', 'nombreMesa', 'factura', 'dlgPedidoNuevo']
      .map(id => [id, (document.getElementById(id)?.outerHTML || '').replace(/\s+/g, ' ').slice(0, 2600)]))));
    // Botón de un producto: se filtra la categoría ENVASE (solo filtra la lista, no agrega nada)
    await clicTexto(app, 'ENVASE');
    await new Promise(r => setTimeout(r, 1500));
    trozos('boton producto', await app.evaluate(() => {
      const el = [...document.querySelectorAll('*')].filter(e => /SINGLER COLOR 30ML/.test(e.textContent || '')).sort((a, b) => a.textContent.length - b.textContent.length)[0];
      let b = el; for (let i = 0; i < 4 && b && !b.onclick && !b.getAttribute?.('onclick') && b.tagName !== 'BUTTON'; i++) b = b.parentElement;
      return { el: el?.outerHTML.slice(0, 600), boton: b?.outerHTML.replace(/\s+/g, ' ').slice(0, 1200), padre: b?.parentElement?.outerHTML.replace(/\s+/g, ' ').slice(0, 800) };
    }));

    // Ventanas de cobro (ya están en el HTML aunque estén ocultas)
    trozos('ventanas', await app.evaluate(() => [...document.querySelectorAll('.modal, [role=dialog], .ui-dialog, [id^=dlg], [id*=Pago], [id*=pago], [id*=Cobr], [id*=Factur]')]
      .map(m => ({ id: m.id, clase: String(m.className).slice(0, 60), texto: (m.innerText || m.textContent || '').replace(/\s+/g, ' ').slice(0, 300),
        campos: [...m.querySelectorAll('input, select, button')].map(e => `${e.tagName.toLowerCase()}#${e.id || ''}.${String(e.className).slice(0, 25)}[${e.name || ''}]${e.type ? ':' + e.type : ''}=${(e.innerText || e.value || '').trim().slice(0, 25)}`).slice(0, 40) }))
      .filter(m => /pag|cobr|factur|efectivo|medio|total|cliente|cuenta/i.test(m.id + m.texto)).slice(0, 12)));

    // Código de la página: funciones y direcciones que agregan productos, cobran o facturan
    const codigo = await app.evaluate(async () => {
      const propios = [...document.scripts].filter(s => !s.src).map(s => s.textContent);
      const externos = [];
      const fuentes = [...new Set([...[...document.scripts].map(s => s.src), ...performance.getEntriesByType('resource').map(r => r.name)])]
        .filter(u => u && u.includes(location.host) && /\.js/.test(u) && !/font-awesome|jquery(\.ui|\.number|-ui)?(\.min)?\.js|popper|bootstrap|push\.min|dknotus/.test(u));
      for (const u of fuentes.slice(0, 60)) {
        const s = { src: u };
        try { externos.push(`/* ${s.src} */\n` + await (await fetch(s.src)).text()); } catch { /* nada */ }
      }
      return { propios: propios.join('\n'), externos: externos.join('\n'), archivos: fuentes };
    });
    trozos('archivos js', codigo.archivos);
    const js = codigo.propios + '\n' + codigo.externos;
    const rutas = [...new Set((js.match(/index\.php\?r=[\w/]+|r=[\w]+\/[\w]+/g) || []))];
    trozos('rutas', rutas.slice(0, 300));
    // Alrededor de cada ruta que escribe (guardar pedido, facturar, pagar, agregar)
    const escribe = rutas.filter(r => /comandas|pedido|factur|pag|cobr|venta|mesa|item|agreg|guard|grab|cerr/i.test(r) && !/get|imprimir|excel|print/i.test(r));
    trozos('rutas que escriben', escribe);
    for (const r of escribe.filter(r => /grabarComanda|pagarComanda|pos2fe|emitirFE/.test(r))) {
      const i = js.indexOf(r.replace(/^index\.php\?/, ''));
      if (i >= 0) trozos(`ruta ${r}`, js.slice(Math.max(0, i - 900), i + 900));
    }
    // Configuración de la sucursal (GET de solo lectura): medios de pago y banderas de factura electrónica
    trozos('config', await app.evaluate(async () => {
      const d = JSON.parse(await (await fetch('?r=config/getAll')).text());
      const lista = d.lista || {};
      return {
        mediosPago: (d.mediosPago || []).map(m => ({ id: m.id ?? m.idMedioPago, nombre: m.nombre, visible: m.visible, tipo: m.tipo })),
        banderas: Object.fromEntries(Object.entries(lista).filter(([k]) => /FE|FACT|ELECTR|NUMERA|ALEGRA|DIAN|MOSTR|MESA|PROPINA|IMPRI|VENDED|CAJA/i.test(k)).slice(0, 80)),
      };
    }));
    const claves = ['pagarComanda', 'pos2fe', 'alegra/emitirFE', 'getMostradorPendiente', 'pedido.push', 'function agregar', 'function seleccionarProducto', 'function pagar', 'numeracion:', 'function mostrarPagar', 'function cargarPagar'];
    for (const k of claves) {
      let i = -1, n = 0;
      while ((i = js.indexOf(k, i + 1)) >= 0 && n < 3) { trozos(`js «${k}» ${n}`, js.slice(Math.max(0, i - 1500), i + 1500)); n++; }
    }
  } finally {
    await browser.close().catch(() => {});
  }
  log('Recorrido 7 terminado (no se tocó nada).');
}

// Recorrido 8: ENSAYO de venta con candado. Arma una cuenta en el navegador de Chu para ver cómo se
// cambian cantidades y cómo es la pantalla de pago. El candado es una LISTA BLANCA: solo salen lecturas
// (GET cuya acción empieza por get/ver/vista/mapa y archivos estáticos). Todo lo demás —guardar, pagar,
// imprimir, websockets— se corta antes de salir. Al final se cierra el navegador: la cuenta se pierde.
function esLecturaSegura(metodo, url) {
  if (metodo !== 'GET') return false;
  if (/^http:\/\/localhost/.test(url)) return false;
  const r = (url.match(/[?&]r=([\w/]+)/) || [])[1];
  if (!r) return !/[?&]r=/.test(url);
  const accion = r.split('/').pop();
  return /^(get|ver|vista|mapa)/i.test(accion) && !/imprim|print/i.test(r);
}
async function correrEnsayoVenta() {
  log('Recorrido 8: ensayo de venta con candado (nada se guarda)…');
  const { browser } = await monitor.crearSesionPOS();
  const trozos = (t, x) => { const s = (typeof x === 'string' ? x : JSON.stringify(x)).replace(/\s*\n\s*/g, ' ⏎ '); for (let i = 0; i < Math.min(s.length, 9800); i += 700) log(`V8 ${t} [${i / 700 | 0}]`, s.slice(i, i + 700)); };
  const esperar = ms => new Promise(r => setTimeout(r, ms));
  const bloqueados = [], pasaron = [];
  try {
    const app = await browser.newPage();
    await app.setViewport({ width: 1366, height: 900 });
    await monitor._loginApp(app, process.env.VECTORPOS_USER, process.env.VECTORPOS_PASS);
    // ── Candado ──
    await app.evaluateOnNewDocument(() => {
      window.WebSocket = function () { throw new Error('candado: sin websockets'); };
      if (navigator.sendBeacon) navigator.sendBeacon = () => false;
    });
    await app.setRequestInterception(true);
    app.on('request', (r) => {
      const u = r.url();
      const ruta = (u.match(/r=([\w/]+)/) || [])[1] || u.replace(/\?.*/, '').slice(-60);
      if (!esLecturaSegura(r.method(), u)) { bloqueados.push(`${r.method()} ${ruta}`); return r.abort('blockedbyclient'); }
      if (/xhr|fetch/.test(r.resourceType())) pasaron.push(ruta);
      r.continue();
    });
    app.on('dialog', d => d.dismiss().catch(() => {}));
    await app.goto('https://app.vectorpos.com.co/', { waitUntil: 'networkidle2', timeout: 30000 }).catch(() => {});
    await esperar(4000);

    // 1) Buscar y elegir ENVASE SINGLER COLOR 30ML en la lista que sale bajo el buscador
    const buscar = async (texto) => {
      await app.click('#txtBuscador', { clickCount: 3 }).catch(() => {});
      await app.type('#txtBuscador', texto, { delay: 60 });
      await esperar(2000);
    };
    // Elige en el menú del autocompletado la opción cuyo nombre es EXACTO (clic real con el ratón)
    const elegir = async (nombre) => {
      const items = await app.$$('ul.ui-autocomplete li.ui-menu-item');
      const textos = [];
      for (const it of items) {
        const t = await it.evaluate(e => (e.querySelector('.flex-column')?.childNodes[0]?.textContent || e.innerText || '').trim());
        textos.push(t);
        if (t === nombre) { await it.click(); return { elegido: t, opciones: textos }; }
      }
      return { elegido: null, opciones: textos };
    };
    const ver = () => app.evaluate(() => ({
      filas: [...document.querySelectorAll('#tablaPedido tbody tr')].map(tr => tr.outerHTML.replace(/\s+/g, ' ').slice(0, 900)),
      totales: (document.getElementById('totalesCuenta')?.innerText || '').replace(/\s+/g, ' '),
      opciones: [...document.querySelectorAll('#opcionesPedido button, #opcionesPedido a')].map(b => `${b.tagName}#${b.id}.${b.className}|${(b.innerText || b.title || '').trim()}`),
      ventanas: [...document.querySelectorAll('.modal.show, .ui-dialog')].filter(e => getComputedStyle(e).display !== 'none').map(e => (e.innerText || '').replace(/\s+/g, ' ').slice(0, 300)),
    }));
    const modalVisible = () => app.evaluate(() => [...document.querySelectorAll('.modal.show, .ui-dialog')].filter(e => getComputedStyle(e).display !== 'none').map(e => e.outerHTML.replace(/\s+/g, ' ').slice(0, 2400)));
    // Lista de precios: elige la opción «Base»
    const elegirBase = async () => {
      const html = await modalVisible();
      const ok = await app.evaluate(() => {
        const m = [...document.querySelectorAll('.modal.show')].find(e => /LISTA DE PRECIOS/i.test(e.innerText || ''));
        if (!m) return 'sin ventana';
        const b = [...m.querySelectorAll('button, a, li, tr, div')].filter(e => /^\s*Base\b/i.test(e.innerText || '')).sort((x, y) => x.innerText.length - y.innerText.length)[0];
        if (!b) return 'sin opción Base';
        b.setAttribute('data-chu', 'base'); return 'ok:' + b.outerHTML.replace(/\s+/g, ' ').slice(0, 300);
      });
      if (ok.startsWith('ok')) await app.click('[data-chu="base"]').catch(() => {});
      await app.waitForFunction(() => !document.querySelector('.modal.show, .modal-backdrop'), { timeout: 6000 }).catch(() => {});
      await esperar(300);
      return { html, ok };
    };
    await buscar('SINGLER COLOR');
    trozos('elige singler', await elegir('ENVASE SINGLER COLOR 30ML'));
    await esperar(1200);
    trozos('lista precios singler', await elegirBase());
    await buscar('9PM');
    trozos('elige 9PM', await elegir('9PM'));
    await esperar(1200);
    trozos('lista precios 9PM', await elegirBase());

    // ¿Qué tapa los botones? (elemento que recibe el clic en el centro del botón)
    const tapa = (sel) => app.evaluate((q) => { const b = document.querySelector(q); if (!b) return 'no existe'; const r = b.getBoundingClientRect(); const e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { rect: [r.x, r.y, r.width, r.height].map(Math.round), recibe: e ? `${e.tagName}#${e.id}.${String(e.className).slice(0, 60)}` : null, mismo: e === b || b.contains(e) }; }, sel);
    trozos('tapa +', await tapa('#tablaPedido tbody tr:last-child button.addCant'));
    // Cantidad con clic directo: botón del medio → teclado
    await app.evaluate(() => document.querySelector('#tablaPedido tbody tr:last-child button.btnCantidad:not(.addCant):not(.delCant)')?.click());
    const abrio = await app.waitForSelector('#cantidad .modal.show input.form-control', { visible: true, timeout: 5000 }).then(() => true).catch(() => false);
    trozos('teclado abrió', abrio);
    if (abrio) {
      await app.evaluate(() => {
        const m = document.querySelector('#cantidad .modal.show');
        for (const d of ['3', '0', 'Enter']) [...m.querySelectorAll('button.teclado')].find(b => String(b.dataset.dato) === d)?.click();
      });
    } else {
      trozos('mas directo', await app.evaluate(() => { const b = document.querySelector('#tablaPedido tbody tr:last-child button.addCant'); b?.click(); return document.querySelector('#tablaPedido tbody tr:last-child button.btnCantidad:not(.addCant):not(.delCant)')?.innerText; }));
    }
    await app.waitForFunction(() => !document.querySelector('.modal.show, .modal-backdrop'), { timeout: 5000 }).catch(() => {});
    await esperar(600);
    trozos('tras cantidad', await app.evaluate(() => ({
      filas: [...document.querySelectorAll('#tablaPedido tbody tr')].map(tr => [...tr.querySelectorAll('button.btnCantidad:not(.addCant):not(.delCant), td:nth-child(2), button.btnValor')].map(e => e.innerText.trim()).join(' | ')),
      totales: (document.getElementById('totalesCuenta')?.innerText || '').replace(/\s+/g, ' '),
    })));

    // Cobro con clics directos: Pagar → BANCOLOMBIA → Total Pagar → Enter del teclado de pago. NO el botón final.
    await app.evaluate(() => [...document.querySelectorAll('#opcionesPedido button')].find(x => /^\s*Pagar\s*$/i.test(x.innerText))?.click());
    await app.waitForFunction(() => [...document.querySelectorAll('#vistaPagar .bntMp')].some(b => b.offsetParent), { timeout: 12000 }).catch(e => trozos('espera vista', e.message));
    trozos('tapa medio', await tapa('#vistaPagar #mpbtn4'));
    const paso = async (nombre, fn) => { await app.evaluate(fn); await esperar(900); trozos(nombre, await app.evaluate(() => ({ texto: (document.getElementById('vistaPagar')?.innerText || '').replace(/\s+/g, ' ').slice(0, 500), finales: [...document.querySelectorAll('#vistaPagar button')].filter(b => b.offsetParent && /Pagar en|Pagar\b/i.test(b.innerText) && !/Total Pagar/.test(b.innerText)).map(b => `${b.id}.${b.className}|${b.disabled ? 'desact' : 'act'}|${b.innerText.replace(/\s+/g, ' ')}`), lista: (document.getElementById('listaPago')?.innerText || '').replace(/\s+/g, ' ').slice(0, 300) }))); };
    await paso('tras medio', () => [...document.querySelectorAll('#vistaPagar .bntMp')].find(b => b.offsetParent && /BANCOLOMBIA/i.test(b.innerText))?.click());
    await paso('tras total', () => [...document.querySelectorAll('#vistaPagar #btnTotalPagar')].find(b => b.offsetParent)?.click());
    await paso('tras enter', () => [...document.querySelectorAll('#vistaPagar button')].find(b => b.offsetParent && /^keyBtnEnter/.test(b.id))?.click());
  } finally {
    trozos('BLOQUEADOS (no salieron)', bloqueados);
    trozos('lecturas que pasaron', [...new Set(pasaron)]);
    await browser.close().catch(() => {});
  }
  log('Recorrido 8 terminado: no se guardó, cobró ni imprimió nada.');
}

// Recorrido 9 (solo lectura, con candado): cómo se registra un ajuste o conteo de inventario en VectorPOS.
// Candado: solo salen GET que no suenen a guardar/borrar; todo POST/PUT/DELETE y websockets se cortan.
const ESCRITURA = /guardar|grabar|save|store|update|delete|borrar|elimin|anular|ajustar|aplicar|procesar|registrar|insert|crear\b|create|confirm|aprobar|imprim|print/i;
/** Candado de solo lectura: solo GET que no suenen a escribir; corta POST/PUT/DELETE, localhost y websockets. */
async function ponerCandado(pg, bloqueados = []) {
  await pg.evaluateOnNewDocument(() => { window.WebSocket = function () { throw new Error('candado'); }; if (navigator.sendBeacon) navigator.sendBeacon = () => false; });
  await pg.setRequestInterception(true);
  pg.on('request', (r) => {
    const u = r.url(); const ruta = (u.match(/[?&]r=([\w/]+)/) || [])[1] || '';
    if (r.method() === 'GET' && !/^http:\/\/localhost/.test(u) && !ESCRITURA.test(ruta)) return r.continue();
    bloqueados.push(`${r.method()} ${ruta || u.slice(0, 80)}`);
    r.abort('blockedbyclient');
  });
}
async function correrAjuste() {
  log('Recorrido 9: pantallas de ajuste/conteo de inventario (solo lectura, con candado)…');
  const { browser, page } = await monitor.crearSesionPOS();
  const base = monitor.BASE || 'https://pos.vectorpos.com.co';
  const esperar = ms => new Promise(r => setTimeout(r, ms));
  const trozos = (t, x) => { const s = (typeof x === 'string' ? x : JSON.stringify(x)); for (let i = 0; i < Math.min(s.length, 6300); i += 700) log(`I9 ${t} [${i / 700 | 0}]`, s.slice(i, i + 700)); };
  const bloqueados = [];
  const candado = pg => ponerCandado(pg, bloqueados);
  try {
    await candado(page);
    // Menú del back office: todo lo que hable de inventario
    await page.goto(`${base}/`, { waitUntil: 'networkidle2', timeout: 30000 }).catch(() => {});
    const menu = (await leerEnlaces(page)).filter(e => /inventar|ajuste|conteo|toma|movinv|movimiento|kardex|existencia|stock|bodega|traslado|insumo/i.test(e.texto + ' ' + e.href));
    trozos('menu', [...new Set(menu.map(m => `${m.seccion ? m.seccion + ' › ' : ''}${m.texto}=${ruta(m.href)}`))]);
    const rutas = [...new Set(['movinv/registro', 'movinv/index', 'movinv/admin', 'inventario/index', 'inventario/conteo', 'inventario/ajuste', 'inventario/admin', 'kardex/index', 'productos/inventario', ...menu.map(m => ruta(m.href)).filter(r => /^[\w-]+\/[\w-]+$/.test(r) && !ESCRITURA.test(r))])].slice(0, 18);
    for (const r of rutas) {
      try {
        await page.goto(`${base}/index.php?r=${r}`, { waitUntil: 'networkidle2', timeout: 25000 });
        await esperar(900);
        if (/login|site\/index$/i.test(page.url()) && r !== 'site/index') { log(`I9 ${r}: redirige a ${page.url()}`); continue; }
        const v = await leerVisible(page);
        trozos(`pantalla ${r}`, { url: page.url(), titulos: v.titulos, campos: v.campos, botones: v.botones.slice(0, 50), tablas: v.tablas, filas: await leerTabla(page, 12) });
        const enlaces = (await leerEnlaces(page)).filter(x => /create|crear|nuevo|agregar|registrar|ajuste|conteo|toma/i.test(x.texto + x.href)).map(x => `${x.texto}=${ruta(x.href)}`);
        if (enlaces.length) trozos(`enlaces ${r}`, [...new Set(enlaces)].slice(0, 20));
      } catch (e) { log(`I9 ${r}: error ${e.message}`); }
    }
    // Abrir (sin guardar) el formulario «Crear registro» de movimientos de inventario
    await page.goto(`${base}/index.php?r=movinv/registro`, { waitUntil: 'networkidle2', timeout: 25000 }).catch(() => {});
    await esperar(800);
    const boton = (await leerVisible(page)).botones.find(b => /crear|nuevo|registrar|agregar/i.test(b));
    if (boton) {
      trozos('boton crear', { boton, detalle: await describirBoton(page, boton) });
      await clicExacto(page, boton);
      await esperar(3500);
      const v = await leerVisible(page);
      trozos('formulario', { url: page.url(), titulos: v.titulos, campos: v.campos, botones: v.botones.slice(0, 40) });
      trozos('forms', (await leerPantalla(page)).forms.map(f => ({ accion: f.accion, metodo: f.metodo, campos: f.campos, botones: f.botones })));
      trozos('scripts', await page.evaluate(() => [...document.scripts].map(s => s.src || '').filter(s => /movinv|inventar|ajuste/i.test(s))));
    }
    // Caja (app): botón Inventario
    const app = await browser.newPage();
    await app.setViewport({ width: 1366, height: 900 });
    await monitor._loginApp(app, process.env.VECTORPOS_USER, process.env.VECTORPOS_PASS);
    await candado(app);
    await app.goto('https://app.vectorpos.com.co/', { waitUntil: 'networkidle2', timeout: 30000 }).catch(() => {});
    await esperar(2500);
    trozos('app boton Inventario', await describirBoton(app, 'Inventario'));
    await clicExacto(app, 'Inventario');
    await esperar(4000);
    const pags = await browser.pages();
    for (const pg of pags.slice(-2)) {
      const v = await leerVisible(pg).catch(() => null);
      if (v) trozos(`app tras Inventario ${pg.url().slice(0, 80)}`, { titulos: v.titulos, campos: v.campos.slice(0, 30), botones: v.botones.filter(b => !/\$/.test(b)).slice(0, 60), tablas: v.tablas });
    }
  } finally {
    trozos('BLOQUEADOS (no salieron)', [...new Set(bloqueados)].slice(0, 40));
    await browser.close().catch(() => {});
  }
  log('Recorrido 9 terminado: no se guardó ni cambió nada.');
}

// Recorrido 10 (solo lectura, con candado): detalle de «Faltantes y sobrantes» y de los registros de saldo.
async function correrFaltantes() {
  log('Recorrido 10: detalle de faltantes y registros de saldo (solo lectura)…');
  const { browser, page } = await monitor.crearSesionPOS();
  const base = monitor.BASE || 'https://pos.vectorpos.com.co';
  const esperar = ms => new Promise(r => setTimeout(r, ms));
  const trozos = (t, x) => { const s = (typeof x === 'string' ? x : JSON.stringify(x)); for (let i = 0; i < Math.min(s.length, 5600); i += 700) log(`F10 ${t} [${i / 700 | 0}]`, s.slice(i, i + 700)); };
  const bloqueados = [];
  await ponerCandado(page, bloqueados);
  // Enlaces/acciones de cada fila de la tabla principal (botones «Ver» sin texto)
  const accionesFilas = () => page.evaluate(() => {
    const t = [...document.querySelectorAll('table')].sort((a, b) => b.rows.length - a.rows.length)[0];
    if (!t) return [];
    return [...t.rows].slice(1, 8).map(r => ({
      celdas: [...r.cells].map(c => c.innerText.trim()).join(' | '),
      acciones: [...r.querySelectorAll('a, button, [onclick]')].map(a => ({ href: a.getAttribute('href') || '', onclick: (a.getAttribute('onclick') || '').slice(0, 200), data: JSON.stringify(a.dataset).slice(0, 200), cls: String(a.className).slice(0, 40), title: a.title || '' })),
    }));
  });
  const leerDespues = async (nombre) => {
    await esperar(2500);
    const v = await leerVisible(page);
    trozos(`${nombre} vista`, { url: page.url(), titulos: v.titulos, tablas: v.tablas });
    trozos(`${nombre} filas`, await page.evaluate(() => {
      const vis = el => !!(el.offsetParent || el.getClientRects().length);
      return [...document.querySelectorAll('table')].filter(vis).map(t => [...t.rows].slice(0, 25).map(r => [...r.cells].map(c => c.innerText.trim().replace(/\s+/g, ' ').slice(0, 35)).join(' | ')));
    }));
  };
  try {
    for (const r of ['insumos/faltantes', 'movinv/registro']) {
      await page.goto(`${base}/index.php?r=${r}`, { waitUntil: 'networkidle2', timeout: 25000 });
      await esperar(1000);
      const filas = await accionesFilas();
      trozos(`${r} acciones`, filas);
      // Abrir el «Ver» de las dos primeras filas (solo GET o ventana de lectura)
      for (const [i, f] of filas.slice(0, 2).entries()) {
        const ver = f.acciones.find(a => /ver|view|detalle|eye|search|zoom/i.test(a.href + a.onclick + a.cls + a.title + a.data)) || f.acciones[0];
        if (!ver) continue;
        if (ver.href && !/^#|javascript/i.test(ver.href)) { await page.goto(new URL(ver.href, base).href, { waitUntil: 'networkidle2', timeout: 25000 }).catch(e => log('F10 ir', e.message)); }
        else {
          await page.evaluate((i) => {
            const t = [...document.querySelectorAll('table')].sort((a, b) => b.rows.length - a.rows.length)[0];
            const a = [...t.rows][i + 1].querySelector('a, button, [onclick]'); a?.click();
          }, i);
        }
        await leerDespues(`${r} ver ${i}`);
        await page.goto(`${base}/index.php?r=${r}`, { waitUntil: 'networkidle2', timeout: 25000 }).catch(() => {});
        await esperar(800);
      }
    }
    // Quién modifica: correcciones/movinv y auditoría del mes
    for (const r of ['correcciones/movinv', 'correcciones/index', 'auditoria/index']) {
      await page.goto(`${base}/index.php?r=${r}&fechaInicial=2026-12-01&fechaFinal=2026-12-23`, { waitUntil: 'networkidle2', timeout: 25000 }).catch(() => {});
      await leerDespues(r);
    }
  } finally {
    trozos('BLOQUEADOS', [...new Set(bloqueados)].slice(0, 30));
    await browser.close().catch(() => {});
  }
  log('Recorrido 10 terminado: no se guardó ni cambió nada.');
}

async function correr() {
  log('Recorrido de solo lectura por VectorPOS…');
  const mapa = { fecha: new Date().toISOString(), sitios: [] };
  const { browser, page } = await monitor.crearSesionPOS();
  try {
    mapa.sitios.push(await recorrerSitio(page, monitor.BASE || 'https://pos.vectorpos.com.co', 'POS'));
    // Segunda parte: app.vectorpos.com.co (caja / ventas), con su propio inicio de sesión
    if (monitor._loginApp) {
      const app = await browser.newPage();
      await app.setViewport({ width: 1280, height: 800 });
      try {
        await monitor._loginApp(app, process.env.VECTORPOS_USER, process.env.VECTORPOS_PASS);
        await new Promise(r => setTimeout(r, 2500));
        mapa.sitios.push(await recorrerSitio(app, 'https://app.vectorpos.com.co', 'APP'));
      } catch (e) { log('APP: no pude entrar —', e.message); }
    }
  } finally {
    await browser.close().catch(() => {});
  }
  log('Recorrido terminado.');
  return mapa;
}

// Recorrido 10 (solo lectura, con candado): ¿dónde muestra VectorPOS cada ticket con sus productos?
// Lista el menú de ventas/facturas y abre esas pantallas para un día, mostrando columnas y pocas filas.
async function correrTickets(fecha) {
  log(`Recorrido 10: tickets del ${fecha} (solo lectura, con candado)…`);
  const { browser, page } = await monitor.crearSesionPOS();
  const base = monitor.BASE || 'https://pos.vectorpos.com.co';
  const ID = process.env.VECTORPOS_ID || 'A21431100100001';
  const esperar = ms => new Promise(r => setTimeout(r, ms));
  const trozos = (t, x) => { const s = (typeof x === 'string' ? x : JSON.stringify(x)); for (let i = 0; i < Math.min(s.length, 4200); i += 700) log(`T10 ${t} [${i / 700 | 0}]`, s.slice(i, i + 700)); };
  const bloqueados = [];
  try {
    await ponerCandado(page, bloqueados);
    await page.goto(`${base}/`, { waitUntil: 'networkidle2', timeout: 30000 }).catch(() => {});
    const TEMA = /venta|factur|ticket|tiquet|document|detalle|comprob|recibo|pedido|cuenta|cierre|kardex|movimiento|anulac|correcc/i;
    const menu = (await leerEnlaces(page)).filter(e => TEMA.test(e.texto + ' ' + e.href));
    trozos('menu', [...new Set(menu.map(m => `${m.seccion ? m.seccion + ' › ' : ''}${m.texto}=${ruta(m.href)}`))]);
    const SEGURAS = ['ventas%2Fcierres', 'correcciones/index'];
    const rutas = [...new Set([
      ...menu.map(m => ruta(m.href)).filter(r => /^[\w%-]+\/[\w%-]+$/.test(r) && (SEGURAS.includes(r) || (!ESCRITURA.test(r) && !PELIGRO.test(r)))),
      'ventas/facturas', 'ventas/documentos', 'ventas/detallado', 'ventas/detalle', 'ventas/index', 'facturacion/index', 'kardex/index', ...SEGURAS,
    ])].slice(0, 22);
    for (const r of rutas) {
      try {
        await page.goto(`${base}/index.php?r=${r}&idSyA=${ID}&fechaInicial=${fecha}&fechaFinal=${fecha}`, { waitUntil: 'networkidle2', timeout: 25000 });
        await page.waitForFunction(() => document.querySelectorAll('table tr').length > 1, { timeout: 8000 }).catch(() => {});
        await esperar(800);
        if (/login/i.test(page.url())) { log(`T10 ${r}: pide login`); continue; }
        const v = await leerVisible(page);
        trozos(`pantalla ${r}`, { url: page.url().replace(/idSyA=[^&]+/, 'idSyA=…'), titulos: v.titulos, campos: v.campos.slice(0, 20), botones: v.botones.slice(0, 25), tablas: v.tablas, filas: await leerTabla(page, 6) });
      } catch (e) { log(`T10 ${r}: error ${e.message}`); }
    }
  } finally {
    await browser.close().catch(() => {});
    log(`T10 bloqueados por el candado: ${JSON.stringify([...new Set(bloqueados)].slice(0, 30))}`);
  }
}

module.exports = { correrTickets, ESCRITURA, ponerCandado, correrFaltantes, correrSaldo, correrSaldoReal, correrAjuste, esLecturaSegura, correr, correrVenta, correrEnsayoVenta, correrCaja, correrFormularios, correrGasto, correrCompra, correrCompraFilas, leerPantalla, leerVisible };
