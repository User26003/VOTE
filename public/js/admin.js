(function () {
  var $ = function (id) { return document.getElementById(id); };
  var st = null, offset = 0, es = null;
  var STATUS = { pending: 'En attente', open: 'Vote ouvert', closed: 'Vote clos', revealed: 'Résultat révélé' };

  function act(body) {
    $('toast').textContent = '';
    return fetch('/api/admin/action', { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'regie' }, body: JSON.stringify(body) })
      .then(function (r) { if (r.status === 401) location.reload(); return r.json(); })
      .then(function (j) { if (j.error) $('toast').textContent = j.error; return j; })
      .catch(function () { $('toast').textContent = 'Réseau indisponible'; });
  }

  function el(tag, attrs, children) {
    var e = document.createElement(tag);
    for (var k in attrs || {}) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'onclick') e.onclick = attrs[k];
      else if (k === 'disabled') e.disabled = attrs[k];
      else if (k === 'style') e.style.cssText = attrs[k];
      else e.setAttribute(k, attrs[k]);
    }
    (children || []).forEach(function (c) { e.appendChild(c); });
    return e;
  }

  var durations = {};
  function battleCard(b) {
    var cur = st.currentId === b.id, t = b.votes.a + b.votes.b;
    var pa = t ? b.votes.a * 100 / t : 50;
    var sel = el('select', {}, [['30', '30 s'], ['45', '45 s'], ['60', '60 s'], ['90', '90 s'], ['0', 'Sans chrono']].map(function (o) {
      return el('option', { value: o[0], text: o[1] });
    }));
    sel.value = durations[b.id] || '30';
    sel.onchange = function () { durations[b.id] = sel.value; };
    var timer = el('span', { class: 'muted', 'data-ends': b.endsAt || '' });

    return el('div', { class: 'card' + (cur ? ' current' : '') }, [
      el('div', { class: 'row', style: 'justify-content:space-between' }, [
        el('div', {}, [
          el('div', { class: 'muted', text: (b.label || 'Battle') + (b.round > 1 ? ' — vote n°' + b.round : '') + (cur ? ' · À L’ÉCRAN' : '') }),
          el('div', { class: 'title' }, [
            el('span', { class: 'ra', text: b.a }), document.createTextNode('  vs  '), el('span', { class: 'rb', text: b.b }),
          ]),
        ]),
        el('div', { class: 'row' }, [timer, el('span', { class: 'badge ' + b.status, text: STATUS[b.status] })]),
      ]),
      el('div', { class: 'bar' }, [
        el('div', { class: 'a', style: 'width:' + pa + '%', text: b.votes.a + ' (' + Math.round(pa) + ' %)' }),
        el('div', { class: 'b', style: 'width:' + (100 - pa) + '%', text: b.votes.b + ' (' + Math.round(100 - pa) + ' %)' }),
      ]),
      el('div', { class: 'row' }, [
        el('button', { text: 'Afficher à l’écran', disabled: cur, onclick: function () { act({ type: 'select', id: b.id }); } }),
        sel,
        el('button', { class: 'go', text: 'Ouvrir le vote', disabled: b.status !== 'pending',
          onclick: function () { act({ type: 'open', id: b.id, duration: Number(sel.value) }); } }),
        el('button', { class: 'stop', text: 'Fermer', disabled: b.status !== 'open', onclick: function () { act({ type: 'close', id: b.id }); } }),
        el('button', { class: 'gold', text: 'Révéler le vainqueur', disabled: b.status !== 'closed', onclick: function () { act({ type: 'reveal', id: b.id }); } }),
        el('button', { class: 'ghost', text: 'Revote', disabled: b.status === 'pending',
          onclick: function () { if (confirm('Remettre les votes de ce battle à zéro ?')) act({ type: 'reset', id: b.id }); } }),
        el('button', { class: 'ghost', text: 'Supprimer',
          onclick: function () { if (confirm('Supprimer ce battle ?')) act({ type: 'deleteBattle', id: b.id }); } }),
      ]),
    ]);
  }

  function render() {
    $('evTitle').textContent = 'Régie — ' + st.eventName;
    $('online').textContent = st.online;
    $('showLive').checked = st.showLive;
    $('requireCode').checked = st.requireCode;
    $('codesInfo').textContent = st.codesUsed + ' utilisés sur ' + st.codesTotal;
    if (document.activeElement && document.activeElement.tagName === 'SELECT') return;
    var box = $('battles');
    box.innerHTML = '';
    if (!st.battles.length) box.appendChild(el('div', { class: 'card muted', text: 'Aucun battle pour l’instant : ajoutez-en un ci-dessus.' }));
    st.battles.forEach(function (b) { box.appendChild(battleCard(b)); });
    tick();
  }
  function tick() {
    document.querySelectorAll('[data-ends]').forEach(function (e) {
      var ends = Number(e.getAttribute('data-ends'));
      e.textContent = ends ? Math.max(0, Math.ceil((ends - (Date.now() + offset)) / 1000)) + ' s' : '';
    });
  }
  setInterval(tick, 250);

  function start() {
    $('login').style.display = 'none'; $('app').style.display = 'block';
    es = new EventSource('/api/admin/events');
    es.addEventListener('state', function (e) { st = JSON.parse(e.data); offset = st.now - Date.now(); render(); });
  }
  function login() {
    fetch('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: $('pw').value }) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (r) { if (r.ok) { $('pw').value = ''; start(); } else $('err').textContent = r.j.error || 'Erreur'; })
      .catch(function () { $('err').textContent = 'Réseau indisponible'; });
  }
  $('loginBtn').onclick = login;
  $('pw').onkeydown = function (e) { if (e.key === 'Enter') login(); };
  fetch('/api/admin/me').then(function (r) { return r.json(); }).then(function (j) { if (j.ok) start(); });
  $('logoutBtn').onclick = function (e) {
    e.preventDefault();
    fetch('/api/admin/logout', { method: 'POST' }).then(function () { location.reload(); });
  };

  $('addBtn').onclick = function () {
    act({ type: 'addBattle', label: $('nLabel').value, a: $('nA').value, b: $('nB').value }).then(function (j) {
      if (j && j.ok) { $('nLabel').value = $('nA').value = $('nB').value = ''; }
    });
  };
  $('evBtn').onclick = function () { act({ type: 'setEvent', name: $('evName').value }); $('evName').value = ''; };
  $('showLive').onchange = function () { act({ type: 'setShowLive', value: this.checked }); };
  $('requireCode').onchange = function () { act({ type: 'setRequireCode', value: this.checked }); };
  $('genBtn').onclick = function () { act({ type: 'generateCodes', count: Number($('codeCount').value) }); };
  $('printBtn').onclick = function () { window.open('/api/admin/billets'); };
  $('posterBtn').onclick = function () { window.open('/api/admin/affiche'); };
  $('csvBtn').onclick = function () { location.href = '/api/admin/codes.csv'; };
  $('clearBtn').onclick = function () { if (confirm('Supprimer tous les codes ? Les billets déjà imprimés ne fonctionneront plus.')) act({ type: 'clearCodes' }); };
})();
