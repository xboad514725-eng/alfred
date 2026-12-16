/* Alfred — the pages he builds. Editorial, dark by default, no external assets. */

const PALETTES = [
  { name: 'Ink & Brass', bg: '#0c0c0e', panel: '#141417', fg: '#f2ede4', dim: '#a49d92', accent: '#c9a227', line: 'rgba(242,237,228,.12)' },
  { name: 'Forest & Cream', bg: '#0d1512', panel: '#131d19', fg: '#f0ece1', dim: '#9fb0a5', accent: '#8fbf9f', line: 'rgba(240,236,225,.12)' },
  { name: 'Clay & Sand', bg: '#17100d', panel: '#1f1714', fg: '#f6ead9', dim: '#b5a294', accent: '#d97742', line: 'rgba(246,234,217,.12)' },
  { name: 'Slate & Ice', bg: '#0a1016', panel: '#111a22', fg: '#e8eef2', dim: '#93a3af', accent: '#6fb3d2', line: 'rgba(232,238,242,.12)' },
  { name: 'Plum & Blush', bg: '#150e16', panel: '#1d141f', fg: '#f3e9f1', dim: '#ab98a8', accent: '#d68fb0', line: 'rgba(243,233,241,.12)' },
  { name: 'Paper & Vermilion', bg: '#f7f3ec', panel: '#fffdf8', fg: '#17130f', dim: '#6b6156', accent: '#b4451f', line: 'rgba(23,19,15,.14)' },
];

export function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function hash(str) {
  let h = 0;
  for (let i = 0; i < str.length; i += 1) h = (h * 31 + str.charCodeAt(i)) % 100000;
  return h;
}

export function pickPalette(seed) {
  return PALETTES[hash(String(seed)) % PALETTES.length];
}

export function slugify(s) {
  return String(s || 'page')
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06FF]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42) || 'page';
}

/**
 * A complete, responsive page. Self-contained: no fonts, scripts or images
 * fetched from anywhere, so it renders the same offline and on any host.
 */
export function siteHTML(spec) {
  const p = spec.palette || PALETTES[0];
  const features = (spec.features || []).slice(0, 3);
  const nav = (spec.nav || ['Work', 'Studio', 'Contact']).slice(0, 4);
  return `<!doctype html>
<html lang="${esc(spec.lang || 'en')}" dir="${spec.lang === 'ar' ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(spec.title)}</title>
<meta name="description" content="${esc(spec.tagline)}">
<style>
  :root{
    --bg:${p.bg}; --panel:${p.panel}; --fg:${p.fg}; --dim:${p.dim}; --accent:${p.accent}; --line:${p.line};
    --serif:"Iowan Old Style","Palatino Linotype",Palatino,Georgia,"Times New Roman",serif;
    --sans:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
  }
  *{box-sizing:border-box}
  html{scroll-behavior:smooth}
  body{margin:0;background:var(--bg);color:var(--fg);font-family:var(--sans);line-height:1.6;-webkit-font-smoothing:antialiased}
  .wrap{max-width:1120px;margin:0 auto;padding:0 28px}
  header{border-bottom:1px solid var(--line);position:sticky;top:0;background:color-mix(in srgb,var(--bg) 88%,transparent);backdrop-filter:blur(8px);z-index:5}
  .bar{display:flex;align-items:center;justify-content:space-between;gap:20px;padding:18px 0}
  .mark{font-family:var(--serif);font-size:22px;letter-spacing:.01em}
  nav{display:flex;gap:22px;font-size:13.5px;letter-spacing:.04em;text-transform:uppercase;color:var(--dim)}
  nav a{color:inherit;text-decoration:none;border-bottom:1px solid transparent;padding-bottom:2px}
  nav a:hover{color:var(--fg);border-bottom-color:var(--accent)}
  .hero{padding:96px 0 80px;border-bottom:1px solid var(--line)}
  .kicker{font-size:11px;letter-spacing:.22em;text-transform:uppercase;color:var(--accent);margin:0 0 22px}
  h1{font-family:var(--serif);font-weight:400;font-size:clamp(38px,6.4vw,74px);line-height:1.02;letter-spacing:-.015em;margin:0 0 22px;max-width:19ch}
  .sub{font-size:clamp(16px,1.9vw,19px);color:var(--dim);max-width:52ch;margin:0 0 34px}
  .cta{display:inline-flex;align-items:center;gap:10px;background:var(--accent);color:var(--bg);text-decoration:none;font-weight:600;font-size:14px;letter-spacing:.02em;padding:14px 24px;border-radius:999px;transition:transform .18s ease,filter .18s ease}
  .cta:hover{transform:translateY(-1px);filter:brightness(1.07)}
  .ghost{display:inline-flex;align-items:center;gap:8px;color:var(--fg);text-decoration:none;font-size:14px;padding:14px 6px;border-bottom:1px solid var(--line)}
  .ghost:hover{border-bottom-color:var(--accent)}
  .actions{display:flex;align-items:center;gap:20px;flex-wrap:wrap}
  section{padding:72px 0;border-bottom:1px solid var(--line)}
  .grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1px;background:var(--line);border:1px solid var(--line);border-radius:16px;overflow:hidden}
  .card{background:var(--panel);padding:30px 26px}
  .card .n{font-family:var(--serif);font-size:13px;color:var(--accent);letter-spacing:.08em}
  .card h3{font-family:var(--serif);font-weight:400;font-size:24px;margin:10px 0 10px;line-height:1.2}
  .card p{margin:0;color:var(--dim);font-size:14.5px}
  h2{font-family:var(--serif);font-weight:400;font-size:clamp(26px,3.4vw,38px);line-height:1.15;margin:0 0 18px;max-width:24ch}
  .prose{color:var(--dim);font-size:16px;max-width:62ch}
  .contact{display:flex;align-items:center;justify-content:space-between;gap:30px;flex-wrap:wrap}
  footer{padding:34px 0;color:var(--dim);font-size:12.5px;display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap}
  footer a{color:inherit;text-decoration:none;border-bottom:1px solid var(--line)}
  @media (max-width:820px){
    .grid{grid-template-columns:1fr}
    .hero{padding:64px 0 56px}
    section{padding:52px 0}
    nav{display:none}
  }
</style>
</head>
<body>
<header><div class="wrap bar">
  <span class="mark">${esc(spec.title)}</span>
  <nav>${nav.map((n, i) => `<a href="#s${i + 1}">${esc(n)}</a>`).join('')}</nav>
</div></header>

<main>
  <div class="wrap hero">
    <p class="kicker">${esc(spec.kicker || 'Now open')}</p>
    <h1>${esc(spec.headline || spec.title)}</h1>
    <p class="sub">${esc(spec.tagline)}</p>
    <div class="actions">
      <a class="cta" href="${esc(spec.ctaHref || '#contact')}">${esc(spec.ctaLabel || 'Get in touch')}</a>
      <a class="ghost" href="#s1">${esc(spec.secondLabel || 'See what we do')} →</a>
    </div>
  </div>

  <div class="wrap"><section id="s1">
    <h2>${esc(spec.featuresTitle || 'What you get')}</h2>
    <div class="grid">
      ${features.map((f, i) => `<article class="card"><span class="n">0${i + 1}</span><h3>${esc(f.title)}</h3><p>${esc(f.body)}</p></article>`).join('')}
    </div>
  </section></div>

  <div class="wrap"><section id="s2">
    <h2>${esc(spec.aboutTitle || 'About')}</h2>
    <p class="prose">${esc(spec.about)}</p>
  </section></div>

  <div class="wrap"><section id="contact" style="border-bottom:0">
    <div class="contact">
      <div>
        <h2 style="margin-bottom:10px">${esc(spec.contactTitle || 'Say hello')}</h2>
        <p class="prose" style="margin:0">${esc(spec.contactLine || 'Write, and you will hear back the same day.')}</p>
      </div>
      <a class="cta" href="${esc(spec.contactHref || 'mailto:hello@example.com')}">${esc(spec.contactLabel || 'Email us')}</a>
    </div>
  </section></div>
</main>

<footer><div class="wrap" style="display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;width:100%">
  <span>© ${new Date().getFullYear()} ${esc(spec.title)}</span>
  <span>Built by <a href="https://github.com/xboad514725-eng" target="_blank" rel="noopener">Alfred</a> · BOADX</span>
</div></footer>
</body>
</html>`;
}

/** Turn a free-text brief into a spec without a model: good enough to be real. */
export function specFromBrief(brief, title) {
  const clean = String(brief || '').trim();
  const words = clean.replace(/\s+/g, ' ').split(' ');
  const name = title || guessTitle(clean);
  const clauses = clean
    .split(/[,.;]\s*|\swith\s|\splus\s/gi)
    .map((c) => c.trim())
    .filter((c) => c.length > 3 && c.length < 120);
  const features = [];
  const fallback = [
    { title: 'Made for a phone first', body: 'Readable in one hand, fast on a slow connection, and it still holds together on a desktop.' },
    { title: 'Arabic and English', body: 'Right-to-left layout done properly, not bolted on afterwards.' },
    { title: 'One clear action', body: 'Every page points at the thing you want a visitor to do, and nothing competes with it.' },
  ];
  clauses.slice(0, 3).forEach((c, i) => {
    const f = fallback[i];
    features.push({ title: titleCase(shorten(c, 52)), body: capitalise(shorten(c, 150)) + '.' });
  });
  while (features.length < 3) features.push(fallback[features.length]);
  return {
    title: name,
    headline: headlineFromBrief(clean),
    tagline: taglineFromBrief(clean),
    kicker: 'Now open',
    about: capitalise(clean) + ' This page was written and published by Alfred, and is meant to be edited: swap the words for yours, keep the structure.',
    features,
    ctaLabel: 'Get in touch',
    contactLabel: 'Email us',
    contactLine: 'One message is enough. You will hear back the same day.',
    palette: pickPalette(name + clean),
    words: words.length,
  };
}

function stripLead(brief) {
  return String(brief || '')
    .replace(/^(please\s+)?(build|make|create|design|write)\s+(me\s+)?(a|an|the)?\s*/i, '')
    .replace(/^(landing page|web ?site|web ?page|page|site)\s+(for|about)\s+/i, '')
    .trim();
}

function headlineFromBrief(brief) {
  const first = stripLead(brief).split(/[,.;]|\swith\s/i)[0].trim();
  const words = first.split(/\s+/).slice(0, 9).join(' ');
  return capitalise(words.replace(/[.…]+$/, '')) || 'A page that says what you do';
}

function taglineFromBrief(brief) {
  const stripped = stripLead(brief);
  const clauses = stripped.split(/[,.;]\s*/).filter((c) => c.trim().length > 8);
  const best = (clauses.find((c) => c.length > 24) || clauses[0] || stripped).trim();
  return capitalise(shorten(best, 130));
}

export function guessTitle(brief) {
  const quoted = brief.match(/["“']([^"”']{2,40})["”']/);
  if (quoted) return titleCase(quoted[1]);
  const called = brief.match(/called\s+([A-Za-z0-9\u0600-\u06FF ]{2,32})/i);
  if (called) return titleCase(called[1].trim());
  const named = brief.match(/\bfor\s+(?:a|an|the)?\s*([A-Za-z0-9\u0600-\u06FF ]{3,32}?)\s+(?:in|on|with|called)\b/i);
  if (named) return titleCase(named[1].trim());
  const first = brief.replace(/^(build|make|create|design)\s+(me\s+)?(a|an)\s+/i, '').split(/[,.]/)[0];
  return titleCase(shorten(first, 34)) || 'Studio';
}

function shorten(s, n) {
  const t = String(s || '').trim();
  return t.length <= n ? t : t.slice(0, n - 1).replace(/\s+\S*$/, '') + '…';
}
function capitalise(s) {
  const t = String(s || '').trim();
  return t ? t[0].toUpperCase() + t.slice(1) : t;
}
function titleCase(s) {
  return String(s || '')
    .split(' ')
    .filter(Boolean)
    .map((w) => (w.length > 2 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ')
    .slice(0, 40);
}

/** A plain reading page for a drafted piece of text. */
export function draftHTML(title, body) {
  const p = pickPalette(title);
  const paras = String(body || '').split(/\n{2,}/).map((t) => `<p>${esc(t).replace(/\n/g, '<br>')}</p>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  body{margin:0;background:${p.bg};color:${p.fg};font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;line-height:1.7}
  .wrap{max-width:720px;margin:0 auto;padding:72px 26px 96px}
  .k{font-size:11px;letter-spacing:.22em;text-transform:uppercase;color:${p.accent};margin:0 0 18px}
  h1{font-family:"Iowan Old Style",Palatino,Georgia,serif;font-weight:400;font-size:clamp(30px,5vw,44px);line-height:1.1;margin:0 0 28px}
  p{font-size:16.5px;color:${p.fg};opacity:.92;margin:0 0 18px}
  footer{margin-top:44px;padding-top:18px;border-top:1px solid ${p.line};color:${p.dim};font-size:12.5px}
</style></head><body><div class="wrap">
<p class="k">Draft · written by Alfred</p>
<h1>${esc(title)}</h1>
${paras}
<footer>Alfred · BOADX. Nothing was sent anywhere; this is a draft to copy or edit.</footer>
</div></body></html>`;
}

/** A short film built from stills: crossfades, slow push-in, captions, loops. */
export function filmHTML(film) {
  const shots = film.shots || [];
  const total = shots.reduce((a, s2) => a + (s2.seconds || 3), 0) || 3;
  const layers = shots.map((shot, i) => {
    const start = shots.slice(0, i).reduce((a, s2) => a + (s2.seconds || 3), 0) / total * 100;
    const end = (shots.slice(0, i + 1).reduce((a, s2) => a + (s2.seconds || 3), 0) / total) * 100;
    return `<figure class="shot" style="--in:${start.toFixed(2)}%;--out:${end.toFixed(2)}%;--dur:${total}s">
      <img src="${esc(shot.url)}" alt="${esc(shot.caption || '')}">
      ${shot.caption ? `<figcaption>${esc(shot.caption)}</figcaption>` : ''}
    </figure>`;
  }).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(film.title)} — a short film by Alfred</title>
<style>
  :root{--bg:#0a0a0b;--fg:#f2ede4;--accent:#c9a227}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;overflow:hidden}
  .stage{position:fixed;inset:0;overflow:hidden}
  .shot{position:absolute;inset:0;margin:0;opacity:0;animation:fade var(--dur) linear infinite}
  .shot img{width:100%;height:100%;object-fit:cover;animation:push calc(var(--dur) / ${Math.max(shots.length,1)}) ease-out infinite alternate}
  .shot figcaption{position:absolute;left:0;right:0;bottom:9%;text-align:center;font-family:"Iowan Old Style",Palatino,Georgia,serif;font-size:clamp(18px,2.6vw,34px);letter-spacing:.01em;text-shadow:0 2px 24px rgba(0,0,0,.75);padding:0 8%}
  .title{position:absolute;left:0;right:0;top:8%;text-align:center;font-family:"Iowan Old Style",Palatino,Georgia,serif;font-size:clamp(22px,3.4vw,46px);opacity:.95;text-shadow:0 2px 30px rgba(0,0,0,.8);padding:0 8%}
  .credit{position:absolute;left:0;right:0;bottom:2.5%;text-align:center;font-size:11px;letter-spacing:.24em;text-transform:uppercase;color:rgba(242,237,228,.55)}
  @keyframes fade{
    0%,${'${'}0} {opacity:0}
  }
  @keyframes push{from{transform:scale(1.02) translate3d(0,0,0)}to{transform:scale(1.12) translate3d(0,-1.5%,0)}}
  ${shots.map((shot, i) => {
    const start = shots.slice(0, i).reduce((a, s2) => a + (s2.seconds || 3), 0) / total * 100;
    const end = (shots.slice(0, i + 1).reduce((a, s2) => a + (s2.seconds || 3), 0) / total) * 100;
    return `.shot:nth-child(${i + 1}){animation-name:fade${i}}`;
  }).join('\n  ')}
  ${shots.map((shot, i) => {
    const start = shots.slice(0, i).reduce((a, s2) => a + (s2.seconds || 3), 0) / total * 100;
    const end = (shots.slice(0, i + 1).reduce((a, s2) => a + (s2.seconds || 3), 0) / total) * 100;
    const fadeIn = Math.min(8, (end - start) / 3);
    return `@keyframes fade${i}{0%{opacity:0}${(start + fadeIn).toFixed(2)}%{opacity:1}${Math.max(start + fadeIn, end - fadeIn).toFixed(2)}%{opacity:1}${end.toFixed(2)}%{opacity:0}100%{opacity:0}}`;
  }).join('\n  ')}
  .shot:nth-child(1){opacity:1}
</style></head><body>
<div class="stage" id="stage">
  <div class="title">${esc(film.title)}</div>
  ${layers}
  <div class="credit">Alfred · BOADX</div>
</div>
</body></html>`;
}
