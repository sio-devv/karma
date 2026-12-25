/* fx-ui – Bewegung und Saft für die Oberfläche außerhalb der Karten (Vorbild Balatro / Revolut):
 * Knöpfe mit Gewicht (Stauchen, Federn beim Loslassen, Herzschlag, Welle, Glanz, Funken), gleitende Segment-Auswahl, Titel-Buchstaben, Bildschirm-Wisch,
 * große Wörter Buchstabe für Buchstabe, Zähler mit Pop und Hochzählen, Zugwechsel-Hüpfer, „Du bist dran“, Lobby-Pops,
 * gestaffelte Blätter, Spotlight unter der Maus.
 * Hängt nur an allgemeinen Klassen (.btn, .seg, .sheet-wrap, .tbar, .opp, .dkc …) und beobachtet das DOM – neue Knöpfe,
 * Zeilen und Zähler machen von selbst mit. Auf fremden Knoten nur translate / rotate / scale (Juice schreibt transform),
 * bewegt wird per Web Animations (kein Klassen-Umschalten: das Spiel setzt className oft neu). */
(function () {
  'use strict';
  var win = window, doc = document, FX = win.FX, K = win.FXKit;
  var P = K.P, now = K.now, all = K.all, mk = K.mk, anim = K.anim, animOff = K.animOff, accCss = K.accCss;
  var fine = win.matchMedia('(hover: hover) and (pointer: fine)').matches;
  /* d genau über den Knoten n legen (Rechteck r, Rundung übernehmen) */
  function cover(d, n, r) {
    d.style.left = r.left + 'px'; d.style.top = r.top + 'px'; d.style.width = r.width + 'px'; d.style.height = r.height + 'px';
    d.style.borderRadius = win.getComputedStyle(n).borderRadius;
  }
  /* neuer Kasten in der Ebene über einem Knoten */
  function boxOver(n, cls, r) {
    r = r || n.getBoundingClientRect();
    if (r.width < 6 || r.height < 6) return null;
    var d = mk('div', cls);
    cover(d, n, r);
    K.layer('fxuLayer').appendChild(d);
    return d;
  }
  /* liegt der Knoten wirklich oben (nicht unter einem Blatt, nicht auf einem versteckten Bildschirm)? */
  function onTop(n, r) {
    return r.width >= 6 && r.height >= 6 && n.contains(doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  }

  /* ================= 1. Knöpfe ================= */
  var lastDown = 0, downBtn = null;
  function pressable(t) {
    var b = t.closest('button, .btn, [role="button"]');
    if (!b || b.disabled) return null;
    /* Stapel und Tisch-Flächen sind auch Knöpfe – dort misst Juice Rechtecke für Kartenflüge: nicht anfassen */
    if (b.closest('.table, .dk-table, .nr-table, .hand, .my-table, #fx') || b.querySelector('.card')) return null;
    return b;
  }
  function isPrimary(b) {
    return b.classList.contains('btn') && !/(^| )(sec|ghost|danger|small|away|quiet)( |$)/.test(b.className);
  }
  /* Drücken hält CSS (:active, gestaucht); beim Loslassen schnellt der Knopf über die Ruhelage hinaus und pendelt aus */
  function release(b) {
    var big = b.classList.contains('btn');
    anim(b, big
      ? [{ scale: '.955 .9' }, { scale: '1.07 .9', offset: .2 }, { scale: '.965 1.07', offset: .44 }, { scale: '1.022 .982', offset: .68 }, { scale: '.995 1.004', offset: .86 }, { scale: '1 1' }]
      : [{ scale: '.9 .9' }, { scale: '1.12 .92', offset: .24 }, { scale: '.95 1.07', offset: .52 }, { scale: '1.02 .99', offset: .78 }, { scale: '1 1' }],
      { duration: big ? 520 : 420, easing: 'ease-out' });
  }
  /* Herzschlag des Hauptknopfs: ein Ring löst sich vom Rand, der Knopf zuckt leicht mit */
  function beat(b, r) {
    var d = boxOver(b, 'fxu-beat', r);
    if (!d) return;
    var sx = 1 + 26 / r.width, sy = 1 + 26 / r.height;
    animOff(d, [{ scale: '1 1', opacity: .95 }, { scale: sx + ' ' + sy, opacity: 0 }], { duration: 760, easing: 'cubic-bezier(.2, .7, .3, 1)', fill: 'both' });
    anim(b, [{ scale: '1 1' }, { scale: '1.045 1.06', offset: .22 }, { scale: '.99 .985', offset: .55 }, { scale: '1 1' }], { duration: 460, easing: 'ease-out' });
  }
  function ripple(b, x, y) {
    var r = b.getBoundingClientRect();
    var d = boxOver(b, 'fxu-rip' + (isPrimary(b) ? '' : ' soft'), r);
    if (!d) return;
    if (!x && !y) { x = r.left + r.width / 2; y = r.top + r.height / 2; }
    var lx = x - r.left, ly = y - r.top;
    var rad = Math.hypot(Math.max(lx, r.width - lx), Math.max(ly, r.height - ly));
    var i = mk('i');
    i.style.cssText = 'left:' + (lx - rad) + 'px;top:' + (ly - rad) + 'px;width:' + rad * 2 + 'px;height:' + rad * 2 + 'px;';
    d.appendChild(i);
    animOff(i, [{ transform: 'scale(.05)', opacity: .9 }, { transform: 'scale(1)', opacity: 0 }], { duration: 520, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'forwards' }, d);
  }
  /* Glanzstreifen, der einmal über den Knoten zieht */
  function sheen(b, dur, r) {
    var d = boxOver(b, 'fxu-sheen', r);
    if (!d) return;
    var i = mk('i');
    d.appendChild(i);
    animOff(i, [{ translate: '-140% 0' }, { translate: '340% 0' }], { duration: dur, easing: 'cubic-bezier(.4,0,.3,1)', fill: 'both' }, d);
  }
  doc.addEventListener('pointerdown', function (e) {
    if (!P()) return;
    lastDown = now();
    var b = downBtn = pressable(e.target);
    if (!b) return;
    segRemember(b);
    if (b.matches('.btn, .seg button, .dz button, .game-tile, .rrow, .game-banner')) ripple(b, e.clientX, e.clientY);
  }, true);
  doc.addEventListener('pointerup', function (e) {
    var b = downBtn;
    if (P() && b && b.contains(e.target) && !b.disabled) release(b);
  }, true);
  doc.addEventListener('click', function (e) {
    if (!P()) return;
    var b = pressable(e.target);
    if (!b) return;
    if (!e.detail && now() - lastDown > 700) release(b);   /* Tastatur (Enter/Leertaste): kein pointerup */
    if (!isPrimary(b)) return;
    var x = e.clientX, y = e.clientY;
    if (!x && !y) { var c = FX.centerOf(b); x = c.x; y = c.y; }
    var acc = accCss();
    FX.burst(x, y, { n: 12, colors: [acc, '#fff', '#ffe9a8'], shape: 'spark', speed: [140, 420], life: [.25, .55], size: [1.5, 3], g: 700, drag: .08, add: true });
    if (P() > 1) FX.burst(x, y, { n: 4, colors: [acc, '#fff'], shape: 'star', speed: [60, 200], life: [.4, .7], size: [3, 6], size2: 0, g: 300, add: true });
    FX.ring(x, y, { r0: 4, r1: 46, life: .35, color: acc, alpha: .55, width: 2 });
  }, true);
  if (fine) doc.addEventListener('mouseover', function (e) {
    if (!P()) return;
    var b = e.target.closest('.btn');
    if (!b || b.disabled || (e.relatedTarget && b.contains(e.relatedTarget))) return;
    if (b._fxuSh && now() - b._fxuSh < 900) return;
    b._fxuSh = now();
    sheen(b, 560);
  }, true);
  /* Hauptknopf lädt ein: Herzschlag (Ring + Zucken), auf Stufe 2 dazu ein Glanzstreifen – nur wenn er wirklich oben liegt */
  var IDLE = '.btn.big:not(.sec):not(.ghost):not(.danger), .foot > .btn:not(.sec):not(.ghost):not(.danger), .over.open .over-btns > .btn:not(.sec)';
  var beatN = 0;
  setInterval(function () {
    beatN++;
    if (!P() || FX.lite() || doc.visibilityState === 'hidden' || now() - lastDown < 1500 || now() < quietUntil + 600) return;
    if (P() < 2 && beatN % 2) return;
    var b = all(doc, IDLE).find(function (x) { return !x.disabled && onTop(x, x.getBoundingClientRect()); });
    if (!b) return;
    var r = b.getBoundingClientRect();
    beat(b, r);
    if (P() > 1 && beatN % 2) sheen(b, 820, r);
  }, 2700);

  /* ---------- Segment-Schalter: die Auswahl gleitet vom alten zum neuen Feld ---------- */
  var GROUP = '.seg, .dz, [role="tablist"], [role="radiogroup"]';
  var segFrom = null;   /* { g: Gruppe, r: Rechteck des bisher gewählten Felds, t: Zeit } */
  function segRemember(b) {
    var g = b.closest(GROUP);
    segFrom = null;
    if (!g) return;
    var old = g.querySelector('[aria-pressed="true"], [aria-selected="true"]');
    if (!old || old === b) return;
    segFrom = { g: g, r: old.getBoundingClientRect(), t: now() };
  }
  function segSlide(b) {
    var s = segFrom;
    segFrom = null;
    if (!s || now() - s.t > 1200 || !s.g.contains(b)) return;
    var r = b.getBoundingClientRect(), d = boxOver(b, 'fxu-thumb', r);
    if (!d) return;
    var dx = s.r.left - r.left, dy = s.r.top - r.top, sx = s.r.width / r.width;
    animOff(d, [
      { translate: dx + 'px ' + dy + 'px', scale: sx + ' 1', opacity: 1, easing: 'cubic-bezier(.3,1.45,.5,1)' },
      { translate: '0 0', scale: '1 1', opacity: 1, offset: .72, easing: 'ease-out' },
      { translate: '0 0', scale: '1 1', opacity: 0 }
    ], { duration: 430, fill: 'both' });
  }
  function pop(n, k) {
    anim(n, [{ scale: '1' }, { scale: String(k), offset: .35 }, { scale: String(1 - (k - 1) * .3), offset: .7 }, { scale: '1' }], { duration: 340, easing: 'ease-out' });
  }
  K.watch(doc.body, { attributes: true, subtree: true, attributeFilter: ['aria-pressed', 'aria-selected'], attributeOldValue: true }, function (ms) {
    if (!P() || now() - lastDown > 1500) return;   /* nur nach einem Tipp – nicht beim stillen Neuzeichnen */
    for (var i = 0; i < ms.length; i++) {
      var t = ms[i].target;
      if (ms[i].oldValue === 'true' || t.getAttribute(ms[i].attributeName) !== 'true') {
        /* Umschalt-Knopf („Ton: an“ → „Ton: aus“) federt auch beim Ausschalten */
        if (t === downBtn && !t.closest(GROUP)) pop(t, 1.07);
        continue;
      }
      if (t.closest(GROUP)) { segSlide(t); pop(t, 1.09); }
      else if (t === downBtn) pop(t, 1.07);
    }
  });

  /* ================= 2. Startseite: Titel in Buchstaben ================= */
  var logo = doc.querySelector('.logo');
  function splitLogo() {
    if (logo.children.length) return;
    logo.setAttribute('aria-label', logo.textContent);
    K.letters(logo, 'fxu-ll', function (s, i) {
      s.setAttribute('aria-hidden', 'true');
      s.style.setProperty('--i', i);
    });
  }

  /* ================= 3. Bildschirmwechsel: Lichtwisch (nur an den Tisch und vom Tisch weg; die Bewegung der Inhalte
   * macht fx-screens.js) ================= */
  var wipeAt = 0;
  function wipe(back) {
    if (now() - wipeAt < 600) return;
    wipeAt = now();
    var w = mk('div', 'fxu-wipe'), d = mk('i', 'd'), a = mk('i', 'a'), b = mk('i', 'b');
    w.appendChild(d); w.appendChild(a); w.appendChild(b);
    K.layer('fxuLayer').appendChild(w);
    var from = back ? '150% 0' : '-110% 0', to = back ? '-110% 0' : '150% 0';
    anim(d, [{ opacity: .9 }, { opacity: 0 }], { duration: 300, easing: 'ease-out', fill: 'both' });
    anim(b, [{ translate: from }, { translate: back ? '-60% 0' : '300% 0' }], { duration: 300, delay: 40, easing: 'cubic-bezier(.5,0,.2,1)', fill: 'both' });
    animOff(a, [{ translate: from, opacity: 1 }, { translate: to, opacity: 1, offset: .8 }, { translate: to, opacity: 0 }], { duration: 340, easing: 'cubic-bezier(.45,0,.2,1)', fill: 'both' }, w);
    setTimeout(K.gone, 700, w);
  }

  /* ================= 4. Große Wörter ================= */
  FX.on('word', function (d) {
    var t = d.node.querySelector('.bw-t');
    if (!P() || !t || t.children.length) return;
    var len = Array.from(t.textContent).length, step = Math.min(34, 210 / len);
    if (len <= 28) K.letters(t, 'fxu-wl', function (s, k) { s.style.setProperty('--d', Math.round(k * step) + 'ms'); });
  });

  /* ================= 5. Zähler und 6. Zugwechsel: ein Blick aufs DOM je Bild, wenn sich etwas geändert hat ================= */
  var COUNT = '[class$="-count"], [class*="-count "], .opp-n, .dkc-n, .dk-n, .nr-n, .btn-count';
  var TURN = '.opp.turn, .dkc.wait, .dkc.turn';
  var cst = {}, turnKey = null, turnInit = false, dirty = false, quietUntil = 0;
  function numPop(n, up, big) {
    var k = big ? 1.55 : 1.38, hi = up ? 'rgba(120,255,170,' : 'rgba(255,214,110,';
    anim(n, [
      { scale: '1', filter: 'brightness(1)', outline: '0px solid ' + hi + '0)', outlineOffset: '0px' },
      { scale: String(k), filter: 'brightness(1.6)', outline: '2.5px solid ' + hi + '.95)', outlineOffset: '0px', offset: .28 },
      { scale: '.93', filter: 'brightness(1.15)', outline: '1.5px solid ' + hi + '.4)', outlineOffset: '5px', offset: .62 },
      { scale: '1', filter: 'brightness(1)', outline: '0px solid ' + hi + '0)', outlineOffset: '9px' }
    ], { duration: big ? 460 : 380, easing: 'ease-out' });
  }
  function countTo(n, st, from, to, text) {
    var c = { last: String(from), text: text, el: n }, t0 = now(), dur = Math.min(520, 70 * Math.abs(to - from) + 120);
    st.cnt = c;
    n.textContent = c.last;
    FX.tick(function (dt, t) {
      if (st.cnt !== c) return false;
      if (n.textContent !== c.last || !n.isConnected) { st.cnt = null; return false; }   /* das Spiel hat neu geschrieben */
      var k = Math.min(1, (t - t0) / dur);
      k = 1 - (1 - k) * (1 - k);
      if (k >= 1) { st.cnt = null; c.last = text; n.textContent = text; return false; }
      var s = String(Math.round(from + (to - from) * k));
      if (s !== c.last) { c.last = s; n.textContent = s; }
    });
  }
  function scan() {
    dirty = false;
    if (!P()) return;
    var idx = {}, calm = now() < quietUntil;
    all(doc, COUNT).forEach(function (n) {
      if (n.children.length) return;
      var key = '#' + n.id, c = n.classList[0];
      if (!n.id) { idx[c] = (idx[c] || 0) + 1; key = c + ':' + idx[c]; }
      var txt = n.textContent, st = cst[key];
      if (st && st.cnt && st.el === n && txt === st.cnt.last) return;   /* meine eigene Zwischenzahl */
      var m = /^\s*(\d{1,4})\s*(\/\s*\d+)?\s*$/.exec(txt);
      if (!m) { delete cst[key]; return; }
      var v = +m[1];
      if (!st) { cst[key] = { v: v, el: n, cnt: null }; return; }
      st.cnt = null;
      if (v !== st.v && !calm) {
        var jump = Math.abs(v - st.v);
        numPop(n, v > st.v, jump >= 3);
        if (jump >= 3 && jump <= 60 && !m[2] && st.el === n) countTo(n, st, st.v, v, txt);
      }
      st.v = v; st.el = n;
    });
    /* Zugwechsel: der Platz, der jetzt dran ist, hüpft kurz */
    var tn = doc.querySelector(TURN), tk = null;
    if (tn) {
      tk = tn.getAttribute('data-seat') || 'o' + all(doc, '.opp').indexOf(tn);
      if (tn.classList.contains('opp') && !tn._fxuPh) { tn._fxuPh = 1; tn.style.setProperty('--fxu-ph', -Math.round(now() % 2400) + 'ms'); }
    }
    if (tk !== turnKey) {
      turnKey = tk;
      if (tn && turnInit && !calm) {
        anim(tn, [{ translate: '0 0', scale: '1' }, { translate: '0 -5px', scale: '1.07', offset: .3 }, { translate: '0 1px', scale: '.985', offset: .65 }, { translate: '0 0', scale: '1' }], { duration: 430, easing: 'ease-out' });
      }
    }
    turnInit = true;
  }
  function seatPop(s) {
    var av = s.querySelector('.av') || s, c = FX.centerOf(av);
    if (!c.x && !c.y) return;
    var col = accCss();
    FX.ring(c.x, c.y, { r0: 18, r1: 54, life: .5, color: col, alpha: .6, width: 2.5 });
    FX.burst(c.x, c.y, { n: 9, colors: [col, '#fff'], shape: 'dot', speed: [90, 210], life: [.3, .6], size: [1.5, 3], size2: 0, g: 240, add: true });
  }
  K.watch(doc.body, { childList: true, subtree: true, characterData: true }, function (ms) {
    if (!P()) return;
    if (now() > quietUntil) {
      var seats = ms.flatMap(function (m) { return Array.from(m.addedNodes); }).filter(function (n) { return n.nodeType === 1 && n.matches('.seat.pop'); });
      seats.slice(0, 3).forEach(function (n) { win.requestAnimationFrame(function () { seatPop(n); }); });
    }
    if (!dirty) { dirty = true; win.requestAnimationFrame(scan); }
  });

  /* ---------- „Du bist dran“: die Zugleiste bekommt einen kurzen, deutlichen Auftritt ---------- */
  function myTurn(bar) {
    if (!P() || now() < quietUntil) return;
    var r = bar.getBoundingClientRect();
    if (r.width < 20) return;
    anim(bar, [{ rotate: '0deg' }, { rotate: '-2.2deg', offset: .2 }, { rotate: '1.6deg', offset: .5 }, { rotate: '-.6deg', offset: .78 }, { rotate: '0deg' }], { duration: 520, easing: 'ease-out' });
    sheen(bar, 600, r);
    var y = r.top + r.height / 2, col = accCss(), o = { n: 8, colors: [col, '#fff', '#ffe9a8'], shape: 'spark', speed: [120, 340], life: [.3, .6], size: [1.5, 3], g: 500, drag: .1, add: true, spread: 120 };
    o.angle = 180; FX.burst(r.left + 6, y, o);
    o.angle = 0; FX.burst(r.right - 6, y, o);
    if (P() > 1) FX.ring(r.left + r.width / 2, y, { r0: r.height / 2, r1: r.width * .62, life: .5, color: col, alpha: .35, width: 2 });
  }
  all(doc, '.tbar').forEach(function (bar) {
    K.onClass(bar, function (cl) { return cl.contains('me'); }, function (me) { if (me) myTurn(bar); });
  });

  /* ================= 7. Blätter: Inhalt gestaffelt, nur beim Aufgehen ================= */
  FX.on('sheet', function (d) {
    var w = d.node;
    clearTimeout(w._fxuT);
    if (!d.open) { w.removeAttribute('data-fxu-in'); return; }
    if (!P()) return;
    w.setAttribute('data-fxu-in', '');
    w._fxuT = setTimeout(function () { w.removeAttribute('data-fxu-in'); }, 950);
  });

  /* ================= 9. Spotlight unter der Maus (nur Geräte mit Maus, nur Stufe 2) ================= */
  var SPOT = '.game-tile, .dz button, .rrow, .code-card, .seat-box, .game-banner, .start-block, .room-opts, .btn.sec.big, .dk-place, .rank';
  var spot = null, spotT = null, spotR = null, spotAt = 0, spotQ = false, spotE = null;
  function spotHide() { if (spot) spot.classList.remove('on'); spotT = null; }
  function spotMove() {
    spotQ = false;
    var e = spotE;
    if (!e || P() < 2) { spotHide(); return; }
    var t = e.target.closest && e.target.closest(SPOT);
    if (!t || t.disabled) { spotHide(); return; }
    if (!spot) spot = K.layer('fxuLayer').appendChild(mk('div', 'fxu-spot'));
    if (t !== spotT || now() - spotAt > 350) {
      var r = t.getBoundingClientRect(), clip = 'none', sc = t.closest('.scrolly, .scrollx, .sheet');
      if (sc && sc !== t) {
        var q = sc.getBoundingClientRect();
        clip = 'inset(' + Math.max(0, q.top - r.top) + 'px ' + Math.max(0, r.right - q.right) + 'px ' + Math.max(0, r.bottom - q.bottom) + 'px ' + Math.max(0, q.left - r.left) + 'px)';
      }
      cover(spot, t, r);
      spot.style.clipPath = clip;
      spotT = t; spotR = r; spotAt = now();
    }
    spot.style.setProperty('--x', (e.clientX - spotR.left) + 'px');
    spot.style.setProperty('--y', (e.clientY - spotR.top) + 'px');
    spot.classList.add('on');
  }
  if (fine) {
    doc.addEventListener('pointermove', function (e) {
      if (e.pointerType && e.pointerType !== 'mouse') return;
      spotE = e;
      if (!spotQ) { spotQ = true; win.requestAnimationFrame(spotMove); }
    }, { passive: true, capture: true });
    doc.addEventListener('scroll', function () { spotE = null; spotHide(); }, { passive: true, capture: true });
    doc.addEventListener('pointerdown', function () { spotAt = 0; }, true);
    doc.addEventListener('mouseleave', function () { spotE = null; spotHide(); });
  }

  /* ================= Anschlüsse ================= */
  function start() {
    quietUntil = now() + 900;   /* beim Aufbau eines Bildschirms nicht alles auf einmal hüpfen lassen */
    if (P()) splitLogo();
  }
  FX.on('screen', function (d) {
    cst = {}; turnKey = null; turnInit = false;
    spotHide();
    start();
    if (P() && /swap|game/.test(d.id + d.was)) wipe(K.back(d));
  });
  FX.on('level', function (d) {
    if (d.power) { splitLogo(); return; }
    /* aus: Reste wegräumen, laufende Zähler beenden */
    logo.textContent = logo.textContent;   /* Buchstaben wieder zu glattem Text */
    for (var k in cst) if (cst[k].cnt) cst[k].cnt.el.textContent = cst[k].cnt.text;
    cst = {}; spot = null;
    K.gone(doc.getElementById('fxuLayer'));
    all(doc, '[data-fxu-in]').forEach(function (n) { n.removeAttribute('data-fxu-in'); });
  });
  start();
})();
