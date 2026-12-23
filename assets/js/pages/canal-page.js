/* ============================================================
   Página pública del canal (/canal.html) — v2 (22/12/2026)
   ------------------------------------------------------------
   Lee assets/data/canal-videos.json (lo genera el CI con
   scripts/generate-ficha.mjs desde social_posts) y dibuja la
   grilla de videos con el lenguaje visual de la landing.

   Decisiones:
   · El JSON es la fuente: si el video se borra de YouTube, el
     Studio lo pasa a 'failed' y desaparece de la página (no
     queda un embed muerto).
   · La miniatura se deriva del id de YouTube (URL canónica).
   · Sin inline scripts: la CSP de la página es script-src 'self'.
   · El skeleton inicial vive en el HTML (no hay flash de vacío
     mientras llega el JSON); acá se reemplaza al renderizar.
   ============================================================ */
(function () {
  'use strict';

  var DATA_URL = 'assets/data/canal-videos.json';
  var grid = document.getElementById('canalGrid');
  var stats = document.getElementById('canalStats');

  /* Escape de HTML. OJO: las entidades se arman con String.fromCharCode
     porque escribir '<' literal en el archivo es frágil (una pasada
     de encoding lo puede dejar en '<' y romper el escape). */
  function esc(s) {
    var AMP = String.fromCharCode(38);
    var LT = String.fromCharCode(60);
    var GT = String.fromCharCode(62);
    var QT = String.fromCharCode(34);
    var AP = String.fromCharCode(39);
    return String(s == null ? '' : s)
      .split(AMP).join(AMP + 'amp;')
      .split(LT).join(AMP + 'lt;')
      .split(GT).join(AMP + 'gt;')
      .split(QT).join(AMP + 'quot;')
      .split(AP).join(AMP + '#39;');
  }

  function fmtDate(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString('es-AR', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  function thumbUrl(id) {
    return 'https://i.ytimg.com/vi/' + encodeURIComponent(id) + '/hqdefault.jpg';
  }

  function cardHtml(v) {
    var id = String(v.id || '');
    var title = v.title || 'Video del canal';
    var url = v.url || ('https://www.youtube.com/watch?v=' + encodeURIComponent(id));
    var desc = v.description || '';
    var fecha = fmtDate(v.published_at);
    var ficha = '';
    if (v.property_code) {
      ficha = '<a class="canal-tag" href="/fichas/' + encodeURIComponent(v.property_code) + '.html">' +
        '<i class="fas fa-house" aria-hidden="true"></i> ' + esc(v.property_code) + '</a>';
    }
    return '<article class="canal-card">' +
      '<a class="canal-thumb" href="' + esc(url) + '" target="_blank" rel="noopener" aria-label="' + esc(title) + '">' +
        '<img src="' + esc(thumbUrl(id)) + '" alt="" loading="lazy" width="480" height="270">' +
        '<span class="canal-play"><i class="fas fa-play" aria-hidden="true"></i></span>' +
      '</a>' +
      '<div class="canal-body">' +
        '<a class="canal-title" href="' + esc(url) + '" target="_blank" rel="noopener">' + esc(title) + '</a>' +
        (desc ? '<p class="canal-desc">' + esc(desc) + '</p>' : '') +
        '<div class="canal-meta">' +
          (fecha ? '<span><i class="far fa-calendar" aria-hidden="true"></i> ' + esc(fecha) + '</span>' : '') +
          ficha +
        '</div>' +
      '</div>' +
    '</article>';
  }

  function emptyHtml(icon, title, text, ctaHtml) {
    return '<div class="canal-empty" style="grid-column:1/-1;">' +
      '<i class="' + icon + '" aria-hidden="true"></i>' +
      '<h2>' + title + '</h2>' +
      '<p>' + text + '</p>' +
      (ctaHtml || '') +
    '</div>';
  }

  function renderStats(videos) {
    if (!stats) return;
    var n = videos.length;
    var conFicha = videos.filter(function (v) { return v.property_code; }).length;
    if (!n) { stats.innerHTML = ''; return; }
    stats.innerHTML =
      '<span class="canal-stat"><b>' + n + '</b> ' + (n === 1 ? 'video publicado' : 'videos publicados') + '</span>' +
      (conFicha ? '<span class="canal-stat"><b>' + conFicha + '</b> con ficha de propiedad</span>' : '');
  }

  function render(videos) {
    if (!grid) return;
    grid.setAttribute('aria-busy', 'false');
    renderStats(videos);
    if (!videos.length) {
      grid.innerHTML = emptyHtml(
        'fas fa-video',
        'Todavía no hay videos publicados',
        'Estamos filmando los próximos tours. Mientras tanto, mirá el canal en YouTube o explorá el catálogo.',
        '<a class="btn-primary" href="https://www.youtube.com/@bienenhaus" target="_blank" rel="noopener">' +
          '<i class="fab fa-youtube" aria-hidden="true"></i> Ver en YouTube</a>'
      );
      return;
    }
    grid.innerHTML = videos.map(cardHtml).join('');
  }

  /* Menú móvil + navbar con fondo al scrollear: MISMO comportamiento que
     landing-app.js (esta página no carga landing-app.js) y MISMOS ids que la
     landing (#mainNavbar / #mobileToggle / #mobileMenu; el marcado también
     es el mismo). Sin esto la hamburguesa no abre y la navbar fija queda
     transparente sobre el hero. */
  function initNav() {
    var navbar = document.getElementById('mainNavbar');
    var toggle = document.getElementById('mobileToggle');
    var menu = document.getElementById('mobileMenu');

    function onScroll() {
      if (navbar) navbar.classList.toggle('is-scrolled', window.scrollY > 50);
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();

    if (!toggle || !menu) return;
    toggle.addEventListener('click', function () {
      var expanded = toggle.getAttribute('aria-expanded') === 'true';
      toggle.setAttribute('aria-expanded', String(!expanded));
      menu.classList.toggle('is-open', !expanded);
      document.body.style.overflow = expanded ? '' : 'hidden';
    });
    /* Delegación: tocar un link cierra el overlay y libera el scroll. */
    menu.addEventListener('click', function (e) {
      if (!e.target.closest('a')) return;
      toggle.setAttribute('aria-expanded', 'false');
      menu.classList.remove('is-open');
      document.body.style.overflow = '';
    });
    window.addEventListener('resize', function () {
      if (window.innerWidth > 1100 && menu.classList.contains('is-open')) {
        toggle.setAttribute('aria-expanded', 'false');
        menu.classList.remove('is-open');
        document.body.style.overflow = '';
      }
    });
  }

  function load() {
    if (!grid) return;
    fetch(DATA_URL, { cache: 'no-cache' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        render(Array.isArray(data) ? data : []);
      })
      .catch(function (err) {
        if (!grid) return;
        grid.setAttribute('aria-busy', 'false');
        grid.innerHTML = emptyHtml(
          'fas fa-triangle-exclamation',
          'No se pudieron cargar los videos',
          esc(err.message) + ' Reintentá en unos minutos o mirá el canal directamente.',
          '<a class="btn-outline" href="https://www.youtube.com/@bienenhaus" target="_blank" rel="noopener">Ver en YouTube</a>'
        );
      });
  }

  initNav();

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', load);
  } else {
    load();
  }
})();