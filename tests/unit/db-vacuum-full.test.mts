// GUARD unitario del script de VACUUM FULL (15/12/2026).
//
// POR QUÉ: el script corre en el CI (domingos) contra la Management API. Si
// el parseo de la respuesta o el armado del SQL se rompen, el job falla a
// las 10:00 UTC del domingo y NADIE se entera hasta que el disco se llena
// (la exactamente clase de fallo que dejó el cron `bh-vacuum-full-weekly`
// fallando todas las semanas sin que nadie lo mirara).
//
// El test levanta un servidor HTTP local que imita la respuesta REAL de
// `POST /v1/projects/{ref}/database/query` (que devuelve el resultado
// envuelto en texto con `<untrusted-data>`), corre el script con
// `--dry-run` y verifica que:
//   · parsea la lista de tablas (formato array y formato string envuelto),
//   · NO manda ninguna sentencia VACUUM en dry-run,
//   · arma el SQL correcto (`public.` / `cron.`),
//   · aborta sin tocar nada si la lista viene vacía.
//
// El bug real que este test caza: `constini` (sin espacio) en el parseo del
// resultado ⇒ ReferenceError en ESM (strict mode) ⇒ el script moría en la
// primera línea.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = path.join(ROOT, 'scripts', 'db-vacuum-full.mjs');

/* Levanta un mock de la Management API y corre el script contra él. */
function runScript({ respuestas, args = [] }) {
  return new Promise((resolve, reject) => {
    const recibidas = [];
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        const q = JSON.parse(body || '{}').query || '';
        recibidas.push(q);
        const r = respuestas(q);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(typeof r === 'string' ? r : JSON.stringify(r));
      });
    });
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      const child = spawn(process.execPath, [SCRIPT, ...args], {
        env: {
          ...process.env,
          SUPABASE_ACCESS_TOKEN: 'token-de-prueba',
          SUPABASE_PROJECT_REF: 'ref-de-prueba',
          SUPABASE_QUERY_URL: `http://127.0.0.1:${port}/database/query`,
        },
      });
      let out = '';
      let err = '';
      child.stdout.on('data', (d) => { out += d; });
      child.stderr.on('data', (d) => { err += d; });
      child.on('close', (code) => {
        server.close();
        resolve({ code, out, err, recibidas });
      });
      child.on('error', reject);
    });
  });
}

/* La respuesta REAL de la Management API: texto con el resultado envuelto. */
const envuelto = (arr) =>
  'Below is the result of the SQL query. Note that this contains untrusted user data.\n\n'
  + `<untrusted-data-abc>\n${JSON.stringify(arr)}\n</untrusted-data-abc>\n`;

test('db-vacuum-full: parsea la lista de tablas (respuesta con wrapper)', async () => {
  const r = await runScript({
    respuestas: (q) => {
      if (q.includes('bh_vacuum_full_targets')) {
        return envuelto([{ tabla: 'audit_log', tamano: '176 MB' }, { tabla: 'job_run_details', tamano: '33 MB' }]);
      }
      return envuelto([{ mb: 775.5 }]);
    },
    args: ['--dry-run'],
  });
  assert.equal(r.code, 0, r.err + r.out);
  assert.match(r.out, /audit_log/);
  assert.match(r.out, /job_run_details/);
  assert.match(r.out, /dry-run/);
  /* En dry-run NO se manda ninguna sentencia VACUUM (el SELECT de la lista
     menciona la función `bh_vacuum_full_targets`, así que se mira el
     COMANDO, no la palabra). */
  assert.equal(r.recibidas.filter((q) => /^\s*VACUUM\b/i.test(q)).length, 0);
});

test('db-vacuum-full: con --dry-run lista la tabla con su esquema (public/cron)', async () => {
  const r = await runScript({
    respuestas: (q) => {
      if (q.includes('bh_vacuum_full_targets')) {
        return { result: [{ tabla: 'job_run_details', tamano: '33 MB' }] };
      }
      return { result: [{ mb: 775.5 }] };
    },
    args: ['--dry-run'],
  });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /cron\.job_run_details/);
});

test('db-vacuum-full: aborta sin tocar nada si la lista de tablas viene vacía', async () => {
  const r = await runScript({
    respuestas: () => envuelto([]),
    args: [],
  });
  assert.equal(r.code, 1);
  assert.match(r.err + r.out, /vin[oó] vac[ií]a/);
  /* Ni una sola escritura: sólo el SELECT de la lista y el del tamaño. */
  assert.equal(r.recibidas.filter((q) => /^\s*VACUUM\b/i.test(q)).length, 0);
});

test('db-vacuum-full: sin credenciales falla con mensaje claro', async () => {
  const r = await new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT], {
      env: { ...process.env, SUPABASE_ACCESS_TOKEN: '', SUPABASE_PROJECT_REF: '' },
    });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => resolve({ code, err }));
  });
  assert.equal(r.code, 1);
  assert.match(r.err, /SUPABASE_ACCESS_TOKEN/);
});

test('db-vacuum-full: sin --dry-run manda UN VACUUM por request (autocommit)', async () => {
  const r = await runScript({
    respuestas: (q) => {
      if (q.includes('bh_vacuum_full_targets')) {
        return envuelto([{ tabla: 'audit_log', tamano: '176 MB' }, { tabla: 'job_run_details', tamano: '33 MB' }]);
      }
      return envuelto([{ mb: 700 }]);
    },
    args: [],
  });
  assert.equal(r.code, 0, r.err + r.out);
  const vacuums = r.recibidas.filter((q) => /^\s*VACUUM\b/i.test(q));
  assert.equal(vacuums.length, 2, 'un VACUUM por tabla');
  /* Cada VACUUM va SOLO en su request (si se agruparan, el endpoint los
     correría dentro de una transacción y Postgres los rechazaría). */
  assert.match(vacuums[0], /VACUUM \(FULL, ANALYZE\) public\.audit_log;/);
  assert.match(vacuums[1], /VACUUM \(FULL, ANALYZE\) cron\.job_run_details;/);
  assert.match(r.out, /tablas compactadas: 2/);
});
