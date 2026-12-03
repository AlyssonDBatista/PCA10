// API do Simulado PCA-10: login opcional com Google para sincronizar histórico e erros.
// Serve /api/*; o resto são os arquivos estáticos de docs/.
//
// Privacidade: não guarda e-mail, nome nem foto. O usuário é identificado pelo
// SHA-256 do "sub" do Google. A sessão é um token aleatório; no banco fica só
// o hash dele. Nenhum segredo é necessário: o Client ID do Google é público.

const ORIGINS = ["https://alyssondbatista.github.io"];
const SESSION_DAYS = 60;
const MAX_BODY = 64 * 1024, MAX_HIST = 50, MAX_ERR = 2000;
const GOOGLE_ISS = ["accounts.google.com", "https://accounts.google.com"];
const JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";

const enc = new TextEncoder();
const b64u = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
const sha = async s => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
const isObj = v => v !== null && typeof v == "object" && !Array.isArray(v);

let schemaReady = null;
const schema = db => schemaReady ??= db.batch([
  db.prepare("CREATE TABLE IF NOT EXISTS users (uid TEXT PRIMARY KEY, hist TEXT NOT NULL DEFAULT '[]', erros TEXT NOT NULL DEFAULT '{}', upd INTEGER NOT NULL DEFAULT 0)"),
  db.prepare("CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, uid TEXT NOT NULL, exp INTEGER NOT NULL)"),
  db.prepare("CREATE INDEX IF NOT EXISTS sessions_uid ON sessions(uid)"),
]).catch(e => { schemaReady = null; throw e });

let jwks = null, jwksExp = 0;
async function googleKey(kid, url) {
  if (!jwks || Date.now() > jwksExp || !jwks.some(k => k.kid == kid)) {
    const r = await fetch(url || JWKS_URL);
    if (!r.ok) throw new Error("jwks");
    jwks = (await r.json()).keys || [];
    jwksExp = Date.now() + 3600e3;
  }
  const k = jwks.find(k => k.kid == kid);
  return k && crypto.subtle.importKey("jwk", k, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
}

// Confere o ID token do Google: assinatura RS256, emissor, público (Client ID) e validade.
async function verifyGoogle(token, env) {
  const parts = String(token).split(".");
  if (parts.length != 3) return null;
  let head, body;
  try { head = JSON.parse(new TextDecoder().decode(b64u(parts[0]))); body = JSON.parse(new TextDecoder().decode(b64u(parts[1]))) } catch { return null }
  if (head.alg != "RS256" || !head.kid) return null;
  const key = await googleKey(head.kid, env.JWKS_URL);
  if (!key) return null;
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64u(parts[2]), enc.encode(parts[0] + "." + parts[1]));
  const now = Date.now() / 1000;
  if (!ok || !GOOGLE_ISS.includes(body.iss) || body.aud !== env.GOOGLE_CLIENT_ID || !(body.exp > now) || !body.sub) return null;
  return body.sub;
}

// Saneia o que vem do navegador antes de gravar.
function cleanHist(h) {
  if (!Array.isArray(h)) return [];
  const num = v => Number.isFinite(+v) ? +v : 0;
  return h.filter(x => isObj(x) && Number.isFinite(x.t) && Number.isFinite(+x.p)).slice(0, MAX_HIST * 2).map(x => ({
    t: Math.trunc(x.t), m: x.m == "exam" ? "exam" : "train", lab: String(x.lab ?? "").slice(0, 80),
    n: Math.trunc(num(x.n)), c: Math.trunc(num(x.c)), p: num(x.p), ok: typeof x.ok == "boolean" ? x.ok : null,
    mods: Array.isArray(x.mods) ? x.mods.slice(0, 4).map(m => Array.isArray(m) ? m.slice(0, 2).map(v => Math.trunc(num(v))) : [0, 0]) : undefined,
  }));
}
function cleanErr(e) {
  const out = {};
  if (!isObj(e)) return out;
  for (const [k, v] of Object.entries(e).slice(0, MAX_ERR)) if (/^[0-9a-z]{1,10}$/.test(k) && Number.isFinite(v) && v) out[k] = Math.trunc(v);
  return out;
}
// Histórico: união pelas datas. Erros: vale o registro mais recente; valor negativo marca "acertou depois".
function mergeHist(a, b) {
  const m = new Map();
  for (const x of [...a, ...b]) m.set(x.t + "|" + x.lab, x);
  return [...m.values()].sort((x, y) => y.t - x.t).slice(0, MAX_HIST);
}
function mergeErr(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) if (!(k in out) || Math.abs(v) > Math.abs(out[k])) out[k] = v;
  return out;
}

function cors(req) {
  const o = req.headers.get("Origin");
  const h = { "Vary": "Origin" };
  if (o && ORIGINS.includes(o)) Object.assign(h, {
    "Access-Control-Allow-Origin": o, "Access-Control-Allow-Methods": "GET, POST, DELETE",
    "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Max-Age": "86400",
  });
  return h;
}
const json = (req, data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors(req) },
});

async function session(req, env) {
  const m = /^Bearer ([0-9a-f]{64})$/.exec(req.headers.get("Authorization") || "");
  if (!m) return null;
  const row = await env.DB.prepare("SELECT uid FROM sessions WHERE hash = ? AND exp > ?").bind(await sha(m[1]), Date.now()).first();
  return row && { uid: row.uid, hash: await sha(m[1]) };
}

async function readBody(req) {
  const t = await req.text();
  if (t.length > MAX_BODY) throw new Error("grande");
  return t ? JSON.parse(t) : {};
}

async function api(req, env, path) {
  if (req.method == "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  // Pedidos com Origin só são aceitos do próprio site ou do GitHub Pages.
  const o = req.headers.get("Origin");
  if (o && o != new URL(req.url).origin && !ORIGINS.includes(o)) return json(req, { erro: "origem" }, 403);
  if (!env.GOOGLE_CLIENT_ID || !env.DB) return json(req, { erro: "login desativado" }, 503);
  await schema(env.DB);

  if (path == "/api/login" && req.method == "POST") {
    const b = await readBody(req);
    const sub = await verifyGoogle(b.credential, env);
    if (!sub) return json(req, { erro: "login inválido" }, 401);
    const uid = await sha("google:" + sub);
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare("INSERT OR IGNORE INTO users (uid, upd) VALUES (?, ?)").bind(uid, now),
      env.DB.prepare("INSERT INTO sessions (hash, uid, exp) VALUES (?, ?, ?)").bind(await sha(token), uid, now + SESSION_DAYS * 864e5),
      env.DB.prepare("DELETE FROM sessions WHERE exp < ?").bind(now),
    ]);
    return json(req, { token });
  }

  const s = await session(req, env);
  if (!s) return json(req, { erro: "sessão expirada" }, 401);

  if (path == "/api/sync" && req.method == "POST") {
    const b = await readBody(req);
    const row = await env.DB.prepare("SELECT hist, erros FROM users WHERE uid = ?").bind(s.uid).first();
    const hist = mergeHist(cleanHist(JSON.parse(row?.hist || "[]")), cleanHist(b.hist));
    const erros = mergeErr(cleanErr(JSON.parse(row?.erros || "{}")), cleanErr(b.erros));
    await env.DB.prepare("INSERT INTO users (uid, hist, erros, upd) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(uid) DO UPDATE SET hist = ?2, erros = ?3, upd = ?4")
      .bind(s.uid, JSON.stringify(hist), JSON.stringify(erros), Date.now()).run();
    return json(req, { hist, erros });
  }
  if (path == "/api/logout" && req.method == "POST") {
    await env.DB.prepare("DELETE FROM sessions WHERE hash = ?").bind(s.hash).run();
    return json(req, { ok: true });
  }
  // Apaga tudo o que o servidor guarda desta pessoa e encerra todas as sessões dela.
  if (path == "/api/conta" && req.method == "DELETE") {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM users WHERE uid = ?").bind(s.uid),
      env.DB.prepare("DELETE FROM sessions WHERE uid = ?").bind(s.uid),
    ]);
    return json(req, { ok: true });
  }
  return json(req, { erro: "não encontrado" }, 404);
}

export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname;
    if (!path.startsWith("/api/")) return env.ASSETS.fetch(req);
    try { return await api(req, env, path) }
    catch (e) { return json(req, { erro: "falha" }, e instanceof SyntaxError || e.message == "grande" ? 400 : 500) }
  },
};
