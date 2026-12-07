'use strict';
const http = require('http');
const https = require('https');

const [target, password, countArg] = process.argv.slice(2);
if (!target || !password) {
  console.log('Utilisation : node scripts/test-charge.js <adresse> <mot-de-passe-regie> [nombre-de-telephones]');
  console.log('Exemple     : node scripts/test-charge.js https://vote.monevent.bj MonMotDePasse 2000');
  process.exit(1);
}
const N = Math.max(1, Number(countArg) || 1000);
const base = new URL(target);
const lib = base.protocol === 'https:' ? https : http;
const agent = new lib.Agent({ keepAlive: true, maxSockets: Infinity });

function request(method, path, { cookie, body, headers } = {}) {
  return new Promise((resolve, reject) => {
    const req = lib.request(new URL(path, base), {
      method, agent,
      headers: Object.assign({ 'Content-Type': 'application/json' }, cookie ? { cookie } : {}, headers),
    }, resolve);
    req.on('error', reject);
    req.end(body);
  });
}
function readAll(res) {
  return new Promise((resolve) => { let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => resolve(t)); });
}
async function inBatches(items, size, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(...await Promise.all(items.slice(i, i + size).map(fn)));
  return out;
}

(async () => {
  const login = await request('POST', '/api/admin/login', { body: JSON.stringify({ password }) });
  await readAll(login);
  if (login.statusCode !== 200) throw new Error('Connexion à la régie refusée (code ' + login.statusCode + ')');
  const adm = login.headers['set-cookie'][0].split(';')[0];
  const action = async (b) => {
    const r = await request('POST', '/api/admin/action', { cookie: adm, body: JSON.stringify(b), headers: { 'X-Requested-With': 'regie' } });
    const j = JSON.parse(await readAll(r));
    if (j.error) throw new Error(j.error);
  };
  const adminState = () => new Promise((resolve, reject) => {
    request('GET', '/api/admin/events', { cookie: adm }).then((res) => {
      let t = '';
      res.on('data', (d) => {
        t += d;
        const m = /event: state\ndata: (.*)\n/.exec(t);
        if (m) { res.destroy(); resolve(JSON.parse(m[1])); }
      });
    }, reject);
  });

  const before = await adminState();
  const previous = before.currentId;
  await action({ type: 'addBattle', label: 'TEST DE CHARGE', a: 'Test A', b: 'Test B' });
  const battle = (await adminState()).battles.slice(-1)[0];
  const key = battle.id + ':1';

  try {
    console.log(`Connexion de ${N} téléphones simulés…`);
    const cookies = await inBatches(Array.from({ length: N }), 200, async () => {
      const r = await request('GET', '/');
      r.resume();
      return r.headers['set-cookie'][0].split(';')[0];
    });
    let received = 0, connected = 0, failed = 0;
    await inBatches(cookies, 200, (c) => request('GET', '/events', { cookie: c }).then((res) => {
      connected += 1;
      res.on('data', (d) => { received += d.length; });
      res.on('error', () => {});
    }, () => { failed += 1; }));
    console.log(`Téléphones connectés en direct : ${connected}${failed ? ` (${failed} échecs)` : ''}`);

    await action({ type: 'open', id: battle.id, duration: 0 });
    received = 0;
    const t0 = Date.now();
    const codes = await inBatches(cookies, 200, async (c) => {
      try {
        const r = await request('POST', '/api/vote', { cookie: c, body: JSON.stringify({ key, choice: Math.random() < 0.5 ? 'a' : 'b' }) });
        r.resume();
        return r.statusCode;
      } catch (_) { return 0; }
    });
    const ms = Date.now() - t0;
    await new Promise((r) => setTimeout(r, 1500));
    const counted = (await adminState()).battles.find((b) => b.id === battle.id).votes;
    const ok = codes.filter((c) => c === 200).length;
    console.log(`Votes acceptés : ${ok} / ${N} en ${(ms / 1000).toFixed(1)} s`);
    console.log(`Votes comptés par le serveur : ${counted.a + counted.b}`);
    console.log(`Données reçues par les téléphones pendant le vote : ${(received / 1e6).toFixed(1)} Mo`);
    console.log(ok === N && counted.a + counted.b === N ? '\nRÉSULTAT : OK' : '\nRÉSULTAT : des votes ont échoué, voir ci-dessus');
  } finally {
    await action({ type: 'deleteBattle', id: battle.id }).catch(() => {});
    if (previous) await action({ type: 'select', id: previous }).catch(() => {});
    console.log('Battle de test supprimé.');
    process.exit(0);
  }
})().catch((e) => { console.error('Erreur :', e.message); process.exit(1); });
