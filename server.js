'use strict';
/**
 * supernintendoclubrecrutement — serveur (Node.js >= 22.5, aucune dépendance npm).
 * - Auth Discord OAuth2 (scope "identify" uniquement), sessions en base (cookie HttpOnly)
 * - Candidatures en SQLite (node:sqlite), validation côté serveur
 * - Administration : toutes les routes /administration et /api/admin/* vérifient l'identifiant Discord côté serveur
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { ROLES, QUESTIONS } = require('./questions');

// ---------- Configuration (.env) ----------
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch { /* pas de .env : on utilise les variables d'environnement */ }

const PORT = Number(process.env.PORT) || 3000;
const BASE_URL = (process.env.BASE_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');
const SECURE = BASE_URL.startsWith('https://');
const CLIENT_ID = process.env.DISCORD_CLIENT_ID || '';
const CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET || '';
const REDIRECT_URI = BASE_URL + '/auth/callback';
const ADMIN_IDS = new Set((process.env.ADMIN_DISCORD_IDS || '').split(',').map((s) => s.trim()).filter((s) => /^\d{5,25}$/.test(s)));
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const SESSION_TTL = 7 * 24 * 3600 * 1000;
const STATUSES = ['pending', 'accepted', 'refused'];
// Bot Discord (facultatif) : utilisé uniquement via l'API REST, le jeton ne quitte jamais le serveur.
const BOT_TOKEN = process.env.DISCORD_BOT_TOKEN || '';
const GUILD_ID = (process.env.DISCORD_GUILD_ID || '').trim();
const STAFF_CHANNEL_ID = (process.env.STAFF_CHANNEL_ID || '').trim();
const ROLE_IDS = { animateur: (process.env.ROLE_ANIMATEUR_ID || '').trim(), helper: (process.env.ROLE_HELPER_ID || '').trim(), moderateur: (process.env.ROLE_MODERATEUR_ID || '').trim() };
const DISCORD_API = process.env.DISCORD_API_BASE || 'https://discord.com/api/v10';

if (!CLIENT_ID || !CLIENT_SECRET) console.warn('⚠  DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET manquants : la connexion Discord ne fonctionnera pas.');
if (!BOT_TOKEN) console.warn('ℹ  Bot Discord non configuré (DISCORD_BOT_TOKEN) : pas de notifications ni de rôles automatiques.');
if (!ADMIN_IDS.size) console.warn('⚠  ADMIN_DISCORD_IDS vide : personne ne pourra accéder à l\'administration.');

// ---------- Base de données ----------
fs.mkdirSync(path.join(__dirname, 'data'), { recursive: true });
const db = new DatabaseSync(path.join(__dirname, 'data', 'recrutement.db'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (discord_id TEXT PRIMARY KEY, username TEXT NOT NULL, avatar_url TEXT NOT NULL, last_login INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, discord_id TEXT NOT NULL REFERENCES users(discord_id), csrf TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS oauth_states (state TEXT PRIMARY KEY, next TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  discord_id TEXT NOT NULL, username TEXT NOT NULL, avatar_url TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('animateur','helper','moderateur')),
  answers TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','refused')),
  note TEXT NOT NULL DEFAULT '',
  submit_key TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_per_user ON applications(discord_id) WHERE status = 'pending';
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);
const getSetting = (k, d) => { const r = db.prepare('SELECT value FROM settings WHERE key=?').get(k); return r ? r.value : d; };
const setSetting = (k, v) => db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v));
const roleOpen = (r) => getSetting('open_' + r, '1') === '1';
const getPublicSettings = () => ({ open: Object.fromEntries(Object.keys(ROLES).map((r) => [r, roleOpen(r)])), message: getSetting('message', '') });

setInterval(() => {
  const now = Date.now();
  db.prepare('DELETE FROM sessions WHERE expires < ?').run(now);
  db.prepare('DELETE FROM oauth_states WHERE expires < ?').run(now);
  for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
}, 10 * 60 * 1000).unref();

// ---------- Utilitaires ----------
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const rand = (n = 32) => crypto.randomBytes(n).toString('hex');
const hits = new Map();
function limited(key, max, windowMs) {
  const now = Date.now();
  let h = hits.get(key);
  if (!h || h.reset < now) { h = { n: 0, reset: now + windowMs }; hits.set(key, h); }
  return ++h.n > max;
}
const clientIp = (req) => (TRUST_PROXY && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || '?';

function parseCookies(req) {
  const o = {};
  for (const p of (req.headers.cookie || '').split(';')) {
    const i = p.indexOf('=');
    if (i > 0) { try { o[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); } catch { /* ignoré */ } }
  }
  return o;
}
function setCookie(res, name, value, maxAgeSec) {
  const c = `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${SECURE ? '; Secure' : ''}`;
  const prev = res.getHeader('Set-Cookie') || [];
  res.setHeader('Set-Cookie', [].concat(prev, c));
}
const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' https://cdn.discordapp.com data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  ...(SECURE ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}),
};
function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...SEC_HEADERS, ...extra });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
const json = (res, status, obj) => send(res, status, obj);
const err = (res, status, message) => json(res, status, { error: message });
const redirect = (res, to) => { res.writeHead(302, { Location: to, ...SEC_HEADERS, 'Cache-Control': 'no-store' }); res.end(); };
const notFound = (res) => send(res, 404, '<!doctype html><meta charset="utf-8"><title>404</title><h1>404 — Page introuvable</h1>', 'text/html; charset=utf-8');

async function readJson(req) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > 120 * 1024) throw Object.assign(new Error('too big'), { code: 413 }); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw Object.assign(new Error('bad json'), { code: 400 }); }
}

// ---------- Sessions / droits ----------
function getSession(req) {
  const t = parseCookies(req).snc_sid;
  if (!t || !/^[a-f0-9]{64}$/.test(t)) return null;
  const s = db.prepare('SELECT s.csrf, s.expires, u.discord_id, u.username, u.avatar_url FROM sessions s JOIN users u USING(discord_id) WHERE s.token_hash=?').get(sha(t));
  if (!s || s.expires < Date.now()) return null;
  return { csrf: s.csrf, id: s.discord_id, username: s.username, avatar: s.avatar_url, isAdmin: ADMIN_IDS.has(s.discord_id) };
}
// Vérification de l'origine + jeton CSRF pour toute requête qui modifie des données.
function checkCsrf(req, sess) {
  const origin = req.headers.origin;
  if (origin && origin !== BASE_URL) return false;
  return !!sess && typeof req.headers['x-csrf-token'] === 'string' && req.headers['x-csrf-token'] === sess.csrf;
}
const pendingCount = () => db.prepare("SELECT COUNT(*) c FROM applications WHERE status='pending'").get().c;

// ---------- Discord OAuth2 ----------
function avatarUrl(u) {
  if (u.avatar) return `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.${u.avatar.startsWith('a_') ? 'gif' : 'png'}?size=128`;
  return `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(u.id) >> 22n) % 6n)}.png`;
}
const NEXT_OK = new Set(['/', '/postuler', '/postuler/animateur', '/postuler/helper', '/postuler/moderateur']);

async function authStart(req, res, url) {
  if (!CLIENT_ID || !CLIENT_SECRET) return send(res, 503, '<!doctype html><meta charset="utf-8"><h1>Connexion Discord non configurée</h1><p>Renseigne DISCORD_CLIENT_ID et DISCORD_CLIENT_SECRET dans le fichier .env.</p>', 'text/html; charset=utf-8');
  const next = NEXT_OK.has(url.searchParams.get('next')) ? url.searchParams.get('next') : '/postuler';
  const state = rand(24);
  db.prepare('INSERT INTO oauth_states(state,next,expires) VALUES(?,?,?)').run(state, next, Date.now() + 10 * 60 * 1000);
  setCookie(res, 'snc_state', state, 600);
  const q = new URLSearchParams({ client_id: CLIENT_ID, redirect_uri: REDIRECT_URI, response_type: 'code', scope: 'identify', state, prompt: 'consent' });
  redirect(res, 'https://discord.com/oauth2/authorize?' + q);
}
async function authCallback(req, res, url) {
  const state = url.searchParams.get('state'), code = url.searchParams.get('code');
  const cookieState = parseCookies(req).snc_state;
  const row = state && db.prepare('SELECT next, expires FROM oauth_states WHERE state=?').get(state);
  if (state) db.prepare('DELETE FROM oauth_states WHERE state=?').run(state);
  setCookie(res, 'snc_state', '', 0);
  if (url.searchParams.get('error')) return redirect(res, '/?erreur=refuse');
  if (!code || !row || row.expires < Date.now() || state !== cookieState) return redirect(res, '/?erreur=auth');
  try {
    const tr = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URI }),
    });
    if (!tr.ok) throw new Error('token ' + tr.status);
    const { access_token } = await tr.json();
    const ur = await fetch('https://discord.com/api/users/@me', { headers: { Authorization: 'Bearer ' + access_token } });
    if (!ur.ok) throw new Error('user ' + ur.status);
    const u = await ur.json();
    // On ne garde que : identifiant, pseudo, avatar. Le jeton d'accès n'est jamais stocké (et révoqué aussitôt).
    fetch('https://discord.com/api/oauth2/token/revoke', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, token: access_token }),
    }).catch(() => {});
    if (!/^\d{5,25}$/.test(String(u.id))) throw new Error('id invalide');
    const username = String(u.global_name || u.username || 'Inconnu').slice(0, 64);
    db.prepare('INSERT INTO users(discord_id,username,avatar_url,last_login) VALUES(?,?,?,?) ON CONFLICT(discord_id) DO UPDATE SET username=excluded.username, avatar_url=excluded.avatar_url, last_login=excluded.last_login')
      .run(u.id, username, avatarUrl(u), Date.now());
    const token = rand(32);
    db.prepare('INSERT INTO sessions(token_hash,discord_id,csrf,expires) VALUES(?,?,?,?)').run(sha(token), u.id, rand(24), Date.now() + SESSION_TTL);
    setCookie(res, 'snc_sid', token, SESSION_TTL / 1000);
    redirect(res, row.next);
  } catch (e) {
    console.error('OAuth error:', e.message);
    redirect(res, '/?erreur=auth');
  }
}

// ---------- Validation d'une candidature ----------
function validateAnswers(role, raw) {
  const out = []; const errors = {};
  if (!raw || typeof raw !== 'object') return { errors: { _: 'Réponses manquantes.' } };
  for (const sec of QUESTIONS[role]) for (const q of sec.questions) {
    let v = raw[q.id];
    v = typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim() : (typeof v === 'number' ? String(v) : '');
    if (!v) { if (q.required) errors[q.id] = 'Ce champ est obligatoire.'; out.push({ s: sec.title, q: q.label, a: '' }); continue; }
    if (q.type === 'number') {
      const n = Number(v);
      if (!/^\d{1,3}$/.test(v) || n < q.min || n > q.max) { errors[q.id] = `Entre un nombre valide (${q.min} à ${q.max}).`; continue; }
    } else if (q.type === 'yesno') {
      if (v !== 'Oui' && v !== 'Non') { errors[q.id] = 'Réponds par Oui ou Non.'; continue; }
    } else if (v.length > q.max) { errors[q.id] = `Maximum ${q.max} caractères.`; continue; }
    out.push({ s: sec.title, q: q.label, a: v });
  }
  return { answers: out, errors };
}

// ---------- Bot Discord (API REST) ----------
async function bot(method, p, body) {
  const r = await fetch(DISCORD_API + p, {
    method, signal: AbortSignal.timeout(8000),
    headers: { Authorization: 'Bot ' + BOT_TOKEN, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`Discord ${method} ${p.replace(/\d{5,}/g, 'ID')} -> ${r.status}`);
  return r.status === 204 ? null : r.json().catch(() => null);
}
const botReady = () => !!BOT_TOKEN;
async function notifyStaff(app) {
  if (!botReady() || !STAFF_CHANNEL_ID) return;
  try {
    await bot('POST', `/channels/${STAFF_CHANNEL_ID}/messages`, {
      allowed_mentions: { parse: [] },
      embeds: [{
        title: '📥 Nouvelle candidature', color: 0xe60012, timestamp: new Date(app.created).toISOString(),
        description: `<@${app.discordId}> (**${app.username}**) postule pour le poste de **${ROLES[app.role].label}**.\n[Ouvrir dans l'administration](${BASE_URL}/administration#/candidature/${app.id})`,
        thumbnail: { url: app.avatar },
      }],
    });
  } catch (e) { console.error('Bot notifyStaff:', e.message); }
}
// Appelé quand une candidature passe à « acceptée » ou « refusée ». Renvoie un résumé affiché à l'admin.
async function onDecision(row, status) {
  const res = { dm: null, role: null };
  if (!botReady()) return res;
  const label = ROLES[row.role].label;
  if (status === 'accepted' && GUILD_ID && ROLE_IDS[row.role]) {
    try { await bot('PUT', `/guilds/${GUILD_ID}/members/${row.discord_id}/roles/${ROLE_IDS[row.role]}`); res.role = 'ok'; }
    catch (e) { res.role = 'échec'; console.error('Bot rôle:', e.message); }
  }
  const text = status === 'accepted'
    ? `🎉 Félicitations ! Ta candidature pour le poste de **${label}** au SUPER NINTENDO CLUB (FR) a été **acceptée**. Un membre de la direction te contactera bientôt.`
    : `Bonjour, merci de l'intérêt que tu portes au SUPER NINTENDO CLUB (FR). Après étude, ta candidature pour le poste de **${label}** n'a malheureusement pas été retenue cette fois-ci. Tu pourras retenter ta chance plus tard.`;
  try {
    const ch = await bot('POST', '/users/@me/channels', { recipient_id: row.discord_id });
    await bot('POST', `/channels/${ch.id}/messages`, { content: text, allowed_mentions: { parse: [] } });
    res.dm = 'ok';
  } catch (e) { res.dm = 'échec'; console.error('Bot MP:', e.message); }
  return res;
}

// ---------- Routes API ----------
async function api(req, res, url) {
  const p = url.pathname, m = req.method;
  const ip = clientIp(req);
  if (limited('api:' + ip, 240, 60 * 1000)) return err(res, 429, 'Trop de requêtes. Réessaie dans une minute.');
  const sess = getSession(req);
  if (m !== 'GET' && m !== 'HEAD' && !checkCsrf(req, sess)) return err(res, 403, 'Requête refusée (session expirée ? recharge la page).');

  // ----- Administration : tout est protégé côté serveur. Réponse 404 pour les non-admins (on ne révèle rien).
  if (p.startsWith('/api/admin/')) {
    if (!sess || !sess.isAdmin) return notFound(res);
    return adminApi(req, res, url, sess);
  }

  if (p === '/api/me' && m === 'GET') {
    const pending = sess && db.prepare("SELECT role, created_at FROM applications WHERE discord_id=? AND status='pending'").get(sess.id);
    return json(res, 200, {
      user: sess ? { id: sess.id, username: sess.username, avatar: sess.avatar } : null,
      csrf: sess ? sess.csrf : null,
      isAdmin: !!(sess && sess.isAdmin),
      pendingCount: sess && sess.isAdmin ? pendingCount() : undefined,
      myPending: pending || null,
      settings: getPublicSettings(),
      roles: ROLES,
    });
  }
  if (p === '/api/logout' && m === 'POST') {
    const t = parseCookies(req).snc_sid;
    if (t) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha(t));
    setCookie(res, 'snc_sid', '', 0);
    return json(res, 200, { ok: true });
  }
  const qm = p.match(/^\/api\/questions\/(animateur|helper|moderateur)$/);
  if (qm && m === 'GET') {
    if (!sess) return err(res, 401, 'Connecte-toi avec Discord.');
    return json(res, 200, { role: qm[1], label: ROLES[qm[1]].label, sections: QUESTIONS[qm[1]] });
  }
  if (p === '/api/applications' && m === 'POST') {
    if (!sess) return err(res, 401, 'Connecte-toi avec Discord pour postuler.');
    if (limited('submit:' + ip, 30, 15 * 60 * 1000) || limited('submit-u:' + sess.id, 8, 15 * 60 * 1000)) return err(res, 429, 'Trop de tentatives. Réessaie plus tard.');
    let body;
    try { body = await readJson(req); } catch (e) { return err(res, e.code || 400, 'Requête invalide.'); }
    if (body.website) return json(res, 200, { ok: true }); // champ piège pour robots : on fait semblant
    const role = String(body.role || '');
    if (!ROLES[role]) return err(res, 400, 'Poste inconnu.');
    if (!roleOpen(role)) return err(res, 403, 'Les candidatures pour ce poste sont actuellement fermées.');
    const key = String(body.submitKey || '');
    if (!/^[a-zA-Z0-9-]{16,64}$/.test(key)) return err(res, 400, 'Requête invalide.');
    const { answers, errors } = validateAnswers(role, body.answers);
    if (errors && Object.keys(errors).length) return json(res, 422, { error: 'Certaines réponses sont manquantes ou invalides.', fields: errors });
    try {
      const now = Date.now();
      const ins = db.prepare('INSERT INTO applications(discord_id,username,avatar_url,role,answers,submit_key,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
        .run(sess.id, sess.username, sess.avatar, role, JSON.stringify(answers), key, now, now);
      notifyStaff({ id: Number(ins.lastInsertRowid), discordId: sess.id, username: sess.username, avatar: sess.avatar, role, created: now });
    } catch (e) {
      if (/UNIQUE/.test(String(e.message))) {
        const dup = db.prepare('SELECT 1 FROM applications WHERE submit_key=? AND discord_id=?').get(key, sess.id);
        if (dup) return json(res, 200, { ok: true, duplicate: true }); // double clic : déjà enregistrée
        return err(res, 409, 'Tu as déjà une candidature en attente. Attends qu\'elle soit étudiée avant d\'en déposer une autre.');
      }
      console.error(e); return err(res, 500, 'Erreur serveur.');
    }
    return json(res, 201, { ok: true });
  }
  return notFound(res);
}

function formatApp(r, withAnswers) {
  const o = { id: r.id, discordId: r.discord_id, username: r.username, avatar: r.avatar_url, role: r.role, roleLabel: ROLES[r.role].label, status: r.status, createdAt: r.created_at, updatedAt: r.updated_at };
  if (withAnswers) { o.answers = JSON.parse(r.answers); o.note = r.note; }
  return o;
}
async function adminApi(req, res, url, sess) {
  const p = url.pathname, m = req.method;
  if (p === '/api/admin/stats' && m === 'GET') {
    const c = (where, ...a) => db.prepare('SELECT COUNT(*) c FROM applications ' + where).get(...a).c;
    return json(res, 200, {
      total: c(''), animateur: c('WHERE role=?', 'animateur'), helper: c('WHERE role=?', 'helper'), moderateur: c('WHERE role=?', 'moderateur'),
      pending: c('WHERE status=?', 'pending'), accepted: c('WHERE status=?', 'accepted'), refused: c('WHERE status=?', 'refused'),
    });
  }
  if (p === '/api/admin/applications' && m === 'GET') {
    const role = url.searchParams.get('role'), status = url.searchParams.get('status');
    const w = [], a = [];
    if (role) { if (!ROLES[role]) return err(res, 400, 'Filtre invalide.'); w.push('role=?'); a.push(role); }
    if (status) { if (!STATUSES.includes(status)) return err(res, 400, 'Filtre invalide.'); w.push('status=?'); a.push(status); }
    const rows = db.prepare('SELECT * FROM applications' + (w.length ? ' WHERE ' + w.join(' AND ') : '') + ' ORDER BY created_at DESC LIMIT 1000').all(...a);
    return json(res, 200, { applications: rows.map((r) => formatApp(r, false)), pendingCount: pendingCount() });
  }
  const im = p.match(/^\/api\/admin\/applications\/(\d{1,10})(\/status|\/note)?$/);
  if (im) {
    const id = Number(im[1]);
    const row = db.prepare('SELECT * FROM applications WHERE id=?').get(id);
    if (!row) return err(res, 404, 'Candidature introuvable.');
    if (!im[2] && m === 'GET') return json(res, 200, formatApp(row, true));
    if (!im[2] && m === 'DELETE') { db.prepare('DELETE FROM applications WHERE id=?').run(id); return json(res, 200, { ok: true, pendingCount: pendingCount() }); }
    if (im[2] && m === 'PATCH') {
      let body; try { body = await readJson(req); } catch (e) { return err(res, e.code || 400, 'Requête invalide.'); }
      if (im[2] === '/status') {
        if (!STATUSES.includes(body.status)) return err(res, 400, 'Statut invalide.');
        try { db.prepare('UPDATE applications SET status=?, updated_at=? WHERE id=?').run(body.status, Date.now(), id); }
        catch { return err(res, 409, 'Ce candidat a déjà une autre candidature en attente.'); }
        const botResult = row.status !== body.status && body.status !== 'pending' ? await onDecision(row, body.status) : null;
        return json(res, 200, { ok: true, pendingCount: pendingCount(), bot: botResult });
      } else {
        const note = String(body.note ?? '').slice(0, 4000);
        db.prepare('UPDATE applications SET note=?, updated_at=? WHERE id=?').run(note, Date.now(), id);
      }
      return json(res, 200, { ok: true, pendingCount: pendingCount() });
    }
  }
  if (p === '/api/admin/settings') {
    if (m === 'GET') return json(res, 200, { ...getPublicSettings(), adminIds: [...ADMIN_IDS] });
    if (m === 'PUT') {
      let body; try { body = await readJson(req); } catch (e) { return err(res, e.code || 400, 'Requête invalide.'); }
      for (const r of Object.keys(ROLES)) if (body.open && typeof body.open[r] === 'boolean') setSetting('open_' + r, body.open[r] ? '1' : '0');
      if (typeof body.message === 'string') setSetting('message', body.message.slice(0, 300));
      return json(res, 200, getPublicSettings());
    }
  }
  return notFound(res);
}

// ---------- Fichiers statiques ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
function serveFile(res, dir, rel, cache) {
  const file = path.normalize(path.join(dir, rel));
  if (!file.startsWith(dir + path.sep)) return notFound(res);
  fs.readFile(file, (e, data) => {
    if (e) return notFound(res);
    send(res, 200, data, MIME[path.extname(file)] || 'application/octet-stream', { 'Cache-Control': cache ? 'public, max-age=3600' : 'no-store' });
  });
}
const PUBLIC = path.join(__dirname, 'public'), PRIVATE = path.join(__dirname, 'private');
const PAGES = /^\/(postuler(\/(animateur|helper|moderateur))?)?$/;

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, BASE_URL);
    const p = url.pathname;
    if (p.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return err(res, 405, 'Méthode non autorisée.');
    if (p === '/auth/discord') { if (limited('auth:' + clientIp(req), 20, 10 * 60 * 1000)) return err(res, 429, 'Trop de tentatives.'); return await authStart(req, res, url); }
    if (p === '/auth/callback') return await authCallback(req, res, url);

    // Espace administration : réservé aux identifiants listés dans ADMIN_DISCORD_IDS (vérifié ici, côté serveur).
    if (p === '/administration' || p.startsWith('/administration/')) {
      const sess = getSession(req);
      if (!sess || !sess.isAdmin) return notFound(res);
      const rel = p === '/administration' || p === '/administration/' ? 'admin.html' : p.slice('/administration/'.length);
      if (!['admin.html', 'admin.js', 'admin.css'].includes(rel)) return notFound(res);
      return serveFile(res, PRIVATE, rel, false);
    }
    if (PAGES.test(p)) return serveFile(res, PUBLIC, 'index.html', false);
    if (p === '/') return serveFile(res, PUBLIC, 'index.html', false);
    return serveFile(res, PUBLIC, decodeURIComponent(p).replace(/^\/+/, ''), true);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) err(res, 500, 'Erreur serveur.');
  }
});
server.listen(PORT, () => console.log(`✔ supernintendoclubrecrutement : ${BASE_URL} (port ${PORT})`));
if (process.env.DISCORD_BOT_TOKEN) require('./bot').start(process.env.DISCORD_BOT_TOKEN); // met le bot en ligne
