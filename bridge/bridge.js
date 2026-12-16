#!/usr/bin/env node
/**
 * Alfred — local bridge.
 *
 * Alfred lives in Cloudflare's cloud and cannot touch your machine. This script
 * is the only path from him to your computer: it asks the worker for one queued
 * command at a time, runs it, and posts the result back. Nothing runs unless
 * Alfred queues it, and nothing beyond this file's allowlist runs at all.
 *
 *   node bridge/bridge.js --url https://alfred.example.workers.dev --token br-xxxx
 *
 * Flags:
 *   --url        your deployed Alfred (required)
 *   --token      the bridge token shown in Alfred's Connectors tab (required)
 *   --allow-run  also allow shell commands (off by default; read the warning below)
 *   --interval   poll interval in ms (default 3000)
 *
 * WARNING: --allow-run gives Alfred arbitrary shell access on this machine,
 * scoped only by the worker's "Control your computer" permission switch. Leave
 * it off unless you mean it.
 */
import { exec } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
const has = (name) => argv.includes('--' + name);

const BASE = (flag('url', '') || '').replace(/\/$/, '');
const TOKEN = flag('token', '');
const ALLOW_RUN = has('allow-run');
const INTERVAL = Number(flag('interval', '3000')) || 3000;

if (!BASE || !TOKEN) {
  console.error('Usage: node bridge/bridge.js --url https://YOUR-ALFRED.workers.dev --token br-xxxx [--allow-run]');
  process.exit(1);
}

const platform = process.platform;
const shotDir = path.join(os.tmpdir(), 'alfred-shots');

function sh(cmd, timeout = 20000) {
  return new Promise((resolve) => {
    exec(cmd, { timeout, maxBuffer: 1024 * 1024 * 8 }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: String(stdout || '').trim(), err: String(stderr || (err && err.message) || '').trim() });
    });
  });
}

async function screenshot() {
  await fs.mkdir(shotDir, { recursive: true });
  const file = path.join(shotDir, `shot-${Date.now()}.png`);
  const attempts = platform === 'darwin'
    ? [`screencapture -x "${file}"`]
    : platform === 'win32'
      ? [`powershell -NoProfile -Command "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $bmp.Save('${file.replace(/\\/g, '\\\\')}')"`]
      : [`grim "${file}"`, `gnome-screenshot -f "${file}"`, `scrot -o "${file}"`, `import -window root "${file}"`];

  for (const cmd of attempts) {
    const r = await sh(cmd);
    if (r.ok) {
      try {
        const stat = await fs.stat(file);
        return { ok: true, output: `screenshot saved: ${file} (${Math.round(stat.size / 1024)} KB)` };
      } catch (e) { /* try next */ }
    }
  }
  return { ok: false, output: `no screenshot tool worked on ${platform}. Install one: grim (Wayland), gnome-screenshot, scrot or ImageMagick's import on Linux.` };
}

async function typeText(text) {
  const safe = String(text || '');
  if (!safe) return { ok: false, output: 'nothing to type' };
  const cmd = platform === 'darwin'
    ? `osascript -e 'tell application "System Events" to keystroke ${JSON.stringify(safe)}'`
    : platform === 'win32'
      ? `powershell -NoProfile -Command "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${safe.replace(/'/g, "''")}')"`
      : `xdotool type --delay 12 -- ${JSON.stringify(safe)}`;
  const r = await sh(cmd);
  return { ok: r.ok, output: r.ok ? `typed ${safe.length} characters` : `could not type: ${r.err || 'tool missing'} (Linux needs xdotool)` };
}

async function openTarget(target) {
  const t = String(target || '').trim();
  if (!t) return { ok: false, output: 'nothing to open' };
  const cmd = platform === 'darwin' ? `open ${JSON.stringify(t)}` : platform === 'win32' ? `start "" ${JSON.stringify(t)}` : `xdg-open ${JSON.stringify(t)}`;
  const r = await sh(cmd);
  return { ok: r.ok, output: r.ok ? `opened ${t}` : `could not open: ${r.err}` };
}

async function runShell(cmd) {
  if (!ALLOW_RUN) {
    return { ok: false, output: 'shell commands are disabled on this bridge. Restart it with --allow-run if you want them.' };
  }
  const r = await sh(String(cmd || ''), 60000);
  return { ok: r.ok, output: (r.out || r.err || '(no output)').slice(0, 3500) };
}

async function handle(command) {
  const { cmd, args = {} } = command || {};
  switch (cmd) {
    case 'screenshot': return screenshot();
    case 'type': return typeText(args.text);
    case 'open': return openTarget(args.target);
    case 'run': return runShell(args.cmd);
    case 'info':
      return {
        ok: true,
        output: JSON.stringify({
          host: os.hostname(), platform, release: os.release(), cpus: os.cpus().length,
          memoryGB: Math.round(os.totalmem() / 1073741824), allowRun: ALLOW_RUN,
          home: os.homedir(),
        }),
      };
    default:
      return { ok: false, output: `unknown command: ${cmd}` };
  }
}

async function post(pathname, body) {
  const res = await fetch(BASE + pathname, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(Object.assign({ token: TOKEN }, body)),
  });
  return res.json().catch(() => ({}));
}

let stopping = false;
process.on('SIGINT', () => { stopping = true; console.log('\nbridge stopped.'); process.exit(0); });

console.log(`Alfred bridge → ${BASE}`);
console.log(`platform ${platform} · shell commands ${ALLOW_RUN ? 'ENABLED' : 'disabled'} · polling every ${INTERVAL}ms`);
console.log('Ctrl-C to stop. Nothing runs unless Alfred queues it.\n');

async function loop() {
  while (!stopping) {
    try {
      const res = await fetch(`${BASE}/api/bridge/poll?token=${encodeURIComponent(TOKEN)}`);
      if (res.status === 401) {
        console.error('token rejected. Copy the bridge token again from Alfred → Connectors.');
        await new Promise((r) => setTimeout(r, 10000));
        continue;
      }
      const data = await res.json().catch(() => ({}));
      const command = data.command;
      if (command) {
        console.log(`→ ${command.cmd} ${JSON.stringify(command.args || {})}`);
        const result = await handle(command);
        console.log(`← ${result.ok ? 'ok' : 'failed'}: ${result.output.slice(0, 200)}`);
        await post('/api/bridge/result', { id: command.id, ok: result.ok, output: result.output });
      }
    } catch (e) {
      console.error('bridge error:', e.message);
      await new Promise((r) => setTimeout(r, 5000));
      continue;
    }
    await new Promise((r) => setTimeout(r, INTERVAL));
  }
}

loop();
