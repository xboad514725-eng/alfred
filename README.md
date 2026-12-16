# Alfred

A personal assistant agent with a British voice, built for Mahmoud Essa (BOADX).

**Live:** https://alfred.boadb70.workers.dev
**Repo:** https://github.com/xboad514725-eng/alfred

Alfred is not a chat window with a personality bolted on. He is a small agent loop with a permission system, a tool set that actually runs, memory that survives sessions, and a queue of jobs he works through on a schedule. He also says, in the interface and in his answers, what he cannot do.

---

## What he can actually do today

| Capability | How it works | Real or fake |
| --- | --- | --- |
| **Build and publish a website** | Writes a complete, responsive page from your brief (Workers AI writes the copy, a hand-built template does the layout) and publishes it on his own host. You get a live link: `/s/<slug>`. | Real. The link loads for anyone. |
| **Generate an image** | Cloudflare Workers AI (`flux-1-schnell`), stored and served from his own host at `/i/<slug>.png`. | Real. Falls back to a typographic poster if the model is unavailable, and says so. |
| **Draft text** | Emails, posts, copy, captions. Written by Workers AI in your voice, saved as a readable page at `/d/<slug>`. Never sends anything anywhere. | Real. |
| **Memory** | Notes stored in Workers KV. They survive closing the tab, a new device, a new session. | Real. |
| **Scheduled jobs** | A job is a prompt plus a cadence. A Cloudflare cron trigger sweeps every 10 minutes, runs whatever is due, and writes the result back to the job so you can read what came back. | Real. |
| **Connectors** | Add any HTTP endpoint with an optional bearer key. Alfred can then call it, with the key, from his own worker. | Real, once you add one. |
| **Computer control** | A local bridge (`bridge/bridge.js`) you run on your own machine. It polls for one command at a time: screenshot, type, open, or shell if you allow it. | Real code, needs the bridge running, and the switch on. |
| **Voice in** | Browser speech recognition, en-GB. | Real in Chrome. |
| **Voice out** | Browser speech synthesis, preferring an en-GB voice (Daniel / Google UK English Male); falls back to a Deepgram Aura-2 British voice (`draco`) served from the worker. | Real. |
| **Make a short film** | Writes a three-shot plan, generates each still with the image model, and publishes a page that cuts them together with a slow push-in and captions (`/v/<slug>`). A "Download .webm" button records that film in your browser into a real video file. | Real. It is stills animated, not generative text-to-video. |
| **Nano Banana images** | Google's Gemini image models, through his own API key pasted into Connectors. | Real once a key is saved. Refuses plainly without one. |
| **ChatGPT** | OpenAI's chat models, through his own API key. | Real once a key is saved. |
| **Background queue** | Say "do this in the background: …" and the task is queued in KV. The cron sweep, or opening the app, drains up to two queued tasks and writes the result back where he can read it. Survives the tab being closed. | Real. |
| **Multi-step missions** | Ask for two or three things at once and he plans the steps, runs them in order, and reports each one. | Real, capped at 4 steps. |

## What he cannot do

- **See or touch your computer unless the bridge is running.** He lives in Cloudflare's network. There is no path to your desktop except the bridge you start yourself.
- **Read mail, calendar, GitHub or payments.** Each one needs a connector or an OAuth app, and none is built. He says so instead of pretending.
- **Browse the open web.** No search, no crawling.
- **Generate true video from a prompt.** Cloudflare hosts real text-to-video models (FLUX 3 Video, Runway Gen-4.5, Kling, Pruna, LTX, HappyWan) but they are third-party and billed per clip — $0.15 for a 5-second HD FLUX clip, $0.12 a second on Runway — and they do not run on the free neuron allocation. Alfred's films are stills he animates, and he says so.
- **Spend money.** Not built, on purpose.

The interface repeats this in the left rail, and the "What are your limits?" chip is a real introspection call, not a canned string: it reads his own permission state and connector list.

---

## How it is put together

```
public/index.html      the app shell (chat, jobs, connectors, permissions)
public/style.css       dark editorial styling, responsive down to 390px
public/app.js          chat, voice in/out, views, permissions UI
src/index.js           worker router: /api/*, published pages, bridge, cron
src/agent.js           intent → tool → reply, missions, jobs, session thread
src/tools.js           the tools, each one checking its own permission first
src/site.js            the page templates Alfred publishes
src/store.js           KV helpers + default permissions
bridge/bridge.js       the local bridge for computer control (Node, no deps)
```

Storage is a single KV namespace: `settings`, `sess:<id>`, `artifact:<id>`, `note:<id>`, `job:<id>`, `site:<slug>`, `img:<slug>`, `draft:<slug>`, `conn:<id>`, `bridge:*`.

Models: `@cf/meta/llama-3.1-8b-instruct-fast` (with `llama-3.3-70b-instruct-fp8-fast` as a fallback) for text, `@cf/black-forest-labs/flux-1-schnell` for images, `@cf/deepgram/aura-2-en` for the fallback voice. No API keys: these run through the Workers AI binding on your own account.

---

## Permissions

Every capability is a switch you own, and the switch is checked on the server before the tool runs — turning something off in the interface actually refuses the action:

| Key | Default | What it gates |
| --- | --- | --- |
| `site.build` | on | publishing a page |
| `image.generate` | on | image generation |
| `text.draft` | on | writing text |
| `memory.write` | on | saving notes |
| `connector.call` | on | calling connectors you added |
| `bridge.control` | **off** | queueing anything for your computer |
| `jobs.run` | on | letting jobs fire without you asking |

---

## Run it locally

```bash
npm install
npx wrangler dev
```

Local KV is simulated. The AI binding needs the real account, so either `npx wrangler dev --remote` (signs in) or accept that model calls fall back to templates locally — the app is built to keep working when a model is missing, and says which path it used.

## Deploy it to your own Cloudflare

```bash
npx wrangler kv namespace create ALFRED_KV     # put the id in wrangler.toml
npx wrangler deploy
```

You need a Cloudflare API token with **Workers Scripts: Edit** and **Workers KV Storage: Edit**. `wrangler.toml` already has the KV binding, the AI binding and the cron trigger.

## Keys

Two providers can be switched on by pasting a key into Connectors. Keys are stored in his KV namespace, never returned to the page, and each one is only used for its own provider.

| Provider | What it does | Where to create the key |
| --- | --- | --- |
| Google Gemini | Nano Banana image models | aistudio.google.com/apikey → "Create API key" |
| OpenAI | ChatGPT text | platform.openai.com/api-keys → "Create new secret key" (needs a payment method on OpenAI's side) |

## Add a connector

1. Open **Connectors**.
2. Name it, paste the base URL, paste the key if it needs one (sent as `Authorization: Bearer …`).
3. Ask Alfred to call it: “call my Notion webhook”.

That is the whole extension model. Anything with an HTTP endpoint can be connected this way; anything that needs OAuth (Gmail, Calendar, GitHub) needs an app registration, which is a job for a later version and is listed as unbuilt rather than faked.

## The bridge — computer control

```bash
node bridge/bridge.js --url https://alfred.boadb70.workers.dev --token <token from the Connectors tab>
```

The token is in the Connectors tab of your deployment. What the bridge will do:

| Command | macOS | Windows | Linux |
| --- | --- | --- | --- |
| `screenshot` | `screencapture` | PowerShell + System.Drawing | `grim` / `gnome-screenshot` / `scrot` / `import` |
| `type` | `osascript` keystroke | PowerShell SendKeys | `xdotool type` |
| `open` | `open` | `start` | `xdg-open` |
| `run` | shell | shell | shell — **only with `--allow-run`** |

`--allow-run` gives Alfred arbitrary shell access to that machine. It is off by default, and the worker's `bridge.control` permission is off by default too. Both have to be on before anything runs.

---

## Security notes, read these

- **This deployment is open to anyone with the link.** There is no login. Anyone who finds the URL can talk to Alfred, spend your Workers AI free allocation, and add connectors. Keep the URL private, or put Cloudflare Access in front of it before you connect anything that matters.
- The bridge token is shown in the Connectors tab. If someone else can open the app, they can read it. Rotate it by clearing `settings` in KV.
- Connector keys are stored in KV in plain text. Fine for a personal deployment; not fine for anything you would not put in a note.
- Nothing in this repo sends email, spends money, or deletes anything outside its own KV namespace.

## Where Alfred goes past the usual voice-assistant demos

- **Permissions are enforced server-side**, per action, and the agent reports refusals instead of silently failing.
- **Jobs run unattended** on a cron trigger and write their results back for review.
- **Memory is server-side**, so it is the same on his phone as on his laptop.
- **The tool output is visible**: every reply carries a trace of which tool ran, whether it worked, and a link to what it made.
- **Honest failure**: when a model is missing, a permission is off, or the bridge is not running, Alfred says exactly that instead of producing a plausible fake.

## Where it still does less

- No screen vision: he cannot look at your screen and reason about it. He can screenshot it through the bridge, but he does not see the image.
- No wake word in the cloud build (browser recognition needs a click to start, by design of the Web Speech API).
- No long autonomous runs: a mission is capped at four tool steps.
- No OAuth connectors, so no mail, calendar or GitHub.

## Roadmap, in the order that would matter

1. Screen vision: capture → vision model → answer (the bridge already gives the pixels).
2. Cloudflare Access in front of the deployment, so it can hold real connectors.
3. OAuth connectors for Gmail and GitHub.
4. A job runner that can chain missions, not just single prompts.
