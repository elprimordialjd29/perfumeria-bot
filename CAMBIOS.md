# Cambios — diciembre 2026

## IA gratis por defecto
- Sin `ANTHROPIC_API_KEY` (o con `IA_PROVEEDOR=groq`) Chu usa **solo Groq gratis**: conversar,
  aprender, analizar y audios. Si un modelo llega a su límite gratis pasa al siguiente
  (`llama-3.3-70b-versatile` → `llama-4-scout` → `llama-3.1-8b-instant`, cambiable con `GROQ_MODELOS`).
  Si se agotan todos, avisa y el menú y los comandos / siguen funcionando.

## Opcional (de pago): Claude
- Con `ANTHROPIC_API_KEY`, **Claude Opus 5.5** responde todo y Groq queda de respaldo.
  Piensa poco para conversar (`effort: low`) y a fondo para análisis (`effort: high`).
  Si algún día quieres otro modelo: variable `CLAUDE_MODEL` en Railway.
- Si Claude rechaza algo por sus filtros, la API lo reintenta sola en otro modelo; si Claude
  no responde, sigue Groq como respaldo.
- El prompt fijo va en caché: respuestas más rápidas y más baratas.
- SDK de Anthropic actualizado a 1.23 (API `2026-10-21`). Se arregló un error que habría roto
  todas las respuestas con los modelos nuevos (leía `content[0]`, que ahora es el bloque de razonamiento).
- Todo el acceso a Claude está en `ia.js`.

## Notas de voz 🎤
- Mándale un audio a Chu: lo transcribe (Whisper de Groq), te muestra «lo que entendió»
  y lo procesa igual que si lo hubieras escrito.
- Usa la misma `GROQ_API_KEY`. Audios de hasta 3 minutos. Archivo: `voz.js`.
- Aprende los nombres que le enseñas para escribirlos bien.

## Memoria del negocio 🧠
- **Enseñarle:** "aprende que un perfume de 30 ml lleva 10 ml de esencia y 20 de alcohol"
  (por texto o por voz). También aprende solo cuando le cuentas algo del negocio en una
  conversación normal ("el de 100 lo vendemos a 90 mil") y te avisa qué guardó.
- **Ver:** "qué sabes" o `/memoria`. **Borrar:** "olvida 3".
- Solo el administrador puede enseñar o borrar.
- Con el histórico activo, Chu también conoce solo cómo va el negocio: promedio diario,
  meses, mejor día, hora pico, cajeros y medios de pago (se refresca cada 6 horas).
- Se guarda en Supabase (tabla `config`, clave `conocimiento`). Archivo: `memoria.js`.

## Gráficas en Telegram 📊
- Opciones 37 y 40–46 del menú, `/graficas`, `/tablero`, o "gráfica de cajeros".
- Tablero, ventas por día vs meta, mes vs mes anterior, cajeros, medios de pago, horas pico y días de la semana.

## Histórico y panel web
- `historico.js` guarda ventas por día, hora y cajero en tu PostgreSQL (con `DATABASE_URL`).
- `panel/`: página web con todas las gráficas, KPIs, meta y tabla diaria, con clave de acceso.
- Instalación en el servidor: `panel/servidor/instalar.sh` (ver instrucciones al inicio del archivo).

## Estabilidad VectorPOS
- Ya no se mata el navegador de una consulta en curso; el ranking de cajeros del mes hace 1 consulta (antes ~22).
- Menos mensajes de "conexión perdida / recuperada" (máximo uno cada 4 horas por tipo).

## Variables nuevas en Railway
| Variable | Para qué | ¿Obligatoria? |
|---|---|---|
| `GROQ_API_KEY` | notas de voz y respaldo | sí, para voz |
| `DATABASE_URL` | histórico, panel y "cómo va el negocio" | recomendada |
| `PGSSL` | `true` si la base está en tu servidor | con `DATABASE_URL` |
| `IA_PROVEEDOR` | `groq` = solo gratis aunque haya clave de Claude | no |
| `CLAUDE_MODEL` | cambiar el modelo de Claude (de pago) | no |

## Base de datos en tu propio servidor (PostgreSQL)

- Si existe `DATABASE_URL`, el bot guarda **todo** (usuarios autorizados, memoria, requerimientos,
  ventas, datos del POS, contenido de redes) en tu PostgreSQL en vez de Supabase (`database-pg.js`).
- Al arrancar crea las tablas que falten (`config`, `ventas`, `ventas_pos`, `productos`) sin tocar
  las que ya migraste.
- Si tu PostgreSQL no tiene la configuración del bot y Supabase sigue configurado, la copia una sola
  vez (config, días del POS, productos y, si la tabla está vacía, ventas).
- El histórico y las gráficas (`historico.js`) usan la misma `DATABASE_URL`.
- `DB_PROVEEDOR=supabase` obliga a seguir en Supabase aunque exista `DATABASE_URL`.
- Groq: si un modelo ya no existe, el bot pide a Groq la lista real y usa los disponibles
  (hoy `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `qwen/...`). Lo mismo para la voz (Whisper).

## Costos de restock corregidos

- El costo del catálogo de VectorPOS viene como número crudo (punto = decimal). Un costo como
  `156.996` ($157 por gramo) se leía como 156.996 pesos ×1000 → el restock de algunas esencias salía
  1000 veces más caro (ej. Y-YVES MEN $20.723.472 en vez de $20.723). Ahora se usa `parsearCostoJSON`.
- Alcohol: se repone por **galón** (3.785 ml ≈ 2.990 g). Mínimo configurable con `ALCOHOL_MIN_GALONES`
  (por defecto 1). El reporte dice "Comprar N galón(es)" y su costo.

## Autoprueba, cifras de hoy en vivo y pestaña «Reportes» en la página de clientes (21 dic 2026)

- `/revisar` (admin) corre todos los informes y dice cuáles fallan o tardan. En Railway, cambiar la
  variable `AUTOPRUEBA` hace que corra una vez al arrancar (resultado en el log con 🧪).
- Con la caja abierta VectorPOS no muestra lo de hoy en "por cajero" ni en "ventas generales": ahora
  Hoy y el acumulado del mes toman lo vendido hoy de "venta por producto" (en vivo).
- Ventas por hora: lee el formato nuevo de VectorPOS ("Por fecha | 05:00 - 05:59 | …").
- Semana = últimos 7 días contando hoy. Días restantes del mes cuentan hoy.
- `panel-api.js`: `/api/panel/*` para la página de clientes (Vercel). Usa la misma sesión de esa
  página: el bot pregunta `/api/yo` al servidor de clientes y solo responde a rol admin.
- `web-clientes/`: copia de la página de clientes con la pestaña nueva «Reportes» (cifras del mes,
  ranking de cajeros, todos los informes de Telegram y las 7 gráficas).

### Velocidad y bloqueos (21 dic 2026, tarde)
- VectorPOS solo admite un navegador a la vez. «Top vendidos» pedía la sesión y el catálogo al mismo
  tiempo y se esperaban entre sí 3 min: ahora van uno tras otro y el mapa de categorías se guarda 1 hora.
- La lectura del mes se comparte: si dos informes la piden a la vez se hace una sola, y el reporte
  general y el análisis libre aceptan una de hace menos de 5 min (`ventasDiariasRecientes`).
  El monitor automático sigue leyendo fresco para no retrasar el aviso de ventas nuevas.
- Análisis libre: los tres informes de hoy se leían a la vez sobre la misma página (podían mezclarse);
  ahora van en orden.
- La página de clientes con la pestaña «Reportes» quedó publicada en producción en Vercel.

## Registrar gastos por voz o texto (21 dic 2026, noche)
- Nuevo `registros.js`: «se pagó el arriendo, 1 millón por transferencia», «se compró una papelera para la basura por 25 mil».
  Chu entiende el mensaje (IA), elige el concepto real de VectorPOS (lee la lista del formulario «Registrar gasto»,
  se guarda 7 días), muestra el resumen y **espera confirmación**: botones *Registrar*, *Cambiar efectivo/transferencia*, *Cancelar*.
- Al confirmar llena el formulario de VectorPOS (concepto, a quién se le pagó, fecha, detalle, valor, medio de pago),
  guarda y **comprueba en la lista de gastos que sí quedó**. Si no lo encuentra, avisa para no duplicar.
- Aprende: guarda frase → concepto, proveedor y medio (config `aprendido_gastos`) y lo usa la próxima vez.
- Funciona en Telegram (botones) y en la página web (Habla con Chu, por voz o texto; `POST /api/panel/accion`).
- Mercancía (esencias, envases, alcohol) no se registra como gasto: va como factura de compra (siguiente paso).
- Recorridos 3 y 4 (solo lectura) mapearon los formularios de gasto, compra e inventario.

## Filtro de meses y Excel en la página (21 dic 2026, noche)

- **Reportes → Resumen**: chips «Todos» + Enero…Diciembre, rango Desde/Hasta y año. El mes actual muestra las gráficas de siempre; cualquier otro período muestra sus cifras y gráficas con el histórico exacto (PostgreSQL). Tocar un mes estando en «Todos» deja solo ese mes.
- **Descargar Excel** (.xlsx real, sin librerías): Resumen, Ventas por día, Ventas por mes, Cajeros, Cajeros por mes, Ventas por hora, Inventario, Por reponer y Clientes. Pesos con formato, fechas reales, filtros, encabezado fijo y totales con fórmula.
- Bot: `/api/panel/historial?anio=` y `/api/panel/inventario` (inventario en filas con estado y qué comprar).
- Informes en la página: las líneas «_Subtotal …: $…_» ya no muestran los guiones bajos.
- Vercel producción: `dpl_DXVmznmFeBB9pAZiV4scXp4TCF2A` (antes `dpl_2HwnDLpqywPKcCzc9NJKDveK6mHy`, para volver atrás).

## Registrar compras de mercancía por voz o texto (21 dic 2026, noche)

- Frases como «registra compra al Caleño: 200 gramos de 9PM 40 mil y 100 envases singler 150 mil, por transferencia», «se compró un galón de alcohol a don Pepe por 38 mil» o «llegó el pedido…» arman una **factura de compra** (suma al inventario).
- Chu busca cada producto en el catálogo de VectorPOS (Insumos), convierte kilo/galón/litro, reparte el total si solo se dijo el total, y avisa si un valor está muy lejos del costo normal.
- Muestra el resumen con botones: «✅ Registrar compra», «🔁 medio de pago» (Efectivo → Tarjeta → Crédito) y «Cancelar». Nada se guarda sin tocar «Registrar».
- Al registrar: elige proveedor (si no existe, VARIOS), número de factura (si no se dijo, CHU-AAMMDD-XXXX), fecha, medio de pago y cada producto; revisa lo escrito antes de guardar, acepta la confirmación de VectorPOS y comprueba la factura en la lista.
- Si falla antes de guardar, lo dice («No se guardó nada»); si falla después de tocar «Registrar compra», pide revisar VectorPOS antes de repetir para no duplicar.
- Un gasto que en realidad es mercancía pasa solo a compra. Aprende proveedor, medio y productos de cada compra registrada.
- Probado completo contra una imitación de la página de compras; falta la primera prueba real (hacer una pequeña).

## Pestaña «Estado»: servidor, bot, consumo y caídas (21 dic 2026, noche)

- Nueva pestaña **Estado** en la página (solo administrador), se actualiza sola cada 30 s:
  - **Chu (Railway)**: encendido desde, memoria, procesador, Chrome de VectorPOS, caídas/reinicios de 7 días, gráficas de 24 h.
  - **Servidor 207.180.243.127**: procesador, RAM, disco, carga, encendido, apps de Docker (encendida/apagada) y servicios (postgresql, docker, nginx…), gráficas de 24 h.
  - **Base de datos**: tiempo de respuesta, tamaño, conexiones.
  - **Servicios**: Telegram, VectorPOS, IA (Groq), voz (Whisper), histórico, página de clientes; si fallan, desde cuándo y cuándo funcionaron por última vez.
  - **Consumo de Railway del mes**: lo que lleva y lo que costará al cerrar el mes frente a los US$5 del plan (estimado; exacto si se pone `RAILWAY_API_TOKEN`).
  - **Historial**: caídas (con cuánto tiempo estuvo fuera), reinicios, avisos y cuándo se resolvieron.
- Bot: `salud.js` mide cada minuto y guarda un latido; al arrancar sabe si se cayó de golpe o fue un reinicio normal de Railway.
- **Avisos por Telegram** solo de problemas reales (una vez, y otra cuando se resuelve): Chu se cayó, servidor o base de datos sin responder, servidor sin reportar, disco ≥ 90 %, RAM del servidor ≥ 92 %, memoria de Chu ≥ 90 %, página de clientes caída.
- **Monitor del servidor** (`panel/servidor/salud.sh`): se instala una sola vez con `curl -fsSL https://<Chu>/instalar/salud.sh | sudo bash`. Solo lee (no toca otras apps); guarda una medición por minuto en `salud_muestras` (se borran a los 15 días).
- `GET /api/panel/salud` (administrador) y `GET /instalar/salud.sh` (script sin claves).

## Chu, asistente tipo Jarvis 🤖 (21 dic 2026, noche)
- **Registro en vivo**: al confirmar un gasto o una compra, la página muestra un cuadro con cada
  paso que Chu hace en VectorPOS (entrar, concepto, proveedor, productos, guardar, comprobar), con
  ✓ / ✕ y segundos. En Telegram el mensaje «⏳ Registrando…» se va editando con los mismos pasos.
  (`asistente.js` → trabajos; `GET /api/panel/trabajo/:id`; `POST /api/panel/accion` con `enVivo`).
- **Chu habla**: la página lee en voz alta las respuestas con la voz en español del equipo
  (pesos dichos como «25 mil pesos», fechas como «21 de diciembre»). Botón 🔊 para apagarlo.
- **Micrófono que se cierra solo** cuando dejas de hablar, y botón **Conversar** (manos libres):
  después de responder, Chu vuelve a escuchar; se pausa si no hablas en 8 s dos veces.
- **Confirmar hablando**: con un resumen en pantalla se puede decir «sí, regístralo», «cancela» o
  «fue por transferencia / en efectivo / a crédito». Un «sí» suelto no basta: tiene que decir
  registrar, confirmar o guardar (el reconocimiento de voz a veces «oye» palabras en el silencio).
- **«¿Cómo voy?»** (también «cómo vamos», «alertas», «resumen del día»): cuánto falta para la meta
  del día y del mes, cuánto se necesita por día, qué se está acabando (🔥 si además se vende mucho)
  y lo más vendido del mes. En Telegram, en la página (tarjeta **Chu te avisa** arriba en
  Reportes → Resumen, con botón 🔊 Escúchalo) y como saludo al abrir el chat.
  Inventario cada 45 min y ventas por producto cada hora, guardados en la base (`asistente_alertas`).
- Whisper recibe frases típicas de la tienda («¿Cómo voy?», «Sí, regístralo», Singler, gramos…)
  para no escribir «Como soy».
