# Inventario — Fase 2: conteo a ciegas en la web, sorpresas semanales y paso a VectorPOS · Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Los trabajadores cuentan en la web, cada uno con su usuario y sin ver lo esperado. Chu compara con VectorPOS, avisa al dueño de cada faltante en pesos y, cuando el dueño aprueba, escribe el conteo en VectorPOS como «Registro de saldo».

**Architecture:**
- `conteos.js`: lógica pura (elegir productos para la sorpresa, tolerancias, comparar, mensajes). Se prueba con `node:test`.
- `conteos-db.js`: guarda conteos y líneas en dos tablas nuevas de PostgreSQL.
- `panel-api.js`: rutas nuevas. Las del trabajador sirven a cualquier sesión; abrir, ver resultados y aprobar es solo para el administrador.
- `web-clientes/web/js/conteo.js`: pestaña «Conteo».
- `saldo-pos.js`: escribe el Registro de saldo en VectorPOS. Primero se ensaya con candado (Recorrido 11) y luego se hace una prueba real de 1 producto con el dueño presente.

**Tech Stack:** Node 22 CommonJS, `node:test`, `pg`, Express 5, Puppeteer, `node-cron` (America/Bogota), front-end vanilla ES modules.

**Spec:** `docs/superpowers/specs/2026-12-23-inventario-conteo-design.md` (Fase 2 y «Aprobar y pasar a VectorPOS»). La Fase 1 ya está hecha: `perdidas.js`, `perdidas-pos.js`.

## Global Constraints

- **Conteo a ciegas:** ninguna respuesta a un usuario «vendedor» incluye `esperado_*`, la diferencia ni el valor. Solo el administrador ve las comparaciones.
- No se cuenta la categoría `INSUMOS VARIOS` (alcohol, insumos).
- **Tolerancias:**
  - esencias (medida en gramos): `max(3 g, 1 % del esperado)`;
  - lo demás (unidades): `0`.
- **Esperado:** se lee de `monitor.consultarTodoInventario({ fresco: true })` al abrir el conteo (`esperado_inicio`) y al tocar «Terminé» (`esperado_fin`).
  - Si el contado coincide (dentro de la tolerancia) con cualquiera de los dos, la línea está bien.
  - Si `inicio ≠ fin` y no coincide con ninguno, la línea queda «revisar»; si no, «faltante» o «sobrante».
- **`diferencia` y `valor`:** `diferencia = contado − esperado_fin` y `valor = diferencia × costoUnidad`.
- **Sorpresa:** una vez por semana, día y hora al azar entre 10:00 y 18:00 (Bogotá). Lleva:
  - 3 originales (categoría `ORIGINALES`), elegidos entre los de más valor en existencia y rotando: no se repite uno de las 2 sorpresas anteriores si hay otros;
  - 2 a 7 productos más, al azar, ponderados por valor en existencia y por diferencias anteriores.
  - Vence a las 24 h; si nadie lo hace, se avisa al dueño.
- **Escribir en VectorPOS:**
  - Solo tras «Aprobar» del dueño, por botón o por la frase «sí, apruébalo», nunca con un «sí» suelto.
  - Antes de tocar «Guardar registro» se pone `estado.clic = true`. Los errores después de ese clic dicen «revisa VectorPOS → Registro de saldo antes de repetir».
  - Ninguna escritura real hasta que el dueño haga la prueba de 1 producto.
- **Textos al dueño:** español, pesos con `$489.760`; Telegram en Markdown con respaldo en texto plano.
- **Commits:** las líneas de atribución de la sesión y ningún identificador de modelo.

## Review Focus

1. **Un vendedor pide `/api/panel/conteo/:id` de un conteo terminado** o mira la respuesta de «guardar línea»: no debe ver lo esperado. Prueba en la Task 3.
2. **Dos trabajadores cuentan el mismo conteo a la vez:** cada línea guarda quién la contó; la última escritura gana y queda registrada. Prueba en la Task 2.
3. **Gramos con decimales** («12,5» o «12.5» en el celular): se guardan como 12.5. Prueba en la Task 1 (`leerCantidad`).
4. **Un producto que se vende mientras cuentan:** queda «revisar», no «faltante». Prueba en la Task 1.
5. **Aprobar dos veces, o aprobar mientras ya se está escribiendo en VectorPOS:** solo una escritura. Prueba en la Task 6.

---

### Task 1: Lógica pura (`conteos.js`)

**Files:** Create `conteos.js`, `test/conteos.test.js`

**Interfaces — Produces:**
- `leerCantidad(texto: string) -> number|null`: «12,5» y «12.5» dan 12.5; «1.000» da 1000 (punto de miles cuando hay 3 dígitos después); vacío da null.
- `tolerancia(medida: string, esperado: number) -> number`
- `evaluarLinea({ medida, esperadoInicio, esperadoFin, contado, costoUnidad }) -> { estado: 'ok'|'faltante'|'sobrante'|'revisar', diferencia, valor }`
- `elegirSorpresa(inventario: Item[], historial: { productos: string[] }[], azar = Math.random) -> Item[]`, donde
  `Item = { nombre, categoria, saldo, medida, costoUnidad }`.
- `resumenConteo(lineas: LineaEvaluada[]) -> { faltante, sobrante, revisar: number, malas: LineaEvaluada[] }`
- `mensajeConteo({ tipo, contadoPor, lineas, resumen, trabajaron: string[] }) -> { texto, voz }`

- [ ] **Step 1: Write the failing tests:**
  - `leerCantidad`: `'12,5'→12.5`, `'12.5'→12.5`, `'1.000'→1000`, `''→null`, `'abc'→null`.
  - `tolerancia('Gramos', 100)→3`, `tolerancia('Gramos', 500)→5`, `tolerancia('Unidad', 50)→0`.
  - `evaluarLinea`:
    - gramos, inicio 300, fin 300, contado 298 → `ok`;
    - gramos 300/300, contado 280 → `faltante`, `diferencia −20`, `valor −20×costo`;
    - unidad 10/10, contado 9 → `faltante`;
    - unidad 10/10, contado 11 → `sobrante`;
    - unidad, inicio 10, fin 9, contado 9 → `ok`;
    - unidad, inicio 10, fin 9, contado 7 → `revisar` (Review Focus 4).
  - `elegirSorpresa` con `azar` fijo:
    - 3 de categoría ORIGINALES;
    - en total entre 5 y 10;
    - nunca INSUMOS VARIOS;
    - no repite originales de las 2 sorpresas anteriores cuando hay otros con saldo > 0.
  - `mensajeConteo` con una línea faltante: el texto incluye el nombre del producto, `$`, el nombre de quien contó y «Trabajaron»; la voz no tiene `*` ni `_`.
- [ ] **Step 2:** Run `node --test "test/*.test.js"`. Expected: las pruebas nuevas FAIL (módulo no existe).
- [ ] **Step 3:** Implement `conteos.js`.
- [ ] **Step 4:** Run `node --test "test/*.test.js"`. Expected: todas PASS.
- [ ] **Step 5:** Commit «Conteos: lógica de conteo a ciegas y sorpresas (con pruebas)».

### Task 2: Guardado (`conteos-db.js` + tablas)

**Files:** Modify `database-pg.js` (dentro de `preparar()`); Create `conteos-db.js`, `test/conteos-db.test.js`

**Tablas:**
- `conteos`:
  - `id bigserial pk`, `tipo text` (`mensual`|`sorpresa`);
  - `estado text` (`abierto`|`terminado`|`aprobando`|`aprobado`|`vencido`|`cancelado`);
  - `creado timestamptz default now()`, `vence timestamptz`, `abierto_por text`;
  - `terminado timestamptz`, `terminado_por text`, `aprobado timestamptz`, `id_registro_pos text`.
- `conteo_lineas`:
  - `conteo_id bigint references conteos on delete cascade`, `producto text`, `categoria text`, `medida text`;
  - `esperado_inicio numeric`, `esperado_fin numeric`, `costo numeric`;
  - `contado numeric`, `contado_por text`, `contado_en timestamptz`;
  - `estado text`, `diferencia numeric`, `valor numeric`;
  - `primary key (conteo_id, producto)`.

**Interfaces — Produces:**
- `crearConteo({ tipo, vence, abiertoPor, items: Item[] }) -> id`
- `conteoAbierto() -> Conteo|null`: el más antiguo abierto y no vencido.
- `lineasParaContar(id) -> { producto, categoria, medida, contado }[]`: sin campos esperados.
- `guardarLinea(id, producto, contado, quien) -> void`
- `terminar(id, quien, esperadoFin: Map) -> LineaEvaluada[]`: usa `evaluarLinea` de la Task 1.
- `marcarAprobando(id) -> boolean`: `UPDATE … SET estado='aprobando' WHERE id=$1 AND estado='terminado'` y devuelve si cambió una fila.
- `marcarAprobado(id, idRegistro)`, `listar({ limite })`, `detalle(id)`

- [ ] **Step 1: Write the tests.** Corren contra un PostgreSQL local con `DATABASE_URL` del entorno; si no está, `test.skip` con el motivo.
  - Crear, guardar líneas y leer `lineasParaContar`: los objetos no tienen claves `esperado_*`.
  - Dos `guardarLinea` del mismo producto por dos personas: queda el último valor con su `contado_por` (Review Focus 2).
  - `marcarAprobando` dos veces: `true` y luego `false` (Review Focus 5).
- [ ] **Step 2:** Run with `DATABASE_URL=postgres://postgres@localhost/chu_test` after `service postgresql start` and `createdb chu_test`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 3: Rutas del panel

**Files:** Modify `panel-api.js`; Create `test/conteos-api.test.js`

- Middleware `conSesion`: igual que `soloAdmin`, pero sin exigir rol.
- **Trabajador (`conSesion`):**
  - `GET /api/panel/conteo/actual` → `{ id, tipo, vence, lineas: lineasParaContar }` o `{ id: null }`.
  - `POST /api/panel/conteo/:id/linea {producto, contado}` → `{ ok: true }`.
  - `POST /api/panel/conteo/:id/terminar` → `{ ok: true }`. Lee `esperado_fin`, llama a `terminar`, avisa al dueño con `mensajeConteo` y responde sin cifras.
- **Dueño (`soloAdmin`):**
  - `POST /api/panel/conteo {tipo:'mensual'}`
  - `GET /api/panel/conteos`
  - `GET /api/panel/conteo/:id` (con esperado y diferencias)
  - `POST /api/panel/conteo/:id/aprobar` (devuelve un trabajo en vivo, como `/accion`)
- Quién trabajó entre el conteo anterior y este: nombres de vendedores de `obtenerVentas({desde, hasta})`.

- [ ] **Step 1: Write the tests** with Express on a random port, `verificar` stubbed (inject `usuarios` by token) and `conteos-db` stubbed:
  - Vendedor `GET /actual` y `POST /linea`: el JSON no contiene `esperado`, `diferencia` ni `valor` (búsqueda en el texto de la respuesta).
  - Vendedor `GET /conteo/:id`: 403.
  - Admin `GET /conteo/:id`: trae `esperado_fin`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Factor the routes into `registrarRutasConteo(app, { soloAdmin, conSesion, db, notificar })` so the test can mount them.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 4: Sorpresa semanal, vencimientos y chat

**Files:** Modify `conteos.js` (`programarSorpresas({ notificar })`), `bot.js`, `agente.js`; tests in `test/conteos.test.js`

- **Sorpresa:**
  - Cron cada lunes a las 00:05 (Bogotá): elige un momento al azar de esa semana entre 10:00 y 18:00 y lo guarda en config `conteo_sorpresa_proxima`.
  - Un cron cada 10 min crea la sorpresa cuando llega ese momento (si no hay otra abierta) y avisa al dueño: «Chu pidió un conteo sorpresa de N productos».
  - El mismo cron marca `vencido` lo abierto con `vence < now()` y avisa una vez: «Nadie hizo el conteo sorpresa del …».
- **Mensual:** el día 1 a las 9:00 Chu le pregunta al dueño por Telegram si abre el conteo mensual, con un botón «Abrir conteo del mes».
- **Chat (solo admin):**
  - «abre el inventario del mes» / «abre el conteo» → crea el mensual;
  - «¿cómo va el conteo?» → cuántas líneas faltan y quién está contando.
- [ ] **Step 1: Write the tests:**
  - `proximaSorpresa(lunes, azar)` cae entre lunes 10:00 y domingo 18:00 y nunca a las 19:00.
  - `debeCrearSorpresa({ ahora, proxima, abierto })` da `true` solo si `ahora ≥ proxima` y no hay un conteo abierto.
- [ ] **Steps 2–4:** RED → implement → GREEN.
- [ ] **Step 5:** Commit.

### Task 5: Pestaña «Conteo» en la web

**Files:**
- Create `web-clientes/web/js/conteo.js`, `web-clientes/web/css/conteo.css`.
- Modify `web-clientes/web/js/app.js` (vista `conteo`, visible para todos), `web-clientes/web/index.html` (pestaña y CSS), `web-clientes/web/sw.js` (`salma-v14` y archivos nuevos).

**Trabajador:**
- Aviso «Chu necesita un conteo» con el tipo y la hora límite.
- Productos agrupados por categoría y ordenados por nombre.
- Cada fila tiene el nombre, la medida («g» o «und») y un campo `inputmode="decimal"` grande.
- Al salir del campo se guarda solo y la fila muestra «✓ guardado».
- Barra con «N de M contados».
- Botón «Terminé», que pide confirmación si faltan productos.
- Sin conteo abierto: «No hay conteos pendientes 👌».

**Dueño:**
- Botón «Abrir conteo del mes».
- Lista de conteos con su faltante en pesos.
- Al abrir uno: una tabla con producto, esperado, contado, diferencia, valor y estado, más el botón «Aprobar y pasar a VectorPOS» (con confirmación) y el progreso en vivo.

- [ ] **Step 1:** Extend `$S/webtest/servidor2.js` with stubs for the new routes and write `$S/webtest/conteo-test.js` (Playwright, `pc` and `movil`).
  - Vendedor: ve los productos sin ninguna cifra esperada; escribe «12,5», sale del campo y aparece «✓ guardado»; «Terminé» y confirmar.
  - Admin: ve la tabla con «Faltante» y el botón «Aprobar».
  - `desborde: 0`, `errores: []`.
- [ ] **Step 2:** Run. Expected: FAIL (no existe la vista).
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit and deploy to Vercel (changed files inline, the rest by sha, `target: "production"`). Check that `/sw.js` has `salma-v14`.

### Task 6: Pasar a VectorPOS (Registro de saldo)

**Files:**
- Create `saldo-pos.js`.
- Modify `explorar-pos.js` (Recorrido 11), `bot.js` (EXPLORAR `saldo`), `panel-api.js` (aprobar), `registros.js` (`tipo: 'saldo'` en `decidir`), `test/conteos.test.js`.

**Ensayo con candado (Recorrido 11):**
- En `movinv/editarRegistroInventario&modo=crear`, escribe la fecha de hoy y agrega 2 productos reales con su cantidad actual: escribe en `#txtProductoAgregar`, elige del autocompletado, escribe en `#txtCantidadAgregar` y toca «Agregar producto».
- Lee la tabla de líneas y el botón «Guardar registro», y **no lo toca**.
- Registra en el log los selectores del autocompletado y la tabla, y las peticiones bloqueadas.

**Escritura (`registrarSaldo(lineas, estado, P, { simulacro })`):**
- Hace lo mismo con todas las líneas aprobadas y verifica cada línea de la tabla contra lo aprobado.
- Pone `estado.clic = true`, toca «Guardar registro» y espera la respuesta.
- Confirma leyendo `movinv/registro`: hay un registro con la fecha de hoy y N ítems.
- Llama a `marcarAprobando` antes de empezar (Review Focus 5) y a `marcarAprobado` al final.

- [ ] **Step 1: Write the failing test:** with a fake `db`, `aprobar(id)` called twice in parallel runs `registrarSaldo` only once.
- [ ] **Step 2:** RED.
- [ ] **Step 3:** Implement `aprobar` and `registrarSaldo`.
- [ ] **Step 4:** GREEN.
- [ ] **Step 5: Verify with the locked rehearsal.**
  - Deploy with `EXPLORAR=saldo-1`.
  - Expected: in the log, 2 lines in the table, the «Guardar registro» button found and not touched, and blocked requests only for localhost/print.
- [ ] **Step 6:** Then `simulacro: true` against the real form, with the same expected result.
- [ ] **Step 7 (STOP — requiere al dueño):** Tell the owner which product and what quantity will be registered, and do the real 1-product test only after they say yes. Then confirm that it shows up in VectorPOS → Registro de saldo and that VectorPOS's «Faltantes y sobrantes» agrees with what Chu calculated.
- [ ] **Step 8:** Commit.

---

## Self-review (hecha)

**Cobertura del spec (Fase 2):**

| Requisito | Tarea |
|---|---|
| Conteo mensual a ciegas en la web | Tasks 2, 3 y 5 |
| Sorpresa semanal con originales y productos al azar, vence en 24 h | Tasks 1 y 4 |
| Ventas durante el conteo | Task 1 |
| Tolerancias | Task 1 |
| Alertas con quién contó y quién trabajó | Tasks 1 y 3 |
| Historial | Task 5, lista del dueño |
| Aprobar y pasar a VectorPOS con ensayo y prueba de 1 producto | Task 6 |
| Excluir INSUMOS VARIOS | Tasks 1 y 2 |

**Pendiente a propósito:** exportar el historial de conteos a Excel queda para después; las pérdidas del mes ya salen en la fase 1.
