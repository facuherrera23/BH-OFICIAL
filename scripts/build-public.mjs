#!/usr/bin/env node
/* ============================================================
   BIENENHAUS — Build del sitio público (Cloudflare Pages)
   ------------------------------------------------------------
   Copia SOLO la superficie pública del repo al directorio de
   salida (default: dist/), que es lo que Cloudflare Pages sirve.

   Por qué existe (migración 31/12/2026): GitHub Pages servía el
   repo ENTERO desde la raíz — AGENTS.md, README.md, supabase/
   (edge functions), docs/, scripts/ y tests/ eran descargables
   por cualquiera desde bienenhaus.com.ar. Este build usa una
   LISTA BLANCA explícita: todo lo que no está acá, NO se sirve.

   Regla: al agregar una página pública al repo, sumarla a
   PUBLIC_ROOT_FILES en el MISMO commit (el guard
   tests/build-publico.spec.js lo exige: todo *.html versionado
   en la raíz tiene que estar en la lista o en EXCLUIDAS con
   motivo explícito).
   ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/* Archivos sueltos de la raíz que conforman el sitio público. */
const PUBLIC_ROOT_FILES = [
  /* Páginas HTML públicas (las 16 versionadas en la raíz) */
  'index.html',
  'propiedades.html',
  'canal.html',
  'tasacion.html',
  'admin.html',
  'alquileres.html',
  'portal-propietario.html',
  'encuesta.html',
  'confirmar-visita.html',
  'qr-propiedad.html',
  'qr-tasacion.html',
  'qr-visita.html',
  'politica-de-privacidad.html',
  'terminos-y-condiciones.html',
  '403.html',
  '404.html',
  /* Estáticos compartidos */
  'favicon.ico',
  'og-image.jpg',
  'robots.txt',
  'sitemap.xml',
];

/* Directorios completos que se copian recursivamente. */
const PUBLIC_DIRS = [
  'assets',      /* js, css, images, data, vendor */
  'fichas',      /* fichas de propiedades generadas por CI */
  '.well-known', /* security.txt */
];

/* Lo que NUNCA se sirve, documentado explícitamente (el guard lo
   verifica): código interno, documentación, configuración y datos. */
const EXCLUIDAS = [
  'AGENTS.md', 'README.md', 'CNAME', '.nojekyll', '.editorconfig', '.gitattributes',
  'package.json', 'package-lock.json', 'playwright.config.js', 'deno.lock',
  'supabase/', 'docs/', 'scripts/', 'tests/', '.github/', 'backups/',
];

const outDir = path.resolve(process.argv[2] || 'dist');

/* Limpieza: el output empieza vacío en cada build. */
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

let copied = 0;
let bytes = 0;
const missing = [];

function copyFile(rel) {
  const src = path.join(ROOT, rel);
  if (!fs.existsSync(src)) { missing.push(rel); return; }
  const dest = path.join(outDir, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  copied++;
  bytes += fs.statSync(src).size;
}

function copyDir(rel) {
  const src = path.join(ROOT, rel);
  if (!fs.existsSync(src)) { missing.push(rel + '/'); return; }
  const stack = [src];
  while (stack.length) {
    const dir = stack.pop();
    const relDir = path.relative(ROOT, dir);
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const relPath = relDir ? path.join(relDir, entry.name) : entry.name;
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        copyFile(relPath);
      }
    }
  }
}

for (const f of PUBLIC_ROOT_FILES) copyFile(f);
for (const d of PUBLIC_DIRS) copyDir(d);

/* index.html es el núcleo del sitio: si falta, el build falla.
   El resto ausente se reporta como warning (p. ej. fichas/ en un
   proyecto recién creado puede todavía no existir). */
const fatal = missing.filter((m) => m === 'index.html' || m === 'sitemap.xml' || m === 'robots.txt');
if (missing.length) {
  console.warn('[build-public] avisos — no encontrados (se omiten):');
  for (const m of missing) console.warn('  - ' + m);
}
if (fatal.length) {
  console.error('[build-public] FATAL: faltan archivos esenciales del sitio: ' + fatal.join(', '));
  process.exit(1);
}

const mb = (bytes / (1024 * 1024)).toFixed(2);
console.log(`[build-public] OK: ${copied} archivos (${mb} MB) -> ${path.relative(ROOT, outDir) || '.'}`);
console.log('[build-public] Servido SOLO desde la lista blanca; todo lo demás (supabase/, docs/, scripts/, tests/, *.md internos) NO se publica.');
