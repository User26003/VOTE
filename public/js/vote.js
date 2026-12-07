(function () {
  var $ = function (id) { return document.getElementById(id); };
  var st = null, needCode = false, myKey = null, myVote = null, offset = 0, sending = false;
  var btn = { a: document.querySelector('.choice.a'), b: document.querySelector('.choice.b') };

  function show(id) {
    ['wait', 'codebox', 'main'].forEach(function (x) { $(x).style.display = x === id ? 'flex' : 'none'; });
  }
  function pct(v, c) { var t = v.a + v.b; return t ? Math.round(v[c] * 100 / t) : 0; }

  function render() {
    if (!st) return;
    $('ev').textContent = st.eventName;
    document.title = 'Vote — ' + st.eventName;
    var b = st.battle;
    $('label').textContent = b ? b.label : '';
    if (st.requireCode && needCode) { $('status').textContent = ''; return show('codebox'); }
    if (!b) { $('status').textContent = ''; $('waitText').textContent = 'Le prochain battle arrive…'; return show('wait'); }

    var voted = myKey === b.key ? myVote : null;
    show('main');
    ['a', 'b'].forEach(function (c) {
      var el = btn[c];
      el.querySelector('.name').textContent = b[c];
      el.disabled = b.status !== 'open' || !!voted || sending;
      el.classList.toggle('mine', voted === c && b.status !== 'revealed');
      var sub = '';
      if (b.votes) sub = pct(b.votes, c) + ' %';
      else if (voted === c) sub = 'Votre vote';
      else if (b.status === 'open' && !voted) sub = 'Touchez pour voter';
      el.querySelector('small').textContent = sub;
      var win = b.status === 'revealed' && b.votes && b.votes[c] > b.votes[c === 'a' ? 'b' : 'a'];
      el.classList.toggle('win', !!win);
    });
    tick();
  }

  function tick() {
    if (!st || !st.battle || (st.requireCode && needCode)) return;
    var b = st.battle, s = $('status'), voted = myKey === b.key && myVote;
    if (b.status === 'pending') s.textContent = 'Le vote va bientôt commencer';
    else if (b.status === 'open') {
      var txt = voted ? 'Vote enregistré' : 'À vous de voter !';
      if (b.endsAt) {
        var left = Math.max(0, Math.ceil((b.endsAt - (Date.now() + offset)) / 1000));
        s.innerHTML = '';
        s.appendChild(document.createTextNode(txt + ' — '));
        var t = document.createElement('b'); t.textContent = left + ' s'; s.appendChild(t);
      } else s.textContent = txt;
    }
    else if (b.status === 'closed') s.textContent = 'Votes clos — regardez l’écran !';
    else if (b.status === 'revealed') {
      var v = b.votes;
      s.textContent = v.a === v.b ? 'Égalité !' : (v.a > v.b ? b.a : b.b) + ' remporte le battle';
    }
  }
  setInterval(tick, 250);

  function vote(c) {
    if (!st || !st.battle || sending) return;
    var key = st.battle.key;
    sending = true; $('msg').textContent = ''; render();
    fetch('/api/vote', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin', body: JSON.stringify({ key: key, choice: c }) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (r) {
        if (r.ok || r.j.choice) { myKey = key; myVote = r.j.choice; if (navigator.vibrate) navigator.vibrate(60); }
        else { if (r.j.needCode) needCode = true; $('msg').textContent = r.j.error || 'Erreur'; }
      })
      .catch(function () { $('msg').textContent = 'Réseau indisponible — réessayez'; })
      .then(function () { sending = false; render(); });
  }
  btn.a.onclick = function () { vote('a'); };
  btn.b.onclick = function () { vote('b'); };

  function sendCode(code) {
    $('msg').textContent = '';
    return fetch('/api/code', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin', body: JSON.stringify({ code: code }) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (r) { if (r.ok) needCode = false; else $('msg').textContent = r.j.error || 'Erreur'; render(); })
      .catch(function () { $('msg').textContent = 'Réseau indisponible — réessayez'; });
  }
  $('codeBtn').onclick = function () { sendCode($('code').value); };
  $('code').onkeydown = function (e) { if (e.key === 'Enter') sendCode($('code').value); };

  function connect() {
    var es = new EventSource('/events');
    es.onopen = function () { $('offline').style.display = 'none'; };
    es.onerror = function () { $('offline').style.display = 'block'; };
    es.addEventListener('me', function (e) {
      var m = JSON.parse(e.data);
      needCode = m.needCode;
      if (m.vote) { myKey = m.key; myVote = m.vote; }
      render();
    });
    es.addEventListener('state', function (e) {
      st = JSON.parse(e.data); offset = st.now - Date.now(); render();
    });
  }

  var c = new URLSearchParams(location.search).get('c');
  if (c) { history.replaceState(null, '', '/'); sendCode(c).then(connect); } else connect();
})();
