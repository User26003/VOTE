(function () {
  var $ = function (id) { return document.getElementById(id); };
  var st = null, offset = 0;
  var side = { a: document.querySelector('.side.a'), b: document.querySelector('.side.b') };

  fetch('/api/info').then(function (r) { return r.json(); }).then(function (j) {
    $('url').textContent = j.url.replace(/^https?:\/\//, '').replace(/\/$/, '');
  });

  function render() {
    if (!st) return;
    $('ev').textContent = st.eventName;
    var b = st.battle;
    $('label').textContent = b ? b.label : '';
    $('meta').textContent = st.online + ' connectés' + (b ? ' · ' + b.total + (b.total > 1 ? ' votes' : ' vote') : '');
    $('idle').style.display = b ? 'none' : 'flex';
    $('arena').style.display = b ? 'flex' : 'none';
    var banner = $('banner');
    banner.className = '';
    if (!b) { banner.textContent = ''; return; }

    var v = b.votes, t = v ? v.a + v.b : 0;
    var pa = v && t ? v.a * 100 / t : 50;
    var revealed = b.status === 'revealed';
    ['a', 'b'].forEach(function (c) {
      var o = c === 'a' ? 'b' : 'a', el = side[c], p = c === 'a' ? pa : 100 - pa;
      el.querySelector('.name').textContent = b[c];
      el.querySelector('.pct').textContent = v ? Math.round(p) + ' %' : '';
      el.querySelector('.cnt').textContent = v ? v[c] + ' vote' + (v[c] > 1 ? 's' : '') : '';
      el.style.flexGrow = v ? Math.max(p, 1) : 50;
      el.classList.toggle('win', revealed && v[c] > v[o]);
      el.classList.toggle('lose', revealed && v[c] < v[o]);
    });
    $('vs').style.left = Math.min(70, Math.max(30, pa)) + '%';

    if (b.status === 'pending') banner.textContent = 'Préparez-vous à voter';
    else if (b.status === 'open') { banner.textContent = 'Votez maintenant !'; banner.className = 'open'; }
    else if (b.status === 'closed') { banner.textContent = 'Votes clos'; banner.className = 'closed'; }
    else banner.textContent = v.a === v.b ? 'Égalité !' : 'Vainqueur : ' + (v.a > v.b ? b.a : b.b);
    tick();
  }

  function tick() {
    if (!st || !st.battle) return;
    var b = st.battle, vs = $('vs');
    if (b.status === 'open' && b.endsAt) {
      vs.textContent = Math.max(0, Math.ceil((b.endsAt - (Date.now() + offset)) / 1000));
    } else vs.textContent = 'VS';
  }
  setInterval(tick, 200);

  var es = new EventSource('/events');
  es.addEventListener('state', function (e) { st = JSON.parse(e.data); offset = st.now - Date.now(); render(); });
})();
