# Inventario — Fase 1: vigilar pérdidas que VectorPOS ya registra · Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cada noche Chu lee de VectorPOS (solo lectura) los faltantes/sobrantes de los conteos, las anulaciones y los registros de saldo, y avisa al dueño de lo nuevo (Telegram, «Chu te avisa» en la web, voz), con el acumulado del mes en pesos.

**Architecture:** `perdidas.js` tiene la lógica pura: convertir filas de tablas en objetos, comparar con el estado guardado, armar los mensajes. Se prueba con `node:test` sin navegador. `perdidas-pos.js` lee las tablas de VectorPOS con Puppeteer bajo el candado de solo lectura del Recorrido 9. Un cron nocturno une las dos partes y guarda el estado en `db.guardarConfig('perdidas_estado')`. `asistente.briefing()` agrega un bloque `perdidas` que la web muestra.

**Tech Stack:** Node 22 (CommonJS), `node:test` + `node:assert/strict`, Puppeteer (vía `monitor-pos.crearSesionPOS`), `node-cron` con `timezone: 'America/Bogota'`, PostgreSQL vía `database.js` (`leerConfig`/`guardarConfig`), front-end vanilla en `web-clientes/web/js`.

**Spec:** `docs/superpowers/specs/2026-12-23-inventario-conteo-design.md` (sección «Fase 1»). La Fase 2 (conteo en la web con sorpresas) tendrá su propio plan.

## Global Constraints

- Solo lectura en VectorPOS: toda página se abre con el candado (`ESCRITURA` de `explorar-pos.js`). Se corta cualquier método que no sea GET, localhost y websockets.
- Rutas, con idSyA tomado de la sesión:
  - `insumos/faltantes&fechaInicial=AAAA-MM-DD&fechaFinal=AAAA-MM-DD` — resumen.
  - `insumos/detalleFaltantes&fecha=AAAA-MM-DD&idSyA=…` — detalle.
  - `correcciones/index&fechaInicial=…&fechaFinal=…` — anulaciones.
  - `movinv/registro&fechaInicial=…&fechaFinal=…` — registros de saldo.
- Columnas del detalle: `Codigo|Nombre|Cnt|Concepto|Costo|Usuario|Sucursal|Ver`.
- Columnas de las anulaciones: `Fecha|Hora registro|Hora corrección|Mesa|Producto|Cantidad|Valor|Factura|Registrado por|Anulado por|Tipo|Motivo|Sucursal|Detalle`.
- Columnas de los registros: `Fecha|Items|Sucursal|Ver|Modificar|Eliminar`.
- Los números vienen en formato colombiano: `253.151,49` = 253151.49; `99.086` = 99086.
- Textos al dueño en español, con pesos `$489.760` (`pesos()` de `registros._util`) y la voz con `pesosHablados()` de `asistente.js`.
- Commits con las líneas de atribución de la sesión; ningún identificador de modelo en el código.

## Review Focus

1. **Primera corrida:** no debe mandar una alerta por cada faltante viejo. Se guarda como base y se envía un solo resumen del mes. Prueba en Task 1 (`compararEstado(null, actual)`) y en Task 3.
2. **Lectura fallida o tabla vacía por error de sesión:** no debe anunciar «registro borrado». Si la lectura falla o trae 0 registros cuando antes había, no se compara. Prueba en Task 1.
3. **Detalle que cambia en la misma fecha** (alguien modifica el registro): se avisa como «cambió», no como faltante nuevo duplicado. Prueba en Task 1.
4. **Cambio de mes:** el acumulado solo suma fechas del mes en curso, y la lectura cubre del día 1 del mes anterior a hoy, para cubrir el cierre de mes. Prueba en Task 1 (`resumenMes`).
5. **Números con punto de miles sin decimales y celdas vacías** (`""`, `"0"`). Prueba en Task 1 (`numeroCO`).

---

### Task 1: Lógica pura de pérdidas (`perdidas.js`)

**Files:**
- Create: `perdidas.js`
- Test: `test/perdidas.test.js`

**Interfaces:**
- Produces:
  - `numeroCO(s: string) -> number`
  - `parsearDetalle(fecha: string, filas: string[][]) -> Linea[]`, donde
    `Linea = { fecha, codigo, nombre, cantidad: number, concepto: 'Faltante'|'Sobrante', costo: number, usuario }`.
  - `parsearAnulaciones(filas: string[][]) -> Anulacion[]`, donde
    `Anulacion = { fecha, hora, producto, cantidad: number, valor: number, factura, registro, anulo, tipo, motivo }`.
  - `parsearRegistros(filas: string[][]) -> Registro[]`, donde `Registro = { fecha, items: number }`.
  - `armarEstado({ lineas, anulaciones, registros, leidoOk: boolean }) -> Estado`, donde
    `Estado = { at: number, lineas: Record<clave, Linea>, anulaciones: Record<clave, Anulacion>, registros: Record<fecha, Registro>, leidoOk }`.
    - Clave de línea: `${fecha}|${codigo}|${concepto}`.
    - Clave de anulación: `${fecha}|${hora}|${factura}|${producto}`.
  - `compararEstado(previo: Estado|null, actual: Estado) -> Cambios`, donde
    `Cambios = { primeraVez: boolean, faltantesNuevos: Linea[], sobrantesNuevos: Linea[], lineasCambiadas: {antes: Linea, ahora: Linea}[], anulacionesNuevas: Anulacion[], registrosBorrados: Registro[], registrosCambiados: {antes, ahora}[] }`.
  - `resumenMes(estado: Estado, mes: 'AAAA-MM') -> { faltante: number, sobrante: number, conteos: number, peores: {nombre, cantidad, costo}[] }`, con `peores` = los 5 de mayor costo.
  - `mensajeCambios(c: Cambios, r: ResumenMes) -> { texto: string, voz: string } | null`. Devuelve `null` si no hay nada que avisar.
- Las filas de entrada son arreglos de celdas (texto) sin la fila de encabezado.

- [ ] **Step 1: Write the failing tests** en `test/perdidas.test.js` (`node:test`, `assert/strict`):
  - `numeroCO`: `'253.151,49'→253151.49`, `'99.086'→99086`, `'0'→0`, `''→0`, `'1.000'→1000`, `'12,5'→12.5`.
  - `parsearDetalle('2026-12-02', [['100000131','ENVASE SINGLER COLOR 30ML','20','Faltante','28.103,50','Admin','PRINCIPAL','']])` da
    `[{fecha:'2026-12-02', codigo:'100000131', nombre:'ENVASE SINGLER COLOR 30ML', cantidad:20, concepto:'Faltante', costo:28103.5, usuario:'Admin'}]`.
  - `parsearAnulaciones` con la fila
    `['2026-12-12','12:03:50','12:03:50','MOSTRADOR 2','RECARGA 30ML','3','13.800','2181','MOISES DE ALBA','Admin','Factura Anulada','Mal facturado','PRINCIPAL','']`
    da `{fecha:'2026-12-12', hora:'12:03:50', producto:'RECARGA 30ML', cantidad:3, valor:13800, factura:'2181', registro:'MOISES DE ALBA', anulo:'Admin', tipo:'Factura Anulada', motivo:'Mal facturado'}`.
  - `parsearRegistros([['2026-12-22','6','PRINCIPAL','','','']])` da `[{fecha:'2026-12-22', items:6}]`.
  - `compararEstado(null, actual)`: `primeraVez === true` y todas las listas vacías (Review Focus 1).
  - Con un estado previo de 1 faltante, un actual con ese mismo más uno nuevo (otra fecha) da `faltantesNuevos.length === 1`, que es el nuevo.
  - Si el previo tiene una línea `2026-12-21|X|Faltante` con cantidad 6 y el actual la tiene con 9: `lineasCambiadas.length === 1` y `faltantesNuevos.length === 0` (Review Focus 3).
  - Si el previo tiene el registro `2026-12-07` y el actual no, con `leidoOk:true` y al menos 1 registro: `registrosBorrados` tiene esa fecha.
  - Si el actual trae `leidoOk:false` o 0 registros cuando el previo tenía alguno: `registrosBorrados` vacío y `lineasCambiadas` vacío (Review Focus 2).
  - `resumenMes` con líneas de `2026-11-30` y `2026-12-02` y mes `'2026-12'` solo suma diciembre, y `conteos` cuenta las fechas distintas de diciembre con líneas (Review Focus 4).
  - `mensajeCambios`:
    - con un faltante nuevo, el texto contiene el nombre del producto, la cantidad, `$28.104` y el acumulado del mes;
    - la voz no contiene `*` ni `_`;
    - con Cambios vacío (no primera vez) devuelve `null`;
    - con `primeraVez` devuelve un resumen que empieza con «📋» e incluye `r.faltante` formateado.

- [ ] **Step 2: Run to verify they fail**
  Run: `node --test test/perdidas.test.js`
  Expected: FAIL (`Cannot find module '../perdidas'`)

- [ ] **Step 3: Implement the functions in `perdidas.js`** with the signatures above.
  - Pure CommonJS module. Require `pesos` from `registros._util` and `pesosHablados` from `asistente` lazily inside `mensajeCambios`, so the tests don't load the DB. If either fails to load, fall back to a local formatter.
  - `costo` and `valor` are rounded to whole pesos only in the messages.

- [ ] **Step 4: Run to verify they pass**
  Run: `node --test test/perdidas.test.js`
  Expected: all PASS

- [ ] **Step 5: Commit**
  `git add perdidas.js test/perdidas.test.js && git commit -m "Pérdidas: lógica de faltantes, anulaciones y registros (con pruebas)"`

### Task 2: Lectura de VectorPOS con candado (`perdidas-pos.js`)

**Files:**
- Create: `perdidas-pos.js`
- Modify: `explorar-pos.js`, to export `ESCRITURA` and a new `ponerCandado(page, bloqueados: string[]) -> Promise<void>` extracted from `correrAjuste`/`correrFaltantes`, which must use it too.
- Modify: `bot.js`, so that `EXPLORAR` matching `/perdidas/i` runs `require('./perdidas-pos').probar()`.

**Interfaces:**
- Consumes:
  - `parsearDetalle`, `parsearAnulaciones`, `parsearRegistros`, `armarEstado` (Task 1);
  - `monitor.crearSesionPOS()`, `monitor.BASE`.
- Produces: `leerPerdidas({ desde: 'AAAA-MM-DD', hasta: 'AAAA-MM-DD' }) -> Promise<Estado>`.
  - Reads the summary, opens the detail for every date in the summary, then the cancellations and the registros.
  - If a page throws, it keeps going and returns `leidoOk:false`.
  - It always closes the browser.

- [ ] **Step 1: Implement `leerPerdidas`.**
  - Table rows come from `page.$$eval('table', …)`: take the table whose header contains the expected column («Concepto», «Anulado por», «Items»), skip the header row, and send `innerText.trim()` per cell.
  - idSyA comes from the `href` of the summary's first «Ver» link (`/idSyA=([\w]+)/`).
  - Opens with `ponerCandado` before the first `goto`.
- [ ] **Step 2: Implement `probar()`.** It runs `leerPerdidas` for the current month and logs with the prefix `🔎 Pérdidas:`: how many lines, cancellations and registros it read, `leidoOk`, the `resumenMes`, and the blocked requests.
- [ ] **Step 3: Verify syntax and unit tests**
  Run: `node --check perdidas-pos.js && node --check explorar-pos.js && node --test test/`
  Expected: no errors, all PASS
- [ ] **Step 4: Verify against VectorPOS (read-only).**
  - Commit, set `EXPLORAR=perdidas-1` and deploy to Railway with the session's usual procedure.
  - Read the logs with `grep 🔎`.
  - Expected:
    - `leidoOk: true`;
    - December lines ≥ 27;
    - `faltante` ≈ 489760;
    - registros ≥ 4;
    - cancellations ≥ 8;
    - blocked requests: only localhost/print.
- [ ] **Step 5: Commit** (if anything was fixed after the check)
  `git commit -am "Pérdidas: lectura de VectorPOS con candado"`

### Task 3: Revisión nocturna, alertas y consulta en Telegram

**Files:**
- Modify: `perdidas.js`, adding `revisar` and `iniciar`.
- Modify: `bot.js`, which calls `require('./perdidas').iniciar({ notificar })` next to `salud.iniciar`.
- Modify: `agente.js`, so the question about losses answers with the summary.
- Test: `test/perdidas.test.js`

**Interfaces:**
- Consumes: `leerPerdidas` (Task 2); `compararEstado`, `resumenMes`, `mensajeCambios` (Task 1); `db.leerConfig` / `db.guardarConfig`.
- Produces:
  - `revisar({ leer = leerPerdidas, guardar, cargar, notificar, hoy = fechaBogota() }) -> Promise<{ cambios, resumen, mensaje }>`. It has injectable dependencies so it can be tested.
  - `iniciar({ notificar })`: schedules `cron.schedule('40 21 * * *', …, { timezone: 'America/Bogota' })`.
  - `textoPerdidas() -> Promise<{ texto, voz }>`: the month summary from the saved state.
- Read range: from the 1st of the previous month to today.
- `perdidas_estado` is saved only when `leidoOk` is true. When it is false, a warning is sent to Telegram once a day: «No pude revisar los faltantes de VectorPOS hoy».

- [ ] **Step 1: Write the failing tests** for `revisar`, using fakes:
  - First run (`cargar` → null): `notificar` is called once, with a text that starts with «📋», and `guardar` is called.
  - Second run with the same state: `notificar` is not called.
  - `leer` returns `leidoOk:false`: `guardar` is not called and `notificar` receives the warning.
- [ ] **Step 2: Run to verify they fail**
  Run: `node --test test/perdidas.test.js`
  Expected: FAIL (`revisar is not a function`)
- [ ] **Step 3: Implement `revisar`, `iniciar` and `textoPerdidas`.**
  - In `agente.js`, before the sales detection, add: `/\b(faltantes?|p[eé]rdidas?|sobrantes?|se\s+(est[aá]n?\s+)?(perdiendo|robando)|anulaci)/i` → `return (await require('./perdidas').textoPerdidas()).texto`.
- [ ] **Step 4: Run tests**
  Run: `node --test test/ && node --check bot.js agente.js`
  Expected: all PASS
- [ ] **Step 5: Commit**
  `git commit -am "Pérdidas: revisión nocturna, alertas y consulta por chat"`

### Task 4: «Chu te avisa» en la web

**Files:**
- Modify: `asistente.js`. `briefing()` adds `r.perdidas = { faltante, sobrante, conteos, peores, anulacionesMes, edadSeg }`, read from `perdidas_estado` (never live from VectorPOS). `vozBriefing` adds a sentence if `faltante > 0`.
- Modify: `web-clientes/web/js/alertas.js`. Adds an `aviso-bloque` «Pérdidas de inventario» with:
  - the month's total missing stock (class `falta`);
  - how many counts;
  - the top 3 worst items (name · quantity · cost);
  - and, if there are cancellations, the count.
  - If `faltante === 0` and `conteos > 0`: «Sin faltantes en los conteos de este mes 👌».
- Modify: `web-clientes/web/sw.js`, setting `CACHE` to `'salma-v13'`.

**Interfaces:**
- Consumes: `resumenMes` (Task 1), saved state `perdidas_estado` (Task 3).
- Produces: field `perdidas` in `GET /api/panel/alertas`.

- [ ] **Step 1: Verify with the local test**
  - Add `perdidas` to the mock in `$S/webtest/servidor2.js`: faltante 489760, 4 counts, worst «TAPA PLANA 100ML · 27 · $99.010».
  - Run `jarvis-test.js` with `pc` and `movil`.
  - Expected: the card text includes «PÉRDIDAS DE INVENTARIO» and `$489.760`, `desborde: 0`, `errores: []`.
- [ ] **Step 2: Deploy**
  - Railway: the bot. Vercel: `alertas.js` and `sw.js` changed inline; the rest by sha.
  - Promote to production with `create_deployment` + `target: "production"`.
  - Check with `web_fetch_vercel_url` that `/sw.js` has `salma-v13`.
- [ ] **Step 3: Commit**
  `git commit -am "Web: pérdidas de inventario en «Chu te avisa»"`

---

## Self-review (hecha)
- **Cobertura de la fase 1 del spec:**
  - faltantes con detalle → Tasks 1–2;
  - anulaciones → Tasks 1–3;
  - registros borrados o cambiados → Task 1 (diff) y Task 3 (alerta);
  - acumulado del mes en Telegram y la web → Tasks 3–4;
  - voz → `mensajeCambios.voz` y `vozBriefing`.
- **Tipos:** `Estado`, `Cambios` y `ResumenMes` se usan con los mismos nombres en todas las tareas.
- La Fase 2 queda fuera a propósito: tendrá su propio plan.
