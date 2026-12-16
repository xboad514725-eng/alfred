/* Alfred — the brain: understand, choose a tool, do it, say what happened. */

import { aiText, buildSite, makeVideo, makeImage, draftText, remember, recall, localTime, callConnector, bridgeCommand, listConnectors, saveArtifact, geminiImage, openaiText } from './tools.js';
import { getJSON, putJSON, listValues, shortId, nowISO, getSettings } from './store.js';

const CAPABILITIES = [
  { name: 'Build and publish a site', status: 'connected', note: 'My own storage and host, a real link', key: 'site.build' },
  { name: 'Generate an image', status: 'connected', note: 'Cloudflare Workers AI (flux)', key: 'image.generate' },
  { name: 'Nano Banana images', status: 'needs', note: 'Needs a Google Gemini key', key: '' },
  { name: 'ChatGPT', status: 'needs', note: 'Needs an OpenAI key', key: '' },
  { name: 'Make a short film', status: 'connected', note: 'Stills animated, downloadable as .webm', key: 'image.generate' },
  { name: 'Draft text', status: 'connected', note: 'Copy, emails, posts', key: 'text.draft' },
  { name: 'Memory', status: 'connected', note: 'Survives sessions', key: 'memory.write' },
  { name: 'Scheduled jobs', status: 'connected', note: 'Runs and reports back', key: 'jobs.run' },
  { name: 'Call your connectors', status: 'connected', note: 'Any HTTP endpoint you add', key: 'connector.call' },
  { name: 'Control your computer', status: 'needs', note: 'Needs the local bridge running', key: 'bridge.control' },
  { name: 'Gmail / Calendar', status: 'needs', note: 'Needs a Google OAuth connector', key: '' },
  { name: 'GitHub', status: 'needs', note: 'Needs a token connector', key: '' },
  { name: 'Payments', status: 'needs', note: 'Deliberately not built', key: '' },
];

export async function connectorsView(env) {
  const s = await getSettings(env);
  const custom = await listConnectors(env);
  const out = CAPABILITIES.map((c) => ({
    id: c.key || '',
    name: c.name,
    status: c.key && s.permissions[c.key] === false ? 'needs' : c.status,
    detail: c.key && s.permissions[c.key] === false ? 'Switched off in Permissions' : c.note,
    note: c.note,
  }));
  custom.forEach((c) => out.push({ id: c.id, name: c.name, status: 'connected', detail: c.baseUrl, custom: true }));
  return out;
}

/* ---------------- intent ---------------- */

const INTENTS = ['background', 'build_site', 'make_image', 'make_video', 'gemini_image', 'openai', 'draft_text', 'remember', 'recall', 'time', 'jobs', 'connectors', 'permissions', 'bridge', 'capabilities', 'mission', 'chat'];

function ruleIntent(text) {
  const t = ' ' + text.toLowerCase() + ' ';
  const has = (re) => re.test(t);
  const toolSignals = [
    /\b(site|website|web page|landing page|webpage|\u0645\u0648\u0642\u0639|\u0635\u0641\u062d\u0629)\b/,
    /\b(image|picture|poster|illustration|render|photo of)\b/,
    /\b(draft|write|email|post|caption|bio|rewrite|message to)\b/,
  ].filter((re) => re.test(t)).length;

  if (has(/\b(what do you remember|recall|your memory|what have you remembered)\b/)) return { name: 'recall' };
  if (has(/\b(remember|note that|save that|keep in mind|\u0627\u0641\u062a\u0643\u0631)\b/)) return { name: 'remember' };
  if (has(/\b(what can you|what can't you|capabilit|your limits|what are you|who are you)\b/)) return { name: 'capabilities' };
  if (has(/\b(permission|permissions|switch (it )?off|allow)\b/)) return { name: 'permissions' };
  if (has(/\b(connector|connect (it|this|that)|integration)\b/)) return { name: 'connectors' };
  if (has(/\b(job|jobs|schedule|every (hour|day|morning)|remind me)\b/)) return { name: 'jobs' };
  if (has(/\b(what time|the time|what day|today's date|date is it)\b/)) return { name: 'time' };
  if (has(/\b(in the background|while i|queue it|do it later|when you can)\b/)) return { name: 'background' };
  if (has(/\b(video|clip|reel|film|animate|animation)\b/)) return { name: 'make_video' };
  if (toolSignals >= 2 && has(/\b(and|then|plus|after that)\b/)) return { name: 'mission' };
  if (has(/\b(nano banana|gemini)\b/)) return { name: 'gemini_image' };
  if (has(/\b(chatgpt|openai|gpt)\b/)) return { name: 'openai' };
  if (has(/\b(draft|write|email|post|caption|bio|rewrite|message to|say to)\b/)) return { name: 'draft_text' };
  if (has(/\b(image|picture|poster|illustration|render|photo of)\b/)) return { name: 'make_image' };
  if (has(/\b(site|website|web page|landing page|webpage|\u0645\u0648\u0642\u0639|\u0635\u0641\u062d\u0629)\b/)) return { name: 'build_site' };
  if (has(/\b(screen|my computer|click|type on|desktop|bridge)\b/)) return { name: 'bridge' };
  if (has(/\b(plan|steps|mission|do all|run through)\b/)) return { name: 'mission' };
  return { name: 'chat' };
}

async function classify(env, message) {
  const lower = ' ' + message.toLowerCase() + ' ';
  if (/\bnano banana\b|\bgemini\b/.test(lower)) return { intent: { name: 'gemini_image', args: {} }, brain: 'rules' };
  if (/\bchatgpt\b|\bopenai\b|\bgpt-?[0-9]/.test(lower)) return { intent: { name: 'openai', args: {} }, brain: 'rules' };
  if (/\bin the background\b|\bqueue it\b|\bwhile i('m| am)\b/.test(lower)) return { intent: { name: 'background', args: {} }, brain: 'rules' };
  const rule = ruleIntent(message);
  if (!env.AI) return { intent: rule, brain: 'rules' };
  const raw = await aiText(env, [
    { role: 'system', content: 'Classify one request for a personal assistant. Reply with JSON only: {"intent":"...","title":"...","prompt":"..."} where intent is one of: ' + INTENTS.join(', ') + '. title and prompt are only used for build_site (a short brand name) and make_image (the image description) or draft_text (the writing goal).' },
    { role: 'user', content: message },
  ], 220);
  try {
    const start = raw.indexOf('{');
    const parsed = JSON.parse(raw.slice(start, raw.lastIndexOf('}') + 1));
    if (parsed && INTENTS.includes(parsed.intent)) {
      return { intent: { name: parsed.intent, args: { title: parsed.title, prompt: parsed.prompt, goal: parsed.prompt } }, brain: 'workers-ai' };
    }
  } catch (e) { /* fall through */ }
  return { intent: rule, brain: 'rules' };
}

/* ---------------- reply ---------------- */

const LIMITS_LINE = 'I act on what is connected to me, and nothing else. Right now that is my own storage and host, Cloudflare’s models, anything you add as a connector, and your computer only if the bridge is running and that switch is on.';

function capabilitiesReply(env, s) {
  const on = CAPABILITIES.filter((c) => c.status === 'connected' && s.permissions[c.key] !== false).map((c) => `- **${c.name}** — ${c.note}`);
  const off = CAPABILITIES.filter((c) => c.status === 'needs').map((c) => `- ${c.name} — ${c.note}`);
  return `Here is the honest list.\n\n**I can, today**\n${on.join('\n')}\n\n**I cannot, yet**\n${off.join('\n')}\n\n${LIMITS_LINE}`;
}

/* ---------------- chat ---------------- */

export async function handleChat(env, ctx, message) {
  const s = await getSettings(env);
  const text = String(message || '').slice(0, 2000);
  const { intent, brain } = await classify(env, text);
  const args = intent.args || {};
  const trace = [];
  const artifacts = [];
  let result = null;

  switch (intent.name) {
    case 'build_site':
      result = await buildSite(env, ctx, { brief: text, title: args.title });
      break;
    case 'gemini_image':
      result = await geminiImage(env, ctx, { prompt: text.replace(/^.*?(nano banana|gemini)\s*(to|of|:)?\s*/i, '').trim() || text });
      break;
    case 'openai':
      result = await openaiText(env, ctx, { goal: text });
      break;
    case 'background':
      result = await queueTask(env, ctx, text.replace(/^(please\s+)?(do (this|it)|run|queue)\s+(this\s+)?(in the background|later|when you can)[:,]?\s*/i, ''));
      break;
    case 'make_video':
      result = await makeVideo(env, ctx, { brief: text });
      break;
    case 'make_image':
      result = await makeImage(env, ctx, { prompt: args.prompt || text.replace(/^(generate|make|create|draw)\s+(me\s+)?(an?\s+)?(image|picture|poster|illustration)( of| for)?\s*/i, '') });
      break;
    case 'draft_text':
      result = await draftText(env, ctx, { goal: text });
      break;
    case 'remember':
      result = await remember(env, ctx, { text: text.replace(/^(please\s+)?(remember|note)\s+(that\s+)?/i, '') });
      break;
    case 'recall':
      result = await recall(env);
      break;
    case 'time':
      result = localTime({ tz: 'Africa/Cairo' });
      break;
    case 'capabilities':
      result = { ok: true, tool: 'introspect', detail: 'capabilities', message: capabilitiesReply(env, s) };
      break;
    case 'permissions': {
      const offKeys = Object.keys(s.permissions).filter((k) => !s.permissions[k]);
      result = {
        ok: true, tool: 'introspect', detail: offKeys.length + ' off',
        message: offKeys.length
          ? `These are switched off right now: ${offKeys.join(', ')}. Turn any of them back on in Permissions — I check the switch on my side before I act, so it is not decoration.`
          : 'Everything is on. Permissions is where you take that back: each capability is a switch, and I refuse the action when it is off.',
      };
      break;
    }
    case 'connectors': {
      const list = await connectorsView(env);
      result = {
        ok: true, tool: 'introspect', detail: list.length + ' known',
        message: `What is connected, exactly:\n\n${list.map((c) => `- **${c.name}** — ${c.status === 'connected' ? 'connected' : 'needs a connector'}: ${c.detail}`).join('\n')}\n\nAdd one on the Connectors tab: a URL, and a key if it needs one. Then I can call it.`,
      };
      break;
    }
    case 'jobs': {
      const jobs = await listValues(env, 'job:', 50);
      result = {
        ok: true, tool: 'introspect', detail: jobs.length + ' jobs',
        message: jobs.length
          ? `You have ${jobs.length} job${jobs.length === 1 ? '' : 's'}. The Jobs tab shows the next run and what came back last time. Add another there — a name, what to do, and how often.`
          : 'No jobs yet. A job is work I run on a schedule without you asking, and report back. Set one on the Jobs tab — for example “every morning, draft three post ideas” — and I will run it while you are asleep.',
      };
      break;
    }
    case 'bridge':
      result = {
        ok: true, tool: 'introspect', detail: 'bridge',
        message: 'Your computer is the one thing I cannot reach from the cloud. There is a bridge for it in the repo: a small Node script you run yourself. It asks me for work, runs one command at a time — screenshot, type, open, or a shell command if you start it with --allow-run — and sends the result back. Start it, and the “Control your computer” switch becomes usable. Until then I will not pretend.',
      };
      break;
    case 'mission':
      result = await runMission(env, ctx, text);
      break;
    default: {
      const reply = env.AI ? await aiText(env, [
        { role: 'system', content: `You are Alfred, Mahmoud's personal assistant: British, dry, precise, warm underneath. You are not a search engine and you do not browse. Answer in at most 90 words. If the request needs something you cannot reach, say which tool would do it and that it is not connected. ${LIMITS_LINE}` },
        { role: 'user', content: text },
      ], 320) : null;
      result = {
        ok: true,
        tool: 'talk',
        detail: 'no tool',
        message: reply || `I heard you, but nothing in that maps to something I can do yet. I can build and publish a page, make an image, draft words, remember a note, run a job on a schedule, or call a connector you add. Say which, and I will do it.\n\n${LIMITS_LINE}`,
      };
    }
  }

  if (result && result.tool) {
    trace.push({ tool: result.tool, ok: !!result.ok, detail: result.detail || (result.ok ? 'done' : 'failed') });
  }
  if (result && result.artifact) artifacts.push(result.artifact);

  const reply = (result && result.message) || 'Done.';
  return {
    reply,
    speech: reply,
    trace,
    artifacts,
    brain,
    permissions: s.permissions,
  };
}

/* ---------------- missions: several steps, run in order ---------------- */

async function planSteps(env, goal) {
  const rule = [];
  const t = goal.toLowerCase();
  if (/\b(site|website|landing page)\b/.test(t)) rule.push({ tool: 'build_site' });
  if (/\b(image|poster|picture)\b/.test(t)) rule.push({ tool: 'make_image' });
  if (/\b(draft|email|post|copy|write)\b/.test(t)) rule.push({ tool: 'draft_text' });
  if (!rule.length) rule.push({ tool: 'draft_text' }, { tool: 'remember' });

  if (!env.AI) return rule.slice(0, 4);
  const raw = await aiText(env, [
    { role: 'system', content: 'Split a goal into at most 4 tool steps. Reply with JSON only: {"steps":[{"tool":"build_site|make_image|draft_text|remember","arg":"..."}]}' },
    { role: 'user', content: goal },
  ], 300);
  try {
    const parsed = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
    if (parsed && Array.isArray(parsed.steps) && parsed.steps.length) {
      const valid = parsed.steps.filter((x) => ['build_site', 'make_image', 'draft_text', 'remember'].includes(x.tool)).slice(0, 4);
      if (valid.length) return valid;
    }
  } catch (e) { /* rules */ }
  return rule.slice(0, 4);
}

export async function runMission(env, ctx, goal) {
  const steps = await planSteps(env, goal);
  const done = [];
  const artifacts = [];
  for (const step of steps) {
    let r;
    if (step.tool === 'build_site') r = await buildSite(env, ctx, { brief: step.arg || goal });
    else if (step.tool === 'make_image') r = await makeImage(env, ctx, { prompt: step.arg || goal });
    else if (step.tool === 'draft_text') r = await draftText(env, ctx, { goal: step.arg || goal });
    else r = await remember(env, ctx, { text: step.arg || goal });
    if (r && r.artifact) artifacts.push(r.artifact);
    done.push({ tool: step.tool, ok: !!(r && r.ok), detail: (r && r.detail) || (r && r.blocked ? 'blocked' : 'done'), url: (r && r.url) || '' });
  }
  const okCount = done.filter((d) => d.ok).length;
  const lines = done.map((d, i) => `${i + 1}. ${d.tool} — ${d.ok ? 'done' : 'did not run'}${d.url ? ` → ${d.url}` : ''}`);
  return {
    ok: okCount === done.length,
    tool: 'mission',
    detail: `${okCount}/${done.length} steps`,
    artifacts,
    steps: done,
    message: `Ran it as ${done.length} steps:\n\n${lines.join('\n')}\n\n${okCount === done.length ? 'All of it is in the Workshop.' : 'The steps that did not run were refused or failed; nothing was faked.'}`,
  };
}

/* ---------------- background queue ---------------- */

export async function queueTask(env, ctx, prompt) {
  const id = shortId(8);
  const task = { id, prompt: String(prompt).slice(0, 600), status: 'queued', createdAt: nowISO(), startedAt: '', doneAt: '', result: '' };
  await putJSON(env, 'task:' + id, task);
  return {
    ok: true,
    tool: 'queue.add',
    detail: 'queued',
    message: `Queued. I will pick it up within ten minutes on my own schedule, even if you close this tab, and the result will be waiting in Jobs when you come back.\n\nTask: “${task.prompt}”`,
  };
}

export async function listTasks(env) {
  const rows = await listValues(env, 'task:', 100);
  rows.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return rows.slice(0, 12);
}

export async function drainTasks(env, origin, limit = 2) {
  const s = await getSettings(env);
  if (!s.permissions['jobs.run']) return { ran: 0, skipped: 'jobs.run off' };
  const rows = await listValues(env, 'task:', 100);
  const queued = rows.filter((t) => t.status === 'queued').sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))).slice(0, limit);
  for (const task of queued) {
    await putJSON(env, 'task:' + task.id, Object.assign({}, task, { status: 'running', startedAt: nowISO() }));
    let out;
    try {
      out = await handleChat(env, { origin }, task.prompt);
    } catch (e) {
      out = { reply: 'That failed: ' + (e && e.message), artifacts: [] };
    }
    await putJSON(env, 'task:' + task.id, Object.assign({}, task, {
      status: 'done', doneAt: nowISO(), result: String(out.reply || '').slice(0, 900),
      artifacts: (out.artifacts || []).slice(0, 3),
    }));
  }
  return { ran: queued.length };
}

/* ---------------- jobs ---------------- */

const CADENCE_MS = { hourly: 3600e3, '6h': 21600e3, daily: 86400e3 };

export async function listJobs(env) {
  const jobs = await listValues(env, 'job:', 100);
  jobs.sort((a, b) => String(a.nextRun).localeCompare(String(b.nextRun)));
  return jobs;
}

export async function addJob(env, { title, prompt, cadence }) {
  const id = shortId(8);
  const step = CADENCE_MS[cadence] || CADENCE_MS['6h'];
  const job = { id, title: String(title).slice(0, 80), prompt: String(prompt).slice(0, 400), cadence: cadence || '6h', nextRun: new Date(Date.now() + step).toISOString(), lastRun: '', lastResult: '', createdAt: nowISO() };
  await putJSON(env, 'job:' + id, job);
  return job;
}

export async function runJob(env, ctx, job) {
  const out = await handleChat(env, ctx, job.prompt);
  const step = CADENCE_MS[job.cadence] || CADENCE_MS['6h'];
  const next = Object.assign({}, job, {
    lastRun: nowISO(),
    lastResult: String(out.reply || '').slice(0, 700),
    nextRun: new Date(Date.now() + step).toISOString(),
  });
  await putJSON(env, 'job:' + job.id, next);
  if (out.artifacts && out.artifacts.length) {
    await putJSON(env, 'jobart:' + job.id, { at: nowISO(), artifacts: out.artifacts });
  }
  return next;
}

export async function runDueJobs(env, origin) {
  const s = await getSettings(env);
  if (!s.permissions['jobs.run']) return { ran: 0, skipped: 'jobs.run off' };
  const tasks = await drainTasks(env, origin, 2);
  const jobs = await listJobs(env);
  const due = jobs.filter((j) => j.nextRun && new Date(j.nextRun).getTime() <= Date.now());
  for (const job of due) {
    await runJob(env, { origin }, job);
  }
  await putJSON(env, 'jobs:lastSweep', { at: nowISO(), ran: due.length, tasks: tasks.ran });
  return { ran: due.length, tasks: tasks.ran };
}

/* ---------------- session thread ---------------- */

export async function getThread(env, sessionId) {
  const row = await getJSON(env, 'sess:' + sessionId, null);
  return (row && row.thread) || [];
}

export async function appendThread(env, sessionId, userText, replyText, trace) {
  const thread = await getThread(env, sessionId);
  thread.push({ role: 'user', text: userText, at: nowISO() });
  thread.push({ role: 'alfred', text: replyText, trace: trace || [], at: nowISO() });
  await putJSON(env, 'sess:' + sessionId, { thread: thread.slice(-40) }, 60 * 60 * 24 * 30);
  return thread;
}
