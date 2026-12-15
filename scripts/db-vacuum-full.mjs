#!/usr/bin/env node
/* ============================================================
   VACUUM FULL semanal de la base (15/12/2026)
   ============================================================
   POR QUÉ ESTE SCRIPT EXISTE: el VACUUM FULL no puede correr dentro de
   Postgres (ni desde pg_cron, ni desde un PROCEDURE con COMMIT, ni por
   dblink). Medido el 15/12/2026:
     · pg_cron → "VACUUM cannot run inside a transaction block"
     · PROCEDURE con COMMIT → "VACUUM cannot be executed from a function"
     · dblink → "password or GSSAPI delegated credentials required"
       (el rol `postgres` de Supabase no es superuser)
   Tiene que correr como comando de PRIMER NIVEL de una sesión. El endpoint
   /database/query de la Management API ejecuta en autocommit → ahí el VACUUM
   es legal (verificado: VACUUM FULL sobre audit_log compactó sus particiones
   y bajó la base de 913 MB a 775 MB).

   CÓMO: llama al MISMO endpoint que usa el MCP de Supabase, con las
   credenciales que ya están en el repo (SUPABASE_ACCESS_TOKEN +
   SUPABASE_PROJECT_REF). Cada VACUUM va en su propia request para que
   ninguno quede dentro de una transacción.

   La lista de tablas sale de `public.bh_vacuum_full_targets()` (fuente de
   verdad única, en la migración 20261215000001).

   Uso:
     SUPABASE_ACCESS_TOKEN=... SUPABASE_PROJECT_REF=... node scripts/db-vacuum-full.mjs
     (lo invoca el workflow .github/workflows/db-maintenance.yml, domingos 10:00 UTC)

     Flags:
       --dry-run      lista las tablas y NO compacta nada (para probar el script)
       --only <tabla> compacta sólo esa tabla (depuración)
   ============================================================ */

const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const REF = process.env.SUPABASE_PROJECT_REF;

if (!TOKEN || !REF) {
  console.error('Faltan SUPABASE_ACCESS_TOKEN y/o SUPABASE_PROJECT_REF.');
  process.exit(1);
}

/* El endpoint real es el de la Management API. `SUPABASE_QUERY_URL` existe
   para poder probar el script contra un servidor local (los tests unitarios
   levantan un mock) sin tocar la base de producción. */
const QUERY_URL = process.env.SUPABASE_QUERY_URL
  || `https://api.supabase.com/v1/projects/${REF}/database/query`;

/* Ejecuta un SQL contra la base. Cada llamada es autocommit: una sentencia
   VACUUM tiene que ir sola en su request. */
async function sql(query) {
  const res = await fetch(QUERY_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query }),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`SQL ${res.status}: ${text.slice(0, 400)}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/* La API puede devolver un array de filas, un objeto {result: ...} o el
   texto envuelto (<untrusted-data>…</untrusted-data>). Normalizamos a un
   array de filas en los tres casos. */
function rowsOf(res) {
  if (Array.isArray(res)) return res;
  if (typeof res === 'string') return rowsFromText(res);
  if (res && typeof res === 'object') {
    if (Array.isArray(res.result)) return res.result;
    if (typeof res.result === 'string') return rowsFromText(res.result);
  }
  return [];
}

/* Saca el array JSON del texto envuelto que devuelve la API. */
function rowsFromText(text) {
  const ini = text.indexOf('[');
  const fin = text.lastIndexOf(']');
  if (ini >= 0 && fin > ini) {
    try { return JSON.parse(text.slice(ini, fin + 1)); } catch { /* sigue */ }
  }
  return [];
}

async function dbSizeMb() {
  const rows = rowsOf(await sql("SELECT round(pg_database_size('postgres') / 1024.0 / 1024, 1) AS mb;"));
  return rows.length ? Number(rows[0].mb) : null;
}

async function main() {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes('--dry-run');
  const iOnly = argv.indexOf('--only');
  const only = iOnly >= 0 ? (argv[iOnly + 1] || '') : '';

  const before = await dbSizeMb();
  console.log(`[db-vacuum] base antes: ${before != null ? before + ' MB' : '?'}`);

  let targets = rowsOf(await sql('SELECT tabla, tamano FROM public.bh_vacuum_full_targets();'));
  if (!targets.length) {
    console.error('[db-vacuum] la lista de tablas vino vacía: se aborta sin tocar nada.');
    /* `process.exitCode` en vez de `process.exit()`: en Windows, matar el
       proceso con un fetch abierto aborta con 0xC0000409 (parece un crash
       del script en el log del CI). */
    process.exitCode = 1;
    return;
  }
  if (only) {
    targets = targets.filter((t) => t.tabla === only);
    if (!targets.length) {
      console.error(`[db-vacuum] no hay ninguna tabla llamada "${only}" en la lista: se aborta.`);
      process.exitCode = 1;
      return;
    }
  }

  let ok = 0;
  let fallos = 0;
  for (const t of targets) {
    const schema = t.tabla === 'job_run_details' ? 'cron' : 'public';
    const full = `${schema}.${t.tabla}`;
    if (dryRun) {
      console.log(`[db-vacuum] (dry-run) VACUUM (FULL, ANALYZE) ${full} (${t.tamano})`);
      continue;
    }
    process.stdout.write(`[db-vacuum] VACUUM (FULL, ANALYZE) ${full} (${t.tamano})… `);
    try {
      await sql(`VACUUM (FULL, ANALYZE) ${full};`);
      console.log('ok');
      ok += 1;
    } catch (err) {
      /* Un fallo individual no corta el resto: el objetivo es recuperar
         todo el espacio posible, tabla por tabla. */
      console.log(`FALLO: ${err.message}`);
      fallos += 1;
    }
  }

  if (dryRun) {
    console.log(`[db-vacuum] dry-run: ${targets.length} tablas listadas, nada se compactó.`);
    return;
  }

  const after = await dbSizeMb();
  console.log(`[db-vacuum] base después: ${after != null ? after + ' MB' : '?'}`);
  if (before != null && after != null) {
    console.log(`[db-vacuum] espacio recuperado: ${(before - after).toFixed(1)} MB`);
  }
  console.log(`[db-vacuum] tablas compactadas: ${ok} · fallos: ${fallos}`);
  if (fallos > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error('[db-vacuum] error fatal:', err && err.message ? err.message : err);
  process.exit(1);
});
