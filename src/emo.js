/* Emoji-Reaktionen (DESIGN.md 7) – für KARMA und Durak gleich. app.js ruft KarmaEmo(K) einmal auf und reicht herein:
 *   K.J, K.Snd, K.Hap, K.el, K.drop, K.rectOf, K.lsGet/lsSet, K.session() (session.emo(k, to))
 *   K.button()        sichtbarer Emoji-Knopf des laufenden Spiels (KARMA #emoBtn, Durak #dkEmo, Naurang #nrEmo)
 *                     oder null
 *   K.me()            eigener Sitz (oder -1)
 *   K.spot(seat)      Mitte eines Platzes {x, y, r} – Gegner: Avatar/Panel, ich: eigene Auslage bzw. Rollenband
 *   K.targets()       Gegner, auf die man werfen kann: [{seat, x, y, r}]
 *   K.hit(seat)       Gegner wurde getroffen (Avatar wackelt 3°)
 *   K.busy()          ich bin gerade am Zug (angreifen/verteidigen bzw. KARMA dran): keine Vorschlags-Chips über Hand und Feld
 *   K.avoid()         Rechtecke, auf die der Wurf-Hinweis nicht soll (Durak: Paar-Zähler)
 *   K.sugAt(sheet)    Mitte der Vorschlags-Reihe {x, y}, wenn der Tisch einen freien Platz kennt (Naurang am Rundenende:
 *                     über der Vergleichshand bzw. auf der leeren Hand); null = wie unten beschrieben
 *   K.hold(seat)      ms, die eine fremde Reaktion auf diesen Sitz noch warten soll (Naurang: solange der Stempel auf
 *                     dem Sieger liegt); 0 = sofort
 *
 * Bedienung: Tipp auf den Knopf öffnet einen Fächer mit 6 Reaktionen (Bogen, Feder lift). Tipp auf eine Reaktion: sie
 * steigt über dem eigenen Platz auf. Auf einen Gegner ziehen (oder in seine Richtung werfen): sie fliegt im Bogen
 * hin, klatscht auf und bleibt 1,5 s. Nach großen Momenten bietet suggest() drei passende Reaktionen als Chips an.
 * Netz: session.emo(k, to) – der Absender zeigt seine Reaktion sofort; fremde kommen über got(e). Alles hier ist nur
 * Bild und Ton, es sperrt nie die Eingabe (Ebenen pointer-events: none, nur Knopf, Fächer und Chips sind tippbar).
 * Alle Körper hier sind Schmuck (Juice deco): Sie beschleunigen keine Karte, werden nicht beschleunigt und enden selbst,
 * auch wenn der Tisch per finishAll springt. Pausen laufen darum über setTimeout, nicht über J.wait.
 * Ein offener Fächer fängt keine Tipps: Ein Tipp daneben klappt ihn zu und kommt trotzdem am Tisch an. */
var KarmaEmo = function (K) {
  'use strict';
  var J = K.J, Snd = K.Snd, Hap = K.Hap, el = K.el, drop = K.drop, rectOf = K.rectOf, doc = document;
  var LIST = window.KarmaNet.EMOJI;
  var NAMES = ['Lachen', 'Klatschen', 'Feuer', 'Schreck', 'Beeil dich!', 'Prost'];
  var layer = doc.getElementById('emo'), fx = doc.getElementById('fx');
  var show = K.lsGet('karma.emo') !== '0';   // Reaktionen anderer zeigen (je Gerät)
  var fan = null, sug = null, ring = null, live = [];
  var MAX_LIVE = 8;

  function W() { return window.innerWidth; }
  function H() { return window.innerHeight; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function center(n) { var r = rectOf(n); return { x: r.x + r.w / 2, y: r.y + r.h / 2, r: Math.max(r.w, r.h) / 2 }; }
  function tipN() { return +K.lsGet('karma.emoTip') || 0; }
  function pause(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }
  function deco(n) { return J.body(n, null, { fx: true, deco: true }); }

  /* ---------- Bild: eine Reaktion in #fx ---------- */
  function node(k, size) {
    var n = el('div', 'emo-f');
    n.appendChild(el('i', null, LIST[k]));
    n.style.width = n.style.height = size + 'px';
    n.style.fontSize = Math.round(size * 0.78) + 'px';
    n._jw = n._jh = size;
    fx.appendChild(n);
    deco(n);
    live.push(n);
    /* Nie mehr als 8 auf einmal: die älteste verschwindet */
    if (live.length > MAX_LIVE) drop(live.shift());
    return n;
  }
  function gone(n) {
    var i = live.indexOf(n);
    if (i >= 0) live.splice(i, 1);
    drop(n);
  }
  function box(c, s) { return { x: c.x - s / 2, y: c.y - s / 2, w: s, h: s }; }
  /* Steigt über einem Platz auf (1,2 s, 60 px, leichtes Schwanken per CSS) */
  function rise(k, c, big) {
    if (!c) return;
    var s = big ? 52 : 40, n = node(k, s), b = n._jb;
    n.classList.add('rise');
    /* Start knapp über dem Platz, steigt 60 px; ganz oben (Gegner in der ersten Reihe) beginnt es auf dem Avatar und
     * bleibt unter der Kopfleiste */
    var top = 50, x = c.x - s / 2 + (Math.random() - 0.5) * 10, y = c.y - (c.r || 20) - s * 0.35, rise = 60;
    if (y - rise < top) { y = Math.max(top, c.y - s * 0.6); rise = Math.max(14, Math.min(60, y - top + 14)); }
    y = clamp(y, top, H() - s - 8);
    x = clamp(x, 6, W() - s - 6);
    if (J.reduced()) {
      J.set(b, { x: x, y: y, o: 0 });
      J.tween(b, { o: 1 }, { dur: 140 }).then(function () { return pause(900); }).then(function () { return J.tween(b, { o: 0 }, { dur: 200 }); }).then(function () { gone(n); });
      return;
    }
    J.set(b, { x: x, y: y + 10, s: 0.3, o: 0 });
    J.to(b, { s: 1, o: 1 }, 'lift');
    J.tween(b, { y: y - rise }, { dur: 1200, ease: 'outQuad' }).then(function () {
      return J.tween(b, { o: 0, s: 0.8 }, { dur: 220 });
    }).then(function () { gone(n); });
  }
  /* Fliegt im Bogen von a nach b, klatscht auf (s 1,4 → 1), der Getroffene wackelt, bleibt 1,5 s.
   * held: die Kopie, die schon am Finger hängt (Wurf aus dem Fächer) – sie fliegt von dort, wo sie ist (from = null) */
  function hurl(k, from, to, seat, held) {
    /* Trifft es mich, landet es knapp über der Hand (to.ly) und bleibt kürzer – meine Karten bleiben lesbar */
    var me = seat === K.me(), s = me ? 46 : 42, n = held || node(k, s), b = n._jb;
    /* nie genau aufeinander: kleiner Versatz und Drehung, damit drei schnelle Würfe drei Treffer zeigen */
    var jx = (Math.random() - 0.5) * 26, jy = me ? 0 : (Math.random() - 0.5) * 16, ty = me && to.ly != null ? to.ly : to.y;
    var dst = box({ x: clamp(to.x + jx, s / 2 + 4, W() - s / 2 - 4), y: clamp(ty + jy, s / 2 + 30, H() - s / 2 - 4) }, s);
    dst.r = (Math.random() - 0.5) * 24;
    var src = from ? box(from, s) : null;
    /* Bogen nach Strecke (≤ 70 px) und nie über die Kopfleiste; aus dem Ziehen direkt auf dem Ziel losgelassen: kein
     * Flug, es klatscht an Ort und Stelle auf */
    var p0 = src || { x: b.p.x, y: b.p.y }, dist = Math.sqrt((dst.x - p0.x) * (dst.x - p0.x) + (dst.y - p0.y) * (dst.y - p0.y));
    var arc = Math.max(0, Math.min(70, dist * 0.35, Math.min(p0.y, dst.y) - 44));
    function landed(quiet) {
      if (quiet) return;
      Snd.play('emoPop', 0, { gain: 0.9 });
      if (!J.reduced()) { J.set(b, { s: 1.4 }); J.to(b, { s: 1 }, 'stamp'); }
      K.hit(seat);
    }
    var go;
    if (!src && dist < 40) {
      J.to(b, { x: dst.x, y: dst.y, r: dst.r, rx: 0, ry: 0, lift: 0 }, 'snap');
      landed(false);
      go = Promise.resolve();
    } else {
      go = J.fly(n, src, dst, { dur: J.reduced() ? null : 420, arc: arc, spin: (dst.x >= p0.x ? 1 : -1) * 18, land: 0, keep: true, onLand: landed });
    }
    go.then(function () {
      return pause(me ? 1000 : 1500);
    }).then(function () {
      return J.tween(b, { o: 0, y: b.p.y - 12 }, { dur: 240 });
    }).then(function () { gone(n); });
  }
  /* Eine Reaktion zeigen: from = Sitz des Absenders, to = Ziel-Sitz oder -1 */
  function play(k, from, to, start) {
    var me = K.me();
    if (to >= 0 && to !== from) {
      var a = start || K.spot(from), b = K.spot(to);
      if (!b) return;
      if (!a) a = { x: W() / 2, y: -30 };
      hurl(k, a, b, to);
    } else {
      rise(k, K.spot(from), from === me);
      Snd.play('emoPop', 0, { gain: 0.7 });
    }
  }

  /* Reaktion eines anderen (session onEmo). Hält der Tisch den Ziel-Sitz gerade frei (Stempel), wartet sie –
   * höchstens 16 Runden (n), etwa 4 s */
  function got(e, n) {
    if (!show || doc.visibilityState === 'hidden' || !K.button()) return;
    var w = K.hold(e.to), tries = n || 0;
    if (w > 0 && tries < 16) setTimeout(got, w, e, tries + 1); else play(e.k, e.from, e.to);
  }

  /* ---------- Senden ---------- */
  function emit(k, to) { try { return K.session().emo(k, to); } catch (e) { return false; } }
  function send(k, to, start) {
    if (!emit(k, to)) {
      /* zu viele auf einmal (Token-Eimer) oder kein Raum: Knopf wackelt kurz, sonst nichts */
      var bt = K.button();
      if (bt) J.wobble(bt);
      Hap.fire('bad');
      return;
    }
    Hap.fire('tick');
    play(k, K.me(), to, start);
  }

  /* ---------- Tippbare Reaktionen (Fächer: emo-it, Vorschlag: emo-sug) ---------- */
  /* Reaktion k mit Mitte p {x, y, r Drehung} und halber Größe h: springt nach dl ms aus dem Knopf (Mitte c, Drehung r0) */
  function chip(cls, k, p, h, c, r0, dl) {
    var it = el('button', cls);
    it.type = 'button';
    it.setAttribute('data-k', k);
    it.setAttribute('aria-label', NAMES[k]);
    it.appendChild(el('i', null, LIST[k]));
    layer.appendChild(it);
    it._x = p.x - h; it._y = p.y - h; it._r = p.r || 0;
    var b = deco(it);
    if (J.reduced()) { J.set(b, { x: it._x, y: it._y, o: 0 }); J.tween(b, { o: 1 }, { dur: 120 }); }
    else {
      J.set(b, { x: c.x - h, y: c.y - h, s: 0.3, o: 0, r: r0 });
      J.later(dl, function () { J.to(b, { x: it._x, y: it._y, s: 1, o: 1, r: it._r }, 'lift'); });
    }
    return it;
  }
  /* Reaktionen verschwinden: chosen springt kurz auf (up px höher) und verlischt; way(k) = [Ziel, Tween] der übrigen */
  function fold(items, fast, chosen, up, way) {
    items.forEach(function (it, k) {
      var b = it._jb, w = way(k);
      it.classList.add('out');   // verblassend: fängt keinen Tipp mehr ab (er geht an die Karte darunter)
      if (it._gone || fast || J.reduced()) { drop(it); return; }
      if (it === chosen) w = [up ? { s: 1.35, o: 0, y: b.p.y - up } : { s: 1.35, o: 0 }, { dur: 160, ease: 'outQuad' }];
      J.tween(b, w[0], w[1]).then(function () { drop(it); });
    });
  }

  /* ---------- Fächer ---------- */
  function open() {
    var bt = K.button();
    if (!bt || fan) return;
    hideSug();
    var c = center(bt), n = LIST.length;
    /* Fächer wie ein Kartenblatt: flacher Bogen über dem Knopf, zur Bildschirmmitte hin versetzt, jede Reaktion leicht
     * schräg (±5° je Platz). Abstand 52 px – breit genug für den Daumen. */
    var box = bt.closest('.over-box'), mid = box ? center(box).x : W() / 2;
    var gap = 52, half = gap * (n - 1) / 2 + 26, side = c.x > mid ? -1 : 1;
    var fx0 = clamp(c.x + side * (half - 30), half + 6, W() - half - 6), fy0 = c.y - 70;
    if (fy0 < 70) fy0 = c.y + 70;
    /* Quer am Tisch sitzt der Knopf rechts unter dem Feld: Ein Bogen nach links läge auf den Karten, die ich schlagen
     * muss. Dort steht der Fächer als kleiner Stapel 2 × 3 rechts über dem Knopf (Teeglas-Ecke), die zweite Spalte
     * etwas höher, wie zwei aufgefächerte Kartenreihen. */
    var pts = [], k, t, stack = !box && W() > H() && c.x > W() * 0.6;
    if (stack) {
      var cx0 = c.x + 40, cx1 = c.x + 92, sh = Math.max(0, cx1 + 29 - W());
      cx0 -= sh; cx1 -= sh;
      for (k = 0; k < n; k++) {
        var row = 2 - Math.floor(k / 2), col = k % 2;
        pts.push({ x: col ? cx1 : cx0, y: Math.max(76, c.y - 56 - row * 50 - (col ? 12 : 0)), r: col ? 5 : -5 });
      }
    } else {
      for (k = 0; k < n; k++) { t = k - (n - 1) / 2; pts.push({ x: fx0 + t * gap, y: fy0 + t * t * 4, r: t * 5 }); }
    }
    layer.classList.add('open');
    bt.classList.add('on');
    /* vom Knopf aus nacheinander (der nächste zuerst) */
    var items = pts.map(function (p, k) { return chip('emo-it', k, p, 23, c, -side * 40, (side < 0 ? n - 1 - k : k) * 22); });
    fan = { items: items, c: c, bt: bt };
    /* Die ersten zwei Male: ein Wort, wie man wirft */
    if (tipN() < 2 && K.targets().length) {
      K.lsSet('karma.emoTip', String(tipN() + 1));
      var tp = el('div', 'emo-tip', 'Auf einen Gegner ziehen: werfen');
      layer.appendChild(tp);
      if (stack) tp.classList.add('two');
      var tw = tp.offsetWidth, th = tp.offsetHeight, tx, ty;
      if (stack) {
        /* quer (Stapel rechts): zweizeilig neben dem Knopf, zur freien Seite hin – nie aufs Feld */
        var right = W() - (c.x + 28) >= tw + 8;
        tx = right ? c.x + 28 + tw / 2 : c.x - 28 - tw / 2;
        ty = c.y;
      } else {
        /* über dem höchsten Platz des Bogens; liegt dort etwas, das man lesen muss (Durak: Paar-Zähler), darüber */
        tx = clamp(fx0, tw / 2 + 8, W() - tw / 2 - 8);
        ty = Math.max(40, fy0 - 50);
        K.avoid().forEach(function (r) {
          if (!r || !r.w) return;
          if (tx + tw / 2 > r.x && tx - tw / 2 < r.x + r.w && ty + th / 2 > r.y && ty - th / 2 < r.y + r.h) ty = Math.max(40, r.y - th / 2 - 6);
        });
      }
      tp.style.left = Math.round(clamp(tx, tw / 2 + 8, W() - tw / 2 - 8)) + 'px';
      tp.style.top = Math.round(ty) + 'px';
      fan.tip = tp;
    }
    Snd.play('flip', 0, { gain: 0.35 });
  }
  /* Zuklappen: die übrigen Reaktionen falten sich in den Knopf zurück (130 ms). chosen = die gewählte – sie springt
   * kurz auf und verlischt (Tipp) oder ist schon unterwegs (Wurf, chosen._gone); die anderen folgen von ihr aus. */
  function close(fast, chosen) {
    if (!fan) return;
    var f = fan;
    fan = null;
    layer.classList.remove('open');
    f.bt.classList.remove('on');
    if (f.tip) drop(f.tip);
    var ci = f.items.indexOf(chosen), n = f.items.length;
    fold(f.items, fast, chosen, 10, function (k) {
      return [{ x: f.c.x - 23, y: f.c.y - 23, s: 0.3, o: 0, r: 0 }, { dur: 130, delay: ci >= 0 ? Math.abs(k - ci) * 18 : (n - 1 - k) * 10, ease: 'inQuad' }];
    });
  }

  /* ---------- Ziehen und Werfen aus dem Fächer ---------- */
  var press = null;
  function targetAt(x, y, list) {
    var best = null, bd = 1e9;
    list.forEach(function (t) {
      var dx = x - t.x, dy = y - t.y, d = Math.sqrt(dx * dx + dy * dy), R = Math.max(56, t.r * 1.7);
      if (d < R && d < bd) { bd = d; best = t; }
    });
    return best;
  }
  function flickAt(x, y, rel, list) {
    var vl = Math.sqrt(rel.vx * rel.vx + rel.vy * rel.vy), best = null, bc = Math.cos(28 * Math.PI / 180);
    if (!rel.flick || !vl) return null;
    list.forEach(function (t) {
      var tx = t.x - x, ty = t.y - y, tl = Math.sqrt(tx * tx + ty * ty);
      if (!tl) return;
      var cs = (tx * rel.vx + ty * rel.vy) / (tl * vl);
      if (cs >= bc) { bc = cs; best = t; }
    });
    return best;
  }
  function aim(t) {
    /* #fx wird beim Spielstart geleert: ein abgehängter Ring wird neu angelegt */
    if (!ring || !ring.isConnected) { ring = el('div', 'emo-ring'); fx.appendChild(ring); }
    if (!t) { ring.classList.remove('on'); return; }
    var s = Math.round(Math.max(52, t.r * 2 + 14));
    ring.style.width = ring.style.height = s + 'px';
    ring.style.left = Math.round(t.x - s / 2) + 'px';
    ring.style.top = Math.round(t.y - s / 2) + 'px';
    ring.classList.add('on');
  }
  function down(e) {
    var it = e.target.closest('.emo-it, .emo-sug');
    if (!it || press) return;
    e.preventDefault();
    press = { it: it, id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, drag: null, sug: it.classList.contains('emo-sug') };
    try { it.setPointerCapture(e.pointerId); } catch (err) {}
    J.kick(it._jb, { s: -2.5 }, 'lift');
  }
  function move(e) {
    var p = press;
    if (!p || e.pointerId !== p.id) return;
    var dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (!p.drag) {
      if (dx * dx + dy * dy < 64 || p.sug) return;
      /* Abheben: eine Kopie folgt dem Finger, neigt sich mit dem Tempo (wie eine Karte) */
      var k = +p.it.getAttribute('data-k'), r = rectOf(p.it), n = node(k, 46);
      n.classList.add('held');
      var b = n._jb;
      J.set(b, { x: r.x, y: r.y });
      J.grab(b, p.x, p.y, p.t);
      p.it.style.visibility = 'hidden';
      p.drag = { n: n, b: b, k: k, list: K.targets(), over: null };
      Hap.fire('tick');
    }
    J.move(p.drag.b, e.clientX, e.clientY, e.timeStamp);
    var t = targetAt(e.clientX, e.clientY, p.drag.list);
    if (t !== p.drag.over) { p.drag.over = t; aim(t); if (t && !Hap.ios()) Hap.fire('tick'); }
  }
  function up(e) {
    var p = press;
    if (!p || e.pointerId !== p.id) return;
    press = null;
    try { p.it.releasePointerCapture(e.pointerId); } catch (err) {}
    var k = +p.it.getAttribute('data-k');
    if (!p.drag) {
      if (e.type === 'pointercancel') return;
      /* Tipp: Fächer → steigt über mir auf; Vorschlag → fliegt zu dem, dem er gilt */
      if (p.sug) { var to = sug ? sug.to : -1, c = center(p.it); hideSug(false, p.it); send(k, to, c); }
      else { close(false, p.it); send(k, -1); }
      return;
    }
    var d = p.drag, rel = J.release(d.b);
    aim(null);
    var t = e.type === 'pointercancel' ? null : targetAt(e.clientX, e.clientY, d.list) || flickAt(e.clientX, e.clientY, rel, d.list);
    if (t && emit(k, t.seat)) {
      Hap.fire('tap');
      d.n.classList.remove('held');
      hurl(k, null, t, t.seat, d.n);
      p.it._gone = true;
      close(false, p.it);
      return;
    }
    if (t) Hap.fire('bad');
    /* kein Ziel: zurück in den Fächer */
    var it = p.it;
    J.to(d.b, { x: it._x, y: it._y, r: it._r, rx: 0, ry: 0, s: 1, lift: 0 }, 'snap', { x: rel.vx * 1000, y: rel.vy * 1000 });
    J.on(d.b, 'rest', function () { gone(d.n); it.style.visibility = ''; });
  }

  /* ---------- Vorschläge nach großen Momenten ---------- */
  function hideSug(fast, chosen) {
    if (!sug) return;
    var s = sug;
    sug = null;
    clearTimeout(s.t);
    fold(s.items, fast, chosen, 0, function (i) { return [{ s: 0.4, o: 0 }, { dur: 140, delay: i * 20 }]; });
  }
  /* ks = drei Reaktionen, to = Sitz, dem sie gelten (-1 = über mir); erscheinen 2 s nach dem Moment für 4 s */
  var sugT = 0;
  function suggest(ks, to, delay) {
    clearTimeout(sugT);
    sugT = setTimeout(function () {
      var bt = K.button();
      if (!bt || fan || press || !bt.offsetParent || doc.visibilityState === 'hidden') return;
      /* Ich bin am Zug: Hand und Feld gehören mir – keine Chips, die einen Tipp auf eine Karte abfangen */
      var box = bt.closest('.over-box');
      if (!box && K.busy()) return;
      if (to >= 0 && to === K.me()) to = -1;
      if (to >= 0 && !K.spot(to)) return;
      hideSug(true);
      var c = center(bt), at = K.sugAt(!!box), B = box && rectOf(box), gap = 52, side = c.x > W() / 2 ? -1 : 1;
      var pts = ks.map(function (k, i) {
        var hop = i === 1 ? 6 : 0;   // die mittlere etwas abgesetzt
        /* Der Tisch kennt einen freien Platz: drei Chips in einer Reihe */
        if (at) return { x: at.x + (i - 1) * gap, y: at.y - hop };
        /* Endkarte: Auf ihr ist kein Platz frei (Rangliste, Verlauf, Bereit-Chips) – die Chips stehen draußen am Rand
         * zum Tisch hin: hochkant als Reihe über der Oberkante (beim Knopf beginnend), quer als Spalte links neben dem
         * Blatt auf halber Höhe. Sie springen trotzdem aus dem Knopf heraus. */
        if (box && B.y >= 92) return { x: clamp(c.x, 26, W() - 26 - 2 * gap) + i * gap, y: B.y - 30 - hop };
        if (box) return { x: (B.x >= 56 ? B.x - 30 : B.x + B.w + 30 <= W() - 26 ? B.x + B.w + 30 : c.x) - hop, y: B.y + B.h / 2 + (1 - i) * gap };
        /* am Tisch: drei Chips im Bogen über dem Knopf, zur Bildschirmmitte hin geneigt – ganz über ihm, damit sie nie
         * auf den Knöpfen daneben liegen */
        var a = (-90 - side * (25 - i * 35)) * Math.PI / 180;
        return { x: c.x + Math.cos(a) * 74, y: c.y + Math.sin(a) * 74 };
      });
      /* am Rand als Ganzes verschieben (nicht einzeln an den Rand drücken – sonst lägen zwei aufeinander) */
      var xs = pts.map(function (p) { return p.x; }), x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs);
      var y0 = Math.min.apply(null, pts.map(function (p) { return p.y; }));
      var sx = x0 < 24 ? 24 - x0 : x1 > W() - 24 ? W() - 24 - x1 : 0, sy = y0 < 40 ? 40 - y0 : 0;
      sug = { to: to, items: pts.map(function (p, i) {
        return chip('emo-sug', ks[i], { x: p.x + sx, y: Math.min(p.y + sy, H() - 24) }, 20, c, 0, i * 40);
      }) };
      sug.t = setTimeout(hideSug, 4000);
    }, delay == null ? 2000 : delay);
  }

  /* ---------- Bedienung ---------- */
  function btnTap(e) {
    e.preventDefault();
    if (fan) { close(); return; }
    Hap.fire('tick');
    open();
  }
  ['emoBtn', 'overEmo', 'dkEmo', 'dkOverEmo', 'nrEmo', 'nrOverEmo'].forEach(function (id) { doc.getElementById(id).addEventListener('click', btnTap); });
  layer.addEventListener('pointerdown', down);
  /* Tipp neben den offenen Fächer: zuklappen – der Tipp selbst geht durch an den Tisch (Karte, Knopf …) */
  doc.addEventListener('pointerdown', function (e) {
    if (fan && !press && !e.target.closest('.emo-it, .emo-btn')) close();
  }, true);
  /* Hintergrund: laufende Reaktionen sofort weg (sie sollen nicht später mitten im Flug weiterlaufen) */
  doc.addEventListener('visibilitychange', function () {
    if (doc.visibilityState !== 'hidden') return;
    live.slice().forEach(function (n) { J.finish(n._jb); gone(n); });
    close(true); hideSug(true);
  });
  doc.addEventListener('pointermove', move);
  doc.addEventListener('pointerup', up);
  doc.addEventListener('pointercancel', up);

  return {
    got: got,
    suggest: suggest,
    /* Bildschirm wechselt / Spiel endet: Fächer und Vorschläge weg */
    reset: function () { close(true); hideSug(true); clearTimeout(sugT); aim(null); },
    /* Ein Blatt (Endkarte) geht auf, oder ich bin dran: Fächer klappt sichtbar zu, Vorschläge weichen */
    cover: function () { close(); hideSug(); clearTimeout(sugT); },
    close: close,
    /* Ich bin dran: Fächer zu, Chips weg (ein noch wartender Vorschlag prüft selbst K.busy) */
    turn: function () { close(); hideSug(); },
    /* Nur die Chips weg (ein neuer Stand macht mich zum Spieler am Zug) – der Fächer bleibt, wenn ich ihn offen habe */
    clearSug: hideSug,
    shown: function () { return show; },
    setShown: function (on) { show = !!on; K.lsSet('karma.emo', show ? '1' : '0'); }
  };
};
