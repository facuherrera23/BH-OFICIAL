// ============================================================
// Guard del build del sitio público (scripts/build-public.mjs)
// ------------------------------------------------------------
// Nació con la migración a Cloudflare Pages (31/12/2026): GitHub
// Pages servía el repo ENTERO — AGENTS.md, README.md, supabase/
// (edge functions), docs/, scripts/ y tests/ eran descargables
// por cualquiera desde el dominio. El build usa LISTA BLANCA:
// solo lo listado se copia al output (dist/) que sirve Pages.
//
// Estos guards fijan:
//   · Todo *.html versionado en la raíz tiene que estar en la
//     lista blanca (agregar una página pública obliga a sumarla
//     al build en el MISMO commit — si no, el guard falla).
//   · El output del build NO contiene archivos internos.
//   · dist/ está en .gitignore.
// ============================================================
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

/* Lista pública esperada (espejo de PUBLIC_ROOT_FILES del script). */
const PUBLIC_HTML = [
  'index.html', 'propiedades.html', 'canal.html', 'tasacion.html', 'admin.html',
  'alquileres.html', 'portal-propietario.html', 'encuesta.html', 'confirmar-visita.html',
  'qr-propiedad.html', 'qr-tasacion.html', 'qr-visita.html',
  'politica-de-privacidad.html', 'terminos-y-condiciones.html', '403.html', '404.html',
];

function gitLsFiles(pattern) {
  const out = execFileSync('git', ['ls-files', pattern], { cwd: ROOT, encoding: 'utf8' });
  return out.split('\n').map((s) => s.trim()).filter(Boolean);
}

test.describe('Build del sitio público (Cloudflare Pages)', () => {
  test('todo *.html versionado en la raíz está en la lista blanca del build', () => {
    const script = read('scripts/build-public.mjs');
    const trackedRootHtml = gitLsFiles('*.html').filter((f) => !f.includes('/'));
    expect(trackedRootHtml.length, 'deberían existir las 16 páginas raíz').toBe(PUBLIC_HTML.length);
    for (const html of trackedRootHtml) {
      expect(script, `falta ${html} en PUBLIC_ROOT_FILES del build`).toContain(`'${html}'`);
    }
    for (const html of PUBLIC_HTML) {
      expect(trackedRootHtml, `${html} está en la lista pero no está versionado`).toContain(html);
    }
  });

  test('el build NO lista archivos internos en su whitelist', () => {
    const script = read('scripts/build-public.mjs');
    for (const internal of ['AGENTS.md', 'README.md', 'package.json', 'CNAME', '.nojekyll']) {
      // Deben aparecer SOLO en la lista EXCLUIDAS (documentación), nunca en
      // PUBLIC_ROOT_FILES/PUBLIC_DIRS: se chequea que no estén entre las
      // comillas simples del bloque de públicas.
      const publicBlock = script.slice(
        script.indexOf('const PUBLIC_ROOT_FILES'),
        script.indexOf('const EXCLUIDAS')
      );
      expect(publicBlock, internal + ' no puede ser pública').not.toContain(`'${internal}'`);
    }
    expect(script).toContain('supabase/');
    expect(script).toContain('docs/');
    expect(script).toContain('scripts/');
    expect(script).toContain('tests/');
  });

  test('build real: el output tiene la superficie pública y NADA interno', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-build-public-'));
    try {
      execFileSync('node', ['scripts/build-public.mjs', tmp], { cwd: ROOT, encoding: 'utf8' });

      // Superficie pública presente
      for (const html of PUBLIC_HTML) {
        expect(fs.existsSync(path.join(tmp, html)), 'falta ' + html + ' en el build').toBe(true);
      }
      for (const static_ of ['favicon.ico', 'og-image.jpg', 'robots.txt', 'sitemap.xml']) {
        expect(fs.existsSync(path.join(tmp, static_)), 'falta ' + static_).toBe(true);
      }
      expect(fs.existsSync(path.join(tmp, 'assets', 'js', 'admin-app.js'))).toBe(true);
      expect(fs.existsSync(path.join(tmp, '.well-known', 'security.txt'))).toBe(true);

      // Las fichas del build = las versionadas en el repo
      const repoFichas = gitLsFiles('fichas/*.html').filter((f) => f.endsWith('.html'));
      const distFichas = fs.readdirSync(path.join(tmp, 'fichas')).filter((f) => f.endsWith('.html'));
      expect(distFichas.length).toBe(repoFichas.length);

      // Interno ABSENTE
      for (const internal of ['AGENTS.md', 'README.md', 'package.json', 'package-lock.json',
        'playwright.config.js', 'CNAME', '.nojekyll', 'supabase', 'docs', 'scripts', 'tests', '.github']) {
        expect(fs.existsSync(path.join(tmp, internal)), internal + ' NO debe publicarse').toBe(false);
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('dist/ está en .gitignore (el output nunca se commitea)', () => {
    /* \r?\n: git normaliza los finales de línea a CRLF en este repo (el
       guard falló en blanco cuando eso pasó — no debe depender del EOL). */
    expect(read('.gitignore')).toMatch(/(^|\n)\/dist\/(\r?\n|$)/);
  });
});
