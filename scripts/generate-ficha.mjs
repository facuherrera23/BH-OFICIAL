// Genera fichas/<code>.html estáticas para el sitio: páginas indexables
// (title/meta/canonical/JSON-LD) con OG para compartir en WhatsApp.
// También regenera sitemap.xml (home + legales + fichas publicadas) y
// reconcilia fichas huérfanas de propiedades despublicadas.
// Se corre en CI (workflow ficha-generate.yml) con SUPABASE_URL y SERVICE_KEY/ANON_KEY.
import { writeFileSync, mkdirSync, readdirSync, rmSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { splitChannelVideos } from './channel-privacy.mjs';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_ANON_KEY;
const onlyCode = process.env.ONLY_CODE || '';
const SITE_URL = 'https://bienenhaus.com.ar';
const WHATSAPP_CANONICAL = '5493516379651';
/* Teléfono visible (tel:) — el MISMO canónico que ya está en el JSON-LD de
   la home y de las fichas ('+54-9-3516-37-9651'). La rotación A/B de 2 números
   es sólo para WhatsApp: el link de llamada va siempre al canónico para que
   el texto y el href coincidan (y Google pueda mostrar "Llamar" en el
   rich result). 2026-11-18: las fichas tenían 0 links tel:. */
const PHONE_TEL = '+5493516379651';
const PHONE_DISPLAY = '+54 9 3516 37-9651';

/* Cache busters de los assets que carga la ficha.
   POR QUÉ (2026-11-18): Cloudflare sirve los .js con `cache-control: max-age=14400`
   (4 horas) y las fichas los cargaban SIN `?v=` → un fix en tracking.js no
   llegaba a las 27 fichas hasta 4 h después. El resto del sitio versiona con
   `?v=N`; acá se versiona con el HASH del contenido (sha1 recortado), que no
   depende de que alguien se acuerde de subir el número a mano: si el archivo
   no cambió, la URL no cambia (y el workflow no commitea 27 fichas por nada).
   El ?v= del resto del sitio y éste son independientes: cada uno invalida su
   propio asset.
   REPO_ROOT: el CI corre el generador desde la raíz del repo (cwd). Se puede
   forzar con la env REPO_ROOT si se corre desde otro lado. */
const REPO_ROOT = process.env.REPO_ROOT || process.cwd();
function assetVersion(relPath) {
  try {
    const buf = readFileSync(join(REPO_ROOT, relPath));
    return createHash('sha1').update(buf).digest('hex').slice(0, 8);
  } catch (_) {
    return '1';
  }
}
const V_TRACKING = assetVersion('assets/js/tracking.js');
const V_HANDOFF = assetVersion('assets/js/wa-handoff.js');
const V_ANALYTICS = assetVersion('assets/js/analytics.js');

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('Faltan SUPABASE_URL / SUPABASE_SERVICE_KEY (o ANON para lectura pública)');
  process.exit(1);
}

// Entidades construidas por concatenación para evitar reemplazos en el origen
const ENT_AMP = '&' + 'amp;';
const ENT_LT = '&' + 'lt;';
const ENT_GT = '&' + 'gt;';
const ENT_QUOT = '&' + 'quot;';
const ENT_APOS = '&' + '#39;';
const esc = (s) => (s == null ? '' : String(s)
  .replace(/&/g, ENT_AMP)
  .replace(/</g, ENT_LT)
  .replace(/>/g, ENT_GT)
  .replace(/"/g, ENT_QUOT)
  .replace(/'/g, ENT_APOS));

const TYPE_LABELS = { casa: 'Casa', departamento: 'Departamento', terreno: 'Terreno', local: 'Local', oficina: 'Oficina', galpon: 'Galpón', quinta: 'Quinta', otro: 'Otro' };
const STATUS_LABELS = { venta: 'Venta', alquiler: 'Alquiler', vendido: 'Vendido', alquilado: 'Alquilado', pausado: 'Pausado' };
const TYPE_ICONS = { casa: 'fa-house', departamento: 'fa-building', terreno: 'fa-map', local: 'fa-store', oficina: 'fa-briefcase', galpon: 'fa-warehouse', quinta: 'fa-tree', otro: 'fa-building' };

function buildMetaDescription(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return 'Propiedad en venta y alquiler en Córdoba. Consultá con Bienenhaus Propiedades, tu inmobiliaria en Córdoba.';
  if (clean.length <= 155) return clean;
  const cut = clean.slice(0, 155);
  const lastSpace = cut.lastIndexOf(' ');
  return cut.slice(0, lastSpace > 100 ? lastSpace : 155).trim() + '…';
}

function buildHtml(p, allProps, ytVideos) {
  const imgs = (p.image_urls || []).filter((u) => /^https?:\/\//.test(u));
  /* Tour en video de la propiedad (social_posts published + platform youtube).
     La clave del mapa es property_id; el video_id vive en external_post_id. */
  const ytVideo = (ytVideos && p.id && ytVideos[p.id]) || null;
  const hero = imgs[0] || '';
  /* og:image: WhatsApp no previsualiza imágenes >300KB; colapsar la cadena de
     transformaciones previa (ej. /upload/f_auto,q_auto/) antes de agregar la nuestra,
     así la miniatura queda liviana y de un solo paso */
  const heroClean = hero.includes('/upload/') ? hero.replace(/\/upload\/[^/]*\/(v\d+\/)/, '/upload/$1') : hero;
  /* og:image con fallback: si la propiedad no tiene foto, usar el og-image
     genérico del sitio para que WhatsApp SIEMPRE muestre preview */
  const ogThumb = heroClean.includes('res.cloudinary.com') && heroClean.includes('/upload/')
    ? heroClean.replace('/upload/', '/upload/w_1200,h_630,c_fill,q_70,f_jpg/')
    : heroClean || 'https://bienenhaus.com.ar/og-image.jpg';
  const currency = p.price_currency === 'ARS' ? 'ARS' : 'USD';
  const price = p.price_usd
    ? `${p.price_currency === 'ARS' ? '$' : 'USD'} ${Number(p.price_usd).toLocaleString('es-AR')}`
    : 'Consultar';
  const code = p.property_code || '';
  const fichaUrl = `${SITE_URL}/fichas/${code}.html`;
  const rawTitle = String(p.title || '').trim();
  const rawZone = (p.zone || '').trim();
  const zonePart = rawZone && !rawTitle.toLowerCase().includes(rawZone.toLowerCase()) ? rawZone : '';
  // El Ref. garantiza títulos únicos aunque el listado se duplique (evita canibalización SEO)
  const pageTitle = `${rawTitle}${zonePart ? ` — ${zonePart}` : ''} | Bienenhaus Propiedades · ${code}`;
  const metaDescription = buildMetaDescription(p.description);
  const waText = encodeURIComponent(`Hola, me interesa la propiedad ${code} (${p.title}) que vi en bienenhaus.com.ar`);
  const availability = (p.status === 'vendido' || p.status === 'alquilado')
    ? 'https://schema.org/SoldOut'
    : 'https://schema.org/InStock';

  /* Mapa: 27/29 propiedades tienen coordenadas */
  const hasCoords = typeof p.latitude === 'number' && typeof p.longitude === 'number';
  const mapBbox = hasCoords
    ? `${p.longitude - 0.008},${p.latitude - 0.004},${p.longitude + 0.008},${p.latitude + 0.004}`
    : '';
  const gmapsUrl = hasCoords ? `https://maps.google.com/?q=${p.latitude},${p.longitude}` : '';

  /* Broker asignado (si tiene nombre) */
  const broker = p.agents && p.agents.full_name
    ? { name: p.agents.full_name, phone: p.agents.phone || '', photo: p.agents.photo_url || '' }
    : null;

  /* Propiedades relacionadas: misma zona, con foto, hasta 3 */
  const related = (allProps || [])
    .filter((x) => x.id !== p.id && rawZone && x.zone === rawZone && (x.image_urls || []).some((u) => /^https?:\/\//.test(u)))
    .slice(0, 3)
    .map((x) => ({
      code: x.property_code,
      title: String(x.title || '').trim(),
      zone: (x.zone || '').trim(),
      price: x.price_usd ? `${x.price_currency === 'ARS' ? '$' : 'USD'} ${Number(x.price_usd).toLocaleString('es-AR')}` : 'Consultar',
      img: (x.image_urls || []).find((u) => /^https?:\/\//.test(u)) || '',
    }));

  const sup = p.surface_total && p.surface_total > 0 ? p.surface_total : (p.surface_covered ?? p.area_m2);
  const supCub = p.surface_covered && p.surface_covered > 0 ? p.surface_covered : null;

  /* Ficha premium: grilla de características con íconos (reemplaza a los chips) */
  const specs = [];
  specs.push({ icon: TYPE_ICONS[p.property_type] || 'fa-building', label: 'Tipo de propiedad', value: TYPE_LABELS[p.property_type] ?? p.property_type });
  if (p.rooms) specs.push({ icon: 'fa-door-open', label: 'Ambientes', value: String(p.rooms) });
  if (p.bedrooms) specs.push({ icon: 'fa-bed', label: 'Dormitorios', value: String(p.bedrooms) });
  if (p.bathrooms) specs.push({ icon: 'fa-bath', label: 'Baños', value: String(p.bathrooms) });
  if (sup) specs.push({ icon: 'fa-ruler-combined', label: 'Superficie total', value: `${sup} m²` });
  if (supCub) specs.push({ icon: 'fa-vector-square', label: 'Superficie cubierta', value: `${supCub} m²` });
  if (p.garage_spaces) specs.push({ icon: 'fa-car', label: 'Cocheras', value: String(p.garage_spaces) });
  if (p.year_built) specs.push({ icon: 'fa-calendar', label: 'Año de construcción', value: String(p.year_built) });

  /* Galería: hasta 6 fotos adicionales a la del hero; si sobran, el último tile
     linkea al sitio con "+N fotos" */
  const gallery = imgs.slice(1, 7);
  const remaining = Math.max(0, imgs.length - 7);

  /* Precio por m² (solo si hay precio y superficie) */
  const pricePerM2 = p.price_usd && sup
    ? `${currency === 'ARS' ? '$' : 'USD'} ${Math.round(p.price_usd / sup).toLocaleString('es-AR')}/m²`
    : '';

  /* Descripción en bloques: el primero lleva estilo lead (editorial) */
  const descBlocks = String(p.description || '').trim()
    ? String(p.description).trim().split(/\n{2,}/).map((b) => b.trim()).filter(Boolean)
    : [];

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'RealEstateListing',
    name: p.title,
    url: fichaUrl,
    provider: {
      '@type': 'RealEstateAgent',
      '@id': 'https://bienenhaus.com.ar/#organization',
      name: 'Bienenhaus Propiedades',
      url: 'https://bienenhaus.com.ar/',
      telephone: '+54-9-3516-37-9651',
    },
    ...(metaDescription ? { description: metaDescription } : {}),
    ...(rawZone ? {
      address: { '@type': 'PostalAddress', addressLocality: rawZone, addressRegion: 'Córdoba', addressCountry: 'AR' },
    } : {}),
    ...(hero ? { image: [hero] } : {}),
    ...(p.rooms ? { numberOfRooms: p.rooms } : {}),
    ...(sup ? { floorSize: { '@type': 'QuantitativeValue', value: sup, unitCode: 'MTK' } } : {}),
    ...(p.price_usd ? {
      offers: {
        '@type': 'Offer',
        price: Number(p.price_usd),
        priceCurrency: currency,
        availability,
      },
    } : {}),
  };
  const jsonLdBreadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Inicio', item: `${SITE_URL}/` },
      { '@type': 'ListItem', position: 2, name: 'Propiedades', item: `${SITE_URL}/#propiedades` },
      { '@type': 'ListItem', position: 3, name: code || 'Ficha', item: fichaUrl },
    ],
  };

  // En <script> el contenido es texto crudo (no se decodifican entidades):
  // escapar < como \u003c evita el cierre prematuro de la etiqueta y mantiene JSON válido.
  const jsonLdText = JSON.stringify(jsonLd).replace(/</g, '\\u003c');
  const jsonLdBreadcrumbText = JSON.stringify(jsonLdBreadcrumb).replace(/</g, '\\u003c');
  /* JSON-LD VideoObject: habilita el rich result de video en Google y deja
     el video declarado como parte de la ficha (no solo como iframe). */
  const jsonLdVideo = ytVideo
    ? {
        '@context': 'https://schema.org',
        '@type': 'VideoObject',
        name: ytVideo.title || `${rawTitle} — Tour en video`,
        description: metaDescription || `${rawTitle} — recorrido en video de la propiedad.`,
        thumbnailUrl: [`https://i.ytimg.com/vi/${ytVideo.id}/hqdefault.jpg`],
        ...(ytVideo.publishedAt ? { uploadDate: ytVideo.publishedAt } : {}),
        embedUrl: `https://www.youtube-nocookie.com/embed/${ytVideo.id}`,
        contentUrl: `https://www.youtube.com/watch?v=${ytVideo.id}`,
      }
    : null;
  const jsonLdVideoText = jsonLdVideo ? JSON.stringify(jsonLdVideo).replace(/</g, '\\u003c') : '';

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com https://www.googletagmanager.com https://www.clarity.ms https://scripts.clarity.ms; style-src 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com; img-src https: data:; font-src https://cdnjs.cloudflare.com https://fonts.gstatic.com; connect-src 'self' https://*.supabase.co https://static.cloudflareinsights.com https://api.cloudflareinsights.com https://www.google-analytics.com https://*.analytics.google.com https://stats.g.doubleclick.net https://www.clarity.ms https://*.clarity.ms https://c.bing.com; frame-src https://www.openstreetmap.org https://www.youtube-nocookie.com; base-uri 'none'; form-action 'none'; object-src 'none'">
<title>${esc(pageTitle)}</title>
<meta name="description" content="${esc(metaDescription)}">
<link rel="canonical" href="${esc(fichaUrl)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Bienenhaus Propiedades">
<meta property="og:title" content="${esc(p.title)}">
<meta property="og:description" content="${esc(buildMetaDescription(p.description))}">
${ogThumb ? `<meta property="og:image" content="${esc(ogThumb)}">
<meta property="og:image:secure_url" content="${esc(ogThumb)}">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(p.title)} — Foto principal">
<meta property="og:locale" content="es_AR">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${esc(ogThumb)}">
<meta name="twitter:title" content="${esc(p.title)}">
<meta name="twitter:description" content="${esc(buildMetaDescription(p.description))}">` : ''}
<meta property="og:url" content="${esc(fichaUrl)}">
<meta property="og:see_also" content="https://bienenhaus.com.ar/">
<script type="application/ld+json">${jsonLdText}</script>
<script type="application/ld+json">${jsonLdBreadcrumbText}</script>
${jsonLdVideoText ? `<script type="application/ld+json">${jsonLdVideoText}</script>` : ''}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css">
<style>
  /* Ficha v3 con la identidad visual del sitio (landing.css): teal #1FC8C3,
     Playfair Display en títulos y Plus Jakarta Sans en el cuerpo. */
  :root { --bg:#020305; --bg2:#05070A; --card:rgba(13,17,23,0.94); --card2:#0A0D12; --line:rgba(255,255,255,0.08); --line-accent:rgba(31,200,195,0.38); --accent:#1FC8C3; --accent-deep:#159a95; --text:#F8FAFC; --text2:#CBD5E1; --text3:#94A3B8; }
  * { box-sizing: border-box; }
  body { margin:0; font-family:'Plus Jakarta Sans', system-ui, sans-serif; background:
    radial-gradient(1100px 480px at 50% -120px, rgba(31,200,195,0.08), transparent 65%), var(--bg);
    color:var(--text); -webkit-font-smoothing:antialiased; }
  .hero { position:relative; width:100%; height:54vh; min-height:400px; max-height:640px; background:#000 center/cover no-repeat; cursor:zoom-in; }
  .hero::after { content:''; position:absolute; inset:0; background:linear-gradient(to top, var(--bg) 0%, rgba(2,3,5,0.62) 34%, rgba(2,3,5,0.16) 58%, rgba(2,3,5,0.42) 100%); }
  .hero-top { position:absolute; top:18px; left:4%; right:4%; display:flex; justify-content:space-between; align-items:center; gap:12px; z-index:2; pointer-events:none; }
  .glass { background:rgba(2,3,5,0.55); border:1px solid rgba(255,255,255,0.14); backdrop-filter:blur(10px); -webkit-backdrop-filter:blur(10px); border-radius:999px; color:#fff; }
  .brand-pill { padding:10px 20px; font-size:12px; letter-spacing:2.5px; font-weight:300; text-transform:uppercase; white-space:nowrap; }
  .brand-pill b { font-weight:700; color:var(--accent); }
  .ref-chip { padding:10px 16px; font-size:12px; letter-spacing:1px; opacity:0.95; white-space:nowrap; }
  .hero-foot { pointer-events:none; position:absolute; left:6%; right:6%; bottom:28px; z-index:2; }
  .badge { display:inline-block; background:linear-gradient(135deg, var(--accent), var(--accent-deep)); color:#020305; font-weight:700; font-size:11.5px; letter-spacing:2.5px; padding:8px 18px; border-radius:999px; text-transform:uppercase; box-shadow:0 6px 20px rgba(31,200,195,0.35); }
  .kicker { display:flex; align-items:center; gap:9px; margin:16px 0 0; font-size:11.5px; letter-spacing:3px; text-transform:uppercase; color:var(--accent); font-weight:700; }
  .kicker::after { content:''; flex:none; width:32px; height:1.5px; background:linear-gradient(90deg, var(--accent), transparent); }
  h1 { font-family:'Playfair Display', Georgia, serif; font-size:clamp(30px, 4.8vw, 46px); font-weight:700; line-height:1.12; margin:8px 0 10px; color:var(--text); text-wrap:balance; }
  .loc { display:flex; align-items:center; gap:9px; color:var(--text2); font-size:15px; margin:0 0 22px; }
  .loc i { color:var(--accent); font-size:13px; }
  .price-block { display:flex; flex-direction:column; gap:3px; }
  .price-label { font-size:11px; letter-spacing:3px; text-transform:uppercase; color:var(--accent); font-weight:700; }
  .price { font-family:'Playfair Display', Georgia, serif; font-size:clamp(28px, 4vw, 38px); font-weight:700; color:var(--text); line-height:1.1; }
  .price-m2 { font-size:13px; color:var(--text2); font-weight:500; letter-spacing:.5px; margin-top:4px; }
  .sheet { max-width:1000px; margin:-36px auto 0; position:relative; z-index:3; background:var(--card); border:1px solid var(--line); border-radius:26px; padding:38px 6% 46px; box-shadow:0 30px 80px rgba(0,0,0,0.5); overflow:hidden; }
  .sheet::before { content:''; position:absolute; top:0; left:28px; right:28px; height:2px; background:linear-gradient(90deg, transparent, var(--accent), transparent); opacity:0.65; }
  .crumbs { display:flex; align-items:center; gap:10px; font-size:12px; letter-spacing:1px; color:var(--text3); margin-bottom:30px; flex-wrap:wrap; }
  .crumbs a { color:var(--accent); text-decoration:none; }
  .crumbs a:hover { text-decoration:underline; }
  .crumbs .sep { opacity:.5; }
  .gallery { display:grid; grid-template-columns:repeat(3, 1fr); gap:12px; }
  .gallery-item { width:100%; aspect-ratio:16/10; object-fit:cover; border-radius:16px; border:1px solid var(--line); cursor:zoom-in; display:block; transition:transform .25s ease, box-shadow .25s ease, border-color .25s ease; }
  .gallery-item:hover { transform:translateY(-2px); box-shadow:0 12px 28px rgba(0,0,0,0.4); border-color:var(--line-accent); }
  .gallery-more { position:relative; display:block; }
  .gallery-more img { cursor:pointer; }
  .gallery-more .more-badge { position:absolute; right:10px; bottom:10px; display:inline-flex; align-items:center; gap:6px; background:rgba(2,3,5,0.72); border:1px solid rgba(255,255,255,0.16); backdrop-filter:blur(8px); color:#fff; font-size:12px; font-weight:600; padding:6px 12px; border-radius:999px; text-decoration:none; }
  .sec { margin-top:38px; padding-top:38px; border-top:1px solid var(--line); }
  h2 { display:flex; align-items:center; gap:12px; font-size:13px; letter-spacing:3px; text-transform:uppercase; color:var(--text); font-weight:700; margin:0 0 22px; }
  h2 i { color:var(--accent); font-size:13px; }
  .specs { display:grid; grid-template-columns:repeat(3, 1fr); gap:14px; }
  .spec { display:flex; align-items:center; gap:14px; padding:16px 18px; background:var(--card2); border:1px solid var(--line); border-radius:16px; transition:border-color .25s ease, transform .25s ease; }
  .spec:hover { border-color:var(--line-accent); transform:translateY(-2px); }
  .spec-icon { flex:none; width:44px; height:44px; display:flex; align-items:center; justify-content:center; border-radius:13px; background:rgba(31,200,195,0.12); color:var(--accent); font-size:17px; }
  .spec-body { display:flex; flex-direction:column; gap:3px; min-width:0; }
  .spec-label { font-size:10.5px; letter-spacing:1.5px; text-transform:uppercase; color:var(--text3); font-weight:600; }
  .spec-value { font-size:15.5px; font-weight:700; color:var(--text); }
  .desc { margin:0; line-height:1.85; color:var(--text2); white-space:pre-line; font-size:16px; }
  .desc + .desc { margin-top:18px; }
  .desc--lead { font-size:18px; line-height:1.7; color:var(--text); }
  .contact-strip { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:18px; background:var(--card2); border:1px solid var(--line); border-radius:22px; padding:26px 28px; margin-top:38px; }
  .contact-copy { display:flex; flex-direction:column; gap:4px; }
  .contact-copy strong { font-family:'Playfair Display', Georgia, serif; font-size:21px; color:var(--text); font-weight:700; }
  .contact-copy span { font-size:13.5px; color:var(--text2); }
  .cta-row { display:flex; flex-wrap:wrap; gap:14px; }
  .cta { display:inline-flex; align-items:center; gap:11px; background:linear-gradient(135deg, var(--accent), var(--accent-deep)); color:#020305; padding:15px 28px; border-radius:60px; font-weight:700; font-size:14.5px; text-decoration:none; border:0; cursor:pointer; box-shadow:0 10px 30px rgba(31,200,195,0.25); font-family:inherit; }
  .cta i { font-size:16px; }
  .cta:hover { transform:translateY(-1px); }
  .cta--outline { background:transparent; border:1.5px solid rgba(31,200,195,0.55); color:var(--accent); box-shadow:none; }
  .cta--outline:hover { background:rgba(31,200,195,0.08); }
  .cta.is-copied { background:linear-gradient(135deg, var(--accent-deep), var(--accent)); }
  .lb { border:0; padding:0; background:transparent; width:100vw; height:100vh; max-width:none; max-height:none; position:fixed; inset:0; }
  .lb::backdrop { background:rgba(2,3,5,0.92); backdrop-filter:blur(4px); }
  .lb img { position:absolute; inset:0; margin:auto; max-width:92vw; max-height:86vh; object-fit:contain; border-radius:12px; }
  .lb-btn { position:absolute; z-index:2; width:48px; height:48px; border-radius:999px; border:1px solid rgba(255,255,255,0.16); background:rgba(2,3,5,0.6); color:#fff; cursor:pointer; display:flex; align-items:center; justify-content:center; font-size:18px; backdrop-filter:blur(6px); }
  .lb-btn:hover { border-color:var(--accent); color:var(--accent); }
  .lb-close { top:22px; right:22px; }
  .lb-prev { left:18px; top:50%; transform:translateY(-50%); }
  .lb-next { right:18px; top:50%; transform:translateY(-50%); }
  .lb-count { position:absolute; bottom:24px; left:50%; transform:translateX(-50%); background:rgba(2,3,5,0.6); border:1px solid rgba(255,255,255,0.16); backdrop-filter:blur(6px); color:#fff; font-size:13px; font-weight:600; padding:8px 18px; border-radius:999px; letter-spacing:1px; }
  /* Tour en video — poster click-to-load: el iframe (youtube-nocookie) solo
     se crea al abrir el lightbox, así la ficha no carga YouTube al entrar. */
  .video-frame { position:relative; border:1px solid var(--line); border-radius:16px; overflow:hidden; cursor:pointer; background:#000; display:block; }
  .video-frame img { width:100%; aspect-ratio:16/9; object-fit:cover; display:block; opacity:.82; transition:opacity .25s ease, transform .25s ease; }
  .video-frame:hover img { opacity:.95; transform:scale(1.01); }
  .video-frame .yt-play { position:absolute; inset:0; display:flex; align-items:center; justify-content:center; }
  .video-frame .yt-play span { width:76px; height:54px; border-radius:16px; background:linear-gradient(135deg, var(--accent), var(--accent-deep)); color:#020305; display:flex; align-items:center; justify-content:center; font-size:24px; box-shadow:0 12px 32px rgba(0,0,0,0.55); transition:transform .2s ease; }
  .video-frame:hover .yt-play span { transform:scale(1.07); }
  .video-frame .yt-tag { position:absolute; top:12px; left:12px; display:inline-flex; align-items:center; gap:7px; background:rgba(2,3,5,0.72); border:1px solid rgba(255,255,255,0.16); backdrop-filter:blur(8px); color:#fff; font-size:11px; font-weight:700; letter-spacing:1.5px; padding:6px 12px; border-radius:999px; }
  .lb iframe { position:absolute; inset:0; margin:auto; width:min(94vw, 1180px); aspect-ratio:16/9; border:0; border-radius:12px; background:#000; }
  .map-wrap { border:1px solid var(--line); border-radius:16px; overflow:hidden; }
  .map-wrap iframe { display:block; width:100%; height:340px; }
  .map-links { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px; margin-top:14px; }
  .map-addr { display:flex; align-items:center; gap:9px; color:var(--text2); font-size:14px; }
  .map-addr i { color:var(--accent); font-size:13px; }
  .gmaps-chip { display:inline-flex; align-items:center; gap:9px; background:rgba(31,200,195,0.1); border:1px solid rgba(31,200,195,0.35); color:var(--accent); font-size:13.5px; font-weight:600; padding:11px 20px; border-radius:999px; text-decoration:none; transition:background .2s ease; }
  .gmaps-chip:hover { background:rgba(31,200,195,0.18); }
  .broker { display:flex; align-items:center; gap:16px; }
  .broker-avatar { flex:none; width:56px; height:56px; border-radius:999px; object-fit:cover; border:2px solid rgba(31,200,195,0.4); }
  .broker-avatar--init { display:flex; align-items:center; justify-content:center; background:rgba(31,200,195,0.14); color:var(--accent); font-family:'Playfair Display', Georgia, serif; font-size:24px; font-weight:700; }
  .broker-info strong { display:block; font-family:'Playfair Display', Georgia, serif; font-size:21px; color:var(--text); font-weight:700; }
  .rel-grid { display:grid; grid-template-columns:repeat(3, 1fr); gap:14px; }
  .rel-card { display:flex; flex-direction:column; background:var(--card2); border:1px solid var(--line); border-radius:18px; overflow:hidden; text-decoration:none; transition:border-color .25s ease, transform .25s ease; }
  .rel-card:hover { border-color:var(--line-accent); transform:translateY(-3px); }
  .rel-img { width:100%; aspect-ratio:16/10; object-fit:cover; display:block; }
  .rel-body { display:flex; flex-direction:column; gap:6px; padding:16px 18px 18px; }
  .rel-title { font-size:14.5px; font-weight:600; color:var(--text); line-height:1.35; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
  .rel-meta { font-size:12.5px; color:var(--text3); }
  .rel-meta b { color:var(--accent); font-weight:700; }
  .foot { text-align:center; padding:46px 20px 40px; }
  .foot-brand { font-size:13px; letter-spacing:3px; text-transform:uppercase; color:var(--text2); font-weight:300; margin-bottom:10px; }
  .foot-brand b { font-weight:700; color:var(--accent); }
  .foot-meta { font-size:12px; color:var(--text3); }
  .foot-meta a { color:var(--text3); text-decoration:none; border-bottom:1px solid rgba(148,163,184,0.4); }
  @media (max-width:720px){
    .hero { height:56vh; }
    .hero-top { flex-wrap:wrap; align-items:flex-start; }
    .hero-top .glass { max-width:100%; }
    .brand-pill { font-size:10px; padding:8px 14px; letter-spacing:2px; }
    .ref-chip { font-size:10.5px; padding:8px 12px; }
    .sheet { margin:-28px 12px 0; padding:28px 20px 36px; }
    .specs { grid-template-columns:1fr 1fr; }
    .gallery { gap:8px; }
    .gallery-item { aspect-ratio:4/3; border-radius:12px; }
    .contact-strip { flex-direction:column; align-items:stretch; text-align:center; }
    .broker { justify-content:center; }
    .cta { width:100%; justify-content:center; }
    .rel-grid { grid-template-columns:1fr; }
    .lb-btn { width:42px; height:42px; }
  }
  @media print {
    @page { margin: 12mm; }
    body { background:#fff !important; color:#1a1d21 !important; }
    .hero { cursor:default; print-color-adjust:exact; -webkit-print-color-adjust:exact; height:8cm; min-height:0; max-height:none; border-radius:14px; overflow:hidden; border:1px solid #ddd; }
    .hero::after { display:none; }
    .glass { background:transparent !important; border-color:#ddd !important; color:#1a1d21 !important; }
    .badge { print-color-adjust:exact; -webkit-print-color-adjust:exact; }
    .price-label { color:#0e7a76 !important; }
    .price, .price-m2 { color:#111 !important; }
    h1 { color:#1a1d21 !important; }
    .loc { color:#556070 !important; }
    .loc i { color:#0e7a76 !important; }
    .sheet { background:#fff !important; border:1px solid #ddd !important; box-shadow:none !important; margin:-14px 0 0; border-radius:14px; }
    .sheet::before { background:#0e7a76 !important; opacity:1 !important; }
    .crumbs { color:#6a7280 !important; }
    .crumbs a { color:#0e7a76 !important; }
    .gallery-item { border-color:#dfe5e5 !important; }
    .more-badge { border-color:#ddd !important; color:#1a1d21 !important; background:rgba(255,255,255,0.85) !important; }
    .sec { border-top-color:#e4e8e8 !important; }
    h2 { color:#1a1d21 !important; }
    h2 i { color:#0e7a76 !important; }
    .spec { background:#f6f8f8 !important; border-color:#dfe5e5 !important; }
    .spec-icon { background:rgba(14,122,118,0.12) !important; color:#0e7a76 !important; }
    .spec-label { color:#6a7280 !important; }
    .spec-value { color:#1a1d21 !important; }
    .desc, .desc--lead { color:#33383e !important; }
    .contact-strip { background:#f6f8f8 !important; border-color:#dfe5e5 !important; }
    .contact-copy strong { color:#1a1d21 !important; }
    .contact-copy span { color:#556070 !important; }
    .cta { print-color-adjust:exact; -webkit-print-color-adjust:exact; }
    .cta--outline { color:#0e7a76 !important; border-color:#0e7a76 !important; }
    .lb { display:none !important; }
    .video-frame { display:none !important; }
    .map-wrap iframe { display:none !important; }
    .map-wrap { border-color:#dfe5e5 !important; }
    .gmaps-chip { color:#0e7a76 !important; border-color:#0e7a76 !important; background:transparent !important; }
    .map-addr { color:#556070 !important; }
    .map-addr i { color:#0e7a76 !important; }
    .broker-avatar { border-color:#0e7a76 !important; }
    .broker-avatar--init { background:rgba(14,122,118,0.12) !important; color:#0e7a76 !important; }
    .broker-info strong { color:#1a1d21 !important; }
    .rel-card { background:#f6f8f8 !important; border-color:#dfe5e5 !important; }
    .rel-title { color:#1a1d21 !important; }
    .rel-meta { color:#6a7280 !important; }
    .rel-meta b { color:#0e7a76 !important; }
    .cta-row, .cta, .spec, .gallery, .contact-strip, .rel-card, .map-wrap { break-inside:avoid; }
    .foot-brand, .foot-meta, .foot-meta a { color:#6a7280 !important; }
    .foot-meta a { border-bottom-color:#b8c0c8 !important; }
  }
</style>
</head>
<body>
  <header class="hero" style="background-image:url('${esc(hero)}')" data-zoom="${esc(hero)}" data-idx="0">
    <div class="hero-top">
      <span class="glass brand-pill"><b>BIENENHAUS</b> PROPIEDADES</span>
      <div style="display:flex; gap:8px; align-items:center;">
        ${code ? `<span class="glass ref-chip">Ref. ${esc(code)}</span>` : ''}
        ${imgs.length > 1 ? `<span class="glass ref-chip"><i class="fas fa-camera" aria-hidden="true" style="color:var(--accent); margin-right:6px;"></i>${imgs.length} fotos</span>` : ''}
      </div>
    </div>
    <div class="hero-foot">
      <span class="badge">${esc(STATUS_LABELS[p.status] ?? p.status)}</span>
      ${[TYPE_LABELS[p.property_type], rawZone].filter(Boolean).length ? `<p class="kicker">${esc([TYPE_LABELS[p.property_type], rawZone].filter(Boolean).join(' · '))}</p>` : ''}
      <h1>${esc(rawTitle)}</h1>
      ${[p.zone, p.address].some(Boolean) ? `<p class="loc"><i class="fas fa-location-dot" aria-hidden="true"></i>${esc([p.zone, p.address].filter(Boolean).join(' · '))}</p>` : ''}
      <div class="price-block">
        <span class="price-label">Precio de ${p.status === 'alquiler' ? 'alquiler' : 'venta'}</span>
        <span class="price">${esc(price)}</span>
        ${pricePerM2 ? `<span class="price-m2">≈ ${esc(pricePerM2)}</span>` : ''}
      </div>
    </div>
  </header>
  <main class="sheet">
    <nav class="crumbs" aria-label="Ruta">
      <a href="${SITE_URL}/">Inicio</a><span class="sep">/</span>
      <a href="${SITE_URL}/#propiedades">Propiedades</a><span class="sep">/</span>
      <span>Ref. ${esc(code)}</span>
    </nav>
    ${gallery.length ? `<div class="gallery">${gallery.map((g, i) => {
      const isLastWithMore = remaining > 0 && i === gallery.length - 1;
      const img = isLastWithMore
        ? `<img class="gallery-item" src="${esc(g)}" alt="${esc(rawTitle)}" loading="lazy">`
        : `<img class="gallery-item" src="${esc(g)}" alt="${esc(rawTitle)}" loading="lazy" data-idx="${i + 1}">`;
      return isLastWithMore
        ? `<a class="gallery-more" href="${SITE_URL}/#prop=${encodeURIComponent(code)}" target="_blank" rel="noopener">${img}<span class="more-badge">+${remaining} fotos <i class="fas fa-arrow-up-right-from-square" aria-hidden="true"></i></span></a>`
        : img;
    }).join('')}</div>` : ''}
    ${ytVideo ? `<section class="sec">
      <h2><i class="fas fa-clapperboard" aria-hidden="true"></i>Tour en video</h2>
      <div class="video-frame" id="ytFrame" data-yt="${esc(ytVideo.id)}" role="button" tabindex="0" aria-label="Reproducir el tour en video de esta propiedad">
        <img src="https://i.ytimg.com/vi/${esc(ytVideo.id)}/hqdefault.jpg" alt="${esc(ytVideo.title || rawTitle)}" loading="lazy">
        <span class="yt-tag"><i class="fab fa-youtube" aria-hidden="true" style="color:#FF0000;"></i>TOUR EN VIDEO</span>
        <span class="yt-play"><span><i class="fas fa-play" aria-hidden="true"></i></span></span>
      </div>
    </section>` : ''}
    ${specs.length ? `<section class="sec">
      <h2><i class="fas fa-list-check" aria-hidden="true"></i>Características</h2>
      <div class="specs">${specs.map((s) => `<div class="spec"><span class="spec-icon"><i class="fas ${s.icon}" aria-hidden="true"></i></span><span class="spec-body"><span class="spec-label">${s.label}</span><span class="spec-value">${esc(s.value)}</span></span></div>`).join('')}</div>
    </section>` : ''}
    ${descBlocks.length ? `<section class="sec">
      <h2><i class="fas fa-align-left" aria-hidden="true"></i>Sobre esta propiedad</h2>
      ${descBlocks.map((b, i) => `<p class="desc${i === 0 && descBlocks.length > 1 ? ' desc--lead' : ''}">${esc(b)}</p>`).join('')}
    </section>` : ''}
    ${hasCoords ? `<section class="sec">
      <h2><i class="fas fa-map-location-dot" aria-hidden="true"></i>Ubicación</h2>
      <div class="map-wrap">
        <iframe src="https://www.openstreetmap.org/export/embed.html?bbox=${esc(mapBbox)}&layer=mapnik&marker=${esc(String(p.latitude))},${esc(String(p.longitude))}" loading="lazy" title="Mapa de la ubicación" style="border:0;"></iframe>
      </div>
      <div class="map-links">
        ${[p.zone, p.address].some(Boolean) ? `<span class="map-addr"><i class="fas fa-location-dot" aria-hidden="true"></i>${esc([p.zone, p.address].filter(Boolean).join(' · '))}</span>` : ''}
        <a class="gmaps-chip" href="${esc(gmapsUrl)}" target="_blank" rel="noopener"><i class="fas fa-diamond-turn-right" aria-hidden="true"></i>Abrir en Google Maps</a>
      </div>
    </section>` : ''}
    <div class="contact-strip">
      <div class="contact-copy" id="fichaContact">
        ${broker ? `<div class="broker">
          ${broker.photo ? `<img class="broker-avatar" src="${esc(broker.photo)}" alt="${esc(broker.name)}" loading="lazy">` : `<span class="broker-avatar broker-avatar--init">${esc(broker.name.trim().charAt(0).toUpperCase())}</span>`}
          <div class="broker-info">
            <strong>${esc(broker.name)}</strong>
            <span>${broker.phone ? `Broker asignado · ${esc(broker.phone)}` : 'Broker asignado'}</span>
          </div>
        </div>` : `<div>
          <strong>¿Te interesa esta propiedad?</strong>
          <span>Respondemos en el día por WhatsApp.</span>
        </div>`}
      </div>
      <div class="cta-row">
        <a class="cta" href="https://wa.me/${WHATSAPP_CANONICAL}?text=${waText}" target="_blank" rel="noopener"><i class="fab fa-whatsapp" aria-hidden="true"></i>Consultar por WhatsApp</a>
        <a class="cta cta--outline" href="tel:${PHONE_TEL}"><i class="fas fa-phone" aria-hidden="true"></i>${PHONE_DISPLAY}</a>
        <button type="button" class="cta cta--outline" data-copy="${esc(fichaUrl)}"><i class="fas fa-link" aria-hidden="true"></i><span>Copiar link</span></button>
        <button type="button" class="cta cta--outline" id="btnPrint"><i class="fas fa-file-pdf" aria-hidden="true"></i>Descargar PDF</button>
        <a class="cta cta--outline" href="${SITE_URL}/#prop=${encodeURIComponent(code)}" target="_blank" rel="noopener"><i class="fas fa-arrow-up-right-from-square" aria-hidden="true"></i>Ver en el sitio</a>
      </div>
    </div>
    ${related.length ? `<section class="sec">
      <h2><i class="fas fa-compass" aria-hidden="true"></i>Te puede interesar${rawZone ? ` en ${esc(rawZone)}` : ''}</h2>
      <div class="rel-grid">${related.map((r) => `<a class="rel-card" href="${SITE_URL}/fichas/${esc(r.code)}.html">
        <img class="rel-img" src="${esc(r.img)}" alt="${esc(r.title)}" loading="lazy">
        <div class="rel-body">
          <span class="rel-title">${esc(r.title)}</span>
          <span class="rel-meta">${esc(r.zone)} · <b>${esc(r.price)}</b></span>
        </div>
      </a>`).join('')}</div>
    </section>` : ''}
  </main>
  <footer class="foot">
    <div class="foot-brand"><b>BIENENHAUS</b> PROPIEDADES</div>
    <div class="foot-meta">
      <a href="tel:${PHONE_TEL}">${PHONE_DISPLAY}</a> ·
      <a href="${SITE_URL}/propiedades.html" rel="noopener">Todas las propiedades</a> ·
      <a href="${SITE_URL}/" rel="noopener">bienenhaus.com.ar</a> ·
      <a href="${SITE_URL}/politica-de-privacidad.html" rel="noopener">Privacidad</a> ·
      <button type="button" data-bh-track-optout style="background:none;border:0;padding:0;color:inherit;font:inherit;cursor:pointer;text-decoration:underline;border-bottom:1px solid rgba(148,163,184,0.4);">No medirme</button>
    </div>
  </footer>
  <dialog id="lb" class="lb">
    <img id="lbImg" alt="">
    <button type="button" id="lbClose" class="lb-btn lb-close" aria-label="Cerrar"><i class="fas fa-xmark" aria-hidden="true"></i></button>
    <button type="button" id="lbPrev" class="lb-btn lb-prev" aria-label="Foto anterior"><i class="fas fa-chevron-left" aria-hidden="true"></i></button>
    <button type="button" id="lbNext" class="lb-btn lb-next" aria-label="Foto siguiente"><i class="fas fa-chevron-right" aria-hidden="true"></i></button>
    <span class="lb-count" id="lbCount"></span>
  </dialog>
  ${ytVideo ? `<dialog id="lbVid" class="lb">
    <iframe id="lbVidFrame" title="Tour en video" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>
    <button type="button" id="lbVidClose" class="lb-btn lb-close" aria-label="Cerrar el video"><i class="fas fa-xmark" aria-hidden="true"></i></button>
    <a class="lb-count" href="https://www.youtube.com/watch?v=${esc(ytVideo.id)}" target="_blank" rel="noopener">Ver en YouTube <i class="fas fa-arrow-up-right-from-square" aria-hidden="true"></i></a>
  </dialog>` : ''}
  <script>
  (function () {
    var allImgs = ${JSON.stringify(imgs.map(String))};
    var dlg = document.getElementById('lb'), lbImg = document.getElementById('lbImg'), lbCount = document.getElementById('lbCount');
    var cur = 0;
    function openLb(i) {
      if (!allImgs.length) return;
      cur = ((i + allImgs.length) % allImgs.length);
      lbImg.src = allImgs[cur];
      lbCount.textContent = (cur + 1) + ' / ' + allImgs.length;
      dlg.showModal();
    }
    document.addEventListener('click', function (e) {
      if (e.target.closest('#lbClose')) { dlg.close(); return; }
      var zoom = e.target.closest('[data-idx]');
      if (zoom) { e.preventDefault(); openLb(parseInt(zoom.getAttribute('data-idx'), 10) || 0); return; }
      if (e.target.closest('#lbPrev')) { openLb(cur - 1); return; }
      if (e.target.closest('#lbNext')) { openLb(cur + 1); }
    });
    dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close(); });
    /* Tour en video: el iframe de youtube-nocookie se carga SOLO al abrir el
       lightbox (click-to-load) — la ficha no pega un request a YouTube al
       entrar, y al cerrar se vacía el src para cortar la reproducción. */
    var ytFrame = document.getElementById('ytFrame');
    var vidDlg = document.getElementById('lbVid');
    var vidFrame = document.getElementById('lbVidFrame');
    if (ytFrame && vidDlg && vidFrame) {
      function openVid() {
        var id = ytFrame.getAttribute('data-yt');
        if (!id) return;
        vidFrame.src = 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(id) + '?autoplay=1&rel=0';
        vidDlg.showModal();
      }
      ytFrame.addEventListener('click', openVid);
      ytFrame.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') { e.preventDefault(); openVid(); }
      });
      var vidClose = document.getElementById('lbVidClose');
      if (vidClose) vidClose.addEventListener('click', function () { vidDlg.close(); });
      vidDlg.addEventListener('click', function (e) { if (e.target === vidDlg) vidDlg.close(); });
      vidDlg.addEventListener('close', function () { vidFrame.src = ''; });
    }
    var printBtn = document.getElementById('btnPrint');
    if (printBtn) printBtn.addEventListener('click', function () { window.print(); });
    var copyBtn = document.querySelector('[data-copy]');
    if (copyBtn) {
      copyBtn.addEventListener('click', function () {
        var url = copyBtn.getAttribute('data-copy');
        var label = copyBtn.querySelector('span');
        function done() {
          copyBtn.classList.add('is-copied');
          if (label) label.textContent = '¡Link copiado!';
          setTimeout(function () {
            copyBtn.classList.remove('is-copied');
            if (label) label.textContent = 'Copiar link';
          }, 2000);
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(url).then(done, done);
        } else {
          var ta = document.createElement('textarea');
          ta.value = url; document.body.appendChild(ta); ta.select();
          try { document.execCommand('copy'); } catch (err) {}
          document.body.removeChild(ta); done();
        }
      });
    }
    /* Contacto del que compartió el link (parámetros ?de=Nombre&tel=549... en la URL):
       un agente que no es el broker asignado igual debe aparecer como contacto. */
    var qp = new URLSearchParams(location.search);
    var contactoNombre = qp.get('de');
    var contactoTel = qp.get('tel') || qp.get('wa');
    if (contactoNombre && contactoNombre.trim().length > 1) {
      var box = document.getElementById('fichaContact');
      if (box) {
        box.innerHTML = '';
        var st = document.createElement('strong');
        st.textContent = 'Tu contacto: ' + contactoNombre.trim();
        box.appendChild(st);
        var sp = document.createElement('span');
        sp.textContent = contactoTel ? ('Escribime por WhatsApp: ' + contactoTel) : 'Respondemos en el día por WhatsApp.';
        box.appendChild(sp);
      }
      var digits = (contactoTel || '').replace(/[^0-9]/g, '');
      if (digits.length >= 8) {
        document.querySelectorAll('a[href*="wa.me"]').forEach(function (a) {
          var qi = a.href.indexOf('?');
          a.href = 'https://wa.me/' + digits + (qi === -1 ? '' : a.href.slice(qi));
        });
      }
      var copyIt = document.querySelector('[data-copy]');
      if (copyIt) {
        var withParams = copyIt.getAttribute('data-copy')
          + '?de=' + encodeURIComponent(contactoNombre.trim())
          + (contactoTel ? '&tel=' + encodeURIComponent(contactoTel) : '');
        copyIt.setAttribute('data-copy', withParams);
      }
    }
    /* CONVERSIÓN 2026-10-26 / 2026-11-18: medir clicks de WhatsApp desde la ficha —
       es EL evento de conversión de estas páginas.
       2026-11-18: el click ahora pasa por el HANDOFF (wa-handoff.js): pide 1
       dato (teléfono), crea el lead con origen 'whatsapp' + esta propiedad y
       después abre el chat. Ese script trackea el 'wa_click' una sola vez
       (marca data-bh-wa-tracked) → acá no se vuelve a trackear. */
    document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[href*="wa.me"]');
      if (a && !a.hasAttribute('data-bh-wa-tracked') && typeof window.bhTrack === 'function') {
        window.bhTrack('wa_click', { origin: 'ficha', property_code: '${code}' });
      }
    });
  })();
  </script>
  <script src="../assets/js/tracking.js?v=${V_TRACKING}" defer></script>
  <script src="../assets/js/wa-handoff.js?v=${V_HANDOFF}" defer></script>
  <script src="../assets/js/analytics.js?v=${V_ANALYTICS}" defer></script>
</body>
</html>`;
}

/* ============================================================
   HUB ESTÁTICO DE PROPIEDADES → /propiedades.html
   ------------------------------------------------------------
   POR QUÉ (2026-11-18, Fase 3 SEO): la home arma el catálogo por
   JS → el HTML inicial no tenía NI UN link a las fichas (0 de 27),
   así que un crawler que no ejecuta JS no descubría nada y las
   fichas quedaban huérfanas para el link juice interno. Google las
   encontraba sólo por el sitemap (tarde y sin prioridad).

   Esta página es HTML REAL generado en CI (mismo generador, misma
   fuente de verdad = la DB): las 27 fichas enlazadas con <a href>,
   agrupadas por zona. El hub además funciona como "landing por
   zona" (cada zona es una sección con id + ancla) y como página
   ligera para quien no quiere el catálogo con JS.

   Se regenera con las fichas: si se despublica una propiedad,
   desaparece del hub en la misma corrida (no queda desactualizado).
   ============================================================ */
function slugifyZone(s) {
  return String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'sin-zona';
}

function buildIndexHtml(props) {
  const hoy = new Date().toISOString().slice(0, 10);
  const cards = props.map((p) => {
    const imgs = (p.image_urls || []).filter((u) => /^https?:\/\//.test(u));
    const img = imgs[0] || '';
    const currency = p.price_currency === 'ARS' ? 'ARS' : 'USD';
    const price = p.price_usd
      ? `${currency === 'ARS' ? '$' : 'USD'} ${Number(p.price_usd).toLocaleString('es-AR')}`
      : 'Consultar';
    const sup = p.surface_total && p.surface_total > 0 ? p.surface_total : (p.area_m2 ?? null);
    const tipo = TYPE_LABELS[p.property_type] || p.property_type || 'Propiedad';
    const estado = STATUS_LABELS[p.status] || '';
    return {
      code: p.property_code,
      url: `${SITE_URL}/fichas/${p.property_code}.html`,
      title: String(p.title || '').trim(),
      zone: (p.zone || '').trim(),
      img, price, sup, tipo, estado,
    };
  });

  /* Agrupar por zona (el patrón de búsqueda real: "propiedades en <zona>") */
  const porZona = new Map();
  for (const c of cards) {
    const z = c.zone || 'Otras zonas';
    if (!porZona.has(z)) porZona.set(z, []);
    porZona.get(z).push(c);
  }
  const zonas = [...porZona.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'es'));
  const totalVenta = cards.filter((c) => c.estado === 'Venta').length;
  const totalAlquiler = cards.filter((c) => c.estado === 'Alquiler').length;

  const title = `Propiedades en venta y alquiler en Córdoba | ${cards.length} propiedades | Bienenhaus`;
  const description = `Catálogo completo de Bienenhaus Propiedades en Córdoba: ${cards.length} propiedades en venta y alquiler${totalAlquiler ? ` (${totalAlquiler} en alquiler)` : ''}, con fotos, superficies y precios. Consultá sin compromiso por WhatsApp o por teléfono.`;
  const pageUrl = `${SITE_URL}/propiedades.html`;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: 'Propiedades de Bienenhaus en Córdoba',
    url: pageUrl,
    numberOfItems: cards.length,
    itemListElement: cards.map((c, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      url: c.url,
      name: c.title,
    })),
  };
  const jsonLdBreadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Inicio', item: `${SITE_URL}/` },
      { '@type': 'ListItem', position: 2, name: 'Propiedades', item: pageUrl },
    ],
  };
  const jsonLdText = JSON.stringify(jsonLd).replace(/</g, '\\u003c');
  const jsonLdBreadcrumbText = JSON.stringify(jsonLdBreadcrumb).replace(/</g, '\\u003c');

  const zonasNav = zonas.map(([z, cs]) =>
    `<a href="#zona-${esc(slugifyZone(z))}">${esc(z)} <span>(${cs.length})</span></a>`).join('');

  const zonasHtml = zonas.map(([z, cs]) => `
    <section class="zone" id="zona-${esc(slugifyZone(z))}">
      <div class="zone-head">
        <h2 class="zone-title">${esc(z)} <span class="zone-count">${cs.length} ${cs.length === 1 ? 'propiedad' : 'propiedades'}</span></h2>
      </div>
      <div class="grid">
        ${cs.map((c) => `
        <article class="card">
          <a class="card-link" href="${esc(c.url)}">
            <div class="card-img">
              ${c.img ? `<img src="${esc(c.img)}" alt="${esc(c.title)}" loading="lazy">` : '<div class="card-img-empty"><i class="fas fa-image" aria-hidden="true"></i></div>'}
              ${c.estado ? `<span class="card-badge${c.estado === 'Alquiler' ? ' card-badge--alq' : ''}">${esc(c.estado)}</span>` : ''}
              <span class="card-code">${esc(c.code)}</span>
            </div>
            <div class="card-body">
              <h3 class="card-title">${esc(c.title)}</h3>
              <p class="card-meta">${c.tipo ? `<i class="fas fa-house" aria-hidden="true"></i>${esc(c.tipo)}` : ''}${c.zone ? `${c.tipo ? ' · ' : ''}<i class="fas fa-location-dot" aria-hidden="true"></i>${esc(c.zone)}` : ''}${c.sup ? ` · <i class="fas fa-ruler-combined" aria-hidden="true"></i>${esc(String(c.sup))} m²` : ''}</p>
              <p class="card-price">${esc(c.price)}</p>
              <span class="card-cta">Ver ficha <i class="fas fa-arrow-right" aria-hidden="true"></i></span>
            </div>
          </a>
        </article>`).join('')}
      </div>
    </section>`).join('');

  const waText = encodeURIComponent('Hola, vi el catálogo de propiedades en bienenhaus.com.ar y me gustaría recibir información');

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com https://www.googletagmanager.com https://www.clarity.ms https://scripts.clarity.ms; style-src 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com; img-src https: data:; font-src https://cdnjs.cloudflare.com https://fonts.gstatic.com; connect-src 'self' https://*.supabase.co https://static.cloudflareinsights.com https://api.cloudflareinsights.com https://www.google-analytics.com https://*.analytics.google.com https://stats.g.doubleclick.net https://www.clarity.ms https://*.clarity.ms https://c.bing.com; frame-src https://www.openstreetmap.org https://www.youtube-nocookie.com; base-uri 'none'; form-action 'none'; object-src 'none'">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">
<link rel="canonical" href="${esc(pageUrl)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Bienenhaus Propiedades">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(pageUrl)}">
<meta property="og:image" content="https://bienenhaus.com.ar/og-image.jpg">
<meta property="og:image:secure_url" content="https://bienenhaus.com.ar/og-image.jpg">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:locale" content="es_AR">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="https://bienenhaus.com.ar/og-image.jpg">
<script type="application/ld+json">${jsonLdText}</script>
<script type="application/ld+json">${jsonLdBreadcrumbText}</script>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css">
<style>
  /* Rediseño 22/12/2026 (mismo lenguaje visual que la landing: glass, hairlines,
     Playfair + Jakarta, acento teal, hover lift con glow). Los strings de contrato
     SEO (anclas de zona, card-link, JSON-LD, tel:, CSP) NO se tocan. */
  :root {
    --bg: #05070A; --card: rgba(14,19,26,.85); --card2: #0b1017; --line: rgba(255,255,255,.09);
    --line-acc: rgba(31,200,195,.38); --acc: #1FC8C3; --acc-d: #13a6a2;
    --text: #F8FAFC; --text2: #94A3B8; --mut: #64748B;
    --font: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
    --serif: 'Playfair Display', Georgia, serif;
    --ease: cubic-bezier(.22,1,.36,1);
    --container-max: 1440px; --container-pad: 64px; --navbar-height: 94px;
  }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--text); font-family:var(--font); line-height:1.6; -webkit-font-smoothing:antialiased; }
  body::before { content:''; position:fixed; inset:0; z-index:0; pointer-events:none;
    background: radial-gradient(70% 42% at 50% -12%, rgba(31,200,195,.11), transparent 70%); }
  a { color:inherit; }
  .wrap { max-width:1180px; margin:0 auto; padding:0 22px; }
  .container { max-width:var(--container-max); margin:0 auto; padding:0 var(--container-pad); }
  /* Navbar IDÉNTICO al de la landing (index.html): mismo alto 94px, tipografía,
     colores, WhatsApp + hamburguesa y menú móvil. El hub no carga landing.css,
     así que estas reglas son la copia exacta de su sección Navbar. */
  .navbar { position:fixed; top:0; left:0; width:100%; height:var(--navbar-height); z-index:9999; background:transparent; transition:all .35s cubic-bezier(0.16,1,0.3,1); }
  .navbar.is-scrolled { height:78px; background:rgba(4,6,9,.88); backdrop-filter:blur(24px); -webkit-backdrop-filter:blur(24px); border-bottom:1px solid var(--line); box-shadow:0 10px 40px rgba(0,0,0,.5); }
  .navbar-inner { height:100%; display:flex; align-items:center; justify-content:space-between; gap:24px; }
  .logo { display:flex; flex-direction:column; gap:2px; flex-shrink:0; text-decoration:none; }
  .logo-main { font-family:var(--serif); font-size:24px; font-weight:700; color:var(--text); letter-spacing:2px; line-height:1; }
  .logo-sub-row { display:flex; align-items:center; gap:6px; }
  .logo-sub { font-size:10px; font-weight:700; color:var(--acc); letter-spacing:2.5px; text-transform:uppercase; }
  .logo-cri { font-size:9px; font-weight:500; color:var(--text2); letter-spacing:1px; }
  .nav-menu { display:flex; align-items:center; gap:30px; }
  .nav-menu a { position:relative; font-size:13px; font-weight:600; text-transform:uppercase; letter-spacing:1.2px; color:var(--text2); padding:6px 0; transition:color .3s ease; text-decoration:none; }
  .nav-menu a::after { content:''; position:absolute; bottom:0; left:50%; width:0; height:2px; background:var(--acc); border-radius:2px; transform:translateX(-50%); transition:width .3s cubic-bezier(0.16,1,0.3,1); }
  .nav-menu a:hover, .nav-menu a.is-active { color:#fff; }
  .nav-menu a:hover::after, .nav-menu a.is-active::after { width:100%; }
  .nav-actions { display:flex; align-items:center; gap:14px; flex-shrink:0; }
  .icon-btn { width:44px; height:44px; border-radius:50%; border:1px solid var(--line); background:rgba(255,255,255,.04); backdrop-filter:blur(10px); -webkit-backdrop-filter:blur(10px); color:var(--text2); display:flex; align-items:center; justify-content:center; font-size:17px; cursor:pointer; padding:0; font-family:inherit; text-decoration:none; transition:all .35s cubic-bezier(0.16,1,0.3,1); }
  .icon-btn:hover { border-color:var(--acc); color:var(--acc); box-shadow:0 0 22px rgba(31,200,195,.18); transform:translateY(-2px); }
  .hamburger-lines { display:flex; flex-direction:column; gap:4px; }
  .hamburger-lines span { width:18px; height:2px; background:currentColor; display:block; transition:all .3s ease; }
  .icon-btn[aria-expanded="true"] .hamburger-lines span:nth-child(1) { transform:translateY(6px) rotate(45deg); }
  .icon-btn[aria-expanded="true"] .hamburger-lines span:nth-child(2) { opacity:0; }
  .icon-btn[aria-expanded="true"] .hamburger-lines span:nth-child(3) { transform:translateY(-6px) rotate(-45deg); }
  .hamburger { display:none; }
  .mobile-menu { position:fixed; inset:0; background:rgba(3,4,6,.98); backdrop-filter:blur(26px); -webkit-backdrop-filter:blur(26px); z-index:9998; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:26px; opacity:0; visibility:hidden; transition:all .4s cubic-bezier(0.16,1,0.3,1); }
  .mobile-menu.is-open { opacity:1; visibility:visible; }
  .mobile-menu a { font-family:var(--serif); font-size:26px; color:var(--text); transition:color .3s; text-decoration:none; }
  .mobile-menu a:hover, .mobile-menu a.is-active { color:var(--acc); }
  main { padding:0 0 70px; position:relative; z-index:1; }
  /* Hero centrado (criterio unificado de headers de la landing): eyebrow + h1 con
     énfasis en cursiva teal + lead + chips de conteo. */
  .hero { text-align:center; padding:calc(var(--navbar-height) + 30px) 0 34px; }
  .eyebrow { display:inline-flex; align-items:center; gap:12px; font-size:11.5px; font-weight:700; letter-spacing:3.5px; text-transform:uppercase; color:var(--acc); margin-bottom:16px; }
  .eyebrow::before, .eyebrow::after { content:''; width:34px; height:1px; background:linear-gradient(90deg, transparent, var(--acc)); }
  .eyebrow::after { background:linear-gradient(90deg, var(--acc), transparent); }
  h1 { font-family:var(--serif); font-size:clamp(32px,5vw,52px); line-height:1.12; margin:0 0 14px; font-weight:700; }
  h1 em { font-style:italic; color:var(--acc); }
  .lead { color:var(--text2); max-width:64ch; font-size:15.5px; margin:0 auto 26px; }
  .stats { display:flex; gap:10px; flex-wrap:wrap; margin:0; justify-content:center; }
  .stat { border:1px solid var(--line); background:var(--card); backdrop-filter:blur(10px); border-radius:999px; padding:7px 16px; font-size:13px; color:var(--text2); }
  .stat b { color:var(--text); }
  .zones-nav { display:flex; gap:8px; flex-wrap:wrap; margin:34px 0 54px; padding:16px; border:1px solid var(--line); background:var(--card); backdrop-filter:blur(10px); border-radius:16px; justify-content:center; }
  .zones-nav a { font-size:13px; color:var(--text2); text-decoration:none; border:1px solid var(--line); padding:6px 13px; border-radius:999px; transition:color .25s ease, border-color .25s ease, background .25s ease; }
  .zones-nav a:hover { color:var(--acc); border-color:var(--line-acc); background:rgba(31,200,195,.07); }
  .zones-nav span { color:var(--mut); }
  /* Sección por zona: título serif + chip de conteo + hairline con acento. */
  .zone { margin:0 0 76px; scroll-margin-top:calc(var(--navbar-height) + 24px); }
  .zone-head { display:flex; align-items:baseline; gap:12px; flex-wrap:wrap; margin:0 0 24px; padding-bottom:14px; border-bottom:1px solid var(--line); position:relative; }
  .zone-head::after { content:''; position:absolute; left:0; bottom:-1px; width:72px; height:1px; background:linear-gradient(90deg, var(--acc), transparent); }
  .zone-title { font-family:var(--serif); font-size:27px; margin:0; font-weight:700; display:flex; align-items:baseline; gap:12px; flex-wrap:wrap; }
  .zone-count { font-family:var(--font); font-size:11px; color:var(--mut); font-weight:600; letter-spacing:1.2px; text-transform:uppercase; border:1px solid var(--line); border-radius:999px; padding:4px 11px; }
  .grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(300px,1fr)); gap:22px; }
  .card { position:relative; border:1px solid var(--line); background:var(--card); backdrop-filter:blur(10px); border-radius:18px; overflow:hidden;
    transition:transform .45s var(--ease), border-color .45s ease, box-shadow .45s ease; }
  .card:hover { transform:translateY(-6px); border-color:var(--line-acc);
    box-shadow:0 24px 60px rgba(0,0,0,.5), 0 0 0 1px rgba(31,200,195,.10), 0 0 44px rgba(31,200,195,.08); }
  .card-link { text-decoration:none; display:block; }
  .card-img { position:relative; aspect-ratio:4/3; background:var(--card2); overflow:hidden; }
  .card-img img { width:100%; height:100%; object-fit:cover; display:block; transition:transform .9s var(--ease); }
  .card:hover .card-img img { transform:scale(1.06); }
  .card-img::after { content:''; position:absolute; inset:0; background:linear-gradient(180deg, rgba(5,7,10,0) 55%, rgba(5,7,10,.55)); }
  .card-img-empty { width:100%; height:100%; display:flex; align-items:center; justify-content:center; color:var(--mut); font-size:26px; }
  .card-badge { position:absolute; top:12px; left:12px; z-index:1; background:rgba(5,7,10,.72); backdrop-filter:blur(6px); border:1px solid var(--line-acc); color:var(--acc); font-size:10.5px; font-weight:700; letter-spacing:1px; padding:4px 11px; border-radius:999px; text-transform:uppercase; }
  .card-badge--alq { color:#a78bfa; border-color:rgba(167,139,250,.42); }
  .card-code { position:absolute; right:10px; bottom:10px; z-index:1; font-size:10px; letter-spacing:1.2px; color:var(--text2); background:rgba(5,7,10,.72); backdrop-filter:blur(6px); border:1px solid var(--line); padding:3px 9px; border-radius:999px; }
  .card-body { padding:16px 18px 18px; }
  .card-title { font-size:15.5px; margin:0 0 7px; font-weight:600; line-height:1.35; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
  .card-meta { margin:0 0 10px; font-size:12.5px; color:var(--mut); }
  .card-meta i { color:var(--acc); margin-right:5px; font-size:11px; }
  .card-price { margin:0 0 13px; font-size:19px; font-weight:700; color:var(--acc); font-family:var(--serif); }
  .card-cta { font-size:11.5px; color:var(--text2); font-weight:700; letter-spacing:1.4px; text-transform:uppercase; display:inline-flex; align-items:center; gap:8px; transition:color .25s ease; }
  .card-cta i { transition:transform .3s var(--ease); }
  .card:hover .card-cta { color:var(--acc); }
  .card:hover .card-cta i { transform:translateX(4px); }
  .cta-strip { position:relative; overflow:hidden; border:1px solid var(--line); background:var(--card); backdrop-filter:blur(10px); border-radius:20px; padding:30px 32px; display:flex; justify-content:space-between; align-items:center; gap:22px; flex-wrap:wrap; margin-top:14px; }
  .cta-strip::before { content:''; position:absolute; left:0; top:0; bottom:0; width:3px; background:linear-gradient(180deg, var(--acc), transparent); }
  .cta-strip h2 { font-family:var(--serif); font-size:24px; margin:0 0 6px; }
  .cta-strip p { margin:0; color:var(--text2); font-size:14px; }
  .cta-row { display:flex; gap:10px; flex-wrap:wrap; }
  /* Botones con el radio unificado de la landing (16px, no píldora). */
  .cta { display:inline-flex; align-items:center; gap:9px; height:48px; padding:0 22px; border-radius:16px; background:linear-gradient(135deg,var(--acc),var(--acc-d)); color:#04161a; text-decoration:none; font-weight:700; font-size:13.5px; border:1px solid transparent; transition:transform .3s var(--ease), box-shadow .3s ease; }
  .cta:hover { transform:translateY(-2px); box-shadow:0 0 34px rgba(31,200,195,.25); }
  .cta--outline { background:rgba(255,255,255,.03); color:var(--text); border-color:var(--line); }
  .cta--outline:hover { border-color:var(--line-acc); color:var(--acc); box-shadow:0 0 30px rgba(31,200,195,.12); }
  .cta--wa { background:#25D366; color:#04220f; }
  footer.foot { border-top:1px solid var(--line); padding:30px 0 44px; color:var(--mut); font-size:12.5px; position:relative; z-index:1; }
  .foot-meta { display:flex; gap:14px; flex-wrap:wrap; align-items:center; }
  .foot-meta a { color:var(--text2); text-decoration:none; transition:color .25s ease; }
  .foot-meta a:hover { color:var(--acc); }
  .foot-brand { font-family:var(--serif); color:var(--text); letter-spacing:.6px; margin-bottom:10px; }
  .optout { background:none;border:0;padding:0;color:inherit;font:inherit;cursor:pointer;text-decoration:underline;border-bottom:1px solid rgba(148,163,184,.4); }
  @media (max-width:1100px) {
    .nav-menu { display:none; }
    .hamburger { display:flex; }
  }
  @media (max-width:768px) {
    :root { --container-pad:20px; }
  }
  @media (max-width:640px) {
    .grid { grid-template-columns:1fr; }
    .cta-strip { padding:22px; }
    .hero { padding:calc(var(--navbar-height) + 18px) 0 24px; }
    .zone { margin-bottom:54px; }
  }
  @media print {
    html, body { background:#fff !important; color:#000 !important; }
    body::before { display:none; }
    .navbar, .mobile-menu, .zones-nav, .cta-strip, footer.foot { display:none !important; }
    .hero { padding:16px 0 24px; }
    .card { break-inside:avoid; border-color:#ddd; background:#fff; }
  }
</style>
</head>
<body>
<!-- Navbar: MISMO marcado, ids y 6 secciones que la landing (index.html). -->
<nav class="navbar" id="mainNavbar" role="navigation" aria-label="Navegación principal">
  <div class="navbar-inner container">
    <a href="${SITE_URL}/" class="logo" aria-label="BIENENHAUS PROPIEDADES — Inicio">
      <span class="logo-main">BIENENHAUS</span>
      <span class="logo-sub-row">
        <span class="logo-sub">PROPIEDADES</span>
        <span class="logo-cri">®</span>
      </span>
    </a>

    <div class="nav-menu desktop-nav-items" role="menubar">
      <a href="/propiedades.html" class="is-active nav-item" role="menuitem">Propiedades</a>
      <a href="/canal.html" class="nav-item" role="menuitem">Videos</a>
      <a href="/#servicios" class="nav-item" role="menuitem">Servicios</a>
      <a href="/#equipo" class="nav-item" role="menuitem">Equipo</a>
      <a href="/#proceso" class="nav-item" role="menuitem">Proceso</a>
      <a href="/#contacto" class="nav-item" role="menuitem">Contacto</a>
    </div>

    <div class="nav-actions">
      <a href="https://wa.me/${WHATSAPP_CANONICAL}" target="_blank" rel="noopener" class="icon-btn" aria-label="WhatsApp">
        <i class="fab fa-whatsapp"></i>
      </a>
      <button class="icon-btn hamburger" id="mobileToggle" aria-label="Abrir menú" aria-expanded="false" aria-controls="mobileMenu">
        <span class="hamburger-lines" aria-hidden="true">
          <span></span><span></span><span></span>
        </span>
      </button>
    </div>
  </div>
</nav>

<!-- Mobile Menu (mismo marcado que la landing; toggle en el script inline) -->
<div class="mobile-menu" id="mobileMenu" role="dialog" aria-label="Menú móvil">
  <div class="mobile-nav-items">
    <a href="/propiedades.html" class="nav-item">Propiedades</a>
    <a href="/canal.html" class="nav-item">Videos</a>
    <a href="/#servicios" class="nav-item">Servicios</a>
    <a href="/#equipo" class="nav-item">Equipo</a>
    <a href="/#proceso" class="nav-item">Proceso</a>
    <a href="/#contacto" class="nav-item">Contacto</a>
  </div>
</div>
<main class="wrap">
  <div class="hero">
    <span class="eyebrow">Catálogo completo · Córdoba</span>
    <h1>Propiedades en venta y alquiler en <em>Córdoba</em></h1>
    <p class="lead">Catálogo completo de Bienenhaus Propiedades: ${cards.length} propiedades publicadas con fotos, superficies y precios. Cada ficha tiene la descripción completa, la ubicación en el mapa y el contacto directo del asesor.</p>
    <div class="stats">
      <span class="stat"><b>${cards.length}</b> propiedades</span>
      <span class="stat"><b>${zonas.length}</b> zonas</span>
      ${totalVenta ? `<span class="stat"><b>${totalVenta}</b> en venta</span>` : ''}
      ${totalAlquiler ? `<span class="stat"><b>${totalAlquiler}</b> en alquiler</span>` : ''}
    </div>
  </div>
  <nav class="zones-nav" id="zonas" aria-label="Zonas">${zonasNav}</nav>
  ${zonasHtml}
  <div class="cta-strip">
    <div>
      <h2>¿Buscás algo puntual?</h2>
      <p>Decinos zona, tipo y presupuesto: te mandamos las opciones que mejor encajan por WhatsApp o por teléfono.</p>
    </div>
    <div class="cta-row">
      <a class="cta cta--wa" href="https://wa.me/${WHATSAPP_CANONICAL}?text=${waText}" target="_blank" rel="noopener"><i class="fab fa-whatsapp" aria-hidden="true"></i>Escribinos</a>
      <a class="cta cta--outline" href="tel:${PHONE_TEL}"><i class="fas fa-phone" aria-hidden="true"></i>Llamar</a>
    </div>
  </div>
</main>
<footer class="foot">
  <div class="wrap">
    <div class="foot-brand"><b>BIENENHAUS</b> PROPIEDADES</div>
    <div class="foot-meta">
      <a href="tel:${PHONE_TEL}">${PHONE_DISPLAY}</a> ·
      <a href="${SITE_URL}/" rel="noopener">Inicio</a> ·
      <a href="${SITE_URL}/propiedades.html" rel="noopener">Propiedades</a> ·
      <a href="${SITE_URL}/canal.html" rel="noopener">Videos</a> ·
      <a href="${SITE_URL}/politica-de-privacidad.html" rel="noopener">Privacidad</a> ·
      <a href="${SITE_URL}/terminos-y-condiciones.html" rel="noopener">Términos</a> ·
      <button type="button" class="optout" data-bh-track-optout>No medirme</button>
    </div>
  </div>
</footer>
<script>
  /* Navbar del hub: MISMOS ids y comportamiento que landing-app.js
     (#mainNavbar / #mobileToggle / #mobileMenu). */
  (function () {
    var navbar = document.getElementById('mainNavbar');
    var toggle = document.getElementById('mobileToggle');
    var menu = document.getElementById('mobileMenu');
    function onScroll() { if (navbar) navbar.classList.toggle('is-scrolled', window.scrollY > 50); }
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    if (!toggle || !menu) return;
    toggle.addEventListener('click', function () {
      var expanded = toggle.getAttribute('aria-expanded') === 'true';
      toggle.setAttribute('aria-expanded', String(!expanded));
      menu.classList.toggle('is-open', !expanded);
      document.body.style.overflow = expanded ? '' : 'hidden';
    });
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
  })();
</script>
<script>
  /* El handoff (wa-handoff.js) intercepta los clicks a wa.me y trackea el
     'wa_click' una sola vez (marca data-bh-wa-tracked) → este listener no
     lo vuelve a trackear; sólo cubre el caso de escape hatch (data-bh-wa=off). */
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href*="wa.me"]');
    if (a && !a.hasAttribute('data-bh-wa-tracked') && typeof window.bhTrack === 'function') {
      window.bhTrack('wa_click', { origin: 'sitio' });
    }
  });
</script>
<script src="assets/js/tracking.js?v=${V_TRACKING}" defer></script>
<script src="assets/js/wa-handoff.js?v=${V_HANDOFF}" defer></script>
<script src="assets/js/analytics.js?v=${V_ANALYTICS}" defer></script>
</body>
</html>`;
}

function buildSitemap(props) {
  const today = new Date().toISOString().slice(0, 10);
  /* lastmod REAL por ficha (updated_at de la propiedad). Antes era la fecha
     de generación para las 32 URLs → Google lo ignora (cambia siempre y no
     dice nada). Con la fecha real, Google puede reindexar sólo lo que cambió. */
  const lastmodOf = (p) => {
    const d = p && p.updated_at ? String(p.updated_at) : '';
    return /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : today;
  };
  const urls = [
    { loc: `${SITE_URL}/`, changefreq: 'daily', priority: '1.0', lastmod: today },
    /* Hub estático de propiedades: HTML real con las 27 fichas enlazadas.
       Es el enlace que el crawler puede recorrer sin ejecutar JS. */
    { loc: `${SITE_URL}/propiedades.html`, changefreq: 'daily', priority: '0.9', lastmod: today },
    /* Página pública del canal de YouTube (#50). */
    { loc: `${SITE_URL}/canal.html`, changefreq: 'weekly', priority: '0.7', lastmod: today },
    { loc: `${SITE_URL}/politica-de-privacidad.html`, changefreq: 'yearly', priority: '0.3', lastmod: today },
    { loc: `${SITE_URL}/terminos-y-condiciones.html`, changefreq: 'yearly', priority: '0.3', lastmod: today },
    ...props.map((p) => ({
      loc: `${SITE_URL}/fichas/${p.property_code}.html`,
      changefreq: 'weekly', priority: '0.8', lastmod: lastmodOf(p),
    })),
  ];
  const body = urls.map((u) => `  <url>
    <loc>${u.loc}</loc>
    <lastmod>${u.lastmod}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

/* Videos de YouTube publicados por propiedad (social_posts).
   Solo status='published' + platform='youtube' + property_id no nulo:
   el video_id vive en external_post_id. Si el video se borra del canal, el
   Studio marca el post como 'failed' → deja de embeberse (sin embeds
   muertos). Best-effort: si falla la consulta, las fichas salen sin video. */
async function loadPropertyVideos() {
  const map = {};
  try {
    const url = new URL(`${SUPABASE_URL}/rest/v1/social_posts`);
    url.searchParams.set('select', 'property_id,external_post_id,content,metrics,published_at');
    url.searchParams.set('platform', 'eq.youtube');
    url.searchParams.set('status', 'eq.published');
    url.searchParams.set('property_id', 'not.is.null');
    url.searchParams.set('order', 'published_at.desc');
    url.searchParams.set('limit', '500');
    const res = await fetch(url, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } });
    if (!res.ok) throw new Error(`Supabase ${res.status}: ${(await res.text()).slice(0, 120)}`);
    const rows = await res.json();
    /* `status='published'` NO basta: un borrador o un video programado puede
       estar en esa fila con privacy='private'. La misma regla del canal
       público aplica al embed de la ficha (fail closed). */
    const visibles = splitChannelVideos(rows).visibles;
    for (const r of visibles) {
      if (!r || !r.property_id || !r.external_post_id) continue;
      if (map[r.property_id]) continue; // orden desc → el más reciente gana
      map[r.property_id] = {
        id: String(r.external_post_id),
        title: (r.content && r.content.title) || '',
        publishedAt: r.published_at || '',
      };
    }
  } catch (e) {
    console.error('videos de YouTube no cargados (las fichas salen sin tour):', e.message);
  }
  return map;
}

/* ============================================================
   Índice público del canal (canal.html)
   ------------------------------------------------------------
   La página /canal.html es pública: muestra los videos del canal
   con su ficha (si la hay). La fuente de verdad es social_posts
   (platform='youtube' + status='published'): los videos que el
   panel pública o que el Studio marcó como publicados.

   Si el video se borra de YouTube, el Studio lo pasa a 'failed' →
   desaparece de la página (no queda un embed muerto).

   La miniatura se deriva del id de YouTube (no se guarda: la URL
   canónica https://i.ytimg.com/vi/<id>/hqdefault.jpg siempre existe
   si el video es público).
   ============================================================ */
async function loadChannelVideos(propsById) {
  const out = [];
  try {
    const url = new URL(`${SUPABASE_URL}/rest/v1/social_posts`);
    /* Sin embed: el join con properties se hace en JS (no depende de que
       exista la FK en el schema real — si faltara, el embed haría fallar
       TODA la consulta y la página quedaría vacía). */
    url.searchParams.set('select', 'external_post_id,external_url,content,metrics,published_at,property_id');
    url.searchParams.set('platform', 'eq.youtube');
    url.searchParams.set('status', 'eq.published');
    url.searchParams.set('external_post_id', 'not.is.null');
    url.searchParams.set('order', 'published_at.desc');
    url.searchParams.set('limit', '200');
    const res = await fetch(url, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } });
    if (!res.ok) throw new Error(`Supabase ${res.status}: ${(await res.text()).slice(0, 120)}`);
    const rows = await res.json();
    /* PRIVACIDAD (scripts/channel-privacy.mjs, testeada): una fila con
       status='published' puede ser un video PRIVADO u "oculto" (unlisted).
       La página pública es indexable y comparte el link → sólo entran los
       videos PÚBLICOS. Sin dato de visibilidad → no se publica. */
    const { visibles, excluidas } = splitChannelVideos(rows);
    /* Un mismo video puede tener más de una fila en social_posts (por
       ejemplo, si se reintentó la publicación): en la página pública
       tiene que aparecer UNA sola vez (la más reciente, por el orden). */
    const vistos = new Set();
    for (const r of visibles) {
      const id = String(r.external_post_id || '');
      if (!id) continue;
      if (vistos.has(id)) continue;
      vistos.add(id);
      const content = r.content || {};
      const prop = (propsById && propsById[String(r.property_id || '')]) || null;
      out.push({
        id,
        title: String(content.title || '').trim(),
        description: String(content.description || '').trim().slice(0, 300),
        published_at: r.published_at || '',
        url: r.external_url || `https://www.youtube.com/watch?v=${id}`,
        property_code: prop && prop.property_code ? prop.property_code : '',
        property_title: prop && prop.title ? prop.title : '',
        zone: prop && prop.zone ? prop.zone : '',
      });
    }
    if (excluidas.length) {
      console.log(`videos del canal excluidos de la página pública (no son públicos): ${excluidas.length}`);
      for (const e of excluidas.slice(0, 10)) console.log(`  · ${e.id} → ${e.privacy}`);
    }
  } catch (e) {
    console.error('videos del canal no cargados (canal.html sale vacío):', e.message);
  }
  return out;
}

async function main() {
  const url = new URL(`${SUPABASE_URL}/rest/v1/properties`);
  url.searchParams.set('select', 'id,property_code,title,description,property_type,status,zone,address,price_usd,price_currency,area_m2,surface_covered,surface_total,rooms,bedrooms,bathrooms,garage_spaces,year_built,latitude,longitude,image_urls,updated_at,agents(full_name,phone,photo_url)');
  url.searchParams.set('is_published', 'eq.true');
  url.searchParams.set('deleted_at', 'is.null');
  if (onlyCode) url.searchParams.set('property_code', `eq.${onlyCode}`);

  const res = await fetch(url, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } });
  if (!res.ok) throw new Error(`Supabase ${res.status}: ${await res.text()}`);
  const props = await res.json();

  mkdirSync('fichas', { recursive: true });
  const published = props.filter((p) => p.property_code);

  /* Guard de seguridad: 0 publicadas = falla de auth/RLS o base vacía.
     Abortar ANTES de escribir o borrar — evita un wipe accidental de fichas/. */
  if (published.length === 0) {
    console.error('0 propiedades publicadas — abortando sin tocar fichas/ (¿falló la autenticación?)');
    process.exit(1);
  }

  const validFiles = new Set(published.map((p) => `${p.property_code}.html`));
  let removed = 0;

  /* Videos publicados por propiedad (para el embed del tour en la ficha) */
  const ytVideos = await loadPropertyVideos();
  const videoIndex = [];
  for (const p of published) {
    const v = ytVideos[p.id];
    if (v) videoIndex.push({ code: p.property_code, video_id: v.id, title: v.title || p.title || '' });
  }
  /* Solo en regeneración completa: con ONLY_CODE el set sería de una sola
     ficha y borraría el resto. */
  if (!onlyCode) {
    for (const f of readdirSync('fichas')) {
      if (f.endsWith('.html') && !validFiles.has(f)) {
        rmSync(`fichas/${f}`);
        console.log(`ficha huérfana eliminada: ${f} (propiedad despublicada o eliminada)`);
        removed += 1;
      }
    }
  }

  let count = 0;
  for (const p of published) {
    writeFileSync(`fichas/${p.property_code}.html`, buildHtml(p, published, ytVideos), 'utf8');
    count++;
  }

  if (!onlyCode) {
    writeFileSync('sitemap.xml', buildSitemap(published), 'utf8');
    console.log(`sitemap.xml actualizado (${published.length} fichas)`);
    /* Hub estático de propiedades: HTML real con todas las fichas enlazadas.
       Sin esto la home NO tenía ni un link a las fichas (el catálogo es JS)
       y un crawler sin JS no descubría nada. */
    writeFileSync('propiedades.html', buildIndexHtml(published), 'utf8');
    console.log(`propiedades.html actualizado (${published.length} propiedades)`);
    /* Índice de tours para el catálogo público (badge "Tour" en las cards). */
    mkdirSync('assets/data', { recursive: true });
    writeFileSync('assets/data/property-videos.json', JSON.stringify(videoIndex, null, 2) + '\n', 'utf8');
    console.log(`property-videos.json actualizado (${videoIndex.length} propiedades con tour)`);
    /* Índice público del canal (canal.html). */
    const propsById = {};
    for (const p of published) propsById[String(p.id)] = p;
    const channelVideos = await loadChannelVideos(propsById);
    writeFileSync('assets/data/canal-videos.json', JSON.stringify(channelVideos, null, 2) + '\n', 'utf8');
    console.log(`canal-videos.json actualizado (${channelVideos.length} videos del canal)`);
  }
  console.log(`Fichas generadas: ${count}${removed ? ` · huérfanas eliminadas: ${removed}` : ''}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
