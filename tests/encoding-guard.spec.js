// GUARD DE ENCODING (2026-12-04): PowerShell 5.1 (Get-Content/Set-Content) lee UTF-8
// como CP1252 y al re-escribir hornea doble-encoding ("CÃ³digo", "â€"").
// Incidente real 2026-10-12 y reincidencia 2026-12-04 (admin.html, 456 líneas).
// Falla si cualquier asset servido vuelve a contener mojibake. Escrituras de
// archivos: SOLO node con fs utf8 o el tool edit — jamás PS 5.1.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
/* Bigramas que el español legítimo NUNCA contiene: son UTF-8 leído como CP1252 */
const MOJIBAKE = /Ã[\u0080-\u00FF]|â€|Â[\u00A0-\u00BF]/;

function walk(dir, ext, out) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, ext, out);
    else if (f.endsWith(ext)) out.push(p);
  }
  return out;
}

const archivos = [
  ...fs.readdirSync(ROOT).filter((f) => f.endsWith('.html')).map((f) => path.join(ROOT, f)),
  ...walk(path.join(ROOT, 'assets', 'js'), '.js', []),
  ...walk(path.join(ROOT, 'assets', 'css'), '.css', []),
];

test.describe('guard de encoding (anti mojibake)', () => {
  test('admin.html sin mojibake ni BOM', () => {
    const s = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
    expect(s.charCodeAt(0)).not.toBe(0xFEFF);
    const malas = s.split(/\r?\n/).filter((l) => MOJIBAKE.test(l));
    expect(malas, 'líneas con mojibake: ' + malas.slice(0, 5).join(' | ')).toEqual([]);
  });

  test('ningún HTML del root tiene mojibake', () => {
    for (const f of archivos.filter((p) => p.endsWith('.html'))) {
      const malas = fs.readFileSync(f, 'utf8').split(/\r?\n/).filter((l) => MOJIBAKE.test(l));
      expect(malas, path.relative(ROOT, f) + ': ' + malas.slice(0, 3).join(' | ')).toEqual([]);
    }
  });

  test('ningún JS/CSS servido tiene mojibake', () => {
    for (const f of archivos.filter((p) => p.endsWith('.js') || p.endsWith('.css'))) {
      const malas = fs.readFileSync(f, 'utf8').split(/\r?\n/).filter((l) => MOJIBAKE.test(l));
      expect(malas, path.relative(ROOT, f) + ': ' + malas.slice(0, 3).join(' | ')).toEqual([]);
    }
  });
});
