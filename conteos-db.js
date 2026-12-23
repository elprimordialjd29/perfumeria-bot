// ════════════════════════════════════════════════════════════
// Conteos de inventario: guardado en el PostgreSQL propio
// conteos       → un conteo (mensual o sorpresa) y su estado
// conteo_lineas → cada producto: esperado (oculto al trabajador), contado y resultado
// ════════════════════════════════════════════════════════════
const PG = require('./database-pg');
const { evaluarLinea } = require('./conteos');

let listo = null;
function preparar() {
  if (!listo) {
    listo = PG.q(`
      create table if not exists conteos (
        id bigserial primary key,
        tipo text not null,
        estado text not null default 'abierto',
        creado timestamptz not null default now(),
        vence timestamptz,
        abierto_por text,
        terminado timestamptz,
        terminado_por text,
        aprobado timestamptz,
        id_registro_pos text
      );
      create table if not exists conteo_lineas (
        conteo_id bigint not null references conteos(id) on delete cascade,
        producto text not null,
        categoria text default '',
        medida text default '',
        esperado_inicio numeric default 0,
        esperado_fin numeric,
        costo numeric default 0,
        contado numeric,
        contado_por text,
        contado_en timestamptz,
        estado text,
        diferencia numeric,
        valor numeric,
        primary key (conteo_id, producto)
      );
      -- false: al tocar «Terminé» no se pudo leer VectorPOS (lo esperado al final es una copia del inicio)
      alter table conteos add column if not exists fin_leido boolean;
    `).catch(e => { listo = null; throw e; });
  }
  return listo;
}
async function q(sql, params) { await preparar(); return PG.q(sql, params); }

/** Abre un conteo con la foto de VectorPOS de ese momento. */
async function crearConteo({ tipo, vence = null, abiertoPor = '', items = [] }) {
  if (!items.length) throw new Error('No hay productos para contar.');
  const [c] = await q('insert into conteos (tipo, vence, abierto_por) values ($1, $2, $3) returning id', [tipo, vence, abiertoPor]);
  const filas = items.map(p => [c.id, p.nombre, p.categoria || '', p.medida || '', Number(p.saldo) || 0, Number(p.costoUnidad) || 0]);
  await q(`insert into conteo_lineas (conteo_id, producto, categoria, medida, esperado_inicio, costo)
           select * from unnest($1::bigint[], $2::text[], $3::text[], $4::text[], $5::numeric[], $6::numeric[])
           on conflict do nothing`, [0, 1, 2, 3, 4, 5].map(i => filas.map(f => f[i])));
  return c.id;
}

/** El conteo que hay que hacer ahora (el más antiguo abierto y sin vencer). */
async function conteoAbierto() {
  const [c] = await q(`select id, tipo, creado, vence, abierto_por from conteos
                       where estado = 'abierto' and (vence is null or vence > now()) order by creado limit 1`);
  return c || null;
}

/** Lo que ve el trabajador: SIN lo esperado ni el costo (conteo a ciegas). */
async function lineasParaContar(id) {
  return q(`select producto, categoria, medida, contado, contado_por from conteo_lineas
            where conteo_id = $1 order by categoria, producto`, [id]);
}

async function guardarLinea(id, producto, contado, quien) {
  const r = await q(`update conteo_lineas l set contado = $3, contado_por = $4, contado_en = now()
                     from conteos c where c.id = l.conteo_id and c.estado = 'abierto'
                       and (c.vence is null or c.vence > now()) and l.conteo_id = $1 and l.producto = $2
                     returning l.producto`, [id, producto, contado, quien]);
  if (!r.length) throw new Error('Ese producto no está en el conteo, o el conteo ya se cerró.');
}

/** Cierra el conteo y compara con lo esperado al abrir y al terminar. */
async function terminar(id, quien, esperadoFin = new Map()) {
  const cerrado = await q(`update conteos set estado = 'terminado', terminado = now(), terminado_por = $2, fin_leido = $3
                           where id = $1 and estado = 'abierto' returning id`, [id, quien, esperadoFin.size > 0]);
  if (!cerrado.length) throw new Error('Ese conteo ya no está abierto.');
  const lineas = await q('select * from conteo_lineas where conteo_id = $1 order by categoria, producto', [id]);
  const evaluadas = lineas.map(l => {
    const fin = esperadoFin.has(l.producto) ? Number(esperadoFin.get(l.producto)) : l.esperado_inicio;
    const ev = evaluarLinea({ medida: l.medida, esperadoInicio: l.esperado_inicio, esperadoFin: fin, contado: l.contado, costoUnidad: l.costo });
    return { ...l, esperado_fin: fin, ...ev };
  });
  if (evaluadas.length) {
    await q(`update conteo_lineas l set esperado_fin = v.fin, estado = v.estado, diferencia = v.dif, valor = v.valor
             from unnest($2::text[], $3::numeric[], $4::text[], $5::numeric[], $6::numeric[]) as v(producto, fin, estado, dif, valor)
             where l.conteo_id = $1 and l.producto = v.producto`,
    [id, evaluadas.map(l => l.producto), evaluadas.map(l => l.esperado_fin), evaluadas.map(l => l.estado), evaluadas.map(l => l.diferencia), evaluadas.map(l => l.valor)]);
  }
  return evaluadas;
}

/** Reserva el conteo para pasarlo a VectorPOS: solo una llamada lo consigue. */
async function marcarAprobando(id) {
  return (await q(`update conteos set estado = 'aprobando' where id = $1 and estado = 'terminado' returning id`, [id])).length === 1;
}
async function marcarAprobado(id, idRegistro) {
  await q(`update conteos set estado = 'aprobado', aprobado = now(), id_registro_pos = $2 where id = $1`, [id, idRegistro || '']);
}
/** Si escribir en VectorPOS falló ANTES de guardar, se puede volver a intentar. */
async function soltarAprobando(id) {
  await q(`update conteos set estado = 'terminado' where id = $1 and estado = 'aprobando'`, [id]);
}

/** Marca vencidos los conteos abiertos cuyo plazo pasó; devuelve los recién vencidos. */
async function vencer() {
  return q(`update conteos set estado = 'vencido' where estado = 'abierto' and vence is not null and vence <= now()
            returning id, tipo, creado, vence`);
}

async function listar({ limite = 20 } = {}) {
  return q(`select c.*, count(l.producto)::int as productos, count(l.contado)::int as contados,
                   coalesce(sum(-l.valor) filter (where l.estado = 'faltante'), 0) as faltante,
                   coalesce(sum(l.valor) filter (where l.estado = 'sobrante'), 0) as sobrante,
                   count(*) filter (where l.estado = 'revisar')::int as revisar
            from conteos c left join conteo_lineas l on l.conteo_id = c.id
            group by c.id order by c.creado desc limit $1`, [limite]);
}

async function detalle(id) {
  const [conteo] = await q('select * from conteos where id = $1', [id]);
  if (!conteo) return null;
  const lineas = await q('select * from conteo_lineas where conteo_id = $1 order by categoria, producto', [id]);
  return { conteo, lineas };
}

/** Las últimas sorpresas, para rotar productos y repetir lo que salió mal. */
async function historialSorpresas(n = 4) {
  const filas = await q(`select c.id, array_agg(l.producto) as productos,
                                array_agg(l.producto) filter (where l.estado in ('faltante','sobrante','revisar')) as malas
                         from conteos c join conteo_lineas l on l.conteo_id = c.id
                         where c.tipo = 'sorpresa' group by c.id order by c.id desc limit $1`, [n]);
  return filas.reverse().map(f => ({ productos: f.productos || [], malas: f.malas || [] }));
}

async function cancelar(id) {
  return (await q(`update conteos set estado = 'cancelado' where id = $1 and estado = 'abierto' returning id`, [id])).length === 1;
}

/** Cuándo se terminó el conteo anterior a este (para saber quién trabajó desde entonces). */
async function anteriorTerminado(id) {
  const [r] = await q(`select terminado from conteos where id < $1 and terminado is not null order by id desc limit 1`, [id]);
  return r?.terminado || null;
}

async function borrarTodo() {
  if (!/test/.test(process.env.DATABASE_URL || '')) throw new Error('borrarTodo solo en la base de pruebas');
  await q('truncate conteos cascade');
}

module.exports = {
  crearConteo, conteoAbierto, lineasParaContar, guardarLinea, terminar, marcarAprobando, marcarAprobado,
  soltarAprobando, vencer, cancelar, anteriorTerminado, listar, detalle, historialSorpresas, borrarTodo, cerrar: () => PG.cerrar(),
};
