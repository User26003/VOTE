'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const QRCode = require('qrcode');

const PORT = Number(process.env.PORT) || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin';
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data', 'state.json');
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const ORGANISATEUR = process.env.ORGANISATEUR || '';
const CONTACT = process.env.CONTACT || '';
const IS_PROD = process.env.NODE_ENV === 'production';

if (IS_PROD && (!process.env.ADMIN_PASSWORD || ADMIN_PASSWORD.length < 10)) {
  console.error('ADMIN_PASSWORD doit être défini (10 caractères minimum) en production.');
  process.exit(1);
}

let state = {
  eventName: 'Battle Dance Bénin',
  battles: [],
  currentId: null,
  showLive: false,
  requireCode: false,
  codes: {},
  vidCode: {},
  secret: null,
};

try {
  state = Object.assign(state, JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')));
  console.log('État restauré depuis', DATA_FILE);
} catch (e) {
  if (e.code !== 'ENOENT') {
    console.error('Fichier de sauvegarde illisible :', e.message);
    process.exit(1);
  }
}
if (!state.secret) state.secret = crypto.randomBytes(32).toString('hex');

const has = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);

let saveTimer = null;
function saveSync() {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state));
  fs.renameSync(tmp, DATA_FILE);
}
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const tmp = DATA_FILE + '.tmp';
    fs.mkdir(path.dirname(DATA_FILE), { recursive: true }, () => {
      fs.writeFile(tmp, JSON.stringify(state), (err) => {
        if (err) return console.error('Sauvegarde impossible :', err.message);
        fs.rename(tmp, DATA_FILE, (e) => { if (e) console.error('Sauvegarde impossible :', e.message); });
      });
    });
  }, 1000);
}
scheduleSave();

const current = () => state.battles.find((b) => b.id === state.currentId) || null;
const keyOf = (b) => b.id + ':' + b.round;

const publicClients = new Set();
const adminClients = new Set();

function publicState() {
  const b = current();
  let battle = null;
  if (b) {
    const showScores = b.status === 'revealed' || (state.showLive && b.status !== 'pending');
    battle = {
      id: b.id, key: keyOf(b), label: b.label, a: b.a, b: b.b,
      status: b.status, endsAt: b.endsAt,
      total: b.votes.a + b.votes.b,
      votes: showScores ? b.votes : null,
    };
  }
  return { eventName: state.eventName, requireCode: state.requireCode, battle, now: Date.now(), online: publicClients.size };
}

function adminState() {
  const codes = Object.keys(state.codes);
  return {
    eventName: state.eventName, currentId: state.currentId,
    showLive: state.showLive, requireCode: state.requireCode,
    codesTotal: codes.length, codesUsed: codes.filter((c) => state.codes[c]).length,
    online: publicClients.size, now: Date.now(),
    battles: state.battles.map(({ voters, ...rest }) => rest),
  };
}

function send(res, event, data) {
  res.write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n');
}

function broadcast() {
  const pub = 'event: state\ndata: ' + JSON.stringify(publicState()) + '\n\n';
  for (const res of publicClients) res.write(pub);
  if (adminClients.size) {
    const adm = 'event: state\ndata: ' + JSON.stringify(adminState()) + '\n\n';
    for (const res of adminClients) res.write(adm);
  }
}

let broadcastPending = false;
function scheduleBroadcast() {
  if (broadcastPending) return;
  broadcastPending = true;
  setTimeout(() => { broadcastPending = false; broadcast(); }, publicClients.size > 5000 ? 500 : 200);
}

setInterval(() => {
  for (const res of publicClients) res.write(': ping\n\n');
  for (const res of adminClients) res.write(': ping\n\n');
}, 20000);

function openSSE(req, res, set) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 2000\n\n');
  set.add(res);
  req.on('close', () => { set.delete(res); if (set === publicClients) scheduleBroadcast(); });
}

let closeTimer = null;
function armTimer(b) {
  clearTimeout(closeTimer);
  if (b && b.status === 'open' && b.endsAt) {
    closeTimer = setTimeout(() => closeBattle(b), Math.max(0, b.endsAt - Date.now()));
  }
}
function closeBattle(b) {
  if (b.status !== 'open') return;
  clearTimeout(closeTimer);
  b.status = 'closed';
  b.endsAt = null;
  scheduleSave();
  broadcast();
}
armTimer(current());

const clean = (s, max) => String(s == null ? '' : s).trim().slice(0, max);

function adminAction(a) {
  const b = a.id ? state.battles.find((x) => x.id === a.id) : null;
  const needBattle = () => { if (!b) throw new Error('Battle introuvable'); };
  switch (a.type) {
    case 'setEvent':
      state.eventName = clean(a.name, 60) || state.eventName;
      break;
    case 'setShowLive':
      state.showLive = !!a.value;
      break;
    case 'setRequireCode':
      state.requireCode = !!a.value;
      break;
    case 'addBattle': {
      const na = clean(a.a, 40), nb = clean(a.b, 40);
      if (!na || !nb) throw new Error('Les deux noms sont obligatoires');
      if (state.battles.length >= 500) throw new Error('Nombre maximal de battles atteint');
      state.battles.push({
        id: crypto.randomBytes(4).toString('hex'), round: 1, label: clean(a.label, 60),
        a: na, b: nb, status: 'pending', endsAt: null, votes: { a: 0, b: 0 }, voters: {},
      });
      break;
    }
    case 'deleteBattle':
      needBattle();
      if (state.currentId === b.id) { state.currentId = null; clearTimeout(closeTimer); }
      state.battles = state.battles.filter((x) => x.id !== b.id);
      break;
    case 'select': {
      needBattle();
      const cur = current();
      if (cur && cur.id !== b.id && cur.status === 'open') closeBattle(cur);
      state.currentId = b.id;
      break;
    }
    case 'open': {
      needBattle();
      if (b.status !== 'pending') throw new Error('Ce battle a déjà été voté : utilisez « Revote »');
      const cur = current();
      if (cur && cur.id !== b.id && cur.status === 'open') closeBattle(cur);
      const d = Math.min(Math.max(Number(a.duration) || 0, 0), 3600);
      state.currentId = b.id;
      b.status = 'open';
      b.endsAt = d ? Date.now() + d * 1000 : null;
      armTimer(b);
      break;
    }
    case 'close':
      needBattle();
      closeBattle(b);
      break;
    case 'reveal':
      needBattle();
      if (b.status !== 'closed') throw new Error('Fermez le vote avant de révéler');
      b.status = 'revealed';
      break;
    case 'reset':
      needBattle();
      if (state.currentId === b.id) clearTimeout(closeTimer);
      b.round += 1; b.status = 'pending'; b.endsAt = null;
      b.votes = { a: 0, b: 0 }; b.voters = {};
      break;
    case 'generateCodes': {
      const n = Math.min(Math.max(Math.floor(Number(a.count)) || 0, 1), 20000);
      if (Object.keys(state.codes).length + n > 100000) throw new Error('Nombre maximal de codes atteint (100 000)');
      const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      for (let i = 0; i < n; i++) {
        let c;
        do {
          c = Array.from(crypto.randomBytes(6), (x) => alphabet[x % 32]).join('');
        } while (has(state.codes, c));
        state.codes[c] = null;
      }
      break;
    }
    case 'clearCodes':
      state.codes = {}; state.vidCode = {};
      break;
    default:
      throw new Error('Action inconnue');
  }
  scheduleSave();
  broadcast();
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const PUBLIC_DIR = path.join(__dirname, 'public');
const pages = {};
for (const p of ['vote', 'ecran', 'admin', 'confidentialite', 'cgu']) {
  pages[p] = fs.readFileSync(path.join(PUBLIC_DIR, p + '.html'), 'utf8');
}
const assets = {
  '/js/vote.js': 'text/javascript; charset=utf-8',
  '/js/ecran.js': 'text/javascript; charset=utf-8',
  '/js/admin.js': 'text/javascript; charset=utf-8',
  '/js/print.js': 'text/javascript; charset=utf-8',
  '/favicon.svg': 'image/svg+xml',
  '/og.jpg': 'image/jpeg',
};
const assetData = {};
for (const p of Object.keys(assets)) assetData[p] = fs.readFileSync(path.join(PUBLIC_DIR, p));

const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
  "connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

function isHttps(req) {
  if (TRUST_PROXY) return String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
  return !!req.socket.encrypted;
}
function securityHeaders(req, res) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (isHttps(req)) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
}

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function html(res, body, headers) {
  res.writeHead(200, Object.assign({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }, headers));
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 4096) { reject(new Error('Requête trop grande')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        resolve(v && typeof v === 'object' ? v : {});
      } catch (_) { reject(new Error('JSON invalide')); }
    });
    req.on('error', reject);
  });
}
function cookie(req, name) {
  const m = new RegExp('(?:^|;\\s*)' + name + '=([^;]+)').exec(req.headers.cookie || '');
  return m ? m[1] : null;
}
const sign = (v) => crypto.createHmac('sha256', state.secret).update(v).digest('hex').slice(0, 24);
function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function getVid(req) {
  const m = /^([a-f0-9]{32})\.([a-f0-9]{24})$/.exec(cookie(req, 'vid') || '');
  return m && safeEqual(sign(m[1]), m[2]) ? m[1] : null;
}
function cookieAttrs(req) {
  return '; Path=/; HttpOnly' + (isHttps(req) ? '; Secure' : '');
}
function clientIp(req) {
  if (TRUST_PROXY && req.headers['x-forwarded-for']) return String(req.headers['x-forwarded-for']).split(',')[0].trim();
  return req.socket.remoteAddress || '';
}
function baseUrl(req) {
  if (PUBLIC_URL) return PUBLIC_URL;
  return (isHttps(req) ? 'https' : 'http') + '://' + req.headers.host;
}
const hasCode = (vid) => has(state.vidCode, vid);

const limits = new Map();
function limited(key, max, windowMs) {
  const now = Date.now();
  let e = limits.get(key);
  if (!e || e.reset < now) { e = { n: 0, reset: now + windowMs }; limits.set(key, e); }
  return e.n >= max;
}
function hit(key) { const e = limits.get(key); if (e) e.n += 1; }
setInterval(() => {
  const now = Date.now();
  for (const [k, e] of limits) if (e.reset < now) limits.delete(k);
  for (const [t, exp] of sessions) if (exp < now) sessions.delete(t);
}, 60000).unref();

const SESSION_MS = 24 * 3600 * 1000;
const sessions = new Map();
function isAdmin(req) {
  const t = cookie(req, 'adm');
  const exp = t && sessions.get(t);
  return !!exp && exp > Date.now();
}
function passwordOk(pw) {
  const a = crypto.createHash('sha256').update(String(pw || '')).digest();
  const b = crypto.createHash('sha256').update(ADMIN_PASSWORD).digest();
  return crypto.timingSafeEqual(a, b);
}

const PRINT_HEAD = (title) => `<!doctype html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><title>${esc(title)}</title><style>
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#000;background:#fff}
.bar{padding:12px 16px;background:#f1f1f5;display:flex;gap:10px;align-items:center;flex-wrap:wrap;font-size:14px}
.bar button,.bar a{font:inherit;font-weight:700;padding:8px 14px;border-radius:8px;border:1px solid #999;background:#fff;color:#000;text-decoration:none;cursor:pointer}
.bar a.on{background:#ffd23f}
.sheet{display:grid;grid-template-columns:repeat(var(--cols),1fr);gap:0;padding:8mm}
.c2{--cols:2}.c3{--cols:3}.c4{--cols:4}.c5{--cols:5}
.t{border:1px dashed #999;padding:4mm 3mm;text-align:center;break-inside:avoid;page-break-inside:avoid}
.t .e{font-weight:800;font-size:11pt;text-transform:uppercase;letter-spacing:.04em;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.t svg{width:100%;max-width:42mm;height:auto;display:block;margin:2mm auto}
.t .c{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:14pt;font-weight:700;letter-spacing:.18em}
.t .h{font-size:8pt;color:#333;margin-top:1mm}
.t.used{opacity:.35}
.poster{text-align:center;padding:10mm}.poster h1{font-size:34pt;text-transform:uppercase;margin:6mm 0 0}
.poster .big{font-size:24pt;font-weight:800;margin:4mm 0}.pqr svg{width:150mm;max-width:90vw;height:auto}
.poster .link{font-size:20pt;font-weight:700;word-break:break-all}
@page{margin:6mm}@media print{.bar{display:none}.sheet{padding:0}}
</style><script src="/js/print.js" defer></script></head><body>`;

const TICKETS_PER_PAGE = 300;
async function ticketsPage(req, url) {
  const cols = Math.min(Math.max(Number(url.searchParams.get('cols')) || 3, 2), 5);
  const onlyFree = url.searchParams.get('libres') === '1';
  const all = Object.keys(state.codes).filter((c) => !onlyFree || !state.codes[c]);
  const pageCount = Math.max(1, Math.ceil(all.length / TICKETS_PER_PAGE));
  const page = Math.min(Math.max(Number(url.searchParams.get('page')) || 1, 1), pageCount);
  const slice = all.slice((page - 1) * TICKETS_PER_PAGE, page * TICKETS_PER_PAGE);
  const base = baseUrl(req);
  const svgs = await Promise.all(slice.map((c) => QRCode.toString(`${base}/?c=${c}`, { type: 'svg', margin: 0 })));
  const q = (o) => '/api/admin/billets?' + new URLSearchParams(Object.assign(
    { cols, page, libres: onlyFree ? '1' : '0' }, o)).toString();
  const ev = esc(state.eventName);
  const first = all.length ? (page - 1) * TICKETS_PER_PAGE + 1 : 0;
  let h = PRINT_HEAD('Billets QR') + `<div class="bar"><button type="button" data-print>Imprimer ce lot</button>
<span>${all.length} billets · lot ${page} / ${pageCount} (billets ${first} à ${(page - 1) * TICKETS_PER_PAGE + slice.length})</span>
${page > 1 ? `<a href="${esc(q({ page: page - 1 }))}">Lot précédent</a>` : ''}
${page < pageCount ? `<a href="${esc(q({ page: page + 1 }))}">Lot suivant</a>` : ''}
<span>Par ligne :</span>${[2, 3, 4, 5].map((n) => `<a href="${esc(q({ cols: n }))}"${n === cols ? ' class="on"' : ''}>${n}</a>`).join('')}
<a href="${esc(q({ libres: onlyFree ? '0' : '1', page: 1 }))}">${onlyFree ? 'Afficher tous les codes' : 'Masquer les codes déjà utilisés'}</a>
<span>Liens vers : <b>${esc(base)}</b></span></div>`;
  if (!all.length) h += '<p style="padding:24px">Aucun code : générez-en d’abord dans la régie.</p>';
  h += `<div class="sheet c${cols}">`;
  slice.forEach((c, i) => {
    h += `<div class="t${state.codes[c] ? ' used' : ''}"><div class="e">${ev}</div>${svgs[i]}<div class="c">${c}</div><div class="h">Scannez pour voter · 1 billet = 1 téléphone</div></div>`;
  });
  return h + '</div></body></html>';
}

function legalPage(name) {
  return pages[name]
    .replace(/\{\{EVENT\}\}/g, esc(state.eventName))
    .replace(/\{\{ORGANISATEUR\}\}/g, esc(ORGANISATEUR || "l'organisateur de l'événement"))
    .replace(/\{\{CONTACT\}\}/g, esc(CONTACT || "l'adresse indiquée par l'organisateur sur place"));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const route = req.method + ' ' + url.pathname;
  securityHeaders(req, res);
  try {
    if (req.method === 'GET' && has(assets, url.pathname)) {
      res.writeHead(200, { 'Content-Type': assets[url.pathname], 'Cache-Control': 'public, max-age=300' });
      return res.end(assetData[url.pathname]);
    }
    switch (route) {
      case 'GET /': {
        const headers = {};
        if (!getVid(req)) {
          const id = crypto.randomBytes(16).toString('hex');
          headers['Set-Cookie'] = `vid=${id}.${sign(id)}; Max-Age=31536000; SameSite=Lax${cookieAttrs(req)}`;
        }
        return html(res, pages.vote.replace(/\{\{BASE\}\}/g, esc(baseUrl(req))), headers);
      }
      case 'GET /ecran': return html(res, pages.ecran);
      case 'GET /admin': return html(res, pages.admin);
      case 'GET /confidentialite': return html(res, legalPage('confidentialite'));
      case 'GET /cgu': return html(res, legalPage('cgu'));
      case 'GET /healthz': return json(res, 200, { ok: true });

      case 'GET /events': {
        const vid = getVid(req);
        const b = current();
        openSSE(req, res, publicClients);
        send(res, 'me', {
          needCode: state.requireCode && !(vid && hasCode(vid)),
          key: b ? keyOf(b) : null,
          vote: (b && vid && has(b.voters, vid)) ? b.voters[vid] : null,
        });
        send(res, 'state', publicState());
        scheduleBroadcast();
        return;
      }

      case 'GET /qr.svg': {
        const svg = await QRCode.toString(baseUrl(req) + '/', { type: 'svg', margin: 1 });
        res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-cache' });
        return res.end(svg);
      }
      case 'GET /api/info':
        return json(res, 200, { url: baseUrl(req) + '/' });

      case 'POST /api/code': {
        const vid = getVid(req);
        if (!vid) return json(res, 400, { error: 'Activez les cookies puis rechargez la page' });
        const ipKey = 'code-ip:' + clientIp(req), vidKey = 'code-vid:' + vid;
        if (limited(vidKey, 10, 600000) || limited(ipKey, 300, 600000)) {
          return json(res, 429, { error: 'Trop de tentatives, réessayez dans quelques minutes' });
        }
        const body = await readBody(req);
        const code = String(body.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (!/^[A-Z0-9]{6}$/.test(code) || !has(state.codes, code)) {
          hit(vidKey); hit(ipKey);
          return json(res, 404, { error: 'Code invalide' });
        }
        if (state.codes[code] && state.codes[code] !== vid) {
          return json(res, 409, { error: 'Ce code est déjà utilisé sur un autre téléphone' });
        }
        if (!hasCode(vid)) {
          state.codes[code] = vid;
          state.vidCode[vid] = code;
          scheduleSave();
          scheduleBroadcast();
        }
        return json(res, 200, { ok: true });
      }

      case 'POST /api/vote': {
        const vid = getVid(req);
        if (!vid) return json(res, 400, { error: 'Activez les cookies puis rechargez la page' });
        const body = await readBody(req);
        const b = current();
        if (!b || body.key !== keyOf(b) || b.status !== 'open' || (b.endsAt && Date.now() > b.endsAt)) {
          return json(res, 409, { error: 'Le vote est fermé' });
        }
        if (body.choice !== 'a' && body.choice !== 'b') return json(res, 400, { error: 'Choix invalide' });
        if (state.requireCode && !hasCode(vid)) return json(res, 403, { error: 'Code de billet requis', needCode: true });
        if (has(b.voters, vid)) {
          return json(res, 409, { error: 'Vous avez déjà voté', choice: b.voters[vid] });
        }
        b.voters[vid] = body.choice;
        b.votes[body.choice] += 1;
        scheduleSave();
        scheduleBroadcast();
        return json(res, 200, { ok: true, choice: body.choice });
      }

      case 'POST /api/admin/login': {
        const ipKey = 'login:' + clientIp(req);
        if (limited(ipKey, 10, 600000)) return json(res, 429, { error: 'Trop de tentatives, réessayez dans 10 minutes' });
        const body = await readBody(req);
        if (!passwordOk(body.password)) { hit(ipKey); return json(res, 401, { error: 'Mot de passe incorrect' }); }
        const token = crypto.randomBytes(32).toString('hex');
        sessions.set(token, Date.now() + SESSION_MS);
        res.setHeader('Set-Cookie', `adm=${token}; Max-Age=${SESSION_MS / 1000}; SameSite=Strict${cookieAttrs(req)}`);
        return json(res, 200, { ok: true });
      }
      case 'POST /api/admin/logout': {
        const t = cookie(req, 'adm');
        if (t) sessions.delete(t);
        res.setHeader('Set-Cookie', `adm=; Max-Age=0; SameSite=Strict${cookieAttrs(req)}`);
        return json(res, 200, { ok: true });
      }
      case 'GET /api/admin/me':
        return json(res, 200, { ok: isAdmin(req) });
    }

    if (url.pathname.startsWith('/api/admin/')) {
      if (!isAdmin(req)) return json(res, 401, { error: 'Session expirée, reconnectez-vous' });
      switch (route) {
        case 'GET /api/admin/events':
          openSSE(req, res, adminClients);
          return send(res, 'state', adminState());

        case 'POST /api/admin/action': {
          if (req.headers['x-requested-with'] !== 'regie') return json(res, 403, { error: 'Requête refusée' });
          const body = await readBody(req);
          try { adminAction(body); } catch (e) { return json(res, 400, { error: e.message }); }
          return json(res, 200, { ok: true });
        }

        case 'GET /api/admin/billets':
          return html(res, await ticketsPage(req, url), { 'Cache-Control': 'no-store' });

        case 'GET /api/admin/affiche': {
          const link = baseUrl(req) + '/';
          const svg = await QRCode.toString(link, { type: 'svg', margin: 1 });
          return html(res, PRINT_HEAD('Affiche QR') + `<div class="bar"><button type="button" data-print>Imprimer</button></div>
<div class="poster"><h1>${esc(state.eventName)}</h1><p class="big">Scannez pour voter</p><div class="pqr">${svg}</div>
<p class="link">${esc(link.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</p></div></body></html>`, { 'Cache-Control': 'no-store' });
        }

        case 'GET /api/admin/codes.csv': {
          const base = baseUrl(req);
          const lines = ['code,lien,utilise'];
          for (const c of Object.keys(state.codes)) lines.push(`${c},${base}/?c=${c},${state.codes[c] ? 'oui' : 'non'}`);
          res.writeHead(200, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="codes-billets.csv"',
            'Cache-Control': 'no-store',
          });
          return res.end(lines.join('\n') + '\n');
        }
      }
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Page introuvable');
  } catch (e) {
    if (!res.headersSent) json(res, 400, { error: e.message || 'Erreur' });
    else res.end();
  }
});

function shutdown() {
  clearTimeout(saveTimer);
  try { saveSync(); } catch (e) { console.error('Sauvegarde finale impossible :', e.message); }
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

server.listen(PORT, () => {
  console.log(`\nBattle Vote démarré sur le port ${PORT}`);
  const ips = Object.values(os.networkInterfaces()).flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
  for (const host of ['localhost', ...ips]) {
    console.log(`  Public : http://${host}:${PORT}/   Écran : /ecran   Régie : /admin`);
  }
  if (ADMIN_PASSWORD === 'admin') console.log('\nATTENTION : mot de passe régie par défaut ("admin"). Définissez ADMIN_PASSWORD avant l\'événement.');
});
