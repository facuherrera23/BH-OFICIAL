#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════════════════
   PARIDAD DEL MÓDULO DE ALQUILERES
   ───────────────────────────────────────────────────────────────────────────
   El módulo de Alquileres del panel es un PORT del standalone del empleador
   (`alquileres2.html`, el HTML que le dio Dani). Ese archivo NO se versiona
   (es del empleador y pesa 225 KB), pero el módulo tiene que seguir siendo
   SU versión: todas sus funciones y todos sus botones.

   Este script compara, función por función y botón por botón, el standalone
   contra el módulo cloud (core + shell) y avisa si:
     · el standalone trae una función que el módulo no tiene  → falta portar
     · el standalone trae un botón que el shell no tiene      → falta portar
     · el hash del standalone cambió                          → Dani mandó una
                                                                versión nueva

   Uso:
     node scripts/alquileres-paridad.mjs              → chequea (exit 1 si falla)
     node scripts/alquileres-paridad.mjs --actualizar → actualiza el manifiesto

   El manifiesto (`docs/alquileres/standalone-alquileres2.json`) sí se
   versiona: guarda el hash de la versión del standalone contra la que se
   portó, para detectar que llegó una nueva.
   ═══════════════════════════════════════════════════════════════════════════ */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = process.cwd();
const P_STANDALONE = path.join(ROOT, 'alquileres2.html');
const P_CORE = path.join(ROOT, 'assets', 'js', 'alquileres-core.js');
const P_APP = path.join(ROOT, 'assets', 'js', 'alquileres-app.js');
const P_SHELL = path.join(ROOT, 'alquileres.html');
const P_MANIFEST = path.join(ROOT, 'docs', 'alquileres', 'standalone-alquileres2.json');

const actualizar = process.argv.includes('--actualizar');
const leer = (p) => fs.readFileSync(p, 'utf8');
const existe = (p) => fs.existsSync(p);

/* ── 1) el standalone ─────────────────────────────────────────────────── */
if (!existe(P_STANDALONE)) {
  console.log('ℹ No está alquileres2.html en este repo (es el archivo del empleador, no se versiona).');
  console.log('  Nada que comparar. Para portar una versión nueva, dejá el archivo en la raíz y volvé a correr esto.');
  process.exit(0);
}
const s2raw = leer(P_STANDALONE);
const hash = crypto.createHash('sha256').update(s2raw).digest('hex');

/* el script grande del standalone (todo va inline) */
const scripts = [...s2raw.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
  .map((m) => ({ attrs: (m[1] || '').trim(), body: m[2] || '' }))
  .sort((a, b) => b.body.length - a.body.length);
const s2script = scripts[0].body;

/* ── 2) inventario de funciones ───────────────────────────────────────── */
function funciones(src) {
  const out = new Set();
  const re = /(?:^|\n)\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g;
  let m;
  while ((m = re.exec(src))) out.add(m[1]);
  return out;
}
const fS2 = funciones(s2script);
const fCore = funciones(existe(P_CORE) ? leer(P_CORE) : '');
const fApp = funciones(existe(P_APP) ? leer(P_APP) : '');
const sinPortar = [...fS2].filter((n) => !fCore.has(n) && !fApp.has(n)).sort();

/* ── 3) botones del header del standalone ─────────────────────────────── */
const markup = s2raw.replace(/<script\b[\s\S]*?<\/script>/gi, '').replace(/<style\b[\s\S]*?<\/style>/gi, '');
const botones = [...markup.matchAll(/<button\b[^>]*onclick="([^"]+)"/g)].map((m) => m[1].trim());
const shell = existe(P_SHELL) ? leer(P_SHELL) : '';
const botonesShell = [...shell.matchAll(/<button\b[^>]*onclick="([^"]+)"/g)].map((m) => m[1].trim());
const botonesFaltan = botones.filter((b) => !botonesShell.includes(b));

/* ── 4) manifiesto ────────────────────────────────────────────────────── */
let manifiesto = null;
if (existe(P_MANIFEST)) {
  try { manifiesto = JSON.parse(leer(P_MANIFEST)); } catch (e) { manifiesto = null; }
}
const cambio = manifiesto && manifiesto.hash !== hash;

const reporte = {
  archivo: 'alquileres2.html',
  hash,
  bytes: Buffer.byteLength(s2raw, 'utf8'),
  actualizado: new Date().toISOString(),
  funciones_standalone: fS2.size,
  funciones_core: fCore.size,
  funciones_app: fApp.size,
  funciones_sin_portar: sinPortar,
  botones_standalone: botones.length,
  botones_sin_portar: botonesFaltan,
};

console.log('═══ Paridad del módulo de Alquileres ═══');
console.log(`standalone : alquileres2.html (${(reporte.bytes / 1024).toFixed(0)} KB, sha256 ${hash.slice(0, 12)}…)`);
console.log(`módulo    : alquileres-core.js (${fCore.size} funciones) + alquileres-app.js (${fApp.size}) + alquileres.html (${botonesShell.length} botones)`);
console.log(`standalone: ${fS2.size} funciones · ${botones.length} botones en el header`);

let fallos = 0;
if (sinPortar.length) {
  fallos++;
  console.log(`\n✘ Funciones del standalone que el módulo NO tiene (${sinPortar.length}): ${sinPortar.join(', ')}`);
  console.log('  → hay que portarlas al core (o al app) antes de dizer que el módulo es equivalente.');
}
if (botonesFaltan.length) {
  fallos++;
  console.log(`\n✘ Botones del standalone que el shell NO tiene (${botonesFaltan.length}): ${botonesFaltan.join(' | ')}`);
  console.log('  → hay que agregarlos a alquileres.html.');
}
if (cambio) {
  fallos++;
  console.log(`\n✘ El standalone CAMBIÓ (hash distinto al del manifiesto: ${manifiesto.hash.slice(0, 12)}…).`);
  console.log('  → Dani mandó una versión nueva: hay que portar los cambios y después');
  console.log('    correr: node scripts/alquileres-paridad.mjs --actualizar');
}
if (!manifiesto) {
  console.log(`\nℹ No hay manifiesto todavía. Generalo con: node scripts/alquileres-paridad.mjs --actualizar`);
}

if (actualizar) {
  fs.mkdirSync(path.dirname(P_MANIFEST), { recursive: true });
  fs.writeFileSync(P_MANIFEST, JSON.stringify(reporte, null, 2) + '\n', 'utf8');
  console.log(`\n✔ Manifiesto actualizado: ${path.relative(ROOT, P_MANIFEST)}`);
  process.exit(0);
}

if (!fallos) console.log('\n✔ Todo en paridad: el módulo tiene todas las funciones y los botones del standalone.');
process.exit(fallos ? 1 : 0);
