/* fx-motion – Gewicht und Federung rund um die Kartenbewegung (zweite Runde, Vorbild Balatro).
 * Juice (juice.js) bewegt die fliegende Karte selbst: Anlauf, Schräglage, Überschwingen, Stauchen. Diese Datei kümmert
 * sich um alles, was DANEBEN reagiert – in allen drei Spielen gleich, weil alle dieselbe Hand (.hand > .hc > .bob > .card)
 * und dieselben Flüge benutzen:
 *   1. Landung in der Hand: der Flug-Klon verschwindet im Moment der Landung, die echte Karte „schnappt“ ein
 *      (stauchen, strecken, aus dem geschlossenen Fächer aufdrehen) und die Nachbarn zucken als Welle nach außen.
 *   2. Landung auf dem Tisch: die Karten, die schon dort liegen, zittern kurz.
 *   3. Abheben vom Nachziehstapel: der Stapel gibt einen Rückstoß gegen die Flugrichtung und federt nach.
 *   4. Auswählen: die Karte wackelt beim Abheben, die Nachbarn rücken zur Seite, solange sie gewählt ist.
 * Geschrieben werden nur Klassen und CSS-Variablen; bewegt wird in fx-motion.css über translate, rotate und scale
 * (einzelne Eigenschaften – transform und opacity der Karten gehören Juice). Layout wird nie in einer Schleife über
 * Bilder gelesen: nur einmal je Landung bzw. höchstens alle 400 ms für die Stapel. Bei FX.power() === 0 passiert nichts. */
(function () {
  'use strict';
  var win = window, doc = document, FX = win.FX, K = win.FXKit, P = K.P, now = K.now, $ = K.$, all = K.all, rect = K.rect, mid = FX.mid;
  var HANDS = [$('hand'), $('dkHand'), $('nrHand')], STOCKS = [['stock', 'stockCards'], ['dkStock', 'dkStack'], ['nrStock', 'nrStack']];

  /* Eine Klassen-Animation (neu) starten, ohne Layout zu erzwingen */
  function pulse(n, cls, ms) {
    var T = n._fxmT || (n._fxmT = {});
    if (T[cls]) {   /* läuft noch: von vorn */
      clearTimeout(T[cls]);
      n.getAnimations().forEach(function (a) { if (a.animationName === cls) { a.cancel(); a.play(); } });
    } else n.classList.add(cls);
    T[cls] = setTimeout(function () { T[cls] = 0; n.classList.remove(cls); }, ms);
  }

  /* ---------- 1 + 2: Landung ---------- */
  var landed = [];
  FX.on('land', function (d) {
    if (!P()) return;
    /* Erst kommen (als Mikrotask) die aufgedeckten Handkarten dran, danach der Rest: Karten auf dem Tisch */
    if (!landed.length) setTimeout(flush, 0);
    landed.push({ node: d.node, c: mid(d.to), w: d.to.w, h: d.to.h, land: d.opt.land != null ? d.opt.land : 1, used: false });
  });
  function flush() {
    var l = landed;
    landed = [];
    if (!P()) return;
    l.map(function (d) {
      var el = !d.used && d.land > 0 && doc.elementFromPoint(d.c.x, d.c.y);
      return el && el.closest('.card');
    }).filter(function (c) { return c && !c.closest('.hand'); }).slice(0, 3).forEach(function (hit) {
      var near = all(hit.parentNode, ':scope > .card:not(.inflight):not(.jhide)').filter(function (n) { return n !== hit; });
      near.reverse().slice(0, 5).forEach(function (n, k) {
        n.style.setProperty('--fxm-a', (k % 2 ? -1 : 1) * (1 - k * .15));
        pulse(n, 'fxm-jolt', 420);
      });
    });
  }
  /* Handkarten wurden sichtbar (Klasse incoming fiel weg) – gehört dazu ein Klon, der gerade eben gelandet ist? */
  function reveal(list) {
    if (!landed.length || !P()) return;
    list.map(rect).forEach(function (r, i) {
      if (!r) return;
      var c = mid(r), best = null, bd = 1e9;
      landed.forEach(function (L) {
        var dx = Math.abs(L.c.x - c.x), dy = Math.abs(L.c.y - c.y);
        if (!L.used && dx < L.w * .8 && dy < L.h * .8 && dx + dy < bd) { best = L; bd = dx + dy; }
      });
      if (!best) return;
      best.used = true;
      /* Übergabe: Der Klon hat seine Arbeit getan (Juice räumt ihn weg, sobald er ruht) – ab jetzt federt die echte Karte */
      best.node.style.visibility = 'hidden';
      snapIn(list[i], best.land);
    });
  }
  function snapIn(hc, land) {
    var kids = Array.from(hc.parentNode.children), n = kids.length, me = hc._i, card = hc._card;
    /* aus dem geschlossenen Fächer aufdrehen: außen stärker, in der Mitte gerade */
    var t = n > 1 ? me / (n - 1) - .5 : 0;
    card.style.setProperty('--fxm-r', (Math.round(-t * 26 * 10) / 10 || (Math.random() < .5 ? -4 : 4)) + 'deg');
    pulse(card, 'fxm-pop', 560);
    if (FX.lite()) return;
    var reach = P() > 1 ? 3 : 2;
    kids.forEach(function (o) {
      var di = o._i - me, ad = Math.abs(di), oc = o._card;
      if (!di || ad > reach || o.classList.contains('incoming') || oc.classList.contains('lifted')) return;
      oc.style.setProperty('--fxm-a', String((di < 0 ? -1 : 1) * (1 - (ad - 1) * .3) * Math.min(1.3, .6 + .5 * land)));
      oc.style.setProperty('--fxm-d', (ad - 1) * 42 + 'ms');
      pulse(oc, 'fxm-rip', 520 + ad * 42);
    });
  }

  /* ---------- 4: Auswählen ---------- */
  var dirty = new Set();
  function isSel(hc) { return !!hc && hc.classList.contains('sel'); }
  /* Nachbar einer gewählten Karte rückt von ihr weg (Karten zwischen zwei gewählten bleiben, wo sie sind) */
  function spread(hand) {
    var by = [];
    all(hand, '.hc').forEach(function (hc) { by[hc._i] = hc; });
    by.forEach(function (hc, i) {
      var on = P() > 0 && !isSel(hc), l = on && isSel(by[i - 1]), r = on && isSel(by[i + 1]);
      hc.classList.toggle('fxm-pl', r && !l);
      hc.classList.toggle('fxm-pr', l && !r);
    });
  }
  function mark(hand) {
    if (!dirty.size) win.requestAnimationFrame(function () { dirty.forEach(spread); dirty.clear(); });
    dirty.add(hand);
  }
  function seen(hc) {
    hc._fxmIn = hc.classList.contains('incoming');
    hc._fxmSel = isSel(hc);
  }
  HANDS.forEach(function (hand) {
    all(hand, '.hc').forEach(seen);
    K.watch(hand, { attributes: true, attributeFilter: ['class'], subtree: true, childList: true }, function (ms) {
      var shown = [];
      ms.forEach(function (m) {
        var t = m.target;
        if (m.type === 'childList') {
          if (t !== hand) return;
          m.addedNodes.forEach(seen);
          mark(hand);
          return;
        }
        if (!t.classList.contains('hc') || !t.parentNode) return;
        var wasIn = t._fxmIn, wasSel = t._fxmSel, sel = isSel(t);
        seen(t);
        if (wasIn && !t._fxmIn) shown.push(t);
        if (wasSel === sel) return;
        mark(hand);
        if (P() && !t._card.classList.contains('lifted')) pulse(t._card, sel ? 'fxm-sel' : 'fxm-unsel', sel ? 520 : 320);
      });
      reveal(shown);
    });
  });

  /* ---------- 3: Rückstoß des Nachziehstapels ---------- */
  var stockAt = -1e9, stockR = [];
  function stocks() {
    if (now() - stockAt >= 400) {
      stockAt = now();
      stockR = STOCKS.map(function (id) { return { n: $(id[1]), r: rect($(id[0])), next: 0 }; }).filter(function (s) { return s.r; });
    }
    return stockR;
  }
  FX.on('fly', function (d) {
    if (!P() || !d.from || !d.to) return;
    var c = mid(d.from), to = mid(d.to), dl = Math.max(0, d.opt.delay || 0), at = now() + dl;
    var s = stocks().find(function (o) { var r = o.r; return c.x >= r.x && c.x <= r.x + r.w && c.y >= r.y && c.y <= r.y + r.h; });
    if (!s || at < s.next) return;   /* im Strom: höchstens ein Ruck je 90 ms */
    s.next = at + 90;
    var dx = to.x - c.x, dy = to.y - c.y, m = Math.sqrt(dx * dx + dy * dy) || 1;
    function kick() {
      if (!P()) return;
      s.n.style.setProperty('--fxm-x', Math.round(-dx / m * 60) / 10 + 'px');
      s.n.style.setProperty('--fxm-y', Math.round(-dy / m * 60) / 10 + 'px');
      pulse(s.n, 'fxm-kick', 460);
    }
    if (dl > 8) setTimeout(kick, dl); else kick();
  });

  /* 3D-Neigung fliegender Karten (juice.js) nur auf voller Stufe und nicht auf gebremsten Geräten */
  function syncTilt() { win.Juice.cfg.tilt = P() > 1 && !FX.lite(); }
  syncTilt();
  FX.on('level', function (d) {
    syncTilt();
    stockAt = -1e9;
    HANDS.forEach(mark);
    if (!d.power) landed = [];
  });
})();
