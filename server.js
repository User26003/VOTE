'use strict';
// Battle Vote — vote du public en temps réel (Node.js, sans framework).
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

// ---------- État ----------
let state = {
  eventName: 'Battle Dance Bénin',
  battles: [],        // {id, round, label, a, b, status, endsAt, votes:{a,b}, voters:{vid:choice}}
  currentId: null,
  showLive: false,    // afficher les scores pendant le vote (sinon suspense jusqu'à la révélation)
  requireCode: false, // exiger un code de billet pour voter
  codes: {},          // CODE -> vid (ou null si pas encore utilisé)
  vidCode: {},        // vid -> CODE
};

try {
  state = Object.assign(state, JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')));
  console.log('État restauré depuis', DATA_FILE);
} catch (_) { /* premier démarrage */ }

let saveTimer = null;
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const tmp = DATA_FILE + '.tmp';
    fs.mkdir(path.dirname(DATA_FILE), { recursive: true }, () => {
      fs.writeFile(tmp, JSON.stringify(state), (err) => {
        if (err) return console.error('Sauvegarde impossible :', err.message);
        fs.rename(tmp, DATA_FILE, () => {});
      });
    });
  }, 1000);
}

const current = () => state.battles.find((b) => b.id === state.currentId) || null;
const keyOf = (b) => b.id + ':' + b.round;

// ---------- Temps réel (Server-Sent Events) ----------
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

// Regroupe les diffusions : au plus 5 par seconde, même avec des milliers de votes.
let broadcastPending = false;
function scheduleBroadcast() {
  if (broadcastPending) return;
  broadcastPending = true;
  setTimeout(() => { broadcastPending = false; broadcast(); }, 200);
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

// ---------- Cycle de vie d'un battle ----------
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
    case 'select': { // afficher à l'écran sans ouvrir le vote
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
    case 'reset': // revote : remet les compteurs à zéro
      needBattle();
      if (state.currentId === b.id) clearTimeout(closeTimer);
      b.round += 1; b.status = 'pending'; b.endsAt = null;
      b.votes = { a: 0, b: 0 }; b.voters = {};
      break;
    case 'generateCodes': {
      const n = Math.min(Math.max(Number(a.count) || 0, 1), 20000);
      const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sans 0/O/1/I
      for (let i = 0; i < n; i++) {
        let c;
        do {
          c = Array.from(crypto.randomBytes(6), (x) => alphabet[x % 32]).join('');
        } while (Object.prototype.hasOwnProperty.call(state.codes, c));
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

// ---------- HTTP ----------
const pages = {};
for (const p of ['vote', 'ecran', 'admin']) {
  pages[p] = fs.readFileSync(path.join(__dirname, 'public', p + '.html'));
}

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function html(res, page, headers) {
  res.writeHead(200, Object.assign({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }, headers));
  res.end(pages[page]);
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
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch (_) { reject(new Error('JSON invalide')); }
    });
    req.on('error', reject);
  });
}
function getVid(req) {
  const m = /(?:^|;\s*)vid=([a-f0-9]{32})(?:;|$)/.exec(req.headers.cookie || '');
  return m ? m[1] : null;
}
function isAdmin(key) {
  const a = crypto.createHash('sha256').update(String(key || '')).digest();
  const b = crypto.createHash('sha256').update(ADMIN_PASSWORD).digest();
  return crypto.timingSafeEqual(a, b);
}
function baseUrl(req) {
  if (PUBLIC_URL) return PUBLIC_URL;
  const proto = (req.headers['x-forwarded-proto'] || 'http').split(',')[0];
  return proto + '://' + req.headers.host;
}
const hasCode = (vid) => Object.prototype.hasOwnProperty.call(state.vidCode, vid);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const route = req.method + ' ' + url.pathname;
  try {
    switch (route) {
      case 'GET /': {
        const headers = {};
        if (!getVid(req)) {
          headers['Set-Cookie'] = 'vid=' + crypto.randomBytes(16).toString('hex') +
            '; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax';
        }
        return html(res, 'vote', headers);
      }
      case 'GET /ecran': return html(res, 'ecran');
      case 'GET /admin': return html(res, 'admin');

      case 'GET /events': {
        const vid = getVid(req);
        const b = current();
        openSSE(req, res, publicClients);
        send(res, 'me', {
          needCode: state.requireCode && !(vid && hasCode(vid)),
          key: b ? keyOf(b) : null,
          vote: (b && vid && Object.prototype.hasOwnProperty.call(b.voters, vid)) ? b.voters[vid] : null,
        });
        send(res, 'state', publicState());
        scheduleBroadcast(); // met à jour le compteur de connectés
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
        const body = await readBody(req);
        const code = String(body.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (!/^[A-Z0-9]{6}$/.test(code) || !Object.prototype.hasOwnProperty.call(state.codes, code)) {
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
        if (Object.prototype.hasOwnProperty.call(b.voters, vid)) {
          return json(res, 409, { error: 'Vous avez déjà voté', choice: b.voters[vid] });
        }
        b.voters[vid] = body.choice;
        b.votes[body.choice] += 1;
        scheduleSave();
        scheduleBroadcast();
        return json(res, 200, { ok: true, choice: body.choice });
      }

      case 'GET /api/admin/events':
        if (!isAdmin(url.searchParams.get('key'))) return json(res, 401, { error: 'Mot de passe incorrect' });
        openSSE(req, res, adminClients);
        return send(res, 'state', adminState());

      case 'POST /api/admin/login':
      case 'POST /api/admin/action': {
        if (!isAdmin(req.headers['x-admin-key'])) return json(res, 401, { error: 'Mot de passe incorrect' });
        if (route.endsWith('login')) return json(res, 200, { ok: true });
        const body = await readBody(req);
        try { adminAction(body); } catch (e) { return json(res, 400, { error: e.message }); }
        return json(res, 200, { ok: true });
      }

      case 'GET /api/admin/codes.csv': {
        if (!isAdmin(url.searchParams.get('key'))) return json(res, 401, { error: 'Mot de passe incorrect' });
        const base = baseUrl(req);
        const lines = ['code,lien,utilise'];
        for (const c of Object.keys(state.codes)) lines.push(`${c},${base}/?c=${c},${state.codes[c] ? 'oui' : 'non'}`);
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="codes-billets.csv"',
        });
        return res.end(lines.join('\n') + '\n');
      }

      default:
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Page introuvable');
    }
  } catch (e) {
    if (!res.headersSent) json(res, 400, { error: e.message || 'Erreur' });
    else res.end();
  }
});

server.listen(PORT, () => {
  console.log(`\nBattle Vote démarré sur le port ${PORT}`);
  const ips = Object.values(os.networkInterfaces()).flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
  for (const host of ['localhost', ...ips]) {
    console.log(`  Public : http://${host}:${PORT}/   Écran : /ecran   Régie : /admin`);
  }
  if (ADMIN_PASSWORD === 'admin') console.log('\n⚠ Mot de passe régie par défaut ("admin") : définissez ADMIN_PASSWORD avant l\'événement.');
});
