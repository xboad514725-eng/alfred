/* Alfred — the tools he actually has. Every one checks its permission first. */

import { getSettings, putJSON, getJSON, listValues, shortId, nowISO, hasPerm, getProviderKey } from './store.js';
import { siteHTML, specFromBrief, draftHTML, filmHTML, esc, slugify, pickPalette, guessTitle } from './site.js';

export const TOOL_META = {
  'site.build': { label: 'Build and publish a website', permission: 'site.build' },
  'image.generate': { label: 'Generate an image', permission: 'image.generate' },
  'text.draft': { label: 'Draft text', permission: 'text.draft' },
  'memory.write': { label: 'Remember', permission: 'memory.write' },
  'connector.call': { label: 'Call a connector', permission: 'connector.call' },
  'bridge.control': { label: 'Computer control (bridge)', permission: 'bridge.control' },
  'jobs.run': { label: 'Scheduled jobs', permission: 'jobs.run' },
};

export function blocked(tool) {
  return {
    ok: false,
    blocked: true,
    tool,
    detail: 'blocked',
    message: 'That is switched off. The “' + (TOOL_META[tool] ? TOOL_META[tool].label : tool) + '” permission is off in Permissions, so I did not do it.',
  };
}

export async function saveArtifact(env, art) {
  const id = shortId(8);
  const row = Object.assign({ id, at: nowISO() }, art);
  await putJSON(env, 'artifact:' + id, row);
  return row;
}

export async function listArtifacts(env, limit = 24) {
  const rows = await listValues(env, 'artifact:', 200);
  rows.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return rows.slice(0, limit);
}

/* ---------------- model helpers ---------------- */

const TEXT_MODELS = ['@cf/meta/llama-3.1-8b-instruct-fast', '@cf/meta/llama-3.3-70b-instruct-fp8-fast'];
const IMAGE_MODEL = '@cf/black-forest-labs/flux-1-schnell';

export async function aiText(env, messages, maxTokens = 480) {
  if (!env.AI) return null;
  for (const model of TEXT_MODELS) {
    try {
      const out = await env.AI.run(model, { messages, max_tokens: maxTokens, temperature: 0.55 });
      let raw = out && (out.response !== undefined ? out.response : out.result !== undefined ? out.result : out);
      if (raw && typeof raw === 'object') raw = raw.response || raw.text || raw.content || JSON.stringify(raw);
      const text = String(raw == null ? '' : raw).trim();
      if (text && text !== '[object Object]') return text;
    } catch (e) { /* try the next model */ }
  }
  return null;
}

function extractJSON(text) {
  if (!text) return null;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch (e) {
    return null;
  }
}

/* ---------------- site ---------------- */

export async function buildSite(env, ctx, args) {
  if (!(await hasPerm(env, 'site.build'))) return blocked('site.build');
  const brief = String(args.brief || args.message || '').slice(0, 900);
  if (!brief) return { ok: false, tool: 'site.build', message: 'I need a brief before I can build a page — what is it for?' };

  let spec = specFromBrief(brief, args.title);
  let aiRaw = '';
  if (env.AI) {
    aiRaw = await aiText(env, [
      { role: 'system', content: 'You design one-page websites. Reply with JSON only, no prose, no code fences.' },
      { role: 'user', content: `Brief: "${brief}"\nReturn JSON with keys: title (short brand name, max 3 words), kicker (max 4 words), headline (max 12 words), tagline (max 24 words), about (2 sentences), features (array of exactly 3 objects with title max 5 words and body max 24 words), ctaLabel, contactLabel, contactLine.` },
    ], 520) || '';
    const aiSpec = extractJSON(aiRaw);
    if (aiSpec && aiSpec.title && Array.isArray(aiSpec.features) && aiSpec.features.length) {
      spec = Object.assign({}, spec, {
        title: String(aiSpec.title).slice(0, 40),
        kicker: aiSpec.kicker || spec.kicker,
        headline: aiSpec.headline || spec.headline,
        tagline: aiSpec.tagline || spec.tagline,
        about: Array.isArray(aiSpec.about) ? aiSpec.about.join(' ') : (aiSpec.about || spec.about),
        features: aiSpec.features.slice(0, 3).map((f) => ({ title: String(f.title || '').slice(0, 60), body: String(Array.isArray(f.body) ? f.body.join(' ') : (f.body || '')).slice(0, 220) })),
        ctaLabel: aiSpec.ctaLabel || spec.ctaLabel,
        contactLabel: aiSpec.contactLabel || spec.contactLabel,
        contactLine: aiSpec.contactLine || spec.contactLine,
        palette: pickPalette(String(aiSpec.title) + brief),
      });
    }
  }

  const html = siteHTML(spec);
  const slug = slugify(spec.title) + '-' + shortId(4);
  await putJSON(env, 'site:' + slug, { html, title: spec.title, at: nowISO(), bytes: html.length });
  const url = ctx.origin + '/s/' + slug;
  const artifact = await saveArtifact(env, { kind: 'site', title: spec.title, url, thumb: '' });
  return {
    ok: true,
    tool: 'site.build',
    detail: slug,
    aiRaw: (aiRaw || '').slice(0, 400),
    url,
    title: spec.title,
    artifact,
    summary: `Built and published “${spec.title}” — live at ${url}`,
    message: `Published. “${spec.title}” is live at ${url}\n\nIt is a real page on my own host: headline, three sections, a contact call. Open it on your phone — if the words are wrong, tell me and I will rebuild it.`,
  };
}

/* ---------------- image ---------------- */

async function fluxFrame(env, ctx, prompt) {
  const slug = 'img-' + shortId(6);
  if (!env.AI) return '';
  try {
    const out = await env.AI.run(IMAGE_MODEL, { prompt, steps: 4 });
    const b64 = out && (out.image || out.result || '');
    if (!b64 || typeof b64 !== 'string') return '';
    await putJSON(env, 'img:' + slug, { b64, mime: 'image/png' });
    return ctx.origin + '/i/' + slug + '.png';
  } catch (e) {
    return '';
  }
}

/* ---------------- video (stills, animated) ---------------- */

export async function makeVideo(env, ctx, args) {
  if (!(await hasPerm(env, 'image.generate'))) return blocked('image.generate');
  const brief = String(args.brief || args.prompt || '').slice(0, 500) || 'a short film';
  let plan = { title: guessTitle(brief), shots: [] };

  if (env.AI) {
    const raw = await aiText(env, [
      { role: 'system', content: 'You plan three-shot films. Reply with JSON only: {"title":"...","shots":[{"prompt":"...","caption":"..."}]} with exactly 3 shots.' },
      { role: 'user', content: `Film brief: "${brief}". Each shot prompt must describe a single still image, cinematic, consistent style across the three. Captions are at most 8 words.` },
    ], 420);
    const parsed = extractJSON(raw || '');
    if (parsed && Array.isArray(parsed.shots) && parsed.shots.length) {
      plan = { title: String(parsed.title || guessTitle(brief)).slice(0, 60), shots: parsed.shots.slice(0, 3) };
    }
  }
  if (!plan.shots.length) {
    const bits = brief.split(/[,.;]\s*/).filter(Boolean);
    plan.shots = [0, 1, 2].map((i) => ({
      prompt: `${brief}, shot ${i + 1} of 3, cinematic lighting, 35mm`,
      caption: (bits[i] || brief).slice(0, 60),
    }));
  }

  const shots = [];
  for (const shot of plan.shots) {
    const url = await fluxFrame(env, ctx, String(shot.prompt || brief).slice(0, 600));
    if (url) shots.push({ url, caption: String(shot.caption || '').slice(0, 80), seconds: 3.2 });
  }
  if (!shots.length) {
    return { ok: false, tool: 'video.make', detail: 'no frames', message: 'I could not get any frames out of the image model just now, so there is no film. Try again in a minute.' };
  }

  const title = plan.title || 'A short film';
  const slug = 'film-' + shortId(6);
  const film = { title, shots };
  await putJSON(env, 'film:' + slug, { html: filmHTML(film), at: nowISO() });
  const url = ctx.origin + '/v/' + slug;
  const artifact = await saveArtifact(env, { kind: 'video', title, url, thumb: shots[0].url, film });
  return {
    ok: true,
    tool: 'video.make',
    detail: shots.length + ' shots',
    url,
    artifact,
    film,
    summary: `Made a film — ${url}`,
    message: `Made a ${shots.length}-shot film: ${url}\n\nIt is built from ${shots.length} generated stills, cut together with a slow push-in and captions, and it plays in the page. The Workshop entry also has a "Download .webm" button, which records the film in your browser into a real video file you can send to someone. It is not generative text-to-video — that needs a paid video model.`,
  };
}

export async function makeImage(env, ctx, args) {
  if (!(await hasPerm(env, 'image.generate'))) return blocked('image.generate');
  const prompt = String(args.prompt || args.brief || '').slice(0, 600);
  if (!prompt) return { ok: false, tool: 'image.generate', message: 'Tell me what the image should be and I will make it.' };

  const slug = 'img-' + shortId(6);
  let url = '';
  let usedModel = IMAGE_MODEL;

  if (env.AI) {
    try {
      const out = await env.AI.run(IMAGE_MODEL, { prompt, steps: 4 });
      const b64 = out && (out.image || out.result || '');
      if (b64 && typeof b64 === 'string') {
        await putJSON(env, 'img:' + slug, { b64, mime: 'image/png' });
        url = ctx.origin + '/i/' + slug + '.png';
      }
    } catch (e) {
      url = '';
    }
  }

  if (!url) {
    usedModel = 'built-in poster generator';
    const svg = posterSVG(prompt);
    await putJSON(env, 'img:' + slug, { b64: btoa(unescape(encodeURIComponent(svg))), mime: 'image/svg+xml' });
    url = ctx.origin + '/i/' + slug + '.svg';
  }

  const title = prompt.length > 64 ? prompt.slice(0, 61) + '…' : prompt;
  const artifact = await saveArtifact(env, { kind: 'image', title, url, thumb: url });
  return {
    ok: true,
    tool: 'image.generate',
    detail: usedModel,
    url,
    artifact,
    summary: `Made an image — ${url}`,
    message: `Done — the image is at ${url}\n\n${usedModel === IMAGE_MODEL ? 'That came from Cloudflare’s image model.' : 'The image model was unavailable, so I drew a typographic poster instead. Say the word and I will try the model again.'} It is in the Workshop with the link.`,
  };
}

function posterSVG(prompt) {
  const p = pickPalette(prompt);
  const words = String(prompt).split(/\s+/).slice(0, 7);
  const lines = [];
  for (let i = 0; i < words.length; i += 3) lines.push(words.slice(i, i + 3).join(' ').toUpperCase());
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
<rect width="1024" height="1024" fill="${p.bg}"/>
<circle cx="512" cy="512" r="330" fill="none" stroke="${p.accent}" stroke-width="1.5" opacity="0.5"/>
<circle cx="512" cy="512" r="430" fill="none" stroke="${p.accent}" stroke-width="1" opacity="0.22"/>
${lines.map((l, i) => `<text x="512" y="${470 + i * 74}" font-family="Georgia,serif" font-size="66" fill="${p.fg}" text-anchor="middle">${esc(l)}</text>`).join('')}
<text x="512" y="830" font-family="monospace" font-size="17" letter-spacing="6" fill="${p.accent}" text-anchor="middle">ALFRED · BOADX</text>
</svg>`;
}

/* ---------------- text ---------------- */

export async function draftText(env, ctx, args) {
  if (!(await hasPerm(env, 'text.draft'))) return blocked('text.draft');
  const goal = String(args.goal || args.brief || args.message || '').slice(0, 900);
  if (!goal) return { ok: false, tool: 'text.draft', message: 'What should the draft say, and who is it for?' };

  let body = env.AI ? await aiText(env, [
    { role: 'system', content: 'You are Alfred, writing for Mahmoud Essa (BOADX), a software engineer and designer in Luxor, Egypt. Voice: plain, warm, brief, no filler, no exclamation marks, no invented facts. Write only the requested text.' },
    { role: 'user', content: goal },
  ], 600) : null;

  let source = 'Workers AI';
  if (!body) {
    source = 'a plain template';
    const subject = goal.replace(/\s+/g, ' ').replace(/^(please\s+)?(draft|write|compose)\s+(me\s+)?(an?\s+)?/i, '').trim();
    body = `Subject: ${subject.slice(0, 70)}\n\nHi,\n\n${subject.charAt(0).toUpperCase() + subject.slice(1)}\n\nBest,\nMahmoud`;
  }

  const label = goal.replace(/\s+/g, ' ').replace(/^(please\s+)?(draft|write|compose)\s+(me\s+)?(an?\s+)?/i, '').trim();
  const title = 'Draft — ' + (label.length > 52 ? label.slice(0, 51).replace(/\s+\S*$/, '') + '…' : label);
  const slug = 'draft-' + shortId(6);
  const html = draftHTML(title, body);
  await putJSON(env, 'draft:' + slug, { html, at: nowISO() });
  const url = ctx.origin + '/d/' + slug;
  const artifact = await saveArtifact(env, { kind: 'draft', title, url, thumb: '' });
  return {
    ok: true,
    tool: 'text.draft',
    detail: source,
    url,
    text: body,
    artifact,
    summary: `Drafted “${title}”`,
    message: `Here is the draft, written by ${source}:\n\n${body}\n\nI saved a readable copy at ${url}. Nothing was sent — copy it, or tell me what to change.`,
  };
}

/* ---------------- memory ---------------- */

export async function remember(env, ctx, args) {
  if (!(await hasPerm(env, 'memory.write'))) return blocked('memory.write');
  const text = String(args.text || args.note || args.message || '').trim().slice(0, 500);
  if (!text) return { ok: false, tool: 'memory.write', message: 'Tell me what to remember and I will keep it.' };
  const id = shortId(8);
  await putJSON(env, 'note:' + id, { id, text, at: nowISO() });
  return {
    ok: true,
    tool: 'memory.write',
    detail: 'note saved',
    summary: 'Remembered a note',
    message: `Noted: “${text}”\n\nIt is stored on my side, so it survives closing the tab and coming back on another device.`,
  };
}

export async function recall(env) {
  const notes = await listValues(env, 'note:', 200);
  notes.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  if (!notes.length) {
    return { ok: true, tool: 'memory.write', detail: 'empty', message: 'Nothing yet. Say “remember that …” and it stays.' };
  }
  const lines = notes.slice(0, 10).map((n) => `- ${n.text}`).join('\n');
  return { ok: true, tool: 'memory.write', detail: notes.length + ' notes', message: `I remember ${notes.length} thing${notes.length === 1 ? '' : 's'}:\n\n${lines}` };
}

/* ---------------- time ---------------- */

export function localTime(args) {
  const tz = (args && args.tz) || 'Africa/Cairo';
  const now = new Date();
  let stamp = now.toISOString();
  try {
    stamp = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(now);
  } catch (e) { /* keep ISO */ }
  return {
    ok: true,
    tool: 'time',
    detail: tz,
    summary: stamp,
    message: `It is ${stamp} in ${tz.replace('_', ' ')}, as I read the clock.`,
  };
}

/* ---------------- connectors ---------------- */

export async function listConnectors(env) {
  const rows = await listValues(env, 'conn:', 100);
  rows.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return rows;
}

export async function callConnector(env, ctx, args) {
  if (!(await hasPerm(env, 'connector.call'))) return blocked('connector.call');
  const conns = await listConnectors(env);
  const conn = args.id ? conns.find((c) => c.id === args.id) : conns[0];
  if (!conn) {
    return { ok: false, tool: 'connector.call', message: 'No connector by that name. Add one on the Connectors tab — a URL and, if it needs it, a key.' };
  }
  const path = args.path || '';
  const url = conn.baseUrl.replace(/\/$/, '') + (path ? (path.startsWith('/') ? path : '/' + path) : '');
  const headers = { 'user-agent': 'Alfred/1.0 (BOADX)' };
  if (conn.token) headers.authorization = conn.token.startsWith('Bearer ') ? conn.token : 'Bearer ' + conn.token;
  let status = 0;
  let body = '';
  try {
    const res = await fetch(url, { method: (args.method || 'GET').toUpperCase(), headers });
    status = res.status;
    body = (await res.text()).slice(0, 1400);
  } catch (e) {
    return { ok: false, tool: 'connector.call', detail: 'fetch failed', message: `I could not reach ${conn.name}: ${e.message}. The connector is stored, the request failed.` };
  }
  return {
    ok: status < 400,
    tool: 'connector.call',
    detail: `${conn.name} · ${status}`,
    summary: `${conn.name} answered ${status}`,
    message: `${conn.name} answered with ${status}. First part of the reply:\n\n${body.slice(0, 600) || '(empty body)'}`,
  };
}

/* ---------------- bridge (computer control) ---------------- */

export async function bridgeCommand(env, ctx, args) {
  if (!(await hasPerm(env, 'bridge.control'))) return blocked('bridge.control');
  const s = await getSettings(env);
  const lastSeen = s.bridge.lastSeen ? new Date(s.bridge.lastSeen).getTime() : 0;
  const live = lastSeen && Date.now() - lastSeen < 120000;
  if (!live) {
    return {
      ok: false,
      tool: 'bridge.control',
      detail: 'bridge offline',
      message: 'The bridge is not connected, so I cannot touch your computer. Run `node bridge/bridge.js` on your machine with my URL and token — it is in the repo, and the Connectors tab has the exact line. Until it is running, this stays a no.',
    };
  }
  const id = shortId(8);
  const cmd = { id, cmd: args.cmd || 'screenshot', args: args.args || {}, at: nowISO() };
  const queue = await getJSON(env, 'bridge:queue', []);
  queue.push(cmd);
  await putJSON(env, 'bridge:queue', queue.slice(-20));
  return {
    ok: true,
    tool: 'bridge.control',
    detail: cmd.cmd,
    summary: `Queued ${cmd.cmd} for the bridge`,
    message: `Sent \`${cmd.cmd}\` to your computer. The bridge picks it up within a few seconds; the result lands in the queue view.`,
    queued: cmd,
  };
}

export async function queueStatus(env) {
  const s = await getSettings(env);
  const queue = await getJSON(env, 'bridge:queue', []);
  const lastSeen = s.bridge.lastSeen ? new Date(s.bridge.lastSeen).getTime() : 0;
  return {
    connected: !!(lastSeen && Date.now() - lastSeen < 120000),
    lastSeen: s.bridge.lastSeen || '',
    pending: queue.length,
  };
}

/* ---------------- bring-your-own-key providers ---------------- */

const GEMINI_IMAGE_MODELS = ['gemini-2.5-flash-image', 'gemini-2.5-flash-image-preview'];
const OPENAI_MODELS = ['gpt-4.1-mini', 'gpt-4o-mini'];

export async function geminiImage(env, ctx, args) {
  if (!(await hasPerm(env, 'image.generate'))) return blocked('image.generate');
  const key = await getProviderKey(env, 'gemini');
  if (!key) {
    return {
      ok: false, tool: 'gemini.image', detail: 'no key',
      message: 'Nano Banana needs your Google Gemini key. Open Connectors, paste it into "Google Gemini (Nano Banana)", save, and ask me again. Nothing was sent anywhere until that key exists.',
    };
  }
  const prompt = String(args.prompt || args.brief || '').slice(0, 800);
  let lastErr = '';
  for (const model of GEMINI_IMAGE_MODELS) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { lastErr = (data && data.error && data.error.message) || ('HTTP ' + res.status); continue; }
      const parts = (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [];
      const inline = parts.find((p2) => p2.inlineData || p2.inline_data);
      const payload = inline && (inline.inlineData || inline.inline_data);
      const b64 = payload && payload.data;
      if (!b64) { lastErr = 'no image in the reply'; continue; }
      const mime = payload.mimeType || 'image/png';
      const ext = mime.includes('jpeg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png';
      const slug = 'img-' + shortId(6);
      await putJSON(env, 'img:' + slug, { b64, mime });
      const url = ctx.origin + '/i/' + slug + '.' + ext;
      const title = prompt.length > 64 ? prompt.slice(0, 61) + '…' : prompt;
      const artifact = await saveArtifact(env, { kind: 'image', title, url, thumb: url });
      return { ok: true, tool: 'gemini.image', detail: model, url, artifact, summary: 'Made an image with Nano Banana — ' + url, message: `Done with ${model} (Nano Banana). It is at ${url} and in the Workshop.` };
    } catch (e) { lastErr = e.message; }
  }
  return { ok: false, tool: 'gemini.image', detail: 'failed', message: `Google refused the request: ${lastErr}. The key is saved; the call failed.` };
}

export async function openaiText(env, ctx, args) {
  if (!(await hasPerm(env, 'text.draft'))) return blocked('text.draft');
  const key = await getProviderKey(env, 'openai');
  if (!key) {
    return {
      ok: false, tool: 'openai.chat', detail: 'no key',
      message: 'ChatGPT needs your OpenAI key. Open Connectors, paste it into "OpenAI (ChatGPT)", save, and ask again.',
    };
  }
  const goal = String(args.goal || args.prompt || args.message || '').slice(0, 1500);
  let lastErr = '';
  for (const model of OPENAI_MODELS) {
    try {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
        body: JSON.stringify({ model, max_tokens: 700, messages: [
          { role: 'system', content: 'You are Alfred, writing for Mahmoud Essa (BOADX). Plain, warm, brief, no filler.' },
          { role: 'user', content: goal },
        ] }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { lastErr = (data && data.error && data.error.message) || ('HTTP ' + res.status); continue; }
      const text = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      if (!text) { lastErr = 'empty reply'; continue; }
      return { ok: true, tool: 'openai.chat', detail: model, message: `${text.trim()}\n\n— written by ${model} through your OpenAI key.` };
    } catch (e) { lastErr = e.message; }
  }
  return { ok: false, tool: 'openai.chat', detail: 'failed', message: `OpenAI refused the request: ${lastErr}.` };
}
