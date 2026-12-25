/* fx-screens – echte Bildschirmübergänge und Leben in den Menüs (Vorbild Balatro / Revolut).
 *   1. Bildschirmwechsel: der alte Bildschirm weicht zurück (schrumpft, verblasst, rutscht), der neue kommt gestaffelt
 *      herein – Leiste von oben, Blöcke, Zeilen, Knöpfe nacheinander mit Feder-Überschwingen. Vorwärts und zurück
 *      laufen in verschiedene Richtungen.
 *   2. Startseite: die Logo-Buchstaben schlagen einzeln ein (Funken, Druckwelle, der Fächer hüpft mit).
 *   3. Lobby: der Raumcode tickt Buchstabe für Buchstabe ein, Plätze poppen gestaffelt.
 *   4. Blätter: federndes Hochfahren, Kacheln der Spielwahl poppen, die gewählte Kachel federt.
 *   5. Tausch-Bildschirm: Hinweis, Bereit-Schilder und Countdown bewegen sich, wenn sich etwas tut.
 * Regeln: Der alte Bildschirm bleibt nur über das Attribut data-fxs-out sichtbar (nie umgekehrt: kein Bildschirm kann
 * unsichtbar zurückbleiben), es fängt keine Eingaben ab und wird nach spätestens 0,45 s sicher entfernt. Alles Neue
 * bewegt sich per Web Animations mit fill „backwards“ – nach dem Ende bleibt nichts am Knoten hängen. Auf fremden
 * Knoten nur translate / scale / rotate / opacity. Am Spieltisch bewegen sich nur Leiste und Knöpfe, nie Behälter mit
 * Karten (Juice misst dort Rechtecke für die Kartenflüge). */
(function () {
  'use strict';
  var win = window, doc = document, FX = win.FX, K = win.FXKit;
  var P = K.P, now = K.now, $ = K.$, all = K.all, anim = K.anim, accCss = K.accCss;

  /* ---------- Feder: gedämpfte Schwingung als Stützstellen (läuft überall gleich, auch ohne linear()) ---------- */
  var NS = 18, kfCache = {};
  /* Bilder der Bewegung: um y verschoben, auf sc verkleinert und um rot gedreht zurück in die Ruhelage; z: Dämpfung */
  function springKf(y, sc, z, rot) {
    var key = [y, sc, z, rot].join('|'), kf = kfCache[key];
    if (kf) return kf;
    var w = 6.6 / z, wd = w * Math.sqrt(1 - z * z);
    kf = kfCache[key] = [];
    for (var k = 0; k <= NS; k++) {
      var t = k / NS, r = k < NS ? Math.exp(-z * w * t) * (Math.cos(wd * t) + z * w / wd * Math.sin(wd * t)) : 0;
      var f = { offset: t, opacity: Math.min(1, t * 4.5), translate: '0px ' + (y * r).toFixed(1) + 'px', scale: (1 - (1 - sc) * r).toFixed(4) };
      if (rot) f.rotate = (rot * r).toFixed(2) + 'deg';
      kf.push(f);
    }
    return kf;
  }

  /* ---------- laufende Bewegungen (zum Aufräumen bei schnellem Hin und Her) ---------- */
  var live = new Set();
  function track(a) {
    if (!a) return;
    live.add(a);
    a.onfinish = a.oncancel = function () { live.delete(a); };
  }
  function stopAll() {
    live.forEach(function (a) { a.cancel(); });
    live.clear();
  }

  /* ================= 1. Bildschirmwechsel ================= */
  function secOf(id) { return (id === 'game' && $(doc.body.getAttribute('data-game'))) || $(id); }
  var curSec = null, out = null, layT = 0;   /* out: der Bildschirm, der gerade hinausgeht { sec, a (Bewegung), tm } */

  /* Der alte Bildschirm läge sonst sofort auf display:none. Solange er hinausgeht, hält ihn data-fxs-out sichtbar.
   * Rasteraufteilung (Lobby am Mac) wird vorher gemerkt, weil die Regel dazu am Bildschirm-Attribut des body hängt. */
  function noteLayout() {
    var c = win.getComputedStyle(curSec);
    curSec._fxsLay = c.display !== 'grid' ? null
      : { gc: c.gridTemplateColumns, gr: c.gridTemplateRows, gap: c.columnGap, jc: c.justifyContent, pl: c.paddingLeft, pr: c.paddingRight };
  }
  function noteSoon(ms) { clearTimeout(layT); layT = setTimeout(noteLayout, ms); }
  function endOut() {
    if (!out) return;
    clearTimeout(out.tm);
    out.sec.removeAttribute('data-fxs-out');
    if (out.a) { out.a.onfinish = null; out.a.cancel(); }
    out = null;
  }
  function leave(sec, to) {
    endOut();
    if (FX.lite()) return;
    var lay = sec._fxsLay;
    for (var k in lay) sec.style.setProperty('--fxs-' + k, lay[k]);
    sec.setAttribute('data-fxs-out', lay ? 'grid' : '');
    var a = anim(sec, [{ opacity: 1, scale: '1', translate: '0 0' }, to], { duration: P() > 1 ? 230 : 170, easing: 'cubic-bezier(.4, 0, .85, .55)', fill: 'forwards' });
    out = { sec: sec, a: a, tm: setTimeout(endOut, 450) };
    if (a) a.onfinish = endOut; else endOut();
  }

  /* Was auf welchem Bildschirm in welcher Reihenfolge hereinkommt, mit seiner Art (KIND) */
  var CARDS = '.sw-row .card';
  var PLAN = {
    start: [
      ['.start-hero > .logo-fan', 'drop'],
      ['.start-hero > .tagline, .start-hero > .origin, .start-hero > .name-chip', 'rise'],
      ['.start-act > .alert, .start-act > .start-block, .start-btns > .btn', 'rise'],
      ['.start-icons > *', 'pop'],
      ['.start-act > .build', 'rise']
    ],
    connect: [['.con-box > *', 'rise']],
    lobby: [
      ['.topbar > *', 'drop'],
      ['.code-card, .seat-box', 'rise'],
      ['#lobbyList > .seat', 'pop'],
      ['.game-banner, #lobbyOpts, #lobbyDesign, #lobbyPlay', 'rise'],
      ['.foot > *', 'foot']
    ],
    swap: [
      ['.topbar > *', 'drop'],
      ['#swHint, .sw-label', 'rise'],
      [CARDS, 'pop'],
      ['#swReady > *', 'pop'],
      ['#swStart, #swClock', 'rise'],
      ['.foot > *', 'foot']
    ],
    game: [['.topbar > *', 'drop'], ['.emo-btn', 'pop']]
  };
  /* [Weg in px, Anfangsgröße, Dämpfung dazu, Dauer, Drehung] – drop: von oben, rise: von unten (bei „zurück“ von oben),
   * pop: springt auf, foot: Fußleiste, weiter Weg von unten */
  var KIND = { drop: [-30, .86, 0, 600, 0], rise: [36, .9, 0, 640, 0], pop: [12, .3, -.06, 600, 10], foot: [56, .92, .06, 700, 0] };
  function plan(id, sec) {
    /* Karten: nur wenn nicht gerade ausgeteilt wird (dann fliegen sie ohnehin einzeln herein) */
    var dealt = sec.querySelector('.sw-row .jhide, .sw-row .deal');
    return PLAN[id].flatMap(function (e) {
      return e[0] === CARDS && dealt ? [] : all(sec, e[0]).map(function (n) { return { n: n, k: e[1] }; });
    }).filter(function (o) { return !o.n.hidden && o.n.offsetWidth > 0; });
  }
  /* neuer Bildschirm kommt herein; t0: Beginn in ms */
  function enter(id, t0, back) {
    var items = plan(id, curSec), full = P() > 1 && !FX.lite();
    var step = Math.min(full ? 46 : 30, 540 / items.length), far = full ? 1 : .6, z = full ? .5 : .68;
    /* ganzer Bildschirm blendet kurz ein (fängt alles, was nicht einzeln hereinkommt) */
    track(anim(curSec, [{ opacity: 0 }, { opacity: 1 }], { duration: 240, delay: Math.max(0, t0 - 70), easing: 'ease-out', fill: 'backwards' }));
    items.forEach(function (o, i) {
      var k = KIND[o.k], y = back && o.k === 'rise' ? -26 : k[0];
      track(anim(o.n, springKf(y * far, k[1], z + k[2], i % 2 ? k[4] : -k[4]), { duration: full ? k[3] : k[3] * .8, delay: t0 + i * step, easing: 'linear', fill: 'backwards' }));
    });
  }
  /* erster Aufruf der Seite – sie ist schon gemalt, bevor dieses Skript läuft. Nichts verschwindet noch einmal:
   * eine Welle läuft durch die Blöcke (kurz anheben und zurückfedern). */
  function wave(id) {
    plan(id, curSec).forEach(function (o, i) {
      track(anim(o.n, [{ translate: '0 0', scale: '1' }, { translate: '0 -9px', scale: '1.05', offset: .3 }, { translate: '0 3px', scale: '.985', offset: .62 }, { translate: '0 -1px', scale: '1.004', offset: .84 }, { translate: '0 0', scale: '1' }],
        { duration: 560, delay: 120 + i * 60, easing: 'ease-in-out' }));
    });
  }
  /* Lichtblitz in der Tischfarbe, wenn es an den Tisch geht (nur opacity, einmal) */
  function bloom() {
    if (P() < 2 || FX.lite()) return;
    var d = doc.body.appendChild(K.mk('div', 'fxs-bloom'));
    d.setAttribute('aria-hidden', 'true');
    K.animOff(d, [{ opacity: 0, scale: '.6' }, { opacity: .85, scale: '1', offset: .3 }, { opacity: 0, scale: '1.5' }], { duration: 620, easing: 'ease-out', fill: 'both' });
  }
  FX.on('screen', function (d) {
    var id = d.id, prev = curSec;
    stopAll();
    curSec = secOf(id);
    if (out && out.sec === curSec) endOut();   /* schnell zurück auf den Bildschirm, der gerade hinausging */
    noteSoon(900);
    if (!P()) return;
    var back = K.back(d), table = id === 'game' || id === 'swap', t0 = FX.lite() ? 40 : 120;
    leave(prev, back ? { opacity: 0, scale: '.97', translate: '0 34px' }
      : table ? { opacity: 0, scale: '1.12', translate: '0 0' }
      : { opacity: 0, scale: '.9', translate: '0 -18px' });
    enter(id, t0, back);
    if (table && !back) bloom();
    extras(id, t0 + 150);
  });
  /* was außer den Blöcken auftritt; soft: erster Aufruf der Seite */
  function extras(id, delay, soft) {
    if (id === 'start') logoSlam(soft);
    if (id === 'lobby') codeTick(delay);
    if (id === 'swap') swapReset();
  }

  /* ================= 2. Startseite: Logo schlägt ein ================= */
  var slamT = [];
  function slamStop() { slamT.forEach(clearTimeout); slamT = []; }
  function logoSlam(soft) {
    slamStop();
    var st = $('start'), ls = all(st, '.logo .fxu-ll'), step = 86, dur = 540, hit = .4, col = accCss(), cols = [col, '#fff', '#ffe9a8'];
    var cs = ls.map(function (n) { var r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height * .82, w: r.width }; });
    ls.forEach(function (n, k) {
      var rot = (k % 2 ? 1 : -1) * (10 + k * 3), d = 260 + k * step, last = k === ls.length - 1, c = cs[k];
      track(anim(n, [
        soft ? { opacity: 1, scale: '1', rotate: '0deg', translate: '0 0', easing: 'cubic-bezier(.3, 0, .2, 1)' }
          : { opacity: 0, scale: '3.4', rotate: rot + 'deg', translate: '0 -.5em', easing: 'cubic-bezier(.6, 0, .9, .4)' },
        soft ? { opacity: 1, scale: '1.5', rotate: rot + 'deg', translate: '0 -.7em', offset: .22, easing: 'cubic-bezier(.6, 0, .9, .4)' }
          : { opacity: 0, scale: '3.4', rotate: rot + 'deg', translate: '0 -.5em', offset: .01, easing: 'cubic-bezier(.6, 0, .9, .4)' },
        { opacity: 1, scale: '.74 .82', rotate: '0deg', translate: '0 .06em', offset: hit, easing: 'ease-out' },
        { opacity: 1, scale: '1.2 1.14', rotate: (-rot * .18) + 'deg', translate: '0 -.1em', offset: .6, easing: 'ease-in-out' },
        { opacity: 1, scale: '.95', rotate: '0deg', translate: '0 0', offset: .8, easing: 'ease-in-out' },
        { opacity: 1, scale: '1', rotate: '0deg', translate: '0 0' }
      ], { duration: dur, delay: d, fill: 'backwards' }));
      slamT.push(setTimeout(function () {
        if (FX.screen() !== 'start' || !P()) return;
        FX.burst(c.x, c.y, { n: last ? 18 : 7, colors: cols, shape: 'spark', speed: [120, last ? 520 : 340], angle: -90, spread: 170, life: [.25, .6], size: [1.5, 3], g: 800, drag: .1, add: true });
        FX.ring(c.x, c.y - c.w * .3, { r0: 6, r1: last ? 130 : 46, life: last ? .6 : .36, color: col, alpha: last ? .7 : .45, width: last ? 3 : 2 });
        if (!last) return;
        /* letzter Buchstabe: das ganze Wort und der Fächer bekommen den Stoß ab */
        if (P() > 1) FX.burst((c.x + cs[0].x) / 2, c.y, { n: 10, colors: cols, shape: 'star', speed: [80, 300], spread: 200, angle: -90, life: [.5, .9], size: [3, 6], size2: 0, g: 380, add: true });
        anim($('logoFan'), [{ translate: '0 0', scale: '1' }, { translate: '0 -12px', scale: '1.05 .97', offset: .3 }, { translate: '0 2px', scale: '.985 1.01', offset: .62 }, { translate: '0 0', scale: '1' }], { duration: 480, easing: 'ease-out' });
        all(st, '.start-btns > .btn').forEach(function (b, j) {
          anim(b, [{ translate: '0 0' }, { translate: '0 5px', offset: .3 }, { translate: '0 -2px', offset: .65 }, { translate: '0 0' }], { duration: 380, delay: 40 + j * 35, easing: 'ease-out' });
        });
      }, d + dur * hit));
    });
  }

  /* ================= 3. Lobby: Raumcode tickt ein ================= */
  var code = $('lobbyCode'), codeWas = code.textContent;
  var tick = null;   /* { text, t0 (ms, Beginn des ersten Buchstabens), end } */
  var TSTEP = 78, TDUR = 440;
  function codeWrite() {
    var el = now() - tick.t0;
    K.letters(code, 'fxs-cl', function (s, k, i) { s.style.animationDelay = Math.round(i * TSTEP - el) + 'ms'; });
  }
  function codeTick(delay) {
    var txt = code.textContent, len = (txt.length - 1) * TSTEP + TDUR;
    tick = null;
    if (!P() || txt.length < 2 || txt.length > 12) return;
    var t = tick = { text: txt, t0: now() + delay, end: now() + delay + len };
    codeWrite();
    setTimeout(function () {
      if (tick !== t) return;
      tick = null;
      if (FX.screen() !== 'lobby' || !P() || !code.offsetWidth) return;
      anim(code, [{ scale: '1' }, { scale: '1.09', offset: .35 }, { scale: '.98', offset: .7 }, { scale: '1' }], { duration: 360, easing: 'ease-out' });
      var c = FX.centerOf(code);
      if (P() > 1) FX.burst(c.x, c.y, { n: 10, colors: [accCss(), '#fff', '#ffe9a8'], shape: 'spark', speed: [100, 320], life: [.25, .5], size: [1.5, 2.5], g: 500, drag: .1, add: true, jitter: code.getBoundingClientRect().width * .3 });
    }, delay + len + 20);
  }
  K.watch(code, { childList: true, characterData: true, subtree: true }, function () {
    var txt = code.textContent, flat = !code.firstElementChild;
    if (tick && txt === tick.text && now() < tick.end) {
      if (flat) codeWrite();   /* das Spiel hat neu geschrieben: nahtlos weiterticken */
    } else if (txt !== codeWas && FX.screen() === 'lobby' && flat) {
      codeTick(60);   /* neuer Code, während die Lobby schon steht */
    }
    codeWas = txt;
  });

  /* ================= 4. Blätter und Spielwahl ================= */
  FX.on('sheet', function (d) {
    var sh = d.node.querySelector('.sheet');
    if (!d.open || !sh || !P()) return;
    /* von ganz unten, deutlich über das Ziel hinaus, zweimal nachfedern (transform wie der vorhandene Einzug) */
    var up = P() > 1 ? 16 : 9;
    track(anim(sh, [
      { transform: 'translateY(100%) scale(.96, 1)', easing: 'cubic-bezier(.2, .8, .25, 1)' },
      { transform: 'translateY(-' + up + 'px) scale(1.006, 1)', offset: .46, easing: 'ease-in-out' },
      { transform: 'translateY(' + (up * .38).toFixed(1) + 'px) scale(1, 1)', offset: .68, easing: 'ease-in-out' },
      { transform: 'translateY(-' + (up * .14).toFixed(1) + 'px) scale(1, 1)', offset: .85, easing: 'ease-in-out' },
      { transform: 'translateY(0) scale(1, 1)' }
    ], { duration: 620 }));
    all(sh, '.game-tile, .rrow').slice(0, 10).forEach(function (n, i) {
      track(anim(n, springKf(26, .72, .5, i % 2 ? 4 : -4), { duration: 620, delay: 130 + i * 60, easing: 'linear', fill: 'backwards' }));
    });
  });
  /* gewählte Kachel federt und funkelt */
  var lastTap = 0;
  doc.addEventListener('pointerdown', function () { lastTap = now(); }, true);
  K.watch($('gameTiles'), { attributes: true, subtree: true, attributeFilter: ['aria-checked'], attributeOldValue: true }, function (ms) {
    var m = ms.find(function (x) { return x.oldValue !== 'true' && x.target.getAttribute('aria-checked') === 'true'; });
    if (!m || !P() || now() - lastTap > 1200) return;
    anim(m.target, [{ scale: '1', rotate: '0deg' }, { scale: '.93', rotate: '-1.5deg', offset: .16 }, { scale: '1.1', rotate: '1.6deg', offset: .42 }, { scale: '.975', rotate: '-.6deg', offset: .68 }, { scale: '1.012', rotate: '0deg', offset: .86 }, { scale: '1', rotate: '0deg' }], { duration: 560, easing: 'ease-out' });
    var c = FX.centerOf(m.target.querySelector('.gt-check')), col = accCss();
    FX.ring(c.x, c.y, { r0: 6, r1: 60, life: .45, color: col, alpha: .7, width: 2.5 });
    FX.burst(c.x, c.y, { n: 12, colors: [col, '#fff', '#ffe9a8'], shape: 'star', speed: [80, 280], life: [.4, .8], size: [2.5, 5], size2: 0, g: 320, add: true });
  });

  /* ================= 5. Tausch-Bildschirm ================= */
  var hint = $('swHint'), chips = $('swReady'), clock = $('swClock');
  var swHint = '', swOk = [], swQuiet = 0;
  function chipsOk() { return all(chips, '.pchip').map(function (c) { return c.classList.contains('ok'); }); }
  function swapReset() {
    swHint = hint.textContent;
    swOk = chipsOk();
    swQuiet = now() + 900;
  }
  function swapLive() { return P() && now() > swQuiet && FX.screen() === 'swap'; }
  K.watch(hint, { childList: true, characterData: true, subtree: true }, function () {
    var t = hint.textContent, neu = t !== swHint;
    swHint = t;
    if (neu && t && swapLive()) anim(hint, [{ opacity: 0, translate: '0 10px', scale: '.96' }, { opacity: 1, translate: '0 -2px', scale: '1.02', offset: .6 }, { opacity: 1, translate: '0 0', scale: '1' }], { duration: 340, easing: 'ease-out' });
  });
  K.watch(chips, { childList: true }, function () {
    var was = swOk, ok = swOk = chipsOk();
    if (!swapLive() || ok.length !== was.length) return;
    all(chips, '.pchip').forEach(function (n, i) {
      if (ok[i] === was[i]) return;
      anim(n, ok[i]
        ? [{ scale: '1', rotate: '0deg' }, { scale: '1.32', rotate: '-5deg', offset: .3 }, { scale: '.94', rotate: '3deg', offset: .62 }, { scale: '1', rotate: '0deg' }]
        : [{ scale: '1' }, { scale: '.88', offset: .4 }, { scale: '1' }], { duration: ok[i] ? 460 : 260, easing: 'ease-out' });
      if (!ok[i]) return;
      var c = FX.centerOf(n);
      FX.ring(c.x, c.y, { r0: 8, r1: 44, life: .4, color: '#8dffb9', alpha: .6, width: 2 });
      FX.burst(c.x, c.y, { n: 8, colors: ['#8dffb9', '#fff', accCss()], shape: 'spark', speed: [90, 260], life: [.25, .5], size: [1.5, 2.5], g: 500, add: true });
    });
  });
  K.watch(clock, { childList: true, characterData: true, subtree: true }, function () {
    if (!P() || !clock.textContent || FX.screen() !== 'swap') return;
    var go = clock.classList.contains('go'), low = clock.classList.contains('low');
    anim(clock, go
      ? [{ scale: '1', rotate: '0deg' }, { scale: '1.3', rotate: '-2deg', offset: .25 }, { scale: '.95', rotate: '1deg', offset: .6 }, { scale: '1', rotate: '0deg' }]
      : low ? [{ scale: '1', rotate: '0deg' }, { scale: '1.18', rotate: '2deg', offset: .25 }, { scale: '.97', rotate: '-1.5deg', offset: .6 }, { scale: '1', rotate: '0deg' }]
      : [{ scale: '1' }, { scale: '1.07', offset: .3 }, { scale: '1' }],
      { duration: go ? 460 : low ? 380 : 260, easing: 'ease-out' });
  });

  /* ================= Anschlüsse ================= */
  FX.on('level', function (d) {
    if (d.power) return;
    stopAll(); endOut(); slamStop();
    tick = null;
    all(doc, '.fxs-bloom').forEach(K.gone);
  });
  win.addEventListener('resize', function () { noteSoon(350); });

  var first = FX.screen();
  curSec = secOf(first);
  noteSoon(900);
  if (P()) {
    /* erster Aufruf der Seite: gleicher Auftritt wie bei einem Wechsel */
    wave(first);
    extras(first, 260, true);
  }
})();
