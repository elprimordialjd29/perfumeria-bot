# Inventario físico con control de pérdidas — diseño

Fecha: 2026-12-23 · Estado: borrador para aprobar (actualizado con lo encontrado en VectorPOS)

## Para qué

El dueño de SALMA PERFUM quiere saber, con cifras exactas, si se está perdiendo mercancía
(esencias, envases, perfumes originales y lo demás) mientras los trabajadores la manejan.
Hoy el inventario es un conteo físico cada 30 días; entre conteos, VectorPOS suma las compras
y resta las ventas. Nadie compara de forma confiable lo contado con lo que debería haber, y un
faltante del día 3 solo aparece el día 30.

Éxito: cada faltante aparece en pesos, por producto, con quién contó y quién trabajó en ese
periodo, y llega como alerta el mismo día en que se detecta.

## Lo que ya existe en VectorPOS (recorridos 9 y 10, solo lectura)

- **Registro de saldo** (`movinv/registro` → «Crear registro»): es el conteo físico. Formulario
  con fecha, producto (`#txtProductoAgregar`), cantidad (`#txtCantidadAgregar`), «Agregar producto»
  y «Guardar registro» (`movinv/editarRegistroInventario&modo=crear`). Cada registro se puede
  ver, **modificar o eliminar completo**.
- En diciembre ya hay registros parciales: 3/12 (8 productos), 7/12 (6), 21/12 (9), 22/12 (6).
- **Faltantes y sobrantes** (`insumos/faltantes`): VectorPOS compara cada registro con su saldo
  y calcula la diferencia con su costo. El detalle (`insumos/detalleFaltantes&fecha=…`) trae
  código, nombre, cantidad, faltante o sobrante, costo y usuario. Diciembre:
  - 2/12: $253.151 en faltantes: 20 envases Singler Color 30 ml, 21 perfumeros 5 ml,
    27 tapas planas 100 ml ($99.010), 15 tapas planas 50 ml…
  - 6/12: $47.524 (161 g de Ombre Nomade, 54 g de Noble Blush…).
  - 20/12: $89.999 en faltantes y $17.645 en sobrantes.
  - 21/12: $99.086.
  - **Total del mes ≈ $489.760 en faltantes.**
- Todos los registros salen con usuario **«Admin»**: hoy no se sabe qué trabajador contó.
- **Anulaciones** (`correcciones/index`): fecha, hora, producto, cantidad, valor, factura,
  quién registró, quién anuló y el motivo. También es una señal de pérdida (venta cobrada y
  después anulada).
- **Saldos x Fecha** (`insumos/saldoFecha`): existencia de cada producto en una fecha, con
  compras, ventas y costo. Sirve como lo «esperado» sin depender de la foto diaria.

## Objetivos

- Conteo mensual completo hecho por los trabajadores en la web de Chu.
- Conteos sorpresa cada semana de 5 a 10 productos.
- Comparación con lo que debería haber según VectorPOS, en unidades/gramos y en pesos.
- Alertas por Telegram, en la web («Chu te avisa») y por voz.
- Historial mes a mes y semana a semana de diferencias, por producto, categoría y trabajador.

## No objetivos

- No se cuenta el alcohol ni los insumos que se gastan dentro de la preparación
  (categoría INSUMOS VARIOS).
- No reemplaza el registro de compras ni de ventas: esos siguen en VectorPOS
  (o por Chu con compras.js / ventas.js).
- No vigila a los trabajadores con cámaras ni con nada fuera del inventario.

## Lo que haría que fracase aunque funcione

- Que el trabajador vea cuánto «debería haber» y copie ese número. **El conteo es a ciegas.**
- Que el conteo cambie VectorPOS sin que el dueño lo vea primero.
- Falsas alarmas por el margen normal al pesar esencias, o por ventas hechas mientras se cuenta.
- Que contar sea tan pesado que lo hagan a la carrera. El conteo sorpresa dura unos 5 minutos.

## Restricciones

- VectorPOS es la fuente de lo que debería haber: ya suma las compras registradas y resta las ventas.
- No tocar el backend de clientes en el servidor (`clientes-salama-app`). La web usa el mismo
  inicio de sesión (`/api/yo`); los trabajadores ya tienen usuario con rol «vendedor».
- La base de Chu es PostgreSQL en el servidor (`salma_ventas`).
- Nada se escribe en VectorPOS sin confirmación explícita del dueño.

## Enfoques considerados

1. **Contar en VectorPOS y que Chu revise después.** No cambia nada para los trabajadores, pero
   el trabajador escribe directamente el número final y puede «cuadrar» faltantes. Descartado.
2. **Contar en la web de Chu, a ciegas, y que el dueño apruebe.** Control total, pero solo
   detecta cada 30 días.
3. **El 2, más conteos sorpresa semanales.** ← **Elegido por el dueño.** Detecta en días,
   con 5 minutos de trabajo a la semana.

## Diseño

### Fase 1 — vigilar lo que VectorPOS ya registra (solo lectura, rápido)
- Cada noche Chu lee «Faltantes y sobrantes» con su detalle, las anulaciones del día y la lista
  de registros de saldo.
- Alerta cuando aparece un faltante nuevo: producto, cantidad, costo y fecha.
- Alerta cuando hay una anulación (quién registró, quién anuló, valor y motivo).
- Alerta cuando un registro de saldo desaparece o cambia; Chu guarda su propia copia para comparar.
- Acumulado del mes en «Chu te avisa» y en Telegram: «Este mes faltan $489.760 (4 conteos)».

### Fase 2 — conteo a ciegas en la web con sorpresas

### Foto diaria del inventario
- Cada noche, después del cierre, Chu guarda las existencias de VectorPOS de todos los productos
  en `inventario_foto (fecha, producto, categoria, medida, existencia, costo)`.
- Sirve para el historial y para detectar cambios que no expliquen ni ventas ni compras,
  por ejemplo alguien que edita existencias a mano en VectorPOS. Eso genera una alerta aparte.

### Conteo (mensual y sorpresa)
- Tabla `conteos (id, tipo: mensual|sorpresa, creado, vence, estado, contado_por, aprobado_por, …)`
  y `conteo_lineas (conteo_id, producto, medida, esperado_inicio, esperado_fin, contado, contado_en, diferencia, valor)`.
- **Mensual:** el dueño lo abre desde la web o Telegram («abre el inventario del mes»), o Chu lo
  propone el día 1. Incluye todo menos INSUMOS VARIOS, agrupado por categoría en el orden en
  que está la tienda (esencias por género, envases, originales, cremas, splash…).
- **Sorpresa:** una vez por semana, en un día y una hora al azar dentro del horario de la tienda,
  Chu crea un conteo con:
  - 3 originales: los de más valor en existencia, rotando para que todos salgan seguido;
  - 2 a 7 productos al azar, con más peso para los de mayor valor y para los que tuvieron
    diferencias antes.
  - Vence en 24 horas. Si no se hace, se avisa al dueño.
- **Cómo lo ve el trabajador:** al entrar a la web aparece «Chu necesita un conteo». Por cada
  producto escribe gramos (esencias, pesadas en la gramera) o unidades. **No se muestra lo esperado.**
  Puede guardar a medias y seguir; al final toca «Terminé».
- **Ventas durante el conteo** (decisión del constructor): Chu lee las existencias de VectorPOS
  al abrir el conteo (`esperado_inicio`) y otra vez al tocar «Terminé» (`esperado_fin`). Como
  VectorPOS ya resta cada venta, se compara contra `esperado_fin`. Si un producto cambió entre
  las dos lecturas, se vendió mientras contaban: se acepta cualquiera de los dos valores y,
  si no coincide con ninguno, se marca «revisar» en vez de faltante. Así se puede contar con
  la tienda abierta.

### Comparación y alertas
- `diferencia = contado − esperado_fin`; `valor = diferencia × costo` (el costo que ya usa Chu para «Reponer todo cuesta…»).
- Tolerancia: esencias ± el mayor entre 3 g y 1 % (margen al pesar); unidades 0.
- Fuera de tolerancia:
  - **Faltante** (rojo): alerta inmediata al dueño por Telegram y en «Chu te avisa». Ejemplo:
    «Conteo sorpresa: faltan 18 g de 9PM ($6.300) y 1 CREED SILVER ($260.000). Contó: Laura.
    Trabajaron desde el último conteo: Laura, Juan».
  - **Sobrante** (amarillo): suele ser una compra no registrada o una venta mal registrada.
    Se avisa como «revisar».
- Al dueño le llega el informe completo con el total faltante en pesos y la comparación con
  el conteo anterior («este mes faltó $X, el mes pasado $Y»).

### Aprobar y pasar a VectorPOS (decidido: lo hace Chu)
- El dueño revisa el informe y toca «Aprobar» (o lo dice: «sí, apruébalo»).
- Chu crea en VectorPOS un **Registro de saldo** con la fecha del conteo y cada producto con
  la cantidad contada. Lo hace como un cajero: «Crear registro» → producto → cantidad →
  «Agregar producto» → … → «Guardar registro».
- Comprueba que el registro quedó con todas las líneas. Así VectorPOS calcula sus propios
  faltantes y sobrantes y las dos cifras se pueden comparar.
- Igual que con ventas: primero un ensayo con candado, que no guarda, y luego una prueba real
  pequeña de 1 producto, con el dueño presente.
- Recomendación (no es código): que los trabajadores no tengan el usuario Admin de VectorPOS,
  porque con él pueden modificar o eliminar registros de saldo.

### Historial en la web
- Pestaña «Inventario → Conteos» (solo administrador):
  - lista de conteos con el faltante en pesos;
  - gráfica del faltante por mes;
  - productos que más fallan;
  - diferencias por quién contó y por quién trabajó en cada periodo.
- Exportar a Excel, como el resto.

## Lo que queda a criterio del constructor
- Diseño visual de la pantalla de conteo (debe servir en celular, con teclado numérico grande).
- Mensajes exactos de las alertas y de la voz.
- Hora de la foto diaria (después del cierre, como la meta).

## Decisiones del dueño
- Enfoque: conteo en la web con conteos sorpresa semanales.
- Los números aprobados los pasa Chu a VectorPOS como Registro de saldo.
