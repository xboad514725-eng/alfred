/* Alfred — Cloudflare Worker: static app, agent API, published pages, bridge, cron. */

import { getSettings, saveSettings, putJSON, getJSON, listValues, del, shortId, nowISO, setProviderKey, clearProviderKey, keyStatus } from './store.js';
import { handleChat, getThread, appendThread, connectorsView, listJobs, addJob, runJob, runDueJobs, listTasks } from './agent.js';
import { listArtifacts, queueStatus, buildSite } from './tools.js';

const TTS_MODELS = ['@cf/deepgram/aura-1', '@cf/deepgram/aura-2-en', '@cf/meta/mms-tts-eng', '@cf/myshell-ai/melotts-v2', '@cf/myshell-ai/melotts'];

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: JSON_HEADERS });
}

async function ensureSettings(env, origin) {
  const s = await getSettings(env);
  let dirty = false;
  if (!s.bridge.token) {
    s.bridge.token = 'br-' + shortId(20);
    dirty = true;
  }
  if (origin && s.baseUrl !== origin && !origin.includes('localhost')) {
    s.baseUrl = origin;
    dirty = true;
  }
  if (dirty) await saveSettings(env, s);
  return s;
}

async function serveKV(env, key, fallbackType) {
  const row = await getJSON(env, key, null);
  if (!row) {
    return new Response('Nothing here. Alfred has not published that page.', {
      status: 404,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  }
  if (row.b64) {
    const bin = atob(row.b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new Response(bytes, {
      headers: { 'content-type': row.mime || 'application/octet-stream', 'cache-control': 'public, max-age=600' },
    });
  }
  return new Response(row.html || '', {
    headers: { 'content-type': fallbackType, 'cache-control': 'public, max-age=120' },
  });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const origin = url.origin;

    try {
      await ensureSettings(env, origin);

      if (path === '/api/state') {
        const s = await getSettings(env);
        const sessionId = url.searchParams.get('sessionId') || 'anon';
        const notes = (await listValues(env, 'note:', 200)).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 8);
        const dueNow = (await listJobs(env)).filter((j) => j.nextRun && new Date(j.nextRun).getTime() <= Date.now());
        if (dueNow.length && s.permissions['jobs.run'] && ctx) ctx.waitUntil(runDueJobs(env, origin));
        return json({
          brain: env.AI ? 'workers-ai' : 'rules',
          permissions: s.permissions,
          connectors: await connectorsView(env),
          artifacts: await listArtifacts(env, 24),
          jobs: await listJobs(env),
          tasks: await listTasks(env),
          notes,
          thread: await getThread(env, sessionId),
          bridge: await queueStatus(env),
          lastSweep: await getJSON(env, 'jobs:lastSweep', null),
          bridgeToken: s.bridge.token,
          keys: await keyStatus(env),
          baseUrl: s.baseUrl || origin,
        });
      }

      if (path === '/api/chat' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const message = String(body.message || '').slice(0, 2000);
        const sessionId = String(body.sessionId || 'anon').slice(0, 80);
        if (!message.trim()) return json({ error: 'empty message' }, 400);
        const out = await handleChat(env, { origin, sessionId }, message);
        await appendThread(env, sessionId, message, out.reply, out.trace);
        return json(out);
      }

      if (path === '/api/permissions' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const s = await getSettings(env);
        if (body.key && typeof body.value === 'boolean' && Object.prototype.hasOwnProperty.call(s.permissions, body.key)) {
          s.permissions[body.key] = body.value;
          await saveSettings(env, s);
        }
        return json({ permissions: s.permissions, connectors: await connectorsView(env) });
      }

      if (path === '/api/keys' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const provider = String(body.provider || '');
        if (!['gemini', 'openai'].includes(provider)) return json({ error: 'unknown provider' }, 400);
        if (body.clear) await clearProviderKey(env, provider);
        else {
          const key = String(body.key || '').trim();
          if (key.length < 12) return json({ error: 'that does not look like a key' }, 400);
          await setProviderKey(env, provider, key);
        }
        return json({ keys: await keyStatus(env) });
      }

      if (path === '/api/connectors' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        if (body.action === 'add') {
          let base = String(body.baseUrl || '').trim();
          if (!/^https?:\/\//i.test(base)) return json({ error: 'A connector needs a full http(s) URL.' }, 400);
          const id = shortId(8);
          await putJSON(env, 'conn:' + id, {
            id,
            name: String(body.name || 'Connector').slice(0, 60),
            baseUrl: base.slice(0, 300),
            token: String(body.token || '').slice(0, 300),
            at: nowISO(),
          });
        }
        if (body.action === 'remove' && body.id) {
          await del(env, 'conn:' + String(body.id).slice(0, 40));
        }
        return json({ connectors: await connectorsView(env) });
      }

      if (path === '/api/jobs' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        if (body.action === 'add') {
          if (!body.title || !body.prompt) return json({ error: 'A job needs a name and something to do.' }, 400);
          await addJob(env, body);
        }
        if (body.action === 'remove' && body.id) {
          await del(env, 'job:' + String(body.id).slice(0, 40));
        }
        if (body.action === 'run' && body.id) {
          const job = await getJSON(env, 'job:' + String(body.id).slice(0, 40), null);
          if (job) {
            const out = await handleChat(env, { origin }, job.prompt);
            const updated = Object.assign({}, job, { lastRun: nowISO(), lastResult: String(out.reply || '').slice(0, 700) });
            const step = { hourly: 3600e3, '6h': 21600e3, daily: 86400e3 }[job.cadence] || 21600e3;
            updated.nextRun = new Date(Date.now() + step).toISOString();
            await putJSON(env, 'job:' + job.id, updated);
            return json({ jobs: await listJobs(env), reply: out.reply, trace: out.trace, artifacts: out.artifacts });
          }
        }
        return json({ jobs: await listJobs(env) });
      }

      if (path === '/api/bridge/poll' && request.method === 'GET') {
        const s = await getSettings(env);
        const token = url.searchParams.get('token') || '';
        if (!s.bridge.token || token !== s.bridge.token) return json({ error: 'bad token' }, 401);
        s.bridge.lastSeen = nowISO();
        await saveSettings(env, s);
        const queue = await getJSON(env, 'bridge:queue', []);
        const next = queue.shift();
        if (queue.length) await putJSON(env, 'bridge:queue', queue);
        else await del(env, 'bridge:queue');
        return json({ command: next || null, at: nowISO() });
      }

      if (path === '/api/bridge/result' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const s = await getSettings(env);
        if (!s.bridge.token || body.token !== s.bridge.token) return json({ error: 'bad token' }, 401);
        const row = { id: String(body.id || shortId(6)), ok: !!body.ok, output: String(body.output || '').slice(0, 4000), at: nowISO() };
        await putJSON(env, 'bridge:result:' + row.id, row);
        const log = await getJSON(env, 'bridge:log', []);
        log.push(row);
        await putJSON(env, 'bridge:log', log.slice(-20));
        return json({ stored: true });
      }

      if (path === '/api/bridge/queue' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const s = await getSettings(env);
        if (!s.permissions['bridge.control']) return json({ error: 'Computer control is switched off.' }, 403);
        const id = shortId(8);
        const queue = await getJSON(env, 'bridge:queue', []);
        queue.push({ id, cmd: String(body.cmd || 'screenshot'), args: body.args || {}, at: nowISO() });
        await putJSON(env, 'bridge:queue', queue.slice(-20));
        return json({ queued: id });
      }

      if (path === '/api/bridge/log') {
        return json({ log: await getJSON(env, 'bridge:log', []), status: await queueStatus(env) });
      }

      if (path === '/api/tts' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const text = String(body.text || '').slice(0, 600);
        const speaker = String(body.speaker || 'draco').slice(0, 24);
        if (!text) return json({ error: 'nothing to say' }, 400);
        if (!env.AI) return json({ error: 'no speech model bound' }, 501);
        try {
          const res = await env.AI.run('@cf/deepgram/aura-2-en', { text, speaker }, { returnRawResponse: true });
          if (!res || !res.ok) return json({ error: 'speech model refused', status: res && res.status }, 502);
          const buf = await res.arrayBuffer();
          if (!buf.byteLength) return json({ error: 'empty audio' }, 502);
          return new Response(buf, { headers: { 'content-type': 'audio/mpeg', 'cache-control': 'no-store' } });
        } catch (e) {
          return json({ error: 'speech model failed: ' + e.message }, 502);
        }
      }

      if (path === '/api/sweep') {
        try {
          const r = await runDueJobs(env, origin);
          return json({ ok: true, result: r });
        } catch (e) {
          return json({ ok: false, error: String(e && e.message || e), stack: String(e && e.stack || '').slice(0, 400) });
        }
      }

      if (path === '/api/selftest') {
        const brief = url.searchParams.get('brief') || 'a coffee shop in Cairo called Idris, with a menu and opening hours';
        const out = await buildSite(env, { origin }, { brief });
        const page = await getJSON(env, 'site:' + out.detail, null);
        const m = page && page.html ? page.html.match(/<h1>([^<]*)<\/h1>/) : null;
        const t = page && page.html ? page.html.match(/<p class="sub">([^<]*)<\/p>/) : null;
        return json({ aiRaw: out.aiRaw || '', title: out.title, headline: m && m[1], tagline: t && t[1], url: out.url });
      }

      if (path === '/api/models') {
        const text = ['@cf/meta/llama-3.1-8b-instruct-fast', '@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-3.1-8b-instruct', '@cf/meta/llama-3-8b-instruct', '@cf/meta/llama-4-scout-17b-16e-instruct'];
        const out = {};
        for (const m of text) {
          try {
            const r = await env.AI.run(m, { messages: [{ role: 'user', content: 'Say ok' }], max_tokens: 8 });
            out[m] = (r && (r.response || r.result) ? 'ok: ' + String(r.response || r.result).slice(0, 40) : 'empty');
          } catch (e) {
            out[m] = 'ERR ' + String(e.message).slice(0, 120);
          }
        }
        for (const m of TTS_MODELS) {
          try {
            const t = await env.AI.run(m, { prompt: 'hello there', text: 'hello there', lang: 'en' });
            const a = t && (t.audio || t.result || t.output);
            out['tts:' + m] = a ? 'ok audio ' + String(a).length : 'empty ' + JSON.stringify(t).slice(0, 80);
          } catch (e) { out['tts:' + m] = 'ERR ' + String(e.message).slice(0, 110); }
        }
        return json(out);
      }

      if (path === '/api/health') {
        return json({ ok: true, ai: !!env.AI, kv: !!env.ALFRED_KV, at: nowISO() });
      }

      if (path.startsWith('/s/')) return serveKV(env, 'site:' + path.slice(3).replace(/\/$/, ''), 'text/html; charset=utf-8');
      if (path.startsWith('/v/')) return serveKV(env, 'film:' + path.slice(3).replace(/\/$/, ''), 'text/html; charset=utf-8');
      if (path.startsWith('/d/')) return serveKV(env, 'draft:' + path.slice(3).replace(/\/$/, ''), 'text/html; charset=utf-8');
      if (path.startsWith('/i/')) return serveKV(env, 'img:' + path.slice(3).replace(/\.(png|svg)$/, ''), 'image/png');

      if (path === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n', { headers: { 'content-type': 'text/plain' } });

      return env.ASSETS.fetch(request);
    } catch (err) {
      return json({ error: String((err && err.message) || err) }, 500);
    }
  },

  async scheduled(event, env, ctx) {
    // Write a heartbeat first: if the rest of the sweep fails or the CPU budget
    // runs out, the record still shows the trigger fired.
    ctx.waitUntil(putJSON(env, 'cron:heartbeat', { at: nowISO(), cron: event.cron || '' }));
    const s = await getSettings(env);
    const origin = s.baseUrl || '';
    if (!origin) return;
    ctx.waitUntil(runDueJobs(env, origin).catch((e) => putJSON(env, 'cron:error', { at: nowISO(), error: String(e && e.message || e) })));
  },
};
