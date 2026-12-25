/* Gemeinsamer Tisch für Durak (durak-ui.js) und Naurang (naurang-ui.js) – hier steht alles, was beide gleich machen.
 *
 * TischFx(K)   Effekte, Geometrie und das eigene Blatt (großes Wort, Konfetti, Scheinwerfer, Sprechblase, Handfächer …).
 *              Arbeitet nur mit übergebenen Punkten und Knoten, weiß also nichts von Sitzen oder Regeln – auch der
 *              KARMA-Tisch (app.js) benutzt es.
 * Tisch(K, o)  Zustand T und Gerüst eines Tisches: Snapshots, Chips, Band, Hand, Zugzeit, Hinweise, Lupe, Endkarte,
 *              Revanche. K = Werkzeuge aus app.js, o = Vorsilbe der Element-IDs ('dk' | 'nr') und die Haken des Spiels.
 *
 * Haken (o): disp() Anzeigezustand · render/renderTop/renderBand · measure() Lage · cardW() · fresh/reset/leave/settling ·
 * sync(snap) eigener vorläufiger Zug beantwortet? · animDeal/animEv/jump/turnSignal · syncChip/parts/chipText ·
 * press/tapHand · clock(v) · holdOpen · ghost(d) · star/hero/places/streakText (Endkarte). */
var TischFx = function (K) {
  'use strict';
  var J = K.J, $ = K.$, el = K.el, clear = K.clear, drop = K.drop, rectOf = K.rectOf, doc = document;
  var wordNode = null, bubNode = null;

  function center(r) { return { x: r.x + r.w / 2, y: r.y + r.h / 2 }; }
  /* Rechteck einer Karte der Breite w um die Mitte c */
  function box(c, w) { return { x: c.x - w / 2, y: c.y - w * 0.7, w: w, h: w * 1.4 }; }
  function hash(s) { var h = 7; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; }
  function cards(n) { return n + (n === 1 ? ' Karte' : ' Karten'); }
  function visible() { return doc.visibilityState !== 'hidden'; }
  function setText(n, txt) { if (n.textContent !== txt) n.textContent = txt; }
  /* Merkt sich am Knoten, was er zeigt: true nur, wenn sich das geändert hat */
  function changed(n, key) {
    if (n._k === key) return false;
    n._k = key;
    return true;
  }
  /* CSS-Animation einer Klasse von vorn starten */
  function replay(n, cls) {
    n.classList.remove(cls);
    void n.offsetWidth;
    n.classList.add(cls);
  }
  function fade(n, to, opt) { return J.tween(n._jb, to, opt).then(function () { drop(n); }); }
  /* Stapel aus n Lagen; make(i) baut eine */
  function layers(host, n, make) {
    if (host._n === n) return;
    host._n = n;
    clear(host);
    for (var i = 0; i < n; i++) host.appendChild(make(i));
  }

  /* Großes Wort (DESIGN.md 4.1), Mitte c, Endgröße s, steht ms. fits (KARMA): c ist schon so gewählt, dass es ins Bild passt */
  function bigWord(text, kind, c, s, ms, fits) {
    var w = el('div', 'bigword' + (kind ? ' ' + kind : '')), t = el('span', 'bw-t', text), W = window.innerWidth, x = c.x;
    wordOff();
    w.appendChild(t);
    $('fx').appendChild(w);
    if (!fits) {
      /* ganz im Bild: Breite einmal messen (das Wort steht schräg, −6°) */
      var tw = t.offsetWidth || 240, half = Math.min(W / 2 - 6, tw / 2 + 10);
      if (tw + 20 > W) t.style.fontSize = Math.floor(parseFloat(getComputedStyle(t).fontSize) * (W - 24) / tw) + 'px';
      x = Math.max(half, Math.min(W - half, x));
    }
    w.style.left = Math.round(x) + 'px';
    w.style.top = Math.round(c.y) + 'px';
    wordNode = w;
    var b = J.body(w, null, { fx: true });
    if (J.reduced()) { J.set(b, { o: 0 }); J.tween(b, { o: 1 }, { dur: 140 }); }
    else { J.set(b, { s: 0.4, o: 0 }); J.to(b, { s: s, o: 1 }, 'stamp'); }
    J.later(J.reduced() ? 700 : ms, function () {
      if (wordNode !== w) return;
      fade(w, { o: 0, y: -20 }, { dur: 180, ease: 'inQuad' }).then(function () { if (wordNode === w) wordNode = null; });
    });
  }
  /* Ein noch stehendes Wort weicht (nur ein großer Moment zur Zeit) */
  function wordOff() {
    if (wordNode) fade(wordNode, { o: 0, y: -12 }, { dur: 150 });
    wordNode = null;
  }
  /* Ein Teilchen Konfetti (nur CSS-Keyframes auf transform/opacity); spin = Drehung, late = Verzögerung bis zu … s */
  function confettiBit(i, x, y, dx, dy, spin, late) {
    var n = el('i', 'cf c' + (i % 4));
    n.style.left = Math.round(x) + 'px';
    n.style.top = Math.round(y) + 'px';
    n.style.setProperty('--dx', Math.round(dx) + 'px');
    n.style.setProperty('--dy', Math.round(dy) + 'px');
    n.style.setProperty('--rot', Math.round((Math.random() - 0.5) * spin) + 'deg');
    n.style.setProperty('--d', (Math.random() * late).toFixed(2) + 's');
    $('fx').appendChild(n);
    return n;
  }
  function confetti(c, count) {
    if (J.reduced() || !c) return;
    var bits = [];
    for (var i = 0; i < count; i++) bits.push(confettiBit(i, c.x, c.y, (Math.random() - 0.5) * 220, -60 - Math.random() * 120, 720, 0.12));
    setTimeout(function () { bits.forEach(drop); }, 1400);
  }
  /* Scheinwerfer: Vignette mit Loch über c (hell bis r0, ganz dunkel ab r1), nur Deckkraft; steht ms, blendet in inMs ein */
  function spotlight(c, r0, r1, dark, ms, inMs) {
    if (!c) return;
    var sp = el('div', 'spot');
    sp.style.background = 'radial-gradient(circle at ' + Math.round(c.x) + 'px ' + Math.round(c.y) + 'px, rgba(0,0,0,0) 0, rgba(0,0,0,0) ' + r0 + 'px, rgba(0,0,0,' + dark + ') ' + r1 + 'px)';
    $('fx').appendChild(sp);
    J.tween(J.body(sp, { o: 0 }, { fx: true }), { o: 1 }, { dur: inMs || 200 }).then(function () { return J.wait(ms); }).then(function () {
      fade(sp, { o: 0 }, { dur: 320 });
    });
  }
  /* Kleine Sprechblase – ein Wort, erscheint federnd, verblasst nach ms. cls (Naurang): Breite einmal messen, die Blase
   * bleibt ganz auf dem Bildschirm (8 pt Rand) */
  function bubble(x, y, txt, ms, cls) {
    var b = el('div', 'dk-bub' + cls), t = el('span', null, txt), W = window.innerWidth;
    if (bubNode) drop(bubNode);
    b.appendChild(t);
    $('fx').appendChild(b);
    var half = cls ? Math.min(W / 2, (t.offsetWidth || 160) / 2 + 8) : 60;
    b.style.left = Math.round(Math.max(half, Math.min(W - half, x))) + 'px';
    b.style.top = Math.round(y) + 'px';
    bubNode = b;
    var jb = J.body(b, null, { fx: true });
    if (J.reduced()) J.set(jb, { o: 1 }); else { J.set(jb, { s: 0.6, o: 0 }); J.to(jb, { s: 1, o: 1 }, 'lift'); }
    setTimeout(function () { if (bubNode === b) fade(b, { o: 0, y: -8 }, { dur: 180 }).then(function () { if (bubNode === b) bubNode = null; }); }, ms);
  }
  function bubbleOff() {
    if (bubNode) fade(bubNode, { o: 0 }, { dur: 120 });
    bubNode = null;
  }
  /* Alles sofort zu Ende, Effekte weg – nur laufende Emoji-Reaktionen (und ihr Zielring) dürfen zu Ende steigen */
  function finish() {
    var fx = $('fx');
    wordNode = null;
    J.finishAll();
    J.instant(false);
    Array.prototype.slice.call(fx.children).forEach(function (n) { if (!n.classList.contains('emo-f') && !n.classList.contains('emo-ring')) fx.removeChild(n); });
  }

  /* Leuchten am Bildschirmrand („Du bist dran“) */
  function flashEdge(cls) {
    if (!K.glow() || !visible()) return;
    var g = K.turnGlow();
    g.classList.remove('go', 'def');
    void g.offsetWidth;
    g.classList.add('go');
    if (cls) g.classList.add(cls);
  }
  /* „Du bist dran“: Welle durch die Hand, jede Karte hebt sich kurz, von der Mitte nach außen (step ms je Karte). Als
   * CSS-Keyframe auf .bob (nicht per Juice): läuft auf dem Compositor, statt die ganze Hand je Bild neu zu malen. */
  var waveTimer = 0;
  function handWave(host, nodes, step) {
    if (J.reduced() || !visible()) return;
    var mid = (nodes.length - 1) / 2, max = 0;
    nodes.forEach(function (hc, i) {
      var dl = Math.round(Math.abs(i - mid) * step);
      max = Math.max(max, dl);
      hc.style.setProperty('--wd', dl + 'ms');
    });
    replay(host, 'wave');
    clearTimeout(waveTimer);
    waveTimer = setTimeout(function () { host.classList.remove('wave'); }, max + 520);
  }
  /* Handfächer, gleichmäßig verteilt: n Karten der Breite cw auf avail Platz (ab 12 Karten rollt die Hand).
   * at(i) → linke Kante x, Versatz nach unten y, Stelle t im Fächer (0…1) */
  function handGeom(n, cw, avail) {
    var step = n > 1 ? Math.max(14, Math.min(cw + 6, (avail - cw) / (Math.min(n, 12) - 1))) : 0, total = n ? cw + step * (n - 1) : 0;
    var scrolls = total > avail + 1;
    return { step: step, total: total, scrolls: scrolls, fan: n > 1 && !scrolls ? Math.min(2.6 * (n - 1), 13) : 0,
      at: function (i) { return { x: i * step, y: 0, t: i / Math.max(1, n - 1) }; } };
  }
  /* Lage der i-ten Handkarte: außen schräger (G.fan = Öffnung in Grad) und etwas tiefer */
  function fanTf(G, i, cw) {
    var p = G.at(i), t = p.t - 0.5;
    return { x: Math.round(p.x * 10) / 10, y: Math.round(G.fan * t * t * cw * 0.085) / 10 + p.y, r: G.fan ? Math.round(G.fan * t * 100) / 100 : 0 };
  }
  /* Platz einer Handkarte auf dem Bildschirm, aus tf gerechnet (die Federn laufen evtl. noch); hand = Rechteck der
   * Hand, sc = ihr sichtbarer Ausschnitt (liegt der Platz außerhalb, landet die Karte am Rand), t = Ziel der angehobenen
   * Karte {y, s} – sonst zählt der Platz der ruhenden */
  function slotRect(tf, w, hand, sc, t) {
    var h = w * 1.4, a = tf.r * Math.PI / 180, up = h / 2 - (t ? t.y : 0), s = t ? t.s : 1;
    var cx = hand.x + tf.x + w / 2 + up * Math.sin(a), cy = hand.y + tf.y + h - up * Math.cos(a);
    cx = Math.max(sc.x + w * 0.45, Math.min(sc.x + sc.w - w * 0.45, cx));
    return { x: cx - w * s / 2, y: cy - h * s / 2, w: w * s, h: h * s, r: tf.r };
  }

  /* ---------- Das eigene Blatt ----------
   * H bekommt den Zustand (die Tische lesen ihn mit): handNodes je Karte und incoming (Karten, die noch anfliegen, sind bis
   * zur Landung unsichtbar) werden nur geleert, nie ersetzt; handOrder, handTf (Lage {x, y, r} jeder Karte im Blatt),
   * handStep (Abstand) und handScrolls gelten bis zum nächsten Ausrichten. host = Knoten der Karten, sc = Ausschnitt, der rollt.
   * o: cardW() Kartenbreite · box() Rechteck des Ausschnitts · laid(G) beim Ausrichten · lifted: Flüge landen auf der
   * angehobenen Karte (KARMA). */
  function blatt(H, host, sc, o) {
    var nodes = H.handNodes = {}, incoming = H.incoming = {};
    H.handOrder = []; H.handTf = {}; H.handStep = 0; H.handScrolls = false;
    function handNode(id, card) {
      var hc = el('div', 'hc'), bob = el('div', 'bob');
      hc.setAttribute('data-id', id);
      bob.appendChild(card);
      hc.appendChild(bob);
      hc._card = card;
      return hc;
    }
    /* Abgleich mit ids (Reihenfolge) und G (Lage, siehe handGeom). h.make(id) baut eine Karte, h.state(id, hc) setzt die
     * Klassen des Spiels und liefert die Stufe fürs Anheben (h.lift; null = Platzhalter), h.quiet: ohne Einblenden. */
    function syncHand(ids, G, h) {
      var old = H.handOrder, first = !host.firstChild && !old.length, keep = {}, fresh = [], gap = -1, ch = o.cardW() * 1.4;
      for (var g = 0; g < Math.max(old.length, ids.length); g++) if (old[g] !== ids[g]) { gap = g; break; }
      H.handScrolls = G.scrolls;
      ids.forEach(function (id, i) {
        var hc = nodes[id], isNew = !hc;
        if (isNew) { hc = nodes[id] = handNode(id, h.make(id)); fresh.push(hc); }
        keep[id] = 1;
        var st = h.state(id, hc);
        if (hc._i !== i) { hc._i = i; hc.style.zIndex = String(i + 1); if (st !== null) hc.style.setProperty('--i', String(i)); }
        if (st === null) return;
        hc.classList.toggle('incoming', !!incoming[id]);
        K.liftCard(hc._card, st, ch, h.lift, isNew);
      });
      for (var k in nodes) if (!keep[k]) { drop(nodes[k]); delete nodes[k]; delete incoming[k]; }
      H.handOrder = ids;
      fresh.forEach(function (n) { host.appendChild(n); });
      layoutHand(G, gap);
      if (first || h.quiet) return;
      /* neu in der Hand (ohne Flug): von unten einfedern */
      fresh.forEach(function (n, j) {
        if (incoming[n.getAttribute('data-id')] || n.classList.contains('ph')) return;
        var cb = J.body(n._card), ty = cb.t.y;
        J.set(cb, { y: ty + ch * 0.4, o: 0 });
        J.later(j * 25, function () { J.to(cb, { y: ty, o: 1 }, 'snap'); });
      });
    }
    /* gap: Stelle, an der sich das Blatt geändert hat – von dort läuft die Welle nach außen */
    function layoutHand(G, gap) {
      var list = [], tfs = [];
      H.handStep = G.step; H.handScrolls = G.scrolls; H.handTf = {};
      host.style.width = Math.ceil(G.total) + 'px';
      sc.classList.toggle('scrolls', G.scrolls);
      o.laid(G);
      H.handOrder.forEach(function (id, i) {
        list.push(nodes[id]);
        tfs.push(H.handTf[id] = fanTf(G, i, o.cardW()));
      });
      J.reflow(list, tfs, gap);
    }
    /* Flugziel einer Karte in der Hand (null, wenn sie nicht drin ist) */
    function handSlotRect(id) {
      var tf = H.handTf[id], n = nodes[id], b = o.lifted && n && n._card._jb;
      return tf && n ? slotRect(tf, o.cardW(), rectOf(host), o.box(), b && b.t) : null;
    }
    function rotOf(id) { return H.handTf[id] ? H.handTf[id].r : 0; }
    function reveal(id) { delete incoming[id]; if (nodes[id]) nodes[id].classList.remove('incoming'); }
    /* Fingerlupe (DESIGN.md 3, app.js loupeStart): nur, wenn das Blatt nicht rollt und die Karten eng liegen. tap(id) wählt,
     * info(id) beschreibt den Druck auf eine Karte (K.startPress) */
    function loupe(tap, info) {
      if (H.handScrolls || H.handOrder.length < 2 || !(H.handStep > 0) || H.handStep >= 0.6 * o.cardW()) return null;
      return { box: host, order: function () { return H.handOrder; }, nodes: nodes, step: H.handStep, cw: o.cardW(), tap: tap, info: info };
    }
    return {
      syncHand: syncHand, layoutHand: layoutHand, handSlotRect: handSlotRect, rotOf: rotOf, reveal: reveal, loupe: loupe,
      handWave: function (step) { handWave(host, H.handOrder.map(function (id) { return nodes[id]; }), step); }
    };
  }
  /* ---------- Lupe bei langem Drücken (DESIGN.md 3) ----------
   * Nach 380 ms zeigt o.open(h), was unter dem Finger liegt: dim dunkelt ab, card hebt eine Karte groß heraus. Beim Loslassen
   * gleitet alles zurück (je Karte o.gap ms versetzt), dann läuft h.back; h.bub: das Schild gehört zur Karte und geht mit ihr.
   * o.busy(): jetzt nicht · o.slip(q): so weit gerutscht (Abstand im Quadrat) ist es kein Halten mehr.
   * H.hold = was gerade gehalten wird (sonst null), H.holdAte = Ende der letzten Lupe: Der Tipp danach zählt nicht. */
  function holder(H, o) {
    H.hold = null; H.holdAte = 0;
    function start(e, data) {
      if (H.hold) return;
      var h = H.hold = Object.assign({ id: e.pointerId, x: e.clientX, y: e.clientY, open: false, cards: [] }, data);
      h.t = setTimeout(function () {
        if (H.hold !== h || o.busy()) return;
        h.open = true;
        o.open(h);
      }, 380);
    }
    function move(e) {
      var h = H.hold;
      if (!h || e.pointerId !== h.id || h.open) return;
      var dx = e.clientX - h.x, dy = e.clientY - h.y;
      if (o.slip(dx * dx + dy * dy)) { clearTimeout(h.t); H.hold = null; }
    }
    function end(e) {
      var h = H.hold;
      if (!h || e.pointerId !== h.id) return;
      H.hold = null;
      clearTimeout(h.t);
      if (!h.open) return;
      h.open = false;
      H.holdAte = Date.now();
      h.cards.forEach(function (c, k) {
        J.fly(c.w, null, c.from, { dur: 180, delay: (h.cards.length - 1 - k) * o.gap, arc: 0, spin: 0, land: 0 }).then(function () { if (k === 0 && h.back) h.back(); });
      });
      if (h.dim) fade(h.dim, { o: 0 }, { dur: 160 });
      if (h.bub) bubbleOff();
    }
    return {
      start: start,
      dim: function (h) {
        h.dim = el('div', 'spot lupe-dim');
        $('fx').appendChild(h.dim);
        J.tween(J.body(h.dim, { o: 0 }, { fx: true }), { o: 1 }, { dur: 140 });
      },
      card: function (h, id, from, to, opt) {
        var w = J.card(K.cardFace(id), to.w, null, $('fx'));
        J.fly(w, from, to, Object.assign({ land: 0.4, keep: true, spin: 0 }, opt));
        h.cards.push({ w: w, from: from });
      },
      listen: function () {
        doc.addEventListener('pointermove', move);
        doc.addEventListener('pointerup', end);
        doc.addEventListener('pointercancel', end);
      }
    };
  }
  /* Drall einer geworfenen Karte aus ihrem Tempo */
  function spinOf(vel, k, max) { return (vel.vx >= 0 ? 1 : -1) * Math.min(max, Math.sqrt(vel.vx * vel.vx + vel.vy * vel.vy) * k); }

  return {
    center: center, box: box, hash: hash, cards: cards, visible: visible, setText: setText, changed: changed, replay: replay, fade: fade, layers: layers,
    bigWord: bigWord, wordOff: wordOff, confettiBit: confettiBit, confetti: confetti, spotlight: spotlight, bubble: bubble, finish: finish,
    flashEdge: flashEdge, handGeom: handGeom, blatt: blatt, holder: holder, spinOf: spinOf
  };
};

var Tisch = function (K, o) {
  'use strict';
  var F = TischFx(K), J = K.J, Snd = K.Snd, Hap = K.Hap, doc = document;
  var $ = K.$, el = K.el, clear = K.clear, drop = K.drop, rectOf = K.rectOf, svgUse = K.svgUse;
  var center = F.center, box = F.box, visible = F.visible, setText = F.setText, replay = F.replay;
  /* Element des Tischs: N('Hand') = #dkHand bzw. #nrHand */
  function N(k) { return $(o.pre + k); }

  /* ---------- Zustand (gehört beiden: Gerüst und Spiel) ---------- */
  var T = {
    fx: F,
    cur: null,              // zuletzt gezeigter Snapshot
    active: false,
    ov: null,               // Anzeige-Zwischenstand während einer Animation (siehe disp im Spiel)
    sel: null,              // Auswahl in der Hand
    pend: null,             // gesendeter, noch unbestätigter eigener Zug {seq, after, t, card, wrap, landed …}
    endRun: null,           // laufendes Spielende {done}: bis dahin verrät nichts den Ausgang
    overShown: false, stampNode: null, streak: null,
    flashTxt: '',           // kurzer Hinweis im Band
    lay: null,              // gemessene Lage (siehe L)
    ghostKey: '',
    chips: {}               // je Sitz; wird geleert, nie ersetzt. Die Hand (handNodes, handOrder …) ergänzt F.blatt
  };
  var chips = T.chips;

  function view() { return T.cur && T.cur.view; }
  function short(n) { return String(n || '').replace(/^Bot /, ''); }
  function nameOf(seat) { var p = view().players[seat]; return p ? short(p.name) : '?'; }
  function names(list) { return list.map(function (p) { return p.name; }).join(','); }
  function lobbyOf(seat) { return T.cur.lobby && T.cur.lobby.players[seat] || {}; }
  function seqKey() { return T.cur.code + ':' + T.cur.view.seq; }
  function screenOn() { return T.active && doc.body.getAttribute('data-screen') === 'game'; }
  /* Vor dem Stempel bleibt der Ausgang geheim */
  function revealed() { return !T.endRun || T.endRun.done; }
  function wipe(map) { for (var k in map) delete map[k]; }
  function readJson(key) { try { return JSON.parse(K.lsGet(key) || '{}') || {}; } catch (e) { return {}; } }
  function act(a) {
    try { return K.session().act(a); } catch (e) { console.error(e); return false; }
  }

  /* ---------- Gemessene Lage (DESIGN.md 10.7) ----------
   * Rechtecke und Chip-Mitten werden EINMAL gemessen und gemerkt – neu erst nach einer Größenänderung, einem Sitzwechsel
   * oder wenn die eigene Hand verschwindet. So liest render() kein Layout zwischen seinen Schreibzugriffen. */
  function L() { return T.lay || (T.lay = o.measure()); }
  function relayout() { T.lay = null; }
  /* Mitten der Gegner-Avatare, ohne deren Federn (Verteidiger 1,15×, Nicken) */
  function chipSpots() {
    var out = {};
    for (var s in chips) {
      if (!chips[s].parentNode) continue;
      var av = chips[s]._av, r = rectOf(av), b = av._jb;
      out[s] = { x: r.x + r.w / 2 - (b ? b.p.x : 0), y: r.y + r.h / 2 - (b ? b.p.y : 0), w: av.offsetWidth };
    }
    return out;
  }

  /* ---------- Gegner: Chips (Avatar, Kartenzahl, Zugzeit-Ring) ---------- */
  function initial(p) { return (p.name.charAt(0) || '?').toUpperCase(); }
  /* Farbe und Buchstabe (Bot: Roboter) eines Spielers; der Buchstabe steht in sub oder direkt im Knoten */
  function avatar(node, p, sub) {
    node.style.setProperty('--av-h', K.avatarHue(p.name));
    if (p.bot) { node.innerHTML = svgUse('i-bot'); return node; }
    if (sub) node.appendChild(sub);
    (sub || node).textContent = initial(p);
    return node;
  }
  function chipNode(seat, p) {
    var c = chips[seat];
    if (c && c._name === p.name) return c;
    /* neuer Chip für diesen Platz (anderer Spieler, etwa nach der Revanche) */
    if (c) drop(c);
    c = chips[seat] = el('div', 'dkc');
    c._name = p.name;
    c.setAttribute('data-seat', seat);
    c._av = avatar(el('div', 'dkc-av'), p, el('span', 'av-l'));
    c._clk = el('span', 'dkc-clk');
    c._clk.innerHTML = '<i class="h r"><b></b></i><i class="h l"><b></b></i>';
    c._av.appendChild(c._clk);
    /* o.parts: Teile am Avatar, je Name [Klasse, Symbol] */
    for (var k in o.parts) {
      c[k] = el('span', o.parts[k][0]);
      if (o.parts[k][1]) c[k].innerHTML = svgUse(o.parts[k][1]);
      c._av.appendChild(c[k]);
    }
    c.appendChild(c._av);
    c.appendChild(el('span', 'dkc-name', short(p.name)));
    return c;
  }
  var layKey = '';
  function renderOpps(d) {
    var v = d.v, n = v.players.length, k = n - 1, sd = o.sides ? o.sides(k) : 0, want = { Top: [], L: [], R: [] }, table = N('Table');
    if (table.getAttribute('data-k') !== String(k)) table.setAttribute('data-k', k);
    /* im Uhrzeigersinn: der Nächste sitzt links (unten), dann hinauf, oben herum und rechts herunter */
    for (var i = 0; i < k; i++) want[i < sd ? 'L' : i >= k - sd ? 'R' : 'Top'].push((d.me + 1 + i) % n);
    want.L.reverse();
    /* Sitzordnung geändert → Lage neu messen */
    var key = JSON.stringify([want, K.isWide()]);
    if (key !== layKey) { layKey = key; relayout(); }
    Object.keys(want).forEach(function (side) {
      var host = N(side), list = want[side];
      list.forEach(function (seat, j) {
        var c = chipNode(seat, v.players[seat]);
        o.syncChip(c, d, seat);
        if (host.children[j] !== c) host.insertBefore(c, host.children[j] || null);
      });
      while (host.children.length > list.length) host.removeChild(host.lastChild);
    });
    for (var s in chips) if (+s >= n) { drop(chips[s]); delete chips[s]; }
  }
  /* Klassen eines Chips, die mit der Verbindung zu tun haben. Abwesend (net.js p.idle): ein Bot spielt für ihn – kleines
   * Roboter-Symbol unten links, einmal die Sprechblase (nach dem Zeitablauf-Toast) */
  function awayCls(c, p, seat, playing) {
    var info = lobbyOf(seat), idle = !p.bot && !!info.idle && !info.left && !p.out;
    if (idle && !c._idle && playing && !T.endRun) setTimeout(function () { idleBubble(seat); }, 2400);
    c._idle = idle;
    return (!p.bot && (info.online === false || info.left) ? ' off' : '') + (info.auto || info.left ? ' auto' : '') + (idle ? ' idle' : '');
  }
  function idleBubble(seat) {
    if (T.active && L().chip[seat]) chipBubble(seat, 'Bot spielt für ' + nameOf(seat), o.idleMs);
  }
  function chipBubble(seat, txt, ms) {
    var G = L().chip[seat];
    bubble(G.x, G.y + G.w / 2 + 34, txt, ms);
  }
  function bubble(x, y, txt, ms) { F.bubble(x, y, txt, ms || 1100, o.bubble || ''); }
  function nod(seat, k) { var c = chips[seat]; if (c) J.kick(J.body(c._av), { y: 120 * k }, 'soft'); }
  function bump(seat, s) { var c = chips[seat]; if (c) J.kick(J.body(c._av), { s: s }, 'lift'); }
  /* Strafe bzw. Rosette (o.pen) meldet sich noch einmal: am Chip oder an meinem Platz-Plättchen */
  function swingAll() {
    for (var s in chips) if (chips[s].classList.contains('pen')) replay(chips[s]._pen, o.pen.cls);
    if (N('Band').classList.contains('pen')) replay($(o.pen.mine), o.pen.cls);
  }
  function chipTap(e) {
    var c = e.target.closest('.dkc');
    if (!c || !T.active) return;
    var seat = +c.getAttribute('data-seat'), p = lobbyOf(seat);
    /* Host: abwesende Mitspieler übernimmt ein Bot (oder kommen zurück) */
    if (T.cur.isHost && !p.bot && !p.left && (p.auto || p.online === false)) { K.askAuto(seat, !p.auto); return; }
    if (!L().chip[seat]) return;
    Hap.fire('tick');
    J.kick(J.body(c._av), { r: 240 }, 'wobble');
    if (c.classList.contains('pen')) replay(c._pen, o.pen.cls);
    chipBubble(seat, o.chipText(seat));
  }

  /* ---------- Band über der Hand ----------
   * kind = Rolle bzw. Lage (Farbe), txt mit Symbol ic auf dem Schild. Die Strafe bzw. Rosette (pen) sitzt auf einem kleinen
   * eigenen Platz-Plättchen (Farbe und Buchstabe wie mein Avatar) am linken Ende – wie bei den Gegnern auf dem Avatar. */
  function setBand(kind, txt, ic, pen, cls) {
    var b = N('Band'), tag = N('Tag'), v = view(), p = v.players[v.you], was = b._kind, wasTxt = b._txt;
    if (!F.changed(b, [kind, txt, ic, pen ? 1 : 0, p.name].join('|'))) return;
    if (pen) { N('Me').style.setProperty('--av-h', K.avatarHue(p.name)); N('MeL').textContent = initial(p); }
    b._kind = kind; b._txt = txt;
    b.className = 'dk-band' + o.band.cls + (kind ? ' ' + kind : '') + (pen ? ' pen' : '') + cls;
    tag.innerHTML = txt ? (ic ? svgUse(ic) : '') + '<span>' + txt + '</span>' : '';
    /* fährt ein, wenn sich die Lage (o.band.each: auch der Text) ändert */
    if (txt && (kind !== was || o.band.each && txt !== wasTxt) && !J.reduced()) { var tb = J.body(tag); J.set(tb, o.band.from); J.to(tb, { y: 0, s: 1, o: 1 }, 'lift'); }
  }
  /* Bin ich abwesend (Zeitabläufe in zwei Zügen ohne eigene Aktion), sagt das Band es mir – ein Tipp darauf, und ich
   * spiele wieder selbst (app.js endAway). */
  function meAway(d) { return d.phase === 'play' && !d.v.players[d.me].out && K.meAway(); }
  function awayTap() {
    if (T.active && meAway(o.disp())) K.endAway(function () { o.renderBand(o.disp()); o.renderTop(o.disp()); });
  }

  /* ---------- Hand ---------- */
  var hand = F.blatt(T, N('Hand'), N('HandScroll'), {
    cardW: o.cardW, box: o.handBox,
    laid: function (G) { if (G.scrolls) edgeSoon(); else N('HandScroll').classList.remove('at-s', 'at-e'); }
  });
  var handNodes = T.handNodes, incoming = T.incoming, handSlotRect = hand.handSlotRect, rotOf = hand.rotOf, reveal = hand.reveal;
  /* Rollt die Hand, laufen die Ränder weich aus, solange dort noch Karten liegen (CSS-Maske) – so sieht man, dass es
   * weitergeht. Gelesen wird erst im nächsten Bild bzw. beim Rollen. */
  var edgeRaf = 0;
  function edgeNow() {
    edgeRaf = 0;
    var sc = N('HandScroll');
    if (!sc.classList.contains('scrolls')) return;
    var x = sc.scrollLeft, max = sc.scrollWidth - sc.clientWidth;
    sc.classList.toggle('at-s', x <= 2);
    sc.classList.toggle('at-e', x >= max - 2);
  }
  function edgeSoon() { if (!edgeRaf) edgeRaf = requestAnimationFrame(edgeNow); }
  function handCenter() { return box(center(o.handBox()), o.cardW()); }
  /* Flugziel in meiner Hand */
  function handSpot(id) { return handSlotRect(id) || handCenter(); }
  /* Rechteck einer Handkarte samt Schräglage – Start eines Flugs */
  function handFrom(id) {
    var hc = handNodes[id];
    if (!hc) return null;
    var r = K.flatRect(hc._card);
    r.r = rotOf(id);
    return r;
  }
  /* Stelle auf dem sichtbaren Teil einer Handkarte (Geisterhand) */
  function handPoint(id) {
    var r = rectOf(handNodes[id]._card), vis = T.handStep > 0 ? Math.min(T.handStep, r.w) : r.w;
    return { x: r.x + vis * 0.5, y: r.y + r.h * 0.3 };
  }
  /* Abgelehnter Zug: die Karte fliegt sanft von from zurück in die Hand */
  function flyBack(id, from) {
    if (!from || !handNodes[id]) return;
    incoming[id] = 1;
    handNodes[id].classList.add('incoming');
    J.fly(J.card(K.cardFace(id), from.w, null, $('fx')), from, handSpot(id), { dur: 320, land: 0.5, spin: 0, onLand: function () {
      reveal(id);
      if (handNodes[id]) J.wobble(handNodes[id]._card);
    } });
  }
  /* Druck auf eine Handkarte (K.startPress): Tippen, Ziehen, Fingerlupe. Das Spiel ergänzt mit o.press(id, node): canDrag,
   * tap, measure (setzt list = Ziele {t, c Mitte, land Landeplatz, zone} und R = Fangradius), flick, hover, drop. */
  function pressInfo(id) {
    var node = handNodes[id]._card;
    return Object.assign({
      id: id, node: node,
      pan: N('HandScroll').classList.contains('scrolls'),
      /* Fingerlupe (DESIGN.md 3): dieselbe wie bei KARMA (app.js) */
      loupe: function () {
        return hand.loupe(function (cid) { o.tapHand(cid, false, true); }, function (cid) { return handNodes[cid] && !handNodes[cid].classList.contains('ph') ? pressInfo(cid) : null; });
      },
      ids: function () { return [id]; },
      nodeFor: function (c) { return handNodes[c] ? handNodes[c]._card : null; },
      rotOf: rotOf,
      lift: function (on, long) { K.pressLift(node, on, long); },
      near: function (x, y) {
        var best = null, bd = 1e9, R = this.R;
        this.list.forEach(function (q) {
          var dx = x - q.c.x, dy = y - q.c.y, dd = Math.sqrt(dx * dx + dy * dy);
          var inZone = q.zone && x >= q.zone.x && x <= q.zone.x + q.zone.w && y >= q.zone.y - 20 && y <= q.zone.y + q.zone.h;
          if ((dd < R || inZone) && dd < bd) { bd = dd; best = q; }
        });
        return best;
      },
      target: function (x, y, dist) { var q = dist > 34 ? this.near(x, y) : null; return q ? q.t : null; },
      magnet: function () { return this.list.length === 1 ? this.list[0].land : null; }
    }, o.press(id, node));
  }
  /* Das geht nicht: Karte wackelt, Klopfen */
  function bad(node) {
    if (node) J.wobble(node);
    Hap.fire('bad');
    Snd.play('knock', 0, { gain: 0.8 });
  }

  /* ---------- Einstiegshinweise (DESIGN.md 5.6, 12.9): einer zur Zeit, gelernt sobald die Aktion einmal klappte ---------- */
  var tips = readJson('karma.tips'), seenAt = {};
  function saveTip(k, n) {
    tips[o.pre + '-' + k] = n;
    K.lsSet('karma.tips', JSON.stringify(tips));
  }
  function learned(k) { return !!tips[o.pre + '-' + k]; }
  function learn(k) { if (!learned(k)) saveTip(k, 1); }
  /* Wie oft ein Hinweis schon gezeigt wurde (zählt höchstens einmal je Zug) */
  function seen(k) { return +(tips[o.pre + '-n-' + k] || 0); }
  function countNow(k) { return seenAt[k] === seqKey(); }
  function count(k) {
    if (countNow(k)) return;
    seenAt[k] = seqKey();
    saveTip('n-' + k, seen(k) + 1);
  }
  /* Kurzer Hinweis im Band, etwa nach einem Fehltipp (flashTip: mit Spielhilfe, je höchstens zweimal) */
  var flashT = 0;
  function flashBand(txt, ms) {
    T.flashTxt = txt;
    clearTimeout(flashT);
    flashT = setTimeout(function () { T.flashTxt = ''; if (T.active) o.renderBand(o.disp()); }, ms);
    o.renderBand(o.disp());
  }
  function flashTip(k, txt, max) {
    if (!K.help() || seen(k) >= (max || 2)) return;
    count(k);
    flashBand(txt, 1700);
  }
  /* Geisterhand: zeigt die erste Geste vor, sobald der Tisch eine Weile ruht (o.ghost), höchstens 2× je Hinweis */
  function ghostPlan() {
    var key = seqKey();
    if (!K.help() || view().phase !== 'play' || T.ghostKey === key) return;
    T.ghostKey = key;
    setTimeout(function () {
      if (seqKey() === key && !T.ov && !T.pend && !T.sel && !T.endRun && screenOn() && visible()) o.ghost(o.disp());
    }, o.ghostMs);
  }
  function ghostShow(k, a, b, card) {
    var n = +(tips[o.pre + '-g-' + k] || 0);
    if (n >= 2) return;
    saveTip('g-' + k, n + 1);
    K.ghost(a, b, card);
  }

  /* ---------- Zeitlimit: Ring um den Avatar, Kopfleiste ----------
   * o.clock(v) → {seats: wer am Zug ist, quiet: meine Anzeige ruht (Animation), key: Zug (für den Tick-Ton)} */
  var tickSec = '';
  function tick() {
    if (!T.active) return;
    var v = view(), c = K.clock(), w = o.clock(v);
    if (v.phase === 'over') renderAgain();
    /* rush: Nachfrist zum „Fertig!“-Drücken (nur Naurang, Balken am Knopf) */
    var rush = !!c && c.kind === 'rush', on = !!c && (c.kind === 'turn' || rush) && v.phase === 'play';
    var left = on ? c.end - Date.now() : 0, secs = Math.max(0, Math.ceil(left / 1000)), f = on && c.total ? Math.max(0, Math.min(1, left / c.total)) : 0;
    var mine = on && !w.quiet && w.seats.indexOf(v.you) >= 0, low = mine && secs <= (rush ? 2 : 5);
    var sec = N('Sec'), bar = N('Bar'), rushBar = N('Rush');
    sec.hidden = bar.hidden = !mine;
    if (mine) {
      setText(sec, String(secs));
      bar.style.transform = 'scaleX(' + f.toFixed(3) + ')';
    }
    N('Turn').classList.toggle('low', low);
    if (rushBar) {
      rushBar.style.transform = 'scaleX(' + (mine && rush ? f.toFixed(3) : 0) + ')';
      if (mine && rush) rushBar.classList.toggle('low', low);
    }
    if (low && !rush && secs >= 1 && tickSec !== w.key + ':' + secs) { tickSec = w.key + ':' + secs; Snd.play('tick'); if (Snd.tick()) Hap.fire('tick'); }
    for (var s in chips) {
      var wait = on && w.seats.indexOf(+s) >= 0;
      chips[s].classList.toggle('low', wait && secs <= 5);
      if (!wait) continue;
      var deg = f * 360, half = chips[s]._clk.querySelectorAll('b');
      turnTo(half[0], Math.min(deg, 180));
      turnTo(half[1], Math.max(deg, 180));
    }
  }
  function turnTo(b, deg) {
    var r = 'rotate(' + (deg - 135).toFixed(1) + 'deg)';
    if (b.style.transform !== r) b.style.transform = r;
  }

  /* ---------- Momente ---------- */
  /* Großes Wort am Platz des Handelnden (knapp unter dem Chip) – sonst sagt das Spiel, wo (Band, Feld, Stapel) */
  function word(text, kind, seat, s) {
    var c = seat === view().you ? null : chips[seat], r = c && rectOf(c);
    F.bigWord(text, kind, r ? { x: r.x + r.w / 2, y: r.y + r.h + 26 } : o.wordAt(seat), s || 1, o.wordMs);
  }
  /* Stempel s knallt schräg (r Grad) auf c; der Tisch bebt */
  function stamp(s, c, r, quake, mine) {
    s.style.left = Math.round(c.x) + 'px';
    s.style.top = Math.round(c.y) + 'px';
    T.stampNode = s;
    var b = J.body(s, null, { fx: true });
    if (J.reduced()) { J.set(b, { r: r, o: 0 }); J.tween(b, { o: 1 }, { dur: 140 }); }
    else { J.set(b, { s: 3, r: -4, o: 0 }); J.tween(b, { o: 1 }, { dur: 90 }); J.to(b, { s: 1, r: r }, 'stamp'); }
    return J.wait(140).then(function () {
      Snd.play('stamp');
      Hap.fire(mine ? 'stamp' : 'tick');
      J.shake($('app'), quake);
    });
  }
  function stampOff(ms) {
    if (T.stampNode) F.fade(T.stampNode, { o: 0 }, { dur: ms });
    T.stampNode = null;
  }

  /* ---------- Snapshots: Ereignisse zeigen (DESIGN.md 4.2, 12.6) ---------- */
  function owns(snap) { return !!(snap && snap.stage === 'game' && snap.view && snap.view.game === o.game); }
  function reset() {
    o.reset();
    T.ov = T.sel = T.pend = T.endRun = null;
    wipe(incoming);
    if (T.stampNode) { drop(T.stampNode); T.stampNode = null; }
    T.overShown = false;
    F.finish();
    /* Neue Runde (Revanche, „Ohne Warten starten“): Chips der Endkarte und ein offener Fächer weichen */
    K.emoCover();
  }
  function leave() {
    if (!T.active) return;
    T.active = false;
    reset();
    doc.body.removeAttribute('data-game');
    clear(N('Hand')); wipe(handNodes); T.handOrder = [];
    for (var s in chips) drop(chips[s]);
    wipe(chips);
    relayout(); layKey = '';
    N('Over').classList.remove('open', 'shown', 'full');
    o.leave();
  }
  function settle() {
    T.ov = null;
    o.settling();
    for (var id in incoming) if (!(T.pend && T.pend.card === id && !T.pend.landed)) reveal(id);
    o.render();
    J.instant(false);
    ghostPlan();
    if (o.settled) o.settled();
  }
  /* Neuen Stand zeigen. Animiert wird nur, wenn seq um genau 1 steigt (oder die Runde beginnt); dann kommt eine Promise
   * zurück, und app.js wartet mit dem nächsten Stand darauf. */
  function apply(snap, prev, skip) {
    var v = snap.view, ev = v.ev, pv = prev && owns(prev) && prev.code === snap.code ? prev.view : null;
    var step = pv ? v.seq - pv.seq : 0, now = !!ev && ev.seq === v.seq;
    /* neue Runde oder Sprung zurück */
    var fresh = !pv || step < 0 || (pv.phase === 'over' && v.phase === 'play');
    T.cur = snap;
    if (!T.active) { T.active = true; doc.body.setAttribute('data-game', o.game); }
    if (fresh) { reset(); relayout(); o.fresh(); }
    /* own: eigener vorläufiger Zug, den dieses Ereignis bestätigt */
    var own = o.sync(snap);
    if (step > 0 && now && !skip && ev.auto) {
      K.toast(ev.seat === v.you ? o.autoText : 'Zeit abgelaufen: Für ' + nameOf(ev.seat) + ' wurde gespielt');
      Snd.play('timeout');
      if (ev.seat === v.you) Hap.fire('bad');
      if (o.auto) o.auto(ev);
    }
    if (pv && step >= 0) K.sayGone(prev, snap);
    var anim = !skip && screenOn() && visible(), p = null;
    /* neue Runde: Die Strafe (Rosette) der letzten Runde meldet sich einmal */
    if (fresh && anim && pv) J.later(o.pen.ms, swingAll);
    try {
      if (anim && fresh && v.seq === 1 && ev && ev.t === 'deal') p = o.animDeal(v);
      else if (anim && pv && pv.phase === 'play' && now && step === 1) p = o.animEv(pv, v, own);
    } catch (e) { console.error(e); p = null; }
    if (!p) {
      o.jump(own);
      T.endRun = null;
      if (!visible() || skip || !pv || (step !== 0 && step !== 1)) J.finishAll();
      if (v.phase === 'over') overNow();
      if (o.announce && fresh && v.phase === 'play' && v.seq === 1 && !skip) o.announce(v);
      settle();
      o.turnSignal(fresh && !anim);
      return null;
    }
    return p.then(function () { settle(); o.turnSignal(false); if (o.done) o.done(pv, v); }, function (e) {
      console.error(e);
      if (T.endRun) { T.endRun = null; overNow(); }
      settle();
    });
  }
  /* Hat der Host auf meinen offenen Zug geantwortet? (Gast: keine offene Aktion mehr) */
  function answered(snap) { return snap.isHost || (snap.pending === 0 && snap._n > T.pend.after); }

  /* ---------- Endkarte (DESIGN.md 5.5) ----------
   * o.star(v) = Hauptperson der Runde (Durak bzw. Sieger, null bei Unentschieden), o.hero füllt den Kopf, o.places liefert die
   * Zeilen {seat, place, cls}, o.streakText den Text der Serie. */
  var overAt = 0, overTimer = 0;
  function overNow() {
    var v = view(), first = !T.overShown, star = o.star(v), mine = star === v.you;
    if (v.phase !== 'over') return;
    if (first) { T.overShown = true; overAt = Date.now(); noteStreak(v); if (o.over) o.over(v); }
    o.render();
    if (!first) return;
    /* Die Endkarte gleitet herein: Meldungen und alte Vorschläge räumen ihr den Platz. Erst wenn sie steht, bieten sich am
     * Knopf unten links drei Reaktionen auf die Hauptperson an (Unentschieden: nichts, der Stempel genügt). */
    K.toastClear();
    K.emoCover();
    if (star != null) K.emoSuggest(o.overEmo[mine ? 1 : 0], mine ? -1 : star, 900);
  }
  function overReady() { return Date.now() - overAt > 450; }
  /* Persönliche Serie (nur auf diesem Gerät). o.stats: Namen der Felder in karma.stats, o.countStreak zählt weiter */
  function noteStreak(v) {
    var s = readJson('karma.stats'), key = o.stats.pre + seqKey() + ':' + v.you + ':' + names(v.players);
    if (s[o.stats.key] === key) { T.streak = s[o.stats.show] || null; return; }
    T.streak = o.countStreak(s, v);
    s[o.stats.key] = key; s[o.stats.show] = T.streak;
    K.lsSet('karma.stats', JSON.stringify(s));
  }
  function overName(seat) { return seat === view().you ? 'Du' : nameOf(seat); }
  function overAvatar(seat, cls) { return avatar(el('span', cls), view().players[seat], el('span', 'av-l')); }
  /* Strichliste als Kreide direkt hinter dem Namen, mit kleiner Zahl davor („1×“) – ein einzelner Strich allein sah aus wie
   * ein Darstellungsfehler. Der neue Strich wird geritzt, sobald die Karte steht. */
  function addTally(host, seat) {
    var n = K.winsOf(seat), since = Date.now() - overAt;
    if (!n) return;
    var t = el('span', 'dk-tl');
    t.appendChild(el('b', 'dk-tn', n + '×'));
    t.appendChild(K.tallyNode(n, seat === o.star(view()) && since < 900 ? Math.max(0, 650 - since) : null));
    host.appendChild(t);
  }
  function renderOver(d) {
    var v = d.v, over = N('Over');
    if (v.phase !== 'over' || !T.overShown) { over.classList.remove('open', 'shown'); over._k = ''; return; }
    var first = !over.classList.contains('open'), hist = T.cur.room && T.cur.room.history || [];
    renderAgain();
    if (F.changed(over, JSON.stringify([seqKey(), T.cur.lobby ? names(T.cur.lobby.players) : '', v.players.map(function (p, s) { return K.winsOf(s); }), T.streak, hist]))) fillOver(v, hist, first);
    if (first) {
      over.classList.add('open');
      clearTimeout(overTimer);
      overTimer = setTimeout(function () { over.classList.add('shown'); if (o.lift) o.lift(); }, 400);
    }
    if (o.lift) o.lift();
  }
  function fillOver(v, hist, first) {
    var hero = N('OverHero'), list = N('OverList'), me = v.you, dropIn = first ? ' drop-in' : '', rows = o.places(v);
    clear(hero); clear(list);
    hero.className = 'dk-hero' + o.hero(hero, v) + (o.star(v) === me ? ' me' : '') + dropIn;
    list.className = 'dk-places' + (rows.length > 3 ? ' two' : '');
    rows.forEach(function (x, k) {
      var r = el('div', 'dk-place' + (x.cls ? ' ' + x.cls : '') + (x.seat === me ? ' me' : '') + dropIn);
      if (first) r.style.setProperty('--k', String(k));
      if (x.place) r.appendChild(el('b', 'dk-pn', x.place));
      r.appendChild(overAvatar(x.seat, 'dk-pav'));
      r.appendChild(el('span', 'dk-pname', overName(x.seat)));
      addTally(r, x.seat);
      list.appendChild(r);
    });
    /* Verlaufsstreifen (5.5): die letzten 10 Hauptpersonen als kleine Avatare, älteste links, die neueste größer. Erst ab
     * zwei Runden – mit einer sagt es schon der Stempel. Wer gegangen ist, steht als blasses „?“ */
    var hb = N('Hist');
    clear(hb);
    hb.hidden = hist.length < 2;
    if (!hb.hidden) {
      var row = el('span', 'dk-hrow');
      hist.forEach(function (seat, i) {
        var p = v.players[seat], c = el('span', 'dk-hc' + o.hist.cls + (i === hist.length - 1 ? ' last' : '') + (seat === me ? ' me' : '') + (p ? '' : ' gone'));
        if (p) avatar(c, p); else c.textContent = '?';
        if (first) c.style.setProperty('--k', String(i));
        row.appendChild(c);
      });
      hb.appendChild(el('span', 'dk-hl', 'Zuletzt'));
      hb.appendChild(row);
      hb.setAttribute('aria-label', o.hist.label + hist.map(function (seat) { return v.players[seat] ? overName(seat) : 'weg'; }).join(', '));
    }
    N('Streak').hidden = true;
    if (T.streak) o.streakText(N('Streak'), T.streak);
  }

  /* ---------- Revanche: alle melden sich bereit, dann 3-s-Countdown (DESIGN.md 5.5, net.js room.again) ----------
   * Jeder (auch Gäste) tippt „Revanche“ und ist bereit; nochmal tippen nimmt es zurück – auch im Countdown. Die Chips
   * zeigen, wer bereit ist (Bots und Abwesende immer). Der Host kann ohne Warten starten. */
  var againWant = null, cdEnd = 0, cdSec = -1;
  function againOf(seat) { return !!(T.cur.room && T.cur.room.again) && T.cur.room.again[seat] === true; }
  function againMine() {
    var mine = againOf(view().you);
    /* mein Tipp gilt sofort – bis der Host ihn bestätigt oder 3 s vergangen sind */
    if (againWant && (againWant.on === mine || Date.now() - againWant.at > 3000)) againWant = null;
    return againWant ? againWant.on : mine;
  }
  function renderAgain() {
    var v = view(), me = v.you;
    if (v.phase !== 'over' || !T.overShown) { cdEnd = 0; return; }
    var mine = againMine(), ready = v.players.map(function (p, s) { return s === me ? mine : againOf(s); });
    var c = K.clock(), cd = c && c.kind === 'again' && mine ? Math.max(0, c.end - Date.now()) : -1;
    /* Chips: wer bereit ist */
    var host = N('Ready'), was = (host._k || '').split(':')[0];
    if (F.changed(host, ready.map(Number).join('') + ':' + names(v.players))) {
      clear(host);
      v.players.forEach(function (p, s) {
        var ch = avatar(el('span', 'dk-rc' + (ready[s] ? ' on' : '') + (s === me ? ' me' : '')), p, el('b'));
        ch.appendChild(el('i', 'dk-rk'));
        ch.setAttribute('aria-label', (s === me ? 'Du' : p.name) + (ready[s] ? ': bereit' : ': noch nicht bereit'));
        host.appendChild(ch);
        if (ready[s] && was.charAt(s) === '0' && !J.reduced()) { var b = J.body(ch); J.set(b, { s: 1.35 }); J.to(b, { s: 1 }, 'lift'); }
      });
    }
    /* Knopf: Revanche → Bereit (umrandet) → Countdown (füllt sich leer) */
    var btn = N('Rematch'), bar = btn.querySelector('.dk-cd'), cls = 'btn dk-again' + (cd >= 0 ? ' go' : mine ? ' sec on' : '');
    var secs = cd >= 0 ? Math.max(1, Math.ceil(cd / 1000)) : -1;
    if (btn.className !== cls) btn.className = cls;
    setText(N('AgainTxt'), cd >= 0 ? 'Los in ' + secs : mine ? 'Bereit' : 'Revanche');
    btn.setAttribute('aria-pressed', mine ? 'true' : 'false');
    if (cd >= 0 && c.end !== cdEnd) {
      cdEnd = c.end;
      bar.style.transition = 'none';
      bar.style.transform = 'scaleX(' + Math.min(1, cd / (c.total || 3000)).toFixed(3) + ')';
      void bar.offsetWidth;
      bar.style.transition = 'transform ' + Math.round(cd) + 'ms linear';
      bar.style.transform = 'scaleX(0)';
    } else if (cd < 0 && cdEnd) { cdEnd = 0; bar.style.transition = 'none'; bar.style.transform = 'scaleX(0)'; }
    if (secs !== cdSec && secs > 0) Snd.play('tick', 0, { gain: 0.8 });
    cdSec = secs;
    N('Now').hidden = !(T.cur.isHost && mine && cd < 0 && ready.indexOf(false) >= 0);
  }
  function againTap() {
    var v = view();
    if (!v || v.phase !== 'over' || !overReady()) return;
    var on = !againMine();
    againWant = { on: on, at: Date.now() };
    Hap.fire('tap');
    Snd.play(on ? 'place' : 'flip', 0, { gain: 0.6 });
    if (!act({ t: 'again', on: on })) againWant = null;
    if (on) K.emoCover();   // bereit: die Reaktions-Chips der Endkarte haben ausgedient
    renderAgain();
    if (on && !J.reduced()) J.kick(J.body(N('Rematch')), { s: -2 }, 'lift');
  }

  /* ---------- Lupe bei langem Drücken: o.holdOpen(h) zeigt, was unter dem Finger liegt (kind: was gedrückt ist) ---------- */
  var lupe = F.holder(T, {
    slip: function (q) { return q > 100; }, gap: 10, busy: o.holdBusy,
    open: function (h) {
      if (!J.reduced() && !Hap.ios()) Hap.fire('tick');
      o.holdOpen(h);
    }
  });
  function holdStart(e, kind, seat) {
    if (T.active && (e.pointerType !== 'mouse' || e.button === 0)) lupe.start(e, { kind: kind, seat: seat });
  }
  /* Der Tipp, der eine Lupe beendet hat, zählt nicht */
  function afterHold(fn) { return function (e) { if (Date.now() - T.holdAte > 400) fn(e); }; }

  /* ---------- Größe ---------- */
  function resize() {
    if (!T.active) return;
    relayout();
    o.resize();
  }
  /* Sicherheitsnetz: Ändert sich die Größe von Hand oder Mitte (Sitze, raus, Hoch/Quer), wird neu gemessen – sobald die
   * Hand anders breit ist oder moved() sagt, dass sich die Mitte (node) verschoben hat */
  function watch(node, moved) {
    if (!window.ResizeObserver) return;
    var raf = 0, ro = new ResizeObserver(function () {
      if (!T.active || raf) return;
      raf = requestAnimationFrame(function () { raf = 0; if (T.lay && (T.lay.hw !== N('HandScroll').clientWidth || moved && moved())) resize(); });
    });
    ro.observe(node);
    ro.observe(N('HandScroll'));
  }

  /* ---------- Für die Emoji-Reaktionen (emo.js): wo die Plätze sind ---------- */
  function spot(seat) {
    var v = view(), r;
    if (!v || seat == null || !v.players[seat]) return null;
    if (seat === v.you) {
      /* Ich: das Band (mit Etikett dessen Mitte, sonst die Bandlinie) – ly: dort landet ein Wurf auf mich, knapp über der
       * Hand, damit die Karten lesbar bleiben */
      var t = N('Tag'), tag = t.offsetParent && t.offsetWidth;
      r = rectOf(tag ? t : N('Band'));
      if (!r.w) r = rectOf(N('HandScroll'));
      if (!r.w) return null;
      var y = tag ? r.y + r.h / 2 : r.y + Math.min(r.h / 2, 12);
      return { x: r.x + r.w / 2, y: y, r: Math.min(22, Math.max(10, r.h / 2)), ly: y - 30 };
    }
    var c = chips[seat];
    if (!c || !c.parentNode) return null;
    r = rectOf(c._av);
    return r.w ? { x: r.x + r.w / 2, y: r.y + r.h / 2, r: r.w / 2 } : null;
  }
  function targets() {
    var out = [];
    for (var s in chips) { var c = +s !== view().you && spot(+s); if (c) { c.seat = +s; out.push(c); } }
    return out;
  }
  function hit(seat) {
    var c = chips[seat];
    if (seat === view().you) J.kick(J.body(N('Tag')), { y: 160 }, 'lift');
    else if (c && !J.reduced()) J.kick(J.body(c._av), { r: 120 }, 'wobble');
  }
  function emoBtn() { return N('Over').classList.contains('open') ? N('OverEmo') : N('Emo'); }

  /* ---------- Bedienung, die beide Tische haben ---------- */
  function listen() {
    N('Hand').addEventListener('pointerdown', function (e) {
      var hc = e.target.closest('.hc');
      if (!hc || !T.active || hc.classList.contains('ph') || incoming[hc.getAttribute('data-id')]) return;
      T.downAt = Date.now();
      K.startPress(e, pressInfo(hc.getAttribute('data-id')));
    });
    N('HandScroll').addEventListener('scroll', edgeSoon, { passive: true });
    N('Tag').addEventListener('click', awayTap);
    N('Rematch').addEventListener('click', againTap);
    N('Now').addEventListener('click', function () { if (overReady()) K.askRematch(); });
    N('ToLobby').addEventListener('click', function () { if (overReady()) K.session().lobby({ op: 'toLobby' }); });
    lupe.listen();
  }

  return Object.assign(T, {
    view: view, short: short, nameOf: nameOf, seqKey: seqKey, revealed: revealed, act: act, answered: answered,
    L: L, relayout: relayout, chipSpots: chipSpots, avatar: avatar, renderOpps: renderOpps, awayCls: awayCls, chipTap: chipTap, chipBubble: chipBubble, bubble: bubble, nod: nod, bump: bump,
    setBand: setBand, meAway: meAway, syncHand: hand.syncHand, handWave: hand.handWave, handSlotRect: handSlotRect, handCenter: handCenter, handSpot: handSpot, handFrom: handFrom, handPoint: handPoint,
    reveal: reveal, flyBack: flyBack, bad: bad, learned: learned, learn: learn, seen: seen, count: count, countNow: countNow, flashTip: flashTip, flashBand: flashBand,
    ghostPlan: ghostPlan, ghostShow: ghostShow, word: word, stamp: stamp, stampOff: stampOff, overNow: overNow, overName: overName, overAvatar: overAvatar, addTally: addTally, renderOver: renderOver,
    tick: tick, holdStart: holdStart, holdDim: lupe.dim, holdCard: lupe.card, afterHold: afterHold, watch: watch, listen: listen, spot: spot,
    /* Schnittstelle für app.js, vom Spiel ergänzt */
    table: function (more) {
      return Object.assign({ owns: owns, apply: apply, leave: leave, render: function () { if (T.active) o.render(); }, tick: tick, resize: resize,
        active: function () { return T.active; }, spot: spot, targets: targets, hit: hit, emoBtn: emoBtn }, more);
    }
  });
};
