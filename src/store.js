/* Alfred — key/value store helpers on Workers KV. */

export const DEFAULT_PERMISSIONS = {
  'site.build': true,
  'image.generate': true,
  'text.draft': true,
  'memory.write': true,
  'connector.call': true,
  'bridge.control': false,
  'jobs.run': true,
};

export async function getJSON(env, key, fallback) {
  try {
    const raw = await env.ALFRED_KV.get(key, 'json');
    return raw == null ? fallback : raw;
  } catch (e) {
    return fallback;
  }
}

export async function putJSON(env, key, value, ttl) {
  const opts = ttl ? { expirationTtl: ttl } : undefined;
  await env.ALFRED_KV.put(key, JSON.stringify(value), opts);
  return value;
}

export async function del(env, key) {
  await env.ALFRED_KV.delete(key);
}

export async function listKeys(env, prefix) {
  try {
    const out = await env.ALFRED_KV.list({ prefix });
    return out.keys.map((k) => k.name);
  } catch (e) {
    return [];
  }
}

export async function listValues(env, prefix, limit = 40) {
  const keys = (await listKeys(env, prefix)).slice(-limit);
  const rows = await Promise.all(keys.map((k) => getJSON(env, k, null)));
  return rows.filter(Boolean);
}

export async function getSettings(env) {
  const s = await getJSON(env, 'settings', null);
  const permissions = Object.assign({}, DEFAULT_PERMISSIONS, (s && s.permissions) || {});
  const bridge = Object.assign({ token: '', lastSeen: '' }, (s && s.bridge) || {});
  return { permissions, bridge, baseUrl: (s && s.baseUrl) || '', owner: (s && s.owner) || 'Mahmoud' };
}

export async function saveSettings(env, next) {
  return putJSON(env, 'settings', next);
}

export async function hasPerm(env, key) {
  const s = await getSettings(env);
  return !!s.permissions[key];
}

export function nowISO() {
  return new Date().toISOString();
}

export function shortId(n = 6) {
  const bytes = new Uint8Array(n);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, n + 2);
}

/* ---------------- bring-your-own keys ---------------- */

export async function setProviderKey(env, provider, key) {
  await putJSON(env, 'key:' + provider, { provider, key, at: nowISO() });
}

export async function getProviderKey(env, provider) {
  const row = await getJSON(env, 'key:' + provider, null);
  return row && row.key ? row.key : '';
}

export async function clearProviderKey(env, provider) {
  await del(env, 'key:' + provider);
}

export async function keyStatus(env) {
  const out = {};
  for (const p of ['gemini', 'openai']) out[p] = !!(await getProviderKey(env, p));
  return out;
}
