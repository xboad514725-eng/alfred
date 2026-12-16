/* Alfred — BOADX. Front end: voice, chat, jobs, connectors, permissions. */
'use strict';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const state = {
  sessionId: localStorage.getItem('alfred.session') || uid(),
  voiceOn: localStorage.getItem('alfred.voice') !== 'off',
  wake: false,
  voice: null,
  brain: 'rules',
  busy: false,
  permissions: {},
  connectors: [],
  artifacts: [],
  jobs: [],
  notes: [],
  view: 'chat',
};
localStorage.setItem('alfred.session', state.sessionId);

function uid() {
  const id = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2));
  localStorage.setItem('alfred.session', id);
  return id;
}

async function api(path, body, method) {
  const opts = { method: method || (body ? 'POST' : 'GET'), headers: {} };
  if (body) {
    opts.headers['content-type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(path, opts);
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; } catch (e) { data = { error: 'Bad response from Alfred' }; }
  if (!res.ok) throw Object.assign(new Error(data.error || ('HTTP ' + res.status)), { data });
  return data;
}

/* ---------- tiny safe renderer ---------- */

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function render(text) {
  const safe = esc(text);
  const blocks = safe.split(/\n{2,}/);
  return blocks.map((block) => {
    const lines = block.split('\n');
    const isList = lines.every((l) => /^\s*[-*]\s+/.test(l)) && lines.length > 0;
    const inline = (s) => s
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
      .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');
    if (isList) {
      return '<ul>' + lines.map((l) => '<li>' + inline(l.replace(/^\s*[-*]\s+/, '')) + '</li>').join('') + '</ul>';
    }
    return lines.map((l) => '<p>' + inline(l) + '</p>').join('');
  }).join('');
}

/* ---------- thread ---------- */

const thread = $('#thread');

function addMessage(role, text, trace) {
  const tpl = $('#tpl-msg').content.cloneNode(true);
  const art = tpl.querySelector('.msg');
  art.classList.add(role === 'user' ? 'is-user' : 'is-alfred');
  tpl.querySelector('.msg-role').textContent = role === 'user' ? 'You' : 'Alfred';
  const body = tpl.querySelector('.msg-body');
  body.innerHTML = render(text);
  if (role !== 'user') {
    const first = body.querySelector('p');
    if (first && first.textContent.length < 190) first.classList.add('lede');
  }
  const traceEl = tpl.querySelector('.msg-trace');
  if (trace && trace.length) {
    trace.forEach((t) => {
      const span = document.createElement('span');
      span.className = 'trace-item ' + (t.ok ? 'ok' : 'fail');
      span.innerHTML = '<b>' + esc(t.tool) + '</b>' + esc(t.detail || '');
      traceEl.appendChild(span);
    });
  }
  thread.appendChild(tpl);
  scrollThread();
}

function addTyping() {
  const wrap = document.createElement('article');
  wrap.className = 'msg is-alfred';
  wrap.id = 'typingRow';
  wrap.innerHTML = '<div class="msg-role mono">Alfred</div><div class="msg-body"><span class="typing" aria-label="Alfred is working"><i></i><i></i><i></i></span></div>';
  thread.appendChild(wrap);
  scrollThread();
  return wrap;
}

function scrollThread() {
  requestAnimationFrame(() => { thread.scrollTop = thread.scrollHeight; });
}

/* ---------- voice ---------- */

const synth = window.speechSynthesis;

function pickVoice() {
  if (!synth) return null;
  const voices = synth.getVoices() || [];
  if (!voices.length) return null;
  const gb = voices.filter((v) => /en[-_]GB/i.test(v.lang));
  const names = ['Daniel', 'Google UK English Male', 'Arthur', 'Oliver', 'Serena', 'Kate', 'Google UK English Female', 'Libby', 'Sonia'];
  for (const n of names) {
    const hit = gb.find((v) => v.name && v.name.indexOf(n) >= 0);
    if (hit) return hit;
  }
  return gb[0] || voices.find((v) => /^en/i.test(v.lang)) || null;
}

function refreshVoiceLabel() {
  state.voice = pickVoice();
  const label = $('#voiceToggleLabel');
  if (!state.voiceOn) { label.textContent = 'Voice off'; return; }
  if (state.voice) {
    label.textContent = 'Voice on';
    $('#voiceToggle').title = 'Voice: ' + state.voice.name + ' (' + state.voice.lang + ')';
  } else {
    label.textContent = 'Voice on';
    $('#voiceToggle').title = 'Voice: browser fallback audio';
  }
}

let audioEl = null;
async function speak(text) {
  if (!state.voiceOn || !text) return;
  const clean = String(text).replace(/[*_`#>]/g, '').replace(/\[(.*?)\]\(.*?\)/g, '$1').slice(0, 900);
  const btn = $('#voiceToggle');
  try {
    if (synth && state.voice) {
      synth.cancel();
      const u = new SpeechSynthesisUtterance(clean);
      u.voice = state.voice;
      u.lang = state.voice.lang || 'en-GB';
      u.rate = 0.98;
      u.pitch = 0.92;
      u.onstart = () => btn.classList.add('is-speaking');
      u.onend = () => btn.classList.remove('is-speaking');
      u.onerror = () => btn.classList.remove('is-speaking');
      synth.speak(u);
      return;
    }
    // Fallback: server voice (Workers AI), used when the browser has no speech voice.
    const res = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: clean.slice(0, 500) }),
    });
    if (!res.ok) return;
    const blob = await res.blob();
    if (!blob.size) return;
    if (!audioEl) { audioEl = new Audio(); document.body.appendChild(audioEl); }
    audioEl.src = URL.createObjectURL(blob);
    btn.classList.add('is-speaking');
    audioEl.onended = () => btn.classList.remove('is-speaking');
    await audioEl.play().catch(() => btn.classList.remove('is-speaking'));
  } catch (e) {
    btn.classList.remove('is-speaking');
  }
}

// Chrome only allows speech after a user gesture: unlock it on the first click.
function unlockVoice() {
  try {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    if (synth) { synth.speak(u); synth.resume(); }
  } catch (e) { /* ignore */ }
}
document.addEventListener('pointerdown', unlockVoice, { once: true });

if (synth) {
  synth.onvoiceschanged = refreshVoiceLabel;
  refreshVoiceLabel();
  setTimeout(refreshVoiceLabel, 600);
}

$('#voiceToggle').addEventListener('click', () => {
  state.voiceOn = !state.voiceOn;
  localStorage.setItem('alfred.voice', state.voiceOn ? 'on' : 'off');
  $('#voiceToggle').classList.toggle('is-on', state.voiceOn);
  $('#voiceToggle').setAttribute('aria-pressed', String(state.voiceOn));
  if (!state.voiceOn && synth) synth.cancel();
  refreshVoiceLabel();
});

/* ---------- speech input ---------- */

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let recog = null;
let wakeRecog = null;

function startListening(continuous, onText) {
  if (!Recognition) return null;
  const r = new Recognition();
  r.lang = 'en-GB';
  r.continuous = !!continuous;
  r.interimResults = !!continuous;
  r.onresult = (ev) => {
    let finalText = '';
    for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
      if (ev.results[i].isFinal) finalText += ev.results[i][0].transcript;
    }
    if (finalText.trim()) onText(finalText.trim());
  };
  r.onerror = () => {};
  try { r.start(); } catch (e) { return null; }
  return r;
}

$('#mic').addEventListener('click', () => {
  const btn = $('#mic');
  if (!Recognition) {
    addMessage('alfred', 'This browser has no speech recognition, so typing is the only way in here. Chrome supports it.');
    return;
  }
  if (recog) {
    try { recog.stop(); } catch (e) {}
    recog = null;
    btn.setAttribute('aria-pressed', 'false');
    return;
  }
  btn.setAttribute('aria-pressed', 'true');
  recog = startListening(false, (text) => {
    btn.setAttribute('aria-pressed', 'false');
    recog = null;
    send(text);
  });
  if (!recog) btn.setAttribute('aria-pressed', 'false');
});

/* ---------- chat ---------- */

async function send(text) {
  if (!text || state.busy) return;
  state.busy = true;
  $('#input').value = '';
  $('.send').disabled = true;
  addMessage('user', text);
  const typing = addTyping();
  try {
    const out = await api('/api/chat', { message: text, sessionId: state.sessionId });
    typing.remove();
    addMessage('alfred', out.reply || '(no reply)', out.trace || []);
    if (out.artifacts && out.artifacts.length) {
      state.artifacts = out.artifacts.concat(state.artifacts).slice(0, 40);
      renderArtifacts();
    }
    if (out.permissions) { state.permissions = out.permissions; renderPermissions(); }
    speak(out.speech || out.reply);
  } catch (err) {
    typing.remove();
    addMessage('alfred', 'Something failed on my side: ' + (err.message || 'unknown error') + '. Nothing was changed.');
  } finally {
    state.busy = false;
    $('.send').disabled = false;
    $('#input').focus();
  }
}

$('#composer').addEventListener('submit', (ev) => {
  ev.preventDefault();
  send($('#input').value.trim());
});

$('#chips').addEventListener('click', (ev) => {
  const chip = ev.target.closest('.chip');
  if (chip) send(chip.dataset.prompt);
});

/* ---------- views ---------- */

function setView(view) {
  state.view = view;
  $$('.view').forEach((el) => { el.hidden = el.dataset.view !== view; });
  $$('.navbtn').forEach((b) => b.classList.toggle('is-active', b.dataset.nav === view));
  if (view === 'chat') $('#input').focus();
}

function renderRail() {
  const on = $('#capsConnected');
  const off = $('#capsNeeds');
  on.innerHTML = '';
  off.innerHTML = '';
  state.connectors.forEach((c) => {
    const li = document.createElement('li');
    li.className = 'cap ' + (c.status === 'connected' ? 'is-on' : 'is-off');
    const note = c.status === 'connected' ? '' : (c.detail || c.note || '');
    li.innerHTML = '<span class="cap-name">' + esc(c.name) + (note ? '<span class="cap-note">' + esc(note) + '</span>' : '') + '</span>' +
      '<span class="cap-tag">' + (c.status === 'connected' ? 'on' : 'needs') + '</span>';
    (c.status === 'connected' ? on : off).appendChild(li);
  });
  if (!on.children.length) on.innerHTML = '<li class="cap skeleton">nothing connected</li>';
  if (!off.children.length) off.innerHTML = '<li class="cap skeleton">all connected</li>';
}

function renderArtifacts() {
  const list = $('#artifacts');
  list.innerHTML = '';
  $('#artifactCount').textContent = state.artifacts.length + (state.artifacts.length === 1 ? ' item' : ' items');
  if (!state.artifacts.length) {
    list.innerHTML = '<li class="empty">Anything Alfred makes lands here — a site, an image, a draft — with its live link.</li>';
    return;
  }
  state.artifacts.forEach((a) => {
    const li = document.createElement('li');
    li.className = 'artifact';
    if (a.film) films[a.id] = a.film;
    li.innerHTML = '<span class="artifact-kind">' + esc(a.kind) + '</span>' +
      (a.thumb ? '<img class="artifact-thumb" src="' + esc(a.thumb) + '" alt="" loading="lazy">' : '') +
      '<span class="artifact-title">' + esc(a.title) + '</span>' +
      '<a class="artifact-link" href="' + esc(a.url) + '" target="_blank" rel="noopener" title="' + esc(a.url) + '">' + esc(a.url.replace(/^https?:\/\//, '')) + '</a>' +
      (a.film ? '<button class="mini film-btn" type="button" data-film="' + esc(a.id) + '">Download .webm</button>' : '');
    list.appendChild(li);
  });
}

const PERMISSION_COPY = {
  'site.build': ['Build and publish a website', 'Writes a page into Alfred\'s own storage and gives it a public link.'],
  'image.generate': ['Generate an image', 'Uses Cloudflare Workers AI. Costs nothing at your volume, but it is a real model call.'],
  'text.draft': ['Draft text', 'Writes copy, emails and posts. Never sends them anywhere.'],
  'memory.write': ['Remember things', 'Saves a note that survives new sessions and new devices.'],
  'connector.call': ['Call your connectors', 'Sends requests to any connector you added, with the key you gave it.'],
  'bridge.control': ['Control your computer', 'Only works while the local bridge is running and connected. Off by default.'],
  'jobs.run': ['Run scheduled jobs', 'Lets a job fire without you asking. Off means jobs wait for a manual run.'],
};

function renderPermissions() {
  const wrap = $('#permissionsList');
  wrap.innerHTML = '';
  Object.keys(PERMISSION_COPY).forEach((key) => {
    const [title, desc] = PERMISSION_COPY[key];
    const row = document.createElement('div');
    row.className = 'perm';
    const on = !!state.permissions[key];
    row.innerHTML = '<div class="perm-text"><strong>' + esc(title) + '</strong><span>' + esc(desc) + '</span></div>' +
      '<button class="switch' + (on ? ' is-on' : '') + '" type="button" role="switch" aria-checked="' + on + '" data-perm="' + esc(key) + '"><i></i><span>' + (on ? 'On' : 'Off') + '</span></button>';
    wrap.appendChild(row);
  });
}

$('#permissionsList').addEventListener('click', async (ev) => {
  const btn = ev.target.closest('[data-perm]');
  if (!btn) return;
  const key = btn.dataset.perm;
  const next = !state.permissions[key];
  btn.disabled = true;
  try {
    const out = await api('/api/permissions', { key, value: next });
    state.permissions = out.permissions;
    renderPermissions();
    renderRailFromPermissions();
  } catch (e) {
    btn.disabled = false;
  }
});

function renderRailFromPermissions() {
  const off = Object.keys(PERMISSION_COPY).filter((k) => !state.permissions[k]);
  const note = $('#permSummary');
  if (note) note.textContent = off.length === 0 ? 'every capability is on' : off.length === 1 ? '1 capability is switched off' : off.length + ' capabilities are switched off';
}

function renderJobs() {
  const list = $('#jobsList');
  list.innerHTML = '';
  if (!state.jobs.length) {
    list.innerHTML = '<li class="empty">No jobs yet. A job is a task Alfred runs on a schedule, without you asking, and reports back here.</li>';
    return;
  }
  state.jobs.forEach((j) => {
    const li = document.createElement('li');
    li.className = 'job';
    li.innerHTML = '<div class="job-head"><strong>' + esc(j.title) + '</strong><span class="mono">' + esc(j.cadence) + '</span></div>' +
      '<p class="job-prompt">' + esc(j.prompt) + '</p>' +
      '<div class="job-meta mono">' +
        'next ' + esc(fmt(j.nextRun)) + ' · last ' + esc(j.lastRun ? fmt(j.lastRun) : 'never') +
      '</div>' +
      (j.lastResult ? '<p class="job-result">' + esc(j.lastResult) + '</p>' : '') +
      '<div class="job-actions"><button class="mini" data-job-run="' + esc(j.id) + '">Run now</button>' +
      '<button class="mini danger" data-job-del="' + esc(j.id) + '">Delete</button></div>';
    list.appendChild(li);
  });
}

function renderTasks() {
  const list = $('#tasksList');
  if (!list) return;
  list.innerHTML = '';
  if (!state.tasks || !state.tasks.length) {
    list.innerHTML = '<li class="empty">Nothing queued. Say “do this in the background: …” and Alfred picks it up on his own schedule.</li>';
    return;
  }
  state.tasks.forEach((t) => {
    const li = document.createElement('li');
    li.className = 'job';
    li.innerHTML = '<div class="job-head"><strong>' + esc(t.prompt.slice(0, 70)) + '</strong><span class="mono">' + esc(t.status) + '</span></div>' +
      '<div class="job-meta mono">queued ' + esc(fmt(t.createdAt)) + (t.doneAt ? ' · done ' + esc(fmt(t.doneAt)) : '') + '</div>' +
      (t.result ? '<p class="job-result">' + esc(t.result.slice(0, 400)) + '</p>' : '');
    list.appendChild(li);
  });
}

function fmt(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  } catch (e) { return iso; }
}

$('#jobForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const title = $('#jobTitle').value.trim();
  const prompt = $('#jobPrompt').value.trim();
  const cadence = $('#jobCadence').value;
  if (!title || !prompt) return;
  const out = await api('/api/jobs', { action: 'add', title, prompt, cadence });
  state.jobs = out.jobs;
  renderJobs();
  renderTasks();
  ev.target.reset();
});

$('#jobsList').addEventListener('click', async (ev) => {
  const run = ev.target.closest('[data-job-run]');
  const del = ev.target.closest('[data-job-del]');
  if (run) {
    run.disabled = true;
    const out = await api('/api/jobs', { action: 'run', id: run.dataset.jobRun });
    state.jobs = out.jobs;
    renderJobs();
  renderTasks();
    if (out.reply) addMessage('alfred', out.reply, out.trace || []);
    if (out.artifacts && out.artifacts.length) { state.artifacts = out.artifacts.concat(state.artifacts).slice(0, 40); renderArtifacts(); }
  }
  if (del) {
    const out = await api('/api/jobs', { action: 'remove', id: del.dataset.jobDel });
    state.jobs = out.jobs;
    renderJobs();
  renderTasks();
  }
});

function renderConnectors() {
  const list = $('#connectorsList');
  list.innerHTML = '';
  state.connectors.forEach((c) => {
    const li = document.createElement('li');
    li.className = 'connector ' + (c.status === 'connected' ? 'is-on' : 'is-off');
    li.innerHTML = '<div class="connector-head"><strong>' + esc(c.name) + '</strong><span class="cap-tag">' + (c.status === 'connected' ? 'on' : 'needs') + '</span></div>' +
      '<p>' + esc(c.detail) + '</p>' +
      (c.custom && c.id ? '<button class="mini danger" data-conn-del="' + esc(c.id) + '">Remove</button>' : '');
    list.appendChild(li);
  });
}

$('#connectorForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const name = $('#connName').value.trim();
  const baseUrl = $('#connUrl').value.trim();
  const token = $('#connToken').value.trim();
  if (!name || !baseUrl) return;
  const out = await api('/api/connectors', { action: 'add', name, baseUrl, token });
  state.connectors = out.connectors;
  renderConnectors();
  renderRail();
  ev.target.reset();
});

$('#connectorsList').addEventListener('click', async (ev) => {
  const del = ev.target.closest('[data-conn-del]');
  if (!del) return;
  const out = await api('/api/connectors', { action: 'remove', id: del.dataset.connDel });
  state.connectors = out.connectors;
  renderConnectors();
  renderRail();
});

const KEY_COPY = {
  gemini: ['Google Gemini (Nano Banana)', 'Image generation. Create a key at aistudio.google.com/apikey.'],
  openai: ['OpenAI (ChatGPT)', 'Text and answers. Create a key at platform.openai.com/api-keys.'],
};

function renderKeys() {
  const wrap = $('#keysList');
  if (!wrap) return;
  wrap.innerHTML = '';
  Object.keys(KEY_COPY).forEach((provider) => {
    const [title, hint] = KEY_COPY[provider];
    const has = !!(state.keys && state.keys[provider]);
    const row = document.createElement('div');
    row.className = 'keyrow' + (has ? ' is-on' : '');
    row.innerHTML = '<div class="keyrow-head"><strong>' + esc(title) + '</strong><span class="cap-tag">' + (has ? 'key saved' : 'no key') + '</span></div>' +
      '<p>' + esc(hint) + '</p>' +
      '<div class="keyrow-form">' +
      '<input type="password" data-key-input="' + esc(provider) + '" placeholder="' + (has ? 'replace the saved key…' : 'paste the key…') + '" autocomplete="off" spellcheck="false">' +
      '<button class="mini" data-key-save="' + esc(provider) + '">Save</button>' +
      (has ? '<button class="mini danger" data-key-clear="' + esc(provider) + '">Remove</button>' : '') +
      '</div>';
    wrap.appendChild(row);
  });
}

$('#keysList').addEventListener('click', async (ev) => {
  const save = ev.target.closest('[data-key-save]');
  const clear = ev.target.closest('[data-key-clear]');
  if (save) {
    const provider = save.dataset.keySave;
    const input = document.querySelector('[data-key-input="' + provider + '"]');
    const key = input ? input.value.trim() : '';
    if (!key) return;
    save.disabled = true;
    try {
      const out = await api('/api/keys', { provider, key });
      state.keys = out.keys;
      renderKeys();
      renderRail();
    } catch (e) {
      addMessage('alfred', 'That key was not saved: ' + e.message);
      save.disabled = false;
    }
  }
  if (clear) {
    const out = await api('/api/keys', { provider: clear.dataset.keyClear, clear: true });
    state.keys = out.keys;
    renderKeys();
  }
});

/* ---------- film recorder: stills -> a real .webm in the browser ---------- */

const films = {};

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

async function recordFilm(film, button) {
  const W = 1280;
  const H = 720;
  const PER = 3200;
  const shots = (film.shots || []).filter((x) => x && x.url);
  if (!shots.length) return;
  if (typeof MediaRecorder === 'undefined') {
    addMessage('alfred', 'This browser cannot record video (no MediaRecorder). The film still plays at its link.');
    return;
  }
  if (button) { button.disabled = true; button.textContent = 'recording…'; }
  try {
    const images = await Promise.all(shots.map((x) => loadImage(x.url)));
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const g = canvas.getContext('2d');
    const stream = canvas.captureStream(30);
    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm';
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 5000000 });
    const chunks = [];
    rec.ondataavailable = (ev) => { if (ev.data && ev.data.size) chunks.push(ev.data); };
    const stopped = new Promise((r) => { rec.onstop = r; });
    rec.start(250);
    const total = images.length * PER;
    const t0 = performance.now();
    await new Promise((done) => {
      const drawShot = (img, alpha, scale) => {
        if (!img || alpha <= 0) return;
        const w = W * scale;
        const h = H * scale;
        g.globalAlpha = Math.max(0, Math.min(1, alpha));
        g.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
      };
      const frame = (now) => {
        const t = Math.min(now - t0, total - 16);
        const idx = Math.min(Math.floor(t / PER), images.length - 1);
        const local = (t - idx * PER) / PER;
        g.globalAlpha = 1;
        g.fillStyle = '#08080a';
        g.fillRect(0, 0, W, H);
        drawShot(images[idx], 1, 1.02 + 0.12 * local);
        if (idx > 0 && local < 0.18) drawShot(images[idx - 1], 1 - local / 0.18, 1.14 - 0.12 * local);
        g.globalAlpha = 1;
        const shot = shots[idx] || shots[shots.length - 1] || {};
        const caption = shot.caption;
        if (caption) {
          g.font = '600 34px Georgia, "Times New Roman", serif';
          g.textAlign = 'center';
          g.shadowColor = 'rgba(0,0,0,0.85)';
          g.shadowBlur = 22;
          g.fillStyle = '#f4efe6';
          g.fillText(caption, W / 2, H - 92);
          g.shadowBlur = 0;
        }
        if (t < total - 60) requestAnimationFrame(frame);
        else done();
      };
      requestAnimationFrame(frame);
    });
    rec.stop();
    await stopped;
    const blob = new Blob(chunks, { type: 'video/webm' });
    const name = (film.title || 'alfred-film').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '.webm';
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    if (button) { button.disabled = false; button.textContent = 'Download again (' + Math.round(blob.size / 1024) + ' KB)'; }
    addMessage('alfred', 'Recorded the film in your browser: ' + name + ', ' + Math.round(blob.size / 1024) + ' KB. It should be in your downloads now.');
  } catch (err) {
    if (button) { button.disabled = false; button.textContent = 'Download .webm'; }
    addMessage('alfred', 'I could not record that film in this browser: ' + (err.message || 'unknown error') + '. The film itself still plays at its link.');
  }
}

$('#artifacts').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-film]');
  if (btn && films[btn.dataset.film]) recordFilm(films[btn.dataset.film], btn);
});

function renderNotes() {
  const list = $('#notesList');
  list.innerHTML = '';
  if (!state.notes.length) { list.innerHTML = '<li class="empty">Nothing remembered yet. Say “remember that …” and it stays.</li>'; return; }
  state.notes.slice(0, 8).forEach((n) => {
    const li = document.createElement('li');
    li.className = 'note';
    li.innerHTML = '<span class="mono">' + esc(fmt(n.at)) + '</span><p>' + esc(n.text) + '</p>';
    list.appendChild(li);
  });
}

function applyState(s) {
  state.brain = s.brain;
  state.permissions = s.permissions || {};
  state.connectors = s.connectors || [];
  state.artifacts = s.artifacts || [];
  state.jobs = s.jobs || [];
  state.notes = s.notes || [];
  state.tasks = s.tasks || [];
  state.keys = s.keys || {};
  renderRail();
  renderArtifacts();
  renderPermissions();
  renderRailFromPermissions();
  renderJobs();
  renderTasks();
  renderConnectors();
  renderKeys();
  renderNotes();
  const dot = $('#statusDot');
  dot.dataset.state = 'online';
  $('#statusText').textContent = 'online';
  $('#brainText').textContent = s.brain === 'workers-ai' ? 'brain: Workers AI' : 'brain: local rules';
  const snip = $('#bridgeSnippet');
  if (snip && s.baseUrl && s.bridgeToken) {
    snip.textContent = 'node bridge/bridge.js --url ' + s.baseUrl + ' --token ' + s.bridgeToken;
  }
  const bridge = s.bridge || {};
  const bridgeEl = $('#bridgeStatus');
  if (bridgeEl) {
    bridgeEl.textContent = bridge.connected
      ? 'bridge connected · last seen ' + fmt(bridge.lastSeen)
      : 'bridge not connected';
    bridgeEl.className = 'mono ' + (bridge.connected ? 'is-ok' : '');
  }
}

/* ---------- boot ---------- */

async function boot() {
  try {
    const s = await api('/api/state?sessionId=' + encodeURIComponent(state.sessionId));
    applyState(s);
    if (s.thread && s.thread.length) {
      s.thread.forEach((m) => addMessage(m.role === 'user' ? 'user' : 'alfred', m.text, m.trace));
    } else {
      addMessage('alfred', "Good evening, Mahmoud. I'm Alfred — I work from what is connected to me, and I'll tell you plainly when something isn't.\n\nToday I can build and publish a page, make an image, draft words, remember things, and run a queue of jobs on a schedule. I can't touch your computer unless the bridge is running, and I can't reach mail, calendar or payments until you connect them.\n\nWhat would you like done?");
    }
  } catch (e) {
    $('#statusDot').dataset.state = 'offline';
    $('#statusText').textContent = 'offline';
    addMessage('alfred', 'I could not reach my own backend (' + (e.message || 'network') + '). The app loaded, the worker did not answer.');
  }
  $('#input').focus();
}

$$('.navbtn').forEach((b) => b.addEventListener('click', () => setView(b.dataset.nav)));
$('#drawerToggle').addEventListener('click', () => {
  const rail = $('#rail');
  const open = !rail.classList.contains('is-open');
  rail.classList.toggle('is-open', open);
  $('#workshop').classList.toggle('is-open', open);
  $('#drawerToggle').setAttribute('aria-expanded', String(open));
});

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') {
    $('#rail').classList.remove('is-open');
    $('#workshop').classList.remove('is-open');
  }
});

boot();
