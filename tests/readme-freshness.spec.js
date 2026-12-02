// Guard anti-drift de documentación (2026-12-02).
//
// PROBLEMA QUE MATA:
//   El README declaraba cifras que ya no coincidían con el repo y módulos
//   enteros que NO aparecían en ningún lado. En 6 meses el README decía
//   "63 tablas" (real: 93), "114 migraciones" (real: 204), "48 edge functions"
//   (real: 70) y "32 specs" (real: 100) — y de paso marcaba Facebook y TikTok
//   como "Próximamente" cuando ambos tenían backend + UI desde el 11/11.
//   Un README que miente es peor que un README incompleto: el dueño y el
//   equipo toman decisiones sobre datos falsos.
//
// QUÉ CHEQUEA (todo estático: lee el repo, NO toca la BD ni la red):
//   1. Las cifras del bloque "Estado del sistema" coinciden con el repo.
//   2. TODA edge function del repo aparece mencionada en el README.
//   3. TODA tabla creada por migración aparece mencionada en el README.
//   4. TODO script de assets/js (y assets/js/pages) aparece en el README.
//   5. TODA página HTML pública del root aparece en el README.
//   6. El número de tabs del panel coincide con admin.html.
//   7. No quedan números viejos ("63 tablas", "114 migraciones", "32 specs",
//      "65 tests", "21 jobs") flotando en el documento.
//
// Si agregás un módulo, una tabla, una función o un script: agregalo al
// README en el MISMO commit y este spec te lo cobra.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const README = read('README.md');

/* ------------------------------------------------------------------ */
/* Helpers de conteo                                                   */
/* ------------------------------------------------------------------ */

function migrationFiles() {
  return fs
    .readdirSync(path.join(ROOT, 'supabase', 'migrations'))
    .filter((f) => f.endsWith('.sql'));
}

/** Carpetas de funciones deployables (con index.ts, sin _shared). */
function functionDirs() {
  const base = path.join(ROOT, 'supabase', 'functions');
  return fs
    .readdirSync(base)
    .filter((d) => {
      if (d === '_shared') return false;
      try {
        return (
          fs.statSync(path.join(base, d)).isDirectory() &&
          fs.existsSync(path.join(base, d, 'index.ts'))
        );
      } catch (_) {
        return false;
      }
    })
    .sort();
}

/** Tablas creadas por migración (CREATE TABLE, con o sin IF NOT EXISTS). */
function tablesInMigrations() {
  const dir = path.join(ROOT, 'supabase', 'migrations');
  const re =
    /create\s+(?:or\s+replace\s+)?table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?"?([a-z0-9_]+)"?/gi;
  const out = new Set();
  for (const f of migrationFiles()) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    let m;
    while ((m = re.exec(src)) !== null) {
      const name = m[1].toLowerCase();
      // Falsos positivos del regex: palabras clave SQL capturadas como tabla.
      if (['if', 'public', 'not', 'exists', 'only'].includes(name)) continue;
      out.add(name);
    }
  }
  return out;
}

function specFiles() {
  return fs
    .readdirSync(path.join(ROOT, 'tests'))
    .filter((f) => f.endsWith('.spec.js'));
}

function adminTabs() {
  const admin = read('admin.html');
  return [...new Set([...admin.matchAll(/data-tab="([^"]+)"/g)].map((m) => m[1]))];
}

/** Páginas HTML públicas del root (sólo las versionadas: ignora artefactos gitignored). */
function rootHtmlPages() {
  // El standalone del dueño con datos de clientes está en .gitignore: NO es una
  // página del sitio y no tiene que estar documentada.
  const ignored = read('.gitignore')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => l.replace(/^\//, ''))
    // Convierte el patrón de .gitignore en un regex: sólo se soporta '*'.
    .map((pat) => new RegExp('^' + pat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$'));

  return fs
    .readdirSync(ROOT)
    .filter((f) => f.endsWith('.html'))
    .filter((f) => !ignored.some((re) => re.test(f)))
    .sort();
}

function jsFiles(dir) {
  const base = path.join(ROOT, dir);
  if (!fs.existsSync(base)) return [];
  return fs
    .readdirSync(base)
    .filter((f) => f.endsWith('.js') && f !== 'zod.umd.js')
    .sort();
}

/**
 * Extrae el número que el README declara en la fila del bloque
 * "Estado del sistema" para una métrica dada.
 */
function declaredNumber(label) {
  const safe = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    `\\|\\s*${safe}[^\\n]*?\\*\\*([0-9][0-9. ]*)\\*\\*`,
    'i'
  );
  const m = README.match(re);
  if (!m) return null;
  return parseInt(m[1].replace(/[^\d]/g, ''), 10);
}

/* ================================================================== */
/* 1. Cifras del bloque "Estado del sistema"                          */
/* ================================================================== */

test('README: las cifras del bloque de estado coinciden con el repo', () => {
  const expected = {
    'Migraciones SQL': migrationFiles().length,
    'Edge Functions **en el repo**': functionDirs().length,
    'Specs Playwright': specFiles().length,
    'Tabs del panel': adminTabs().length,
  };
  for (const [label, real] of Object.entries(expected)) {
    const declared = declaredNumber(label);
    expect(declared, `el README no declara el número de "${label}"`).not.toBeNull();
    expect(
      declared,
      `README desactualizado: "${label}" dice ${declared} y el repo tiene ${real}`
    ).toBe(real);
  }
});

/* ================================================================== */
/* 2. Toda edge function del repo está documentada                    */
/* ================================================================== */

test('README: toda Edge Function del repo está documentada', () => {
  const missing = functionDirs().filter((fn) => !README.includes(fn));
  expect(
    missing,
    `Edge Functions sin documentar en el README: ${missing.join(', ')}`
  ).toEqual([]);
});

/* ================================================================== */
/* 3. Toda tabla creada por migración está documentada                 */
/* ================================================================== */

test('README: toda tabla creada por migración está documentada', () => {
  const missing = [...tablesInMigrations()]
    .filter((t) => !README.includes(t))
    .sort();
  expect(
    missing,
    `Tablas sin documentar en el README: ${missing.join(', ')}`
  ).toEqual([]);
});

/* ================================================================== */
/* 4. Todo script de assets/js está documentado                        */
/* ================================================================== */

test('README: todo script de assets/js está documentado', () => {
  // El README documenta los scripts por su nombre de archivo (el árbol del
  // proyecto los lista con su ruta), así que el guard busca el basename.
  const missing = [...jsFiles('assets/js'), ...jsFiles('assets/js/pages')].filter(
    (f) => !README.includes(f)
  );
  expect(
    missing,
    `Scripts sin documentar en el README: ${missing.join(', ')}`
  ).toEqual([]);
});

/* ================================================================== */
/* 5. Toda página HTML del root está documentada                       */
/* ================================================================== */

test('README: toda página HTML pública está en "Páginas y URLs"', () => {
  const missing = rootHtmlPages().filter((f) => !README.includes(f));
  expect(
    missing,
    `Páginas HTML sin documentar en el README: ${missing.join(', ')}`
  ).toEqual([]);
});

/* ================================================================== */
/* 6. Los tabs del panel están documentados                            */
/* ================================================================== */

test('README: todos los tabs del panel están documentados', () => {
  const missing = adminTabs().filter((t) => !README.includes(t));
  expect(
    missing,
    `Tabs del panel sin documentar en el README: ${missing.join(', ')}`
  ).toEqual([]);
});

/* ================================================================== */
/* 7. Los links internos del índice apuntan a secciones reales         */
/* ================================================================== */

test('README: todos los links internos del índice resuelven', () => {
  // Slug estilo github-slugger: lowercase → trim → se quitan emoji y
  // puntuación (los espacios se conservan → guion inicial) → espacio→guion.
  const EMOJI =
    /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2190}-\u{21FF}\u{FE0F}\u{200D}\u{2B50}\u{2728}]/gu;
  const slug = (t) =>
    t
      .toLowerCase()
      .trim()
      .replace(EMOJI, '')
      .replace(/[`*_~]/g, '')
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .replace(/ /g, '-');

  const slugs = new Set(
    README.split('\n')
      .map((l) => l.replace(/\r$/, '').match(/^#{1,6}\s+(.*)$/))
      .filter(Boolean)
      .map((m) => slug(m[1].trim()))
  );

  const broken = [];
  for (const m of README.matchAll(/\]\(#([^)]+)\)/g)) {
    if (!slugs.has(m[1])) broken.push(m[1]);
  }
  expect(
    broken,
    `Links internos rotos en el README: ${[...new Set(broken)].join(', ')}`
  ).toEqual([]);
});

/* ================================================================== */
/* 8. El índice lista TODAS las secciones                              */
/* ================================================================== */

test('README: el índice lista todas las secciones del documento', () => {
  const EMOJI =
    /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2190}-\u{21FF}\u{FE0F}\u{200D}\u{2B50}\u{2728}]/gu;
  const slug = (t) =>
    t
      .toLowerCase()
      .trim()
      .replace(EMOJI, '')
      .replace(/[`*_~]/g, '')
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .replace(/ /g, '-');

  const lines = README.split('\n').map((l) => l.replace(/\r$/, ''));
  const idxStart = lines.findIndex((l) => /^##\s.*Índice/.test(l));
  const idxEnd = lines.findIndex((l, i) => i > idxStart && /^##\s/.test(l));
  expect(idxStart, 'el README no tiene sección de Índice').toBeGreaterThan(-1);
  expect(idxEnd, 'el Índice debe estar antes de otra sección H2').toBeGreaterThan(idxStart);

  const indexed = new Set(
    lines
      .slice(idxStart, idxEnd)
      .map((l) => l.match(/^\s*\d+\.\s*\[.+?\]\(#([^)]+)\)/))
      .filter(Boolean)
      .map((m) => m[1])
  );

  const sections = lines
    .filter((l) => /^##\s/.test(l))
    .map((l) => l.replace(/^##\s+/, '').trim())
    .filter((t) => !/Índice/.test(t));

  const missing = sections.filter((t) => !indexed.has(slug(t)));
  expect(
    missing,
    `Secciones sin entrada en el índice: ${missing.join(' · ')}`
  ).toEqual([]);
});

/* ================================================================== */
/* 9. No quedan cifras viejas flotando                                */
/* ================================================================== */

test('README: no quedan cifras desactualizadas flotando', () => {
  // El Changelog es un registro HISTÓRICO: sus cifras son correctas para su
  // fecha (el 15/10 había 63 tablas de verdad). El guard mira el cuerpo vivo
  // del documento, no la historia.
  const BODY = README.split('## 📝 Changelog')[0];
  const stale = [
    { re: /\b63 tablas\b/gi, why: 'las tablas reales son 93' },
    { re: /\b114 migraciones\b/gi, why: 'las migraciones reales son 204' },
    { re: /\btotal 105\b/gi, why: 'las migraciones reales son 204' },
    { re: /\b32 specs\b/gi, why: 'los specs reales son 101' },
    { re: /\b65 tests\b/gi, why: 'la suite real tiene 1.159 tests' },
    { re: /\b1\.076 tests\b/gi, why: 'la suite real tiene 1.159 tests' },
    { re: /\b21 jobs\b/gi, why: 'los crons reales son 34' },
    { re: /Panel administrativo \(14 m[óo]dulos\)/gi, why: 'los tabs reales son 15' },
    { re: /Panel administrativo \(15 m[óo]dulos\)/gi, why: 'son 15 tabs, no 15 módulos' },
  ];
  for (const { re, why } of stale) {
    const hits = BODY.match(re);
    expect(hits, `cifra vieja en el README (${why}): ${hits && hits.join(', ')}`).toBeNull();
  }
});

/* ================================================================== */
/* 10. El verify_jwt del README coincide con deploy.yml                */
/* ================================================================== */

test('README: el verify_jwt de cada Edge Function coincide con deploy.yml', () => {
  // La ÚNICA fuente de verdad del flag es deploy.yml (NO_VERIFY / EXCLUDED_FUNCTIONS).
  // Si el README dice "ON" para una función que está en NO_VERIFY, el documento
  // miente sobre el mapa real de la plataforma.
  const yml = read('.github/workflows/deploy.yml');
  const listOf = (name) => {
    const block = yml.match(new RegExp(`${name}=\\(([\\s\\S]*?)\\n\\s*\\)`));
    if (!block) return [];
    return [...block[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  };
  const noVerify = listOf('NO_VERIFY');
  const excluded = listOf('EXCLUDED_FUNCTIONS');

  // Tabla de Edge Functions del README: | `fn` | verify_jwt | propósito |
  const lines = README.split('\n').map((l) => l.replace(/\r$/, ''));
  const start = lines.findIndex((l) =>
    /^\|\s*Función\s*\|\s*`?verify_jwt`?\s*\|\s*Propósito\s*\|/.test(l.trim())
  );
  expect(start, 'el README no tiene la tabla de Edge Functions').toBeGreaterThan(-1);
  const table = lines.slice(start).filter((l) => l.trim().startsWith('|'));

  const cellOf = (fn) => {
    const row = table.find((l) => new RegExp(`^\\|\\s*\`${fn}\`\\s*\\|`).test(l.trim()));
    if (!row) return null;
    return row.split('|').map((s) => s.trim())[2] || '';
  };

  const problems = [];
  for (const fn of functionDirs()) {
    const cell = cellOf(fn);
    if (cell === null) {
      problems.push(`${fn}: sin fila en la tabla de Edge Functions`);
      continue;
    }
    if (excluded.includes(fn)) continue; // convert-image: nunca se deploya
    const isOff = /^\*{0,2}OFF/i.test(cell.replace(/\*/g, ''));
    const shouldBeOff = noVerify.includes(fn);
    if (isOff !== shouldBeOff) {
      problems.push(
        `${fn}: README dice "${cell}" y deploy.yml dice ${shouldBeOff ? 'OFF' : 'ON'}`
      );
    }
  }
  expect(problems, `Discrepancias README ↔ deploy.yml:\n${problems.join('\n')}`).toEqual([]);
});
