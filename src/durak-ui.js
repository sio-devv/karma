/* Durak-Tisch (DESIGN.md 5.4 Tisch, 3 Gesten, 4.2 Ereignisse, 4.4 Spielende, 5.5 Endkarte).
 * Eigener Bildschirm #durak im Spiel – der KARMA-Tisch (#game) bleibt unberührt. app.js ruft DurakTisch(K) einmal
 * auf und reicht seine Werkzeuge (K: el, $, rectOf, flatRect, cardFace, Snd, Hap, toast, startPress …) herein. Zustand
 * und Gerüst (T) teilt er sich mit Naurang: table-ui.js; hier steht nur, was Durak ausmacht.
 * Die Sicht kommt aus DurakEngine.viewFor (siehe Kopf von durak.js); gezogen wird nur über session.act().
 *
 * Grundsätze wie in app.js: Rendern ist idempotent. Animiert wird nur, wenn view.seq um genau 1 steigt; dann zeigt
 * der Tisch bis zur Landung einen Zwischenstand (ov), danach den echten Stand. Ein Tipp irgendwo kürzt (hurry 4)
 * und gibt die Bedienung sofort frei (ov.held). Die „Momente“ (Trumpf geschlagen, Mauer, letzte Karte …) leitet
 * der Client aus dem Ereignis ab – für alle gleich, ohne zu raten (DESIGN.md 4.1, wie „Vierling“ bei KARMA). */
var DurakTisch = function (K) {
  'use strict';
  var D = window.DurakEngine, J = K.J, Snd = K.Snd, Hap = K.Hap;
  if (!D || !J) return null;
  var $ = K.$, el = K.el, clear = K.clear, drop = K.drop, rectOf = K.rectOf, flatRect = K.flatRect, svgUse = K.svgUse, suitSvg = K.suitSvg;
  var face = K.cardFace, back = K.cardBack, rank = D.rank, suit = D.suit;

  /* Zustand und Gerüst des Tischs. T.sel = Auswahl beim Verteidigen: {card} (Karte zuerst) | {on} (Ziel zuerst) | {shove: true} */
  var T = Tisch(K, {
    pre: 'dk', game: 'durak',
    disp: disp, render: render, renderTop: renderTop, renderBand: renderBand, resize: refit, measure: measure, clock: clock, cardW: cardW,
    sides: sides, syncChip: syncChip, chipText: chipText,
    parts: { _role: ['dkc-role'], _n: ['dkc-n'], _pen: ['dkc-pen'], _bot: ['dkc-idle', 'i-bot'] },
    pen: { cls: 'wig', mine: 'dkPen', ms: 900 },         // Eselsohren schlenkern
    band: { cls: '', from: { y: 10, s: 0.9, o: 0 } },
    handBox: handBox, press: press, tapHand: tapHand,
    ghost: ghost, ghostMs: 1100, holdBusy: function () { return trumpShow; }, holdOpen: holdOpen, wordAt: wordAt, wordMs: 750,
    fresh: onFresh, reset: onReset, leave: onLeave, settling: onSettle, sync: sync, jump: jump,
    animDeal: animDeal, animEv: animEv, turnSignal: turnSignal, done: lastCard,
    autoText: 'Zeit abgelaufen – es wurde für dich gespielt',
    /* Endkarte: Schadenfreude mit Herz – Lachen, Klatschen, Prost; bin ich selbst Durak: Schreck, Prost, Feuer über mir */
    star: function (v) { return v.loser; }, hero: fillHero, places: places, overEmo: [[0, 1, 5], [3, 5, 2]], hist: { cls: '', label: 'Die letzten Durak: ' },
    stats: { pre: '', key: 'lastKey', show: 'lastShow' }, countStreak: countStreak, streakText: streakText
  });
  var F = T.fx, center = F.center, box = F.box, hash = F.hash, setText = F.setText, view = T.view, nameOf = T.nameOf, L = T.L;
  var word = T.word, bad = T.bad, bump = T.bump, bubble = T.bubble, learned = T.learned, learn = T.learn, revealed = T.revealed, reveal = T.reveal, handSpot = T.handSpot;
  var chips = T.chips, handNodes = T.handNodes, incoming = T.incoming;

  var SUIT_NAME = { S: 'Pik', H: 'Herz', D: 'Karo', C: 'Kreuz' };
  var SUIT_ORDER = { S: 0, H: 1, C: 2, D: 3 };
  /* Anheben in der Hand (Anteil der Kartenhöhe, Skala) – wie bei KARMA (DESIGN.md 3) */
  var LIFT = { ok: [-.10, 1], sel: [-.21, 1.06], tgt: [-.14, 1.02] };
  var LIFT_SCROLL = { ok: [-.08, 1], sel: [-.15, 1.04], tgt: [-.11, 1.02] };

  var optSeen = {};          // eigene Karten, die schon vorläufig liegen: deren Ereignis fliegt nicht noch einmal
  var clones = {};           // Flug-Klone je Karte, die nach der Landung noch ausfedern (Bito/Nehmen räumt sie weg)
  var slots = [], cardNodes = {}, fieldGeo = null, fieldN = 0;
  var arrowB = null, shaftB = null, headB = null, arrowKey = '';
  var turnKey = '', boutNotes = 0, chain = 0;
  var lastClose = -1;        // seq des letzten beendeten Durchgangs (für „Du bist dran“)
  var relief = false;        // Spannung: nach Bito/Nehmen eine Stufe tiefer, bis wieder Karten liegen (DESIGN.md 4.7)
  var lastBito = [];         // Karten des letzten Bito (öffentlich, alle haben sie gesehen) – Lupe auf der Ablage
  var pipsEl = $('dkPips');   // Paar-Zähler: steht im Feld direkt unter den Reihen (überlebt das Leeren des Felds)

  /* ---------- kleine Helfer ---------- */
  /* Angriffskarte liegt leicht schräg (±2°, aus der Karten-ID – bei allen gleich), die Abwehr +7° */
  function tiltOf(id) { return ((hash(id) % 41) - 20) / 10; }
  function isTrump(v, c) { return suit(c) === v.trump; }
  function redOf(s) { return s === 'H' || s === 'D' ? ' red' : ''; }
  function sortHand(ids, trump) {
    return ids.slice().sort(function (x, y) {
      var tx = suit(x) === trump ? 1 : 0, ty = suit(y) === trump ? 1 : 0;
      return tx - ty || SUIT_ORDER[suit(x)] - SUIT_ORDER[suit(y)] || rank(x) - rank(y);
    });
  }
  function fw() { return fieldGeo ? fieldGeo.fw : 60; }

  function cardW() { return L().cw; }
  function handBox() { return rectOf($('dkHandScroll')); }
  /* Lage des Tischs, einmal gemessen (T.L): Feldgröße, Kartenbreite, Handbreite, Band, Chip-Mitten */
  function measure() {
    var f = $('dkField'), fr = rectOf(f), band = rectOf($('dkBand'));
    var G = { W: f.clientWidth, H: f.clientHeight, x: fr.x, y: fr.y, cw: $('dkCw').offsetWidth || 64, hw: $('dkHandScroll').clientWidth, root: rectOf($('durak')), band: band, chip: T.chipSpots() };
    /* Meldungen (toast) stehen über dem Band – nicht auf den Gegnern */
    if (band.h) document.documentElement.style.setProperty('--dkt', Math.round(window.innerHeight - band.y + 8) + 'px');
    return G;
  }

  /* ---------- Anzeigezustand ----------
   * ov (während Animationen): table (Feld wie gezeigt), fhide {Karte} (noch im Flug), hold {Sitz: n} (Karten, die zum
   * Gegner noch fliegen), stock, disc (Zähler wie gezeigt), roles (Rollen des alten Stands), held (Bedienung ruht, bis die
   * Karte liegt), tc (Trumpfkarte noch zu sehen), deal (es wird gegeben), tpw (Trumpf-Pille noch leer), sweep */
  function disp() {
    var v = T.cur.view, me = v.you, o = T.ov || {}, p = v.players[me];
    var table = o.table || v.table, fhide = Object.assign({}, o.fhide), gone = T.pend && !o.table ? T.pend.card : null;
    /* offener eigener Zug: die Karte hat die Hand verlassen und liegt schon auf dem Feld (bis zur Landung verborgen) */
    if (gone) {
      if (T.pend.t === 'beat') table = table.map(function (x) { return x.a === T.pend.on && !x.d ? { a: x.a, d: gone, by: x.by } : x; });
      else if (table.every(function (x) { return x.a !== gone && x.d !== gone; })) table = table.concat([{ a: gone, d: null, by: me }]);
      if (!T.pend.landed) fhide[gone] = 1;
    }
    return {
      v: v, me: me, p: p, phase: v.phase, roles: o.roles || rolesOf(v), table: table, fhide: fhide,
      my: o.held || v.phase !== 'play' ? null : v.my,
      hand: sortHand(p.hand.filter(function (c) { return c !== gone; }), v.trump),
      stock: o.stock != null ? o.stock : v.stock,
      disc: o.disc != null ? o.disc : v.discard,
      hold: o.hold || {},
      tc: o.tc != null ? o.tc : v.stock > 0,
      deal: !!o.deal, tpw: !!o.tpw,
      sweep: o.sweep || ''      // 'bita' | 'took', solange die Karten vom Feld gehen
    };
  }
  /* Rollen eines Stands; more = was davon gerade anders gezeigt wird */
  function rolesOf(v, more) {
    return Object.assign({ attacker: v.attacker, defender: v.defender, taking: v.taking, done: v.done, clock: v.clock }, more);
  }
  /* Trägt dieser Platz die Strafe? Endet die Runde gerade, erst mit dem Stempel. */
  function penOn(seat) { return !!T.cur.room && T.cur.room.lastDurak === seat && revealed(); }
  function countOf(d, seat) { return Math.max(0, d.v.players[seat].n - (d.hold[seat] || 0)); }
  /* Was ich gerade tun soll (für Kopfleiste, Band und Signal) */
  function myNeed(d) {
    var my = d.my;
    if (!my) return '';
    if (my.canAttack) return 'attack';
    if (my.role === 'defender' && d.v.table.length && !d.v.taking && d.v.unbeaten > 0) return 'defend';
    if (my.canDone) return 'done';
    if (my.canThrow) return 'throw';
    return '';
  }

  /* ---------- Von selbst „Fertig“ (mit Spielhilfe) ----------
   * Die Engine verlangt „fertig“ von jedem Angreifer mit Karten (sonst verriete das Spiel die Hand). Passt bei mir
   * nichts mehr, sagt es der Client nach 0,9–1,8 s (zufällig, damit niemand daraus etwas liest) selbst; das Band
   * zeigt „Nichts passt“, der Knopf füllt sich bis dahin. Ohne Spielhilfe bleibt es beim Tippen. */
  var autoT = 0, autoKey = '', autoMs = 0;
  function autoWant() {
    var v = view(), my = v.my;
    /* abwesend (net.js p.idle): der Bot des Hosts spielt – der Client sagt dann nichts von selbst */
    if (T.cur.lobby && T.cur.lobby.players[v.you].idle) return false;
    return K.help() && v.phase === 'play' && my.canDone && !my.canThrow && !T.endRun;
  }
  function autoPlan() {
    var want = autoWant(), key = want ? T.seqKey() : '';
    if (key === autoKey || (!want && autoKey.indexOf('sent:') === 0)) return;
    autoStop();
    autoKey = key;
    if (!want) return;
    autoMs = 900 + Math.floor(Math.random() * 900);
    autoT = setTimeout(function () {
      if (autoKey !== key || !autoWant() || !canAct()) return;
      autoKey = 'sent:' + key;
      send({ t: 'done', auto: true }, null);   // auto: zählt beim Host nicht als eigener Zug (net.js noteOwn)
    }, autoMs);
  }
  function autoOn() { return !!autoKey && autoKey.indexOf('sent:') !== 0; }
  function autoStop() { clearTimeout(autoT); autoKey = ''; }

  /* ---------- Rendern ---------- */
  function render() {
    autoPlan();
    var d = disp();
    renderTop(d);
    T.renderOpps(d);
    renderStrip(d);
    renderField(d);
    renderBand(d);
    renderHand(d);
    renderActs(d);
    renderArrow(d);
    T.renderOver(d);
    K.tension(tension(d));
    T.tick();
  }
  /* ---------- Spannung (DESIGN.md 4.7) ----------
   * 1: Stapel 6–12 oder ≥ 3 Paare · 2: Stapel 1–5, leer oder ≥ 5 Paare · 3: Stapel leer und ≤ 3 Spieler mit Karten oder
   * jemand hat nur noch 1 Karte. Nach Bito oder Nehmen eine Stufe tiefer, bis wieder angegriffen wird. */
  function tension(d) {
    var v = d.v, st = d.stock, pairs = d.table.length, lv = 0, act = 0, one = false;
    if (v.phase !== 'play' || d.deal) return 0;
    v.players.forEach(function (p, s) { if (p.out) return; var n = countOf(d, s); if (n > 0) act++; if (n === 1) one = true; });
    if (st <= 12 || pairs >= 3) lv = 1;
    if (st <= 5 || pairs >= 5) lv = 2;
    if (st <= 0 && (act <= 3 || one)) lv = 3;
    if (v.table.length) relief = false;
    if (relief && lv > 0) lv--;
    return lv;
  }

  function renderTop(d) {
    var v = d.v, r = d.roles, me = d.me, need = myNeed(d), mine = false, txt;
    /* Die Kopfleiste nennt die Lage aus Sicht des Tischs; meine Rolle steht im Band über der Hand (kein Text doppelt) */
    var A = nameOf(r.attacker), Df = nameOf(r.defender);
    /* Spielende: Bis der Stempel fällt, bleibt die alte Zeile stehen – der Stempel verrät den Durak, nicht die Kopfleiste.
     * Danach nennt sie den Durak nicht noch einmal (das tun Stempel und Endkarte) */
    if (v.phase === 'over' && !revealed()) txt = $('dkTurnText').textContent;
    else if (v.phase === 'over') txt = v.loser == null ? 'Unentschieden' : 'Runde vorbei';
    else if (d.deal) txt = 'Es wird gegeben …';
    else if (d.sweep) txt = d.sweep === 'bita' ? 'Alles geschlagen' : r.defender === me ? 'Du nimmst' : Df + ' nimmt';
    /* abwesend: Wird auf mich gewartet, spielt der Bot – kein Gold, das Band sagt, wie es zurückgeht */
    else if (need && T.meAway(d)) txt = 'Bot spielt für dich';
    /* raus: Das sagt das Schild unten – oben steht weiter die Lage am Tisch */
    else if (r.defender === me && r.taking) {
      /* Ich nehme (steht im Band): oben steht, wer noch nachlegen darf */
      var w = r.clock.filter(function (s) { return s !== me; });
      txt = w.length === 1 ? nameOf(w[0]) + ' legt nach …' : w.length ? 'Die anderen legen nach …' : 'Du nimmst';
    }
    else if (r.defender === me) { txt = A + ' greift an'; mine = need === 'defend'; }
    else if (r.attacker === me && !d.table.length) { txt = 'Angriff auf ' + Df; mine = true; }
    else if (need === 'done') { txt = r.taking ? Df + ' nimmt' : 'Alles geschlagen'; mine = !autoOn(); }
    else if (r.taking) txt = Df + ' nimmt';
    else if (r.attacker === me) txt = Df + ' verteidigt';
    else txt = A + ' greift ' + Df + ' an';
    setText($('dkCode'), T.cur.code || '');
    setText($('dkTurnText'), txt);
    $('dkTurn').className = 'tbar' + (mine && v.phase === 'play' ? ' me' : '') + (r.defender === me && v.phase === 'play' && !d.p.out ? ' def' : '');
    /* Trumpf-Pille: die Trumpfkarte in klein, quer gelegt (Wert oben links, Farbe groß). Nach dem Austeilen fliegt
     * sie vom Stapel hinein (ov.tpw), bis dahin ist die Pille leer. */
    var tp = $('dkTrump'), wait = d.deal || d.tpw ? ' wait' : '';
    if (F.changed(tp, v.trumpCard + wait)) {
      tp.className = 'dk-trump' + redOf(v.trump) + wait;
      tp.innerHTML = '<span class="tp-c"><b class="tp-r">' + face(v.trumpCard).querySelector('.rk').textContent + '</b>' + suitSvg(v.trump) + '</span>';
      tp.setAttribute('aria-label', 'Trumpf: ' + SUIT_NAME[v.trump]);
    }
  }

  /* --- Gegner: Chips (Avatar mit Rollenring, Kartenfächer, Zähler, Zugzeit-Ring) --- */
  function sides(k) {
    if (K.isWide()) return k <= 6 ? 0 : 1;
    if (k <= 3) return 0;
    return k <= 5 ? 1 : 2;
  }
  function syncChip(c, d, seat) {
    var v = d.v, p = v.players[seat], r = d.roles, play = d.phase === 'play', n = countOf(d, seat);
    if (!c._fan) {
      /* neuer Chip: Kartenfächer und Untersetzer (Teehaus-Strafe) hinter dem Avatar */
      c._fan = el('span', 'dkc-fan');
      for (var i = 0; i < 6; i++) c._fan.appendChild(el('i', 'dkc-b'));
      c.insertBefore(c._fan, c._av);
      c.insertBefore(el('span', 'dkc-pud'), c._av);
    }
    /* Nach dem Stempel hat niemand mehr eine Rolle: Den Durak markiert nur noch seine Strafe (bzw. der Stempel),
     * kein blauer Ring und kein Schild daneben. Die Plätze der anderen bleiben stehen. */
    var calm = !play && revealed();
    var role = p.out ? 'out' : calm ? 'idle' : seat === r.defender ? 'def' : seat === r.attacker ? 'atk' : 'thr';
    var done = !calm && !!r.done[seat] && !p.out && role !== 'def', taking = role === 'def' && r.taking;
    var cls = 'dkc ' + role + (done ? ' done' : '') + (taking ? ' taking' : '') + T.awayCls(c, p, seat, play) +
      (!play && v.loser === seat ? ' lost' : '') + (penOn(seat) ? ' pen' : '') + (play && r.clock.indexOf(seat) >= 0 && !d.deal ? ' wait' : '');
    if (c.className !== cls) c.className = cls;
    if (F.changed(c, [role, done, taking, p.place].join('|'))) {
      var ic = done ? 'i-check' : taking ? 'i-take' : role === 'def' ? 'i-shield' : role === 'atk' ? 'i-sword' : '';
      c._role.innerHTML = p.out ? '<b>' + p.place + '</b>' : ic ? svgUse(ic) : '';
      /* Verteidiger sitzt 1,15× größer (Feder lift) */
      J.to(J.body(c._av), { s: role === 'def' ? 1.15 : 1 }, 'lift');
    }
    showCount(c, n);
    c.setAttribute('aria-label', nameOf(seat) + ': ' + n + ' Karten' + (role === 'def' ? ', verteidigt' : role === 'atk' ? ', greift an' : '') + (p.out ? ', raus, Platz ' + p.place : ''));
  }
  /* Kartenzahl am Chip: Ziffer und Fächer (höchstens 6 Karten) */
  function showCount(c, n) {
    setText(c._n, String(n));
    c._fan.setAttribute('data-n', Math.min(6, n));
  }
  /* Zähler am Chip zählt eine Stelle weiter; die Ziffer springt kurz von unten herein */
  function rollChip(seat) {
    var c = chips[seat];
    if (!T.ov || !T.ov.hold[seat]) return;
    T.ov.hold[seat]--;
    if (!c) return;
    showCount(c, countOf(disp(), seat));
    if (!J.reduced()) { var b = J.body(c._n); J.set(b, { y: 7, o: 0.3 }); J.to(b, { y: 0, o: 1 }, 'snap'); }
  }

  /* --- Stapel mit Trumpf, Paar-Zähler, Ablage --- */
  function renderStrip(d) {
    var v = d.v, st = $('dkStock'), tc = $('dkTrumpCard'), disc = $('dkDisc'), nStack = d.stock - (d.tc ? 1 : 0);
    F.layers($('dkStack'), Math.max(0, Math.min(3, Math.ceil(nStack / 6))), function () { return back('dk-sc'); });
    if (F.changed(tc, v.trumpCard + (d.tc ? '1' : d.deal ? 'd' : '0'))) {
      clear(tc);
      if (d.tc) tc.appendChild(face(v.trumpCard, 'dk-tcard'));
      else if (!d.deal) { var sym = el('span', 'dk-tsym' + redOf(v.trump)); sym.innerHTML = suitSvg(v.trump); tc.appendChild(sym); }
    }
    st.classList.toggle('empty', d.stock <= 0);
    /* nur noch der Trumpf liegt da: Die Zahl steht auf ihm, nicht auf dem leeren Platz der Rückseiten */
    st.classList.toggle('last', d.stock > 0 && nStack <= 0);
    setText($('dkStockN'), d.stock > 0 ? String(d.stock) : '');
    st.setAttribute('aria-label', d.stock ? 'Nachziehstapel: ' + d.stock + ' Karten, Trumpf ' + SUIT_NAME[v.trump] : 'Stapel leer, Trumpf ' + SUIT_NAME[v.trump]);
    /* Ablage: verdeckt, schräg geschichtet; Dicke min(8, n/4) Lagen */
    F.layers($('dkDiscStack'), Math.min(8, Math.ceil(d.disc / 4)), function (j) {
      var b = back('dk-dc');
      b.style.transform = 'translate(' + (j * 0.6) + 'px,' + (-j * 1.5) + 'px) rotate(' + ((hash('d' + j) % 15) - 7) + 'deg)';
      return b;
    });
    disc.classList.toggle('empty', !d.disc);
    setText($('dkDiscN'), d.disc ? String(d.disc) : '');
    disc.setAttribute('aria-label', d.disc ? 'Ablage: ' + d.disc + ' Karten' : 'Ablage leer');
    renderPips(d);
  }
  /* Wie viele Paare noch dazukommen dürfen */
  function roomOf(d) { return Math.max(0, Math.min(d.v.cap - d.table.length, d.v.room)); }
  /* Paar-Zähler: belegt / noch erlaubt / gesperrt (bis zur Obergrenze 5 bzw. 6) */
  function renderPips(d) {
    var v = d.v, used = d.table.length, live = v.phase === 'play' && !d.deal, room = live ? roomOf(d) : 0;
    var was = pipsEl._used || 0;
    if (!F.changed(pipsEl, [v.cap, used, room, v.phase].join(':'))) return;
    pipsEl._used = used;
    clear(pipsEl);
    if (!live) return;
    for (var i = 0; i < v.cap; i++) {
      var dot = el('i', i < used ? 'on' : i < used + room ? 'free' : 'off');
      pipsEl.appendChild(dot);
      if (i < used && i >= was && !J.reduced()) { var b = J.body(dot); J.set(b, { s: 1.6 }); J.to(b, { s: 1 }, 'lift'); }
    }
    pipsEl.setAttribute('aria-label', used + ' von ' + (used + room) + ' Paaren');
  }

  /* --- Feld: bis zu 6 Paare, Geisterfelder --- */
  /* Platz unter den Reihen für den Paar-Zähler (er steht direkt unter dem Feld, DESIGN.md 5.4) */
  var PIPS_H = 26;
  function geo(n) {
    var G = L(), W = G.W, H = G.H, wide = K.isWide() || K.isDesk();   // Mac/Desktop: wie quer eine Reihe mit bis zu 6 Paaren
    var cols = wide ? 6 : 3, rows = wide ? 1 : 2;
    var pw = 1.3, ph = 1.4 * 1.24, gx = 0.14, gy = 0.16;
    /* Bei wenigen Gegnern ist oben Platz: Feldkarten bis 92 px (sonst 84) */
    var few = !wide && view().players.length <= 4;
    /* Mac/Desktop: Feldkarten wachsen mit dem Fenster (bis 128 px) */
    var cap = K.isDesk() ? Math.max(92, Math.min(128, window.innerHeight * 0.14)) : few ? 92 : 84;
    var w = Math.min(cap, (W - 8) / (cols * pw + (cols - 1) * gx), (H - 8 - PIPS_H) / (rows * ph + (rows - 1) * gy));
    w = Math.max(34, Math.floor(w));
    /* Spalten oben links → rechts → zweite Reihe; jede Reihe steht waagerecht mittig (1–2 Paare hängen nicht links).
     * Senkrecht steht das Feld etwas unter der Mitte (≈ goldener Schnitt, näher an der Hand); darunter der Zähler.
     * Kommt ein Paar dazu, gleiten die Plätze (Feder snap). */
    var one = wide || n <= 3, used = one ? 1 : 2, pos = [];
    var sw = w * pw, sh = w * ph, tot = used * sh + (used - 1) * gy * w, y0 = Math.max(0, (H - PIPS_H - tot) * (wide ? 0.5 : 0.58));
    var inRow = [Math.max(1, Math.min(cols, n)), Math.max(1, n - cols)];
    for (var i = 0; i < 6; i++) {
      var row = i < cols ? 0 : 1, col = i % cols, c = inRow[row];
      if (col >= c) c = col + 1;
      var x0 = (W - (c * sw + (c - 1) * gx * w)) / 2;
      pos.push({ x: Math.round(x0 + col * (sw + gx * w)), y: Math.round(y0 + row * (sh + gy * w)) });
    }
    return { fw: w, W: W, H: H, pos: pos, sw: sw, sh: sh, pipY: Math.round(y0 + tot + 4) };
  }
  function slotNode(i) {
    var s = slots[i];
    if (s) return s;
    s = slots[i] = el('div', 'dkp');
    s.setAttribute('data-slot', i);
    s._g = s.appendChild(el('div', 'dkg'));
    $('dkField').appendChild(s);
    return s;
  }
  /* Beschriftung eines Geisterfelds: Plus, beim Schieben ein Pfeil und der Name des Nächsten (to) */
  function setGhost(g, to) {
    if (F.changed(g, to == null ? 'plus' : 'zu ' + to)) g.innerHTML = '<span class="dkg-in">' + svgUse(to == null ? 'i-plus' : 'i-arrow') + '</span>' + (to == null ? '' : '<span class="dkg-to">' + to + '</span>');
  }
  function cardNode(id) {
    var c = cardNodes[id];
    if (!c) {
      c = face(id, 'dkf');
      /* Goldring für Ziele: fest gemalt, es pulst nur seine Deckkraft (keine animierte box-shadow, DESIGN.md 2.10) */
      c.appendChild(el('i', 'dk-ring'));
      cardNodes[id] = c;
    }
    return c;
  }
  function renderField(d) {
    var v = d.v, f = $('dkField'), t = d.table, my = d.my, need = myNeed(d);
    var live = v.phase === 'play' && !d.deal && !d.sweep, canPlay = !!my && (my.canAttack || my.canThrow);
    /* Geisterfelder kommen aus den echten Möglichkeiten (v.my) – auch solange die Bedienung während eines Flugs ruht.
     * Leeres Feld: genau ein Geisterfeld, mittig (5.4). Sonst bis zum Limit, aber erst die erste Reihe füllen: Die
     * zweite Reihe (und das Hochrücken der ersten) kommt erst, wenn wirklich ein viertes Paar möglich ist. */
    function ghostsOf(m) {
      if (!m) return 0;
      if (m.canAttack) return 1;
      return Math.min(m.canThrow ? v.room : m.canTransfer.length ? 1 : 0, t.length < 3 ? 3 - t.length : 6 - t.length);
    }
    var lv = live && d.table === v.table ? v.my : null, m = my || lv;
    var shove = !!m && m.canTransfer.length > 0 && !canPlay;
    /* Solange ein Zug gezeigt wird (vorläufig gelegt, Ereignis-Flug, Bito/Nehmen), bleibt die Aufteilung genau so,
     * wie sie vorher war (sie wächst nur, wenn mehr Karten liegen): Die Karte landet dort, wo das Geisterfeld sie
     * versprochen hat, und nichts rutscht, solange sie fliegt (DESIGN.md 1.2). Erst in Ruhe wächst die Reihe – einmal,
     * wenn wirklich ein neues Geisterfeld dazukommt. */
    var frozen = d.table !== v.table || !!T.ov;
    var n = frozen ? Math.min(6, Math.max(t.length, fieldN)) : Math.min(6, t.length + ghostsOf(lv));
    fieldN = n;
    var ghosts = live ? Math.max(0, Math.min(n - t.length, ghostsOf(lv || my))) : 0;
    var g = geo(Math.max(n, t.length));
    var first = !fieldGeo;
    fieldGeo = g;
    f.style.setProperty('--fw', g.fw + 'px');
    pipsEl.style.top = g.pipY + 'px';
    /* Rechteck der Paare (samt Geisterfeldern und Zähler) – davor endet der Pfeil-Stummel */
    var xs = g.pos.slice(0, Math.max(1, n, t.length)).map(function (p) { return p.x; }), x0 = Math.min.apply(null, xs);
    fieldBox = { x: L().x + x0, y: L().y + g.pos[0].y, w: Math.max.apply(null, xs) + g.sw - x0, h: g.pipY + 22 - g.pos[0].y };
    f.classList.toggle('taking', !!d.roles.taking && t.length > 0);
    f.classList.toggle('can', canPlay);
    /* Rechtecke vor dem Umbau: Karten, die ihren Platz wechseln (vorläufig gelegt, dann anders einsortiert), gleiten */
    var before = {};
    for (var id in cardNodes) before[id] = cardNodes[id]._slot;
    var keep = {}, open = targetsOf(d);
    for (var i = 0; i < 6; i++) {
      var s = slotNode(i), x = t[i], b = J.body(s), p = g.pos[i];
      if (first) J.set(b, { x: p.x, y: p.y });
      else if (b.t.x !== p.x || b.t.y !== p.y) J.to(b, { x: p.x, y: p.y }, 'snap');
      var ghost = !x && i < t.length + ghosts, sv = ghost && i === t.length && shove;
      /* Schiebe-Feld: blau; mit gewählter Karte, die schieben kann, „zielt“ es (fester Ring, Pfeil gleitet) –
       * kann die gewählte Karte nicht schieben, ist es grau und still (sonst verspräche es etwas, das nicht geht) */
      var svSel = sv && my && T.sel && T.sel.card ? my.canTransfer.indexOf(T.sel.card) >= 0 : null;
      s.className = 'dkp' + (x ? ' full' : '') + (ghost ? ' ghost' : '') + (ghost && i === t.length && canPlay ? ' next' : '') +
        (sv ? ' shove' : '') + (sv && my && T.sel && (T.sel.shove || svSel === true) ? ' aim' : '') + (svSel === false ? ' off' : '');
      setGhost(s._g, sv ? m.transferTo === d.me ? 'Du' : nameOf(m.transferTo) : null);
      if (!x) continue;
      var a = cardNode(x.a);
      placeCard(a, s, i, false, x.a, d, open, need);
      keep[x.a] = 1;
      if (x.d) { var dc = cardNode(x.d); placeCard(dc, s, i, true, x.d, d, open, need); keep[x.d] = 1; }
      a.classList.toggle('beaten', !!x.d);
    }
    for (var k in cardNodes) if (!keep[k]) { drop(cardNodes[k]); delete cardNodes[k]; }
    /* Vorschau (DESIGN.md 3): Hat die gewählte Karte genau ein Ziel, liegt sie als 35-%-Geist schon darauf */
    var pvOn = need === 'defend' && T.sel && T.sel.card && my.canBeat[T.sel.card] && my.canBeat[T.sel.card].length === 1 ? my.canBeat[T.sel.card][0] : null;
    var pvKey = pvOn ? T.sel.card + '>' + pvOn + ':' + g.fw : '';
    if (f._pvKey !== pvKey) {
      f._pvKey = pvKey;
      if (f._pv) { drop(f._pv); f._pv = null; }
      var tn = pvOn ? cardNodes[pvOn] : null;
      if (tn && tn.parentNode) {
        var w = g.fw, gh = face(T.sel.card, 'dk-pv');
        gh.style.transform = 'translate(' + Math.round(w * 0.22) + 'px,' + Math.round(w * 1.4 * 0.26) + 'px) rotate(7deg)';
        tn.parentNode.appendChild(gh);
        f._pv = gh;
      }
    }
    /* Gleiten für Karten mit neuem Platz (FLIP), nicht für Karten im Flug */
    for (id in before) {
      var nd = cardNodes[id];
      if (!nd || nd._slot === before[id] || d.fhide[id]) continue;
      var from = g.pos[before[id]], to = g.pos[nd._slot], dx = from.x - to.x, dy = from.y - to.y, cb = J.body(nd);
      J.set(cb, { x: cb.p.x + dx, y: cb.p.y + dy });
      J.to(cb, { x: nd._x, y: nd._y }, 'snap');
    }
  }
  function placeCard(c, s, i, def, id, d, open, need) {
    var w = fw(), r = def ? 7 : tiltOf(id), x = def ? Math.round(w * 0.22) : 0, y = def ? Math.round(w * 1.4 * 0.26) : 0;
    if (c.parentNode !== s) { s.appendChild(c); J.set(J.body(c), { x: x, y: y, r: r }); }
    else if (c._x !== x || c._y !== y) J.to(J.body(c), { x: x, y: y, r: r }, 'snap');
    c._slot = i; c._def = def; c._x = x; c._y = y; c._r = r;
    c.classList.toggle('d', def);
    c.classList.toggle('inflight', !!d.fhide[id]);
    c.classList.toggle('pend', !!(T.pend && T.pend.card === id));
    /* Verteidigen: offene Angriffskarten mit dünnem Rand, mögliche Ziele der Auswahl mit Goldring */
    var openA = !def && need === 'defend' && open.all.indexOf(id) >= 0;
    c.classList.toggle('open', openA);
    c.classList.toggle('tgt', !def && open.sel.indexOf(id) >= 0);
    c.classList.toggle('pick', !!(T.sel && T.sel.on === id));
  }
  /* Ziele beim Verteidigen: all = ungeschlagene Angriffskarten, sel = Ziele der gewählten Karte */
  function targetsOf(d) {
    var o = { all: [], sel: [] };
    if (myNeed(d) !== 'defend') return o;
    d.table.forEach(function (x) { if (!x.d) o.all.push(x.a); });
    if (T.sel && T.sel.card && d.my.canBeat[T.sel.card]) o.sel = d.my.canBeat[T.sel.card].slice();
    return o;
  }
  /* Rechteck einer Feldkarte (ohne Drehung) und ihr Winkel – Flugziel */
  function fieldRect(id) {
    var c = cardNodes[id];
    if (!c) return null;
    /* gerechnet aus Ziel-Lage (Platz + Versatz), nicht gemessen: Der Platz gleitet evtl. gerade an seine neue Stelle */
    var sb = J.body(slots[c._slot]), w = fw();
    return { x: L().x + sb.t.x + c._x, y: L().y + sb.t.y + c._y, w: w, h: w * 1.4, r: c._r };
  }

  /* --- eigene Rolle: farbiges Band über der Hand --- */
  function renderBand(d) {
    var v = d.v, r = d.roles, me = d.me, kind = '', txt = '', ic = '', tip = '';
    /* Während Bito/Nehmen gezeigt wird, hat niemand eine Rolle (sonst stünde kurz „Du greifst an“ da) */
    if (v.phase === 'play' && !d.p.out && !d.deal && !d.sweep) {
      if (r.defender === me) { kind = 'def'; ic = r.taking ? 'i-take' : 'i-shield'; txt = r.taking ? 'Du nimmst' : 'Du verteidigst'; }
      else if (r.attacker === me) { kind = 'atk'; ic = 'i-sword'; txt = 'Du greifst an'; }
      else if (d.my && d.my.canThrow) { kind = 'thr'; ic = 'i-plus'; txt = 'Du darfst beilegen'; }
      /* Einstiegshinweis (DESIGN.md 5.6) steht im Band, solange er gilt – Farbe und Symbol sagen weiter die Rolle */
      if (kind) tip = tipFor(d);
      if (tip) txt = tip;
      /* Nichts passt mehr: Das Band sagt es (Häkchen), „Fertig“ geht gleich von selbst (autoPlan) */
      if (kind && autoOn()) { ic = 'i-check'; txt = 'Nichts passt'; }
    }
    /* Ich bin Durak: Nach dem Stempel steht es im Band (rot), die Strafe sitzt daneben */
    if (v.phase === 'over' && v.loser === me && revealed()) { kind = 'lost'; txt = 'Durak'; }
    /* Abwesend: Das Band sagt es (gold, antippbar) – auch, wenn ich gerade keine Rolle habe */
    if (!d.deal && T.meAway(d)) { kind = 'away'; ic = 'i-bot'; txt = 'Du warst weg – tippen zum Weiterspielen'; tip = ''; }
    T.setBand(kind, txt, ic, penOn(me), tip ? ' tip' : '');
  }

  function cardState(d, id) {
    var my = d.my, need = myNeed(d), help = K.help();
    if (!need) return '';
    if (T.sel && T.sel.card === id) return 'sel';
    if (need === 'defend' && T.sel && (T.sel.on || T.sel.shove)) {
      var fits = T.sel.on ? (my.canBeat[id] || []).indexOf(T.sel.on) >= 0 : my.canTransfer.indexOf(id) >= 0;
      return fits ? 'tgt' : help ? 'no' : '';
    }
    if (my.playable.indexOf(id) < 0) return help ? 'no' : '';
    /* Eine Karte ist gewählt: Die anderen spielbaren sinken zurück und werden leicht blass – so sind „gewählt“
     * (gehoben, Goldrand) und die Ziele auf dem Feld (Goldring) die einzigen goldenen Signale */
    if (need === 'defend' && T.sel) return 'dim';
    return help ? 'ok' : '';
  }
  var ST = ['ok', 'no', 'sel', 'tgt', 'dim'];
  function handCard(id) {
    var c = face(id), tm = c.appendChild(el('i', 'dk-tm'));
    tm.innerHTML = '<b>' + suitSvg(suit(id)) + '</b>';
    c.appendChild(el('i', 'dk-sv'));
    c.appendChild(el('i', 'dk-sh'));
    return c;
  }
  function renderHand(d) {
    var ids = d.hand, my = d.my, need = myNeed(d), breathe = [];
    /* Rand: 16 px je Seite (Systemgesten am Bildschirmrand, DESIGN.md 3/10.5) plus Platz für den gedrehten Fächer */
    var G = F.handGeom(ids.length, cardW(), L().hw - 56);
    /* Atmen nur im eigenen Zug, höchstens 3 Karten */
    if (need && K.help()) {
      breathe = ids.filter(function (c) { return my.playable.indexOf(c) >= 0; });
      if (breathe.length > 6) breathe = breathe.filter(function (c, i) { return i % 2 === 0; }).slice(0, 3);
    }
    T.syncHand(ids, G, {
      make: handCard, lift: G.scrolls ? LIFT_SCROLL : LIFT,
      state: function (id, hc) {
        var st = cardState(d, id);
        ST.forEach(function (q) { hc.classList.toggle(q, q === st); });
        hc.classList.toggle('br', st === 'ok' && breathe.indexOf(id) >= 0);
        hc.classList.toggle('tr', isTrump(d.v, id));
        hc.classList.toggle('tf', !!need && my.canTransfer.indexOf(id) >= 0);
        return st === 'no' ? '' : st;
      }
    });
    $('dkMine').classList.toggle('acting', !!need);
  }

  /* --- Aktionsleiste: höchstens ein Hauptknopf (gefüllt) --- */
  function renderActs(d) {
    var my = d.my, need = myNeed(d), bD = $('dkDone'), prim = '', text = '', out = d.p.out && d.v.phase === 'play';
    var showT = !!need && my.canTake, showS = !!need && my.canTransfer.length > 0, showD = !!need && my.canDone;
    if (need) {
      if (showD) prim = 'D';
      else if (need === 'defend' && !Object.keys(my.canBeat).length) prim = showS ? 'S' : 'T';
    } else if (d.v.phase === 'play' && !out && !d.deal && !T.ov) {
      /* Wen die Kopfleiste schon nennt (Angreifer, Verteidiger), steht hier nicht noch einmal (kein Text doppelt) */
      var r = d.roles, named = r.taking ? [r.defender] : [r.attacker, r.defender];
      var w = r.clock.filter(function (s) { return s !== d.me; });
      if (w.every(function (s) { return named.indexOf(s) >= 0; })) w = [];
      if (r.defender === d.me && r.taking) w = [];   // „Ben legt nach …“ steht schon oben
      if (w.length === 1) text = 'Warte auf ' + nameOf(w[0]) + ' …';
      else if (w.length > 1) text = 'Warte auf ' + w.length + ' Spieler …';
    }
    setBtn($('dkTake'), showT, prim === 'T', prim === 'T');
    setBtn($('dkShove'), showS, prim === 'S', false);
    setBtn(bD, showD, prim === 'D', false);
    /* geht gleich von selbst: Der Knopf füllt sich (nur transform), Tippen sagt es sofort */
    var ak = showD && autoOn() ? autoKey : '';
    if (bD._ak !== ak) { bD._ak = ak; bD.classList.remove('auto'); if (ak) { bD.style.setProperty('--am', autoMs + 'ms'); F.replay(bD, 'auto'); } }
    bD.classList.toggle('dk-pop', showD && !bD._was);
    bD._was = showD;
    setText($('dkHint'), text);
    var ob = $('dkOutBox');
    ob.hidden = !out;
    if (out && F.changed(ob, d.p.place)) ob.innerHTML = '<span class="dk-seal"></span><b>Raus – Platz ' + d.p.place + '</b><small>Du schaust zu, bis der Durak feststeht</small>';
    if ($('dkMine').classList.contains('out') !== out) { $('dkMine').classList.toggle('out', out); T.relayout(); }
  }
  function setBtn(b, show, primary, pulse) {
    b.hidden = !show;
    var cls = 'btn' + (primary ? '' : ' sec') + (pulse ? ' pulse slow' : '') + (b._ak ? ' auto' : '');
    if (b.className !== cls) b.className = cls;
  }
  /* Einstiegshinweise (DESIGN.md 5.6): einer zur Zeit, ≤ 28 Zeichen, gelernt sobald die Aktion einmal klappte */
  function tipFor(d) {
    var my = d.my, need = myNeed(d);
    if (!K.help() || !need) return '';
    if (T.flashTxt) return T.flashTxt;
    if (need === 'attack') return learned('att') ? '' : 'Karte antippen: Angriff';
    if (need === 'done') return my.canThrow && !learned('throw') ? 'Du darfst beilegen' : '';
    if (need !== 'defend') return '';
    if (T.sel && T.sel.card) {
      var tg = my.canBeat[T.sel.card] || [], both = tg.length && my.canTransfer.indexOf(T.sel.card) >= 0;
      if (both) return T.seen('bs') < 3 ? 'Schlagen oder schieben?' : '';
      return tg.length > 1 ? 'Welche Karte schlagen?' : '';
    }
    var beats = Object.keys(my.canBeat), canS = my.canTransfer.length > 0;
    if (!beats.length && !canS) return learned('take') ? '' : 'Passt nichts? Nehmen';
    if (canS && !learned('shove')) return 'Gleicher Wert? Schieben!';
    if (!learned('beat')) return 'Höhere Karte drauf';
    /* Nur noch Trümpfe schlagen (gegen Nicht-Trumpf): einmal sagen, dass das geht */
    var onlyT = beats.length && beats.every(function (c) { return isTrump(d.v, c); }) &&
      d.table.some(function (x) { return !x.d && !isTrump(d.v, x.a); });
    return onlyT && !learned('trump') ? 'Trumpf schlägt alles' : '';
  }
  /* Ziel blinkt kurz weiß (Fehltipp: „hierauf müsste es passen“) – nur Deckkraft */
  function blink(node) {
    if (!node) return;
    clearTimeout(node._bl);
    node.classList.add('blink');
    node._bl = setTimeout(function () { node.classList.remove('blink'); }, 260);
  }
  /* Warum eine Karte nicht schlägt: gleiche Farbe, aber zu niedrig – oder falsche Farbe (kein Trumpf) */
  function whyNot(d, id) {
    var same = d.table.some(function (x) { return !x.d && suit(x.a) === suit(id); });
    return same ? ['low', 'Zu niedrig'] : ['suit', 'Falsche Farbe'];
  }

  /* --- Angriffspfeil: Angreifer → Verteidiger (nur transform: translate, rotate, scaleX) --- */
  var fieldBox = null;
  /* Länge des Stummels: höchstens max, aber er endet 8 px vor dem Rechteck der Paare (Strahl-Rechteck-Schnitt) */
  function stubLen(p, ux, uy, max) {
    var b = fieldBox, t = max;
    if (!b) return t;
    var lo = 0, hi = 1e9, ok = true;
    [[p.x, ux, b.x, b.x + b.w], [p.y, uy, b.y, b.y + b.h]].forEach(function (q) {
      if (!ok) return;
      if (Math.abs(q[1]) < 1e-6) { if (q[0] < q[2] || q[0] > q[3]) ok = false; return; }
      var t1 = (q[2] - q[0]) / q[1], t2 = (q[3] - q[0]) / q[1];
      if (t1 > t2) { var tt = t1; t1 = t2; t2 = tt; }
      lo = Math.max(lo, t1); hi = Math.min(hi, t2);
    });
    if (ok && lo <= hi && lo < t + 8) t = Math.max(28, lo - 8);
    return t;
  }
  function anchorOf(seat, d) {
    var c = L().chip[seat];
    /* ich: das Band-Schild steht mittig im Band – seine Mitte ist die Bandmitte */
    if (seat === d.me) return L().band.w ? { c: center(L().band), r: 17 } : null;
    return c ? { c: { x: c.x, y: c.y }, r: c.w / 2 + 6 } : null;
  }
  function renderArrow(d) {
    var a = $('dkArrow'), r = d.roles, stub = r.attacker === d.me;
    if (!arrowB) { arrowB = J.body(a); shaftB = J.body(a.querySelector('.dk-shaft')); headB = J.body(a.querySelector('.dk-head')); }
    /* Verteidige ich, sagen Band („Du verteidigst“), Kopfleiste („Cleo greift an“) und Schwert am Chip schon alles. Ein
     * Stummel, der vom Gegner-Chip ins Leere zeigt, läse sich bei Eck-Chips wie „geht zur Ablage“ – also keiner. */
    var on = d.phase === 'play' && !d.deal && !d.sweep && r.attacker !== r.defender && r.defender !== d.me;
    var A = on ? anchorOf(r.attacker, d) : null, B = on ? anchorOf(r.defender, d) : null;
    if (!A || !B) { a.classList.remove('on'); arrowKey = ''; return; }
    var dx0 = B.c.x - A.c.x, dy0 = B.c.y - A.c.y, len0 = Math.sqrt(dx0 * dx0 + dy0 * dy0) || 1, ux = dx0 / len0, uy = dy0 / len0, P0, P1;
    /* Unter dem Avatar steht das Namensschild: Kommt der Pfeil von unten (oder geht er nach unten weg), endet bzw.
     * beginnt er unter dem Schild – sonst verschwände die Spitze darunter */
    if (uy < 0) B.r += 24 * -uy;
    if (uy > 0) A.r += 24 * uy;
    P1 = { x: B.c.x - ux * B.r, y: B.c.y - uy * B.r };
    if (stub) {
      /* Greife ich an, sagt das Band meine Rolle schon. Der Pfeil ist dann nur ein kurzer Stummel am Verteidiger-Chip
       * (≈ 58 px, aus meiner Richtung von unten hinein) – kein langer Strich quer durch Geisterfelder und Karten. Er
       * endet vor den Paaren auf dem Feld. */
      var sl = stubLen(P1, -ux, -uy, 58);
      P0 = { x: P1.x - ux * sl, y: P1.y - uy * sl };
    } else {
      if (len0 < A.r + B.r + 12) { a.classList.remove('on'); return; }
      P0 = { x: A.c.x + ux * A.r, y: A.c.y + uy * A.r };
    }
    var dx = P1.x - P0.x, dy = P1.y - P0.y, len = Math.sqrt(dx * dx + dy * dy), ang = Math.atan2(dy, dx) * 180 / Math.PI;
    var x = P0.x - L().root.x, y = P0.y - L().root.y;
    a.classList.toggle('stub', stub);
    var key = [x, y, ang, len].map(Math.round).join(','), fresh = !a.classList.contains('on');
    a.classList.add('on');
    a.classList.toggle('taking', r.taking);
    if (key === arrowKey) return;
    arrowKey = key;
    /* kürzester Drehweg */
    var cr = arrowB.t.r || 0;
    while (ang - cr > 180) ang -= 360;
    while (ang - cr < -180) ang += 360;
    if (fresh || J.reduced()) { J.set(arrowB, { x: x, y: y, r: ang }); J.set(shaftB, { sx: len / 100 }); J.set(headB, { x: len }); }
    else { J.to(arrowB, { x: x, y: y, r: ang }, 'snap'); J.to(shaftB, { sx: len / 100 }, 'snap'); J.to(headB, { x: len }, 'snap'); }
  }


  /* ---------- eigene Züge: Tippen zuerst (DESIGN.md 3) ---------- */
  function canAct() { return view().phase === 'play' && !T.pend && !T.endRun; }
  /* Ein Tipp während eines Flugs gilt schon für den neuen Stand */
  function release() { if (T.ov && T.ov.held) { T.ov.held = false; render(); } }
  function tapHand(id) {
    if (!canAct()) return;
    release();
    var d = disp(), my = d.my, node = handNodes[id] && handNodes[id]._card, need = myNeed(d);
    if (!need) { if (node) J.wobble(node); return; }
    if (my.canAttack) return send({ t: 'attack', cards: [id] }, id);
    if (need === 'defend') return defendTap(d, id, node);
    if (my.throwable.indexOf(id) >= 0) return send({ t: 'throw', cards: [id] }, id);
    bad(node);
  }
  function defendTap(d, id, node) {
    var my = d.my, sel = T.sel, tg = my.canBeat[id] || [], tf = my.canTransfer.indexOf(id) >= 0;
    if (sel && sel.on && tg.indexOf(sel.on) >= 0) return send({ t: 'beat', card: id, on: sel.on }, id);
    if (sel && sel.shove && tf) return send({ t: 'transfer', card: id }, id);
    if (sel && sel.card === id) { T.sel = null; Hap.fire('tick'); Snd.play('flip', 0, { gain: 0.4 }); render(); return; }
    if (!tg.length && !tf) {
      var why = whyNot(d, id);
      bad(node);
      d.table.forEach(function (x) { if (!x.d) blink(cardNodes[x.a]); });
      T.flashTip(why[0], why[1]);
      return;
    }
    if (tg.length === 1 && !tf) return send({ t: 'beat', card: id, on: tg[0] }, id);
    if (!tg.length) return send({ t: 'transfer', card: id }, id);
    /* mehrere Ziele (oder Schlagen und Schieben): Karte wählen, Ziele leuchten golden, das Schiebe-Feld blau */
    if (tf) T.count('bs');
    T.sel = { card: id };
    Hap.fire('tick');
    Snd.play('flip', 0, { gain: 0.5 });
    render();
  }
  function tapField(e) {
    if (!canAct()) return;
    release();
    var d = disp(), my = d.my, sel = T.sel, c = e.target.closest('.card[data-card]'), s = e.target.closest('.dkp');
    if (myNeed(d) === 'defend') {
      if (c && !c.classList.contains('d')) {
        var id = c.getAttribute('data-card'), beats = function (k) { return (my.canBeat[k] || []).indexOf(id) >= 0; };
        if (!d.table.some(function (x) { return x.a === id && !x.d; })) return;
        if (sel && sel.card && beats(sel.card)) { send({ t: 'beat', card: sel.card, on: id }, sel.card); return; }
        if (sel && sel.on === id) { T.sel = null; render(); return; }
        /* Ziel zuerst: nur Karten, die sie schlagen, bleiben gehoben */
        if (!Object.keys(my.canBeat).some(beats)) { bad(c); return; }
        T.sel = { on: id };
        Hap.fire('tick');
        render();
        return;
      }
      if (s && s.classList.contains('shove')) { shoveTap(); return; }
      if (sel) { T.sel = null; render(); }
      return;
    }
    /* Geisterfeld angetippt: Die Hand zeigt, was geht (kurzes Wippen der spielbaren Karten) */
    if (s && s.classList.contains('ghost') && my && (my.canAttack || my.canThrow)) {
      T.handOrder.forEach(function (hid, i) { if (my.playable.indexOf(hid) >= 0) hop(hid, i * 30, -260); });
    }
  }
  /* Handkarte hüpft nach ms kurz auf */
  function hop(id, ms, vy) {
    J.later(ms, function () { if (handNodes[id]) J.kick(J.body(handNodes[id]._card), { y: vy }, 'lift'); });
  }
  function shoveTap() {
    var d = disp(), my = d.my, sel = T.sel;
    if (!my || !my.canTransfer.length) return;
    if (sel && sel.card) {
      if (my.canTransfer.indexOf(sel.card) >= 0) return send({ t: 'transfer', card: sel.card }, sel.card);
      /* Die gewählte Karte kann nicht schieben: nie mit einer anderen Karte schieben, als ich gewählt habe.
       * Das Feld wackelt, die Karten, die schieben könnten, hüpfen blau auf. */
      bad(slots[d.table.length]._g);
      hintShove(my);
      T.flashTip('shv', 'Nur gleicher Wert');
      return;
    }
    if (my.canTransfer.length === 1) return send({ t: 'transfer', card: my.canTransfer[0] }, my.canTransfer[0]);
    T.sel = { shove: true };
    Hap.fire('tick');
    render();
  }
  /* Karten, die schieben können: hüpfen kurz, ihr blaues Eckzeichen leuchtet auf */
  function hintShove(my) {
    my.canTransfer.forEach(function (c, i) {
      var hc = handNodes[c];
      hop(c, i * 40, -300);
      F.replay(hc, 'svf');
      clearTimeout(hc._svf);
      hc._svf = setTimeout(function () { hc.classList.remove('svf'); }, 900);
    });
  }
  /* Knöpfe „Nehmen“ und „Fertig“; can = Name der Erlaubnis in v.my */
  function btnTap(t, can) {
    if (!canAct()) return;
    var my = disp().my;
    if (!my || !my[can]) return;
    Hap.fire('tap');
    send({ t: t }, null);
  }
  /* Einstiegshinweis, der mit einem gelungenen Zug gelernt ist */
  var LEARN = { attack: 'att', throw: 'throw', beat: 'beat', transfer: 'shove', take: 'take' };
  /* Zug senden. Karten fliegen sofort (vorläufig) an ihren Platz; lehnt der Host ab, fliegen sie zurück. */
  function send(a, card, drag) {
    var v = view(), from = card && !drag ? T.handFrom(card) : null;
    var p = T.pend = { seq: v.seq, after: K.snapCount(), t: a.t, card: card, on: a.on, wrap: null, landed: false };
    T.sel = null;
    if (card) Hap.fire('tap');
    render();                      // Karte verlässt die Hand, ihr Platz auf dem Feld entsteht (noch unsichtbar)
    if (card) {
      var to = fieldRect(card);
      p.wrap = clones[card] = drag ? drag.wrap : J.card(face(card), fw(), null, $('fx'));
      optSeen[card] = 1;
      if (to) {
        var o = {
          land: a.t === 'beat' ? 1.5 : 1, dur: 300,
          onLand: function (quiet) {
            if (quiet) return;          // übernommen (bestätigt, fliegt weiter) oder abgebrochen
            p.landed = true;
            if (T.pend === p && cardNodes[card]) cardNodes[card].classList.remove('inflight');
            landFx(a.t, card, a.on, v.you);
          }
        };
        if (drag) { o.dur = null; o.vel = drag.vel; o.spin = F.spinOf(drag.vel, 12, 24); }
        J.fly(p.wrap, from, to, o);
      } else { drop(p.wrap); p.landed = true; }
    }
    if (!T.act(a)) { reject('Das geht gerade nicht'); return; }
    if (LEARN[a.t]) learn(LEARN[a.t]);
    if (a.t === 'beat' && isTrump(v, card) && !isTrump(v, a.on)) learn('trump');
  }
  /* Der Host hat abgelehnt (zu spät beigelegt, Zug inzwischen ungültig): Karte fliegt sanft zurück in die Hand */
  function reject(msg) {
    var p = T.pend, from = p.card && fieldRect(p.card);
    T.pend = null;
    if (p.wrap) drop(p.wrap);
    delete optSeen[p.card];
    render();
    T.flyBack(p.card, from);
    Snd.play('knock', 0, { gain: 0.7 });
    Hap.fire('bad');
    K.toast(msg);
  }

  /* --- Ziehen als Bonus (DESIGN.md 3): Karte aufs Feld bzw. auf die Angriffskarte ziehen, Magnet, Wurf --- */
  function press(id) {
    return {
      canDrag: function () { var d = disp(); return canAct() && !!myNeed(d) && d.my.playable.indexOf(id) >= 0; },
      tap: function () { tapHand(id); },
      measure: function () {
        var d = disp(), my = d.my, n = d.table.length, w = fw(), list = this.list = [];
        /* land = Stelle, an der die Karte liegen wird (dorthin zieht der Magnet, die Karte schrumpft auf Feldgröße) */
        function add(t, r, x, y, rot, zone) {
          list.push({ t: t, c: center(r), zone: zone, land: { x: x, y: y, w: r.w, h: r.h, r: rot, s: w / cardW(), snap: true } });
        }
        function addGhost(t, i, zone) { var r = rectOf(slots[i]._g); add(t, r, r.x, r.y, tiltOf(id), zone); }
        this.R = Math.max(80, w * 1.3);
        if (!my) return;
        if (myNeed(d) === 'defend') {
          (my.canBeat[id] || []).forEach(function (on) {
            var r = fieldRect(on);
            if (r) add('b:' + on, r, r.x + Math.round(w * 0.22), r.y + Math.round(w * 1.4 * 0.26), 7);
          });
          if (my.canTransfer.indexOf(id) >= 0) addGhost('shove', n);
        } else if (my.playable.indexOf(id) >= 0) addGhost('play', Math.min(5, n), rectOf($('dkField')));
      },
      flick: function (x, y, rel, dist) {
        var vl = Math.sqrt(rel.vx * rel.vx + rel.vy * rel.vy), best = null, bc = Math.cos(35 * Math.PI / 180);
        if (dist < 40 || !vl) return null;
        this.list.forEach(function (q) {
          var tx = q.c.x - x, ty = q.c.y - y, tl = Math.sqrt(tx * tx + ty * ty);
          var cs = tl ? (tx * rel.vx + ty * rel.vy) / (tl * vl) : -1;
          if (cs >= bc) { bc = cs; best = q; }
        });
        return best ? best.t : null;
      },
      /* Einrasten: Über einem Ziel zieht der Magnet die Karte an genau die Stelle, an der sie landen wird – bei mehreren
       * Zielen an das, über dem der Finger gerade ist (sonst an das einzige) */
      hover: function (t, dg) {
        if (dg) {
          var hit = this.list.filter(function (q) { return q.t === t; })[0];
          J.magnet(dg.main, hit ? hit.land : this.magnet());
        }
        $('dkField').classList.toggle('drop', !!t);
        for (var k in cardNodes) cardNodes[k].classList.toggle('hover', t === 'b:' + k);
        slots.forEach(function (s) { s.classList.toggle('hover', t === 'play' && s.classList.contains('next') || t === 'shove' && s.classList.contains('shove')); });
      },
      drop: function (t, dg, rel) {
        var my = disp().my;
        if (!canAct() || !my) return false;
        send(t === 'shove' ? { t: 'transfer', card: id } : t !== 'play' ? { t: 'beat', card: id, on: t.slice(2) }
          : { t: my.canAttack ? 'attack' : 'throw', cards: [id] }, id, { wrap: dg.items[0].wrap, vel: { vx: rel.vx, vy: rel.vy } });
        return true;
      }
    };
  }

  /* ---------- Momente: Ton, Feder, großes Wort ---------- */
  function landFx(t, card, on, seat) {
    var v = view(), gain = seat === v.you ? 1 : 0.6;
    if (t === 'beat') {
      Snd.play('beat', 0, { gain: gain });
      if (cardNodes[on]) J.kick(J.body(cardNodes[on]), { y: 90 }, 'lift');
      if (isTrump(v, card) && !isTrump(v, on)) { Snd.play('ting', 60); glint(card); }
    } else {
      Snd.play(t === 'attack' ? 'slap' : 'place', 0, { gain: gain, semis: Math.min(7, boutNotes) });
      boutNotes++;
    }
    var c = cardNodes[card];
    if (c && c.parentNode) J.kick(J.body(c.parentNode), { s: -0.9 }, 'lift');
  }
  /* Glanzstreifen über eine Trumpfkarte (vorgerenderter Verlauf, nur translateX) */
  function glint(card) {
    var c = cardNodes[card];
    if (!c || J.reduced()) return;
    var g = el('i', 'dk-glint');
    c.appendChild(g);
    setTimeout(function () { drop(g); }, 520);
  }
  /* Mitte eines Platzes: ich = oberer Teil der Hand, sonst der Avatar (null, wenn der Tisch inzwischen verlassen ist) */
  function seatPoint(seat) {
    if (seat === view().you) { var r = handBox(); return { x: r.x + r.w / 2, y: r.y + r.h * 0.3 }; }
    return chips[seat] ? center(rectOf(chips[seat]._av)) : null;
  }
  /* Wo ein großes Wort steht, das nicht an einen Gegner-Chip gehört: bei mir über dem Band, sonst mitten im Feld */
  function wordAt(seat) {
    if (seat !== view().you) return center(rectOf($('dkField')));
    var b = rectOf($('dkBand'));
    return { x: b.x + b.w / 2, y: b.y - 30 };
  }
  /* „Du bist dran“: einmal, wenn ich angreifen oder verteidigen muss (Ton, Vibration, Rand, Hand-Welle) */
  function turnSignal(skip) {
    var need = myNeed(disp());
    /* je Durchgang (lastClose) und Verteidiger einmal – Schieben macht einen neuen Verteidiger */
    var key = need === 'attack' || need === 'defend' ? need + ':' + view().defender + ':' + lastClose : '';
    if (key === turnKey) return;
    turnKey = key;
    if (!key) return;
    K.emoTurn();     // offener Reaktionsfächer klappt zu, Vorschlags-Chips weichen – die Hand ist frei
    if (skip) return;
    if (need === 'defend') Snd.play('glocke', 0, { semis: -4, group: 'turn' }); else Snd.turn();
    Hap.fire('turn');
    F.flashEdge(need === 'defend' ? 'def' : '');
    T.handWave(25);
  }
  /* Letzte Karte (4.2, fx last): Der Stapel ist leer und ich habe nur noch eine Karte – sie pulst golden, der Rand
   * schimmert einmal, zwei tiefe Herzschläge. Einmal je Runde und nur beim Übergang auf eine Karte. */
  function lastCard(pv, v) {
    var p = v.players[v.you], id = p.hand[0], hc = handNodes[id];
    if (!pv || v.phase !== 'play' || v.stock > 0 || p.hand.length !== 1 || pv.stock === 0 && pv.players[v.you].hand.length === 1) return;
    Snd.play('heartbeat');
    F.flashEdge('');
    if (!hc) return;   // liegt schon auf dem Feld
    F.replay(hc, 'lastc');
    if (!J.reduced()) { J.kick(J.body(hc._card), { s: 1.2 }, 'lift'); J.later(240, function () { if (handNodes[id]) J.kick(J.body(handNodes[id]._card), { s: 0.9 }, 'lift'); }); }
    setTimeout(function () { hc.classList.remove('lastc'); }, 1700);
  }

  /* ---------- Haken für neue Stände (T.apply) ---------- */
  function onReset() { autoStop(); optSeen = {}; clones = {}; boutNotes = chain = fieldN = 0; }
  function onFresh() { fieldGeo = null; lastClose = -1; relief = false; lastBito = []; }
  function onLeave() {
    clear($('dkField'));
    $('dkField').appendChild(pipsEl);
    slots = []; cardNodes = {}; fieldGeo = null; arrowKey = '';
  }
  function onSettle() { for (var c in clones) if (!clones[c].parentNode) delete clones[c]; }
  /* Neuer Stand: Durchgang merken (Spannung, Lupe) und den eigenen vorläufigen Zug auflösen. Rückgabe: der bestätigte Zug,
   * dessen Klon noch unterwegs ist – er fliegt im Ereignis an den echten Platz weiter. */
  function sync(snap) {
    var v = snap.view, ev = v.ev, hand = v.players[v.you].hand, p = T.pend, own = null;
    if (ev.t === 'bita' || ev.t === 'took') {
      if (lastClose !== ev.seq) relief = true;
      lastClose = ev.seq;
      if (ev.t === 'bita') lastBito = ev.pile;
    }
    /* Beantwortet ist der Zug erst, wenn der Host ihn bestätigt hat. Kommt vorher der Zug eines anderen an (bei Durak
     * legen mehrere gleichzeitig), wird weiter gewartet. */
    if (p && T.answered(snap)) {
      if (v.seq === p.seq || hand.indexOf(p.card) >= 0) reject(p.card ? 'Zu spät – schon vergeben' : 'Das hat nicht geklappt – bitte nochmal');
      else {
        T.pend = null;
        if (p.wrap && !p.landed) {
          if (v.seq === p.seq + 1 && ev.seat === v.you && (ev.act || ev.t) === p.t && p.wrap.parentNode) own = p;
          else drop(p.wrap);
        }
      }
    }
    var sel = T.sel;
    if (sel && (v.my.role !== 'defender' || sel.card && hand.indexOf(sel.card) < 0 ||
      sel.on && !v.table.some(function (x) { return x.a === sel.on && !x.d; }))) T.sel = null;
    return own;
  }
  /* Der neue Stand gilt ohne Animation */
  function jump(own) {
    if (!T.pend) optSeen = {};
    if (own) drop(own.wrap);
  }
  /* Größe geändert: Feld und Pfeil springen an ihre neue Stelle */
  function refit() { fieldGeo = null; arrowKey = ''; render(); }
  function clock(v) {
    var o = T.ov;
    return { seats: o && o.roles ? o.roles.clock : v.clock, quiet: o && o.held, key: v.seq };
  }
  function chipText(seat) {
    var p = view().players[seat];
    return p.out ? 'Raus · Platz ' + p.place : F.cards(countOf(disp(), seat));
  }

  /* ---------- Animationen je Ereignis ---------- */
  /* Rechteck von a – ist a gerade nicht zu sehen, das von b */
  function rectOr(a, b) { var r = rectOf($(a)); return r.w ? r : rectOf($(b)); }
  /* Die offene Trumpfkarte liegt quer unter dem Stapel */
  function trumpRect(node) { var r = flatRect(node); r.r = 90; return r; }
  function pulseTrump() { J.kick(J.body($('dkTrump')), { s: 3 }, 'lift'); }
  /* Eine Karte, die beim Gegner ankommt (Austeilen, Nachziehen, Nehmen), schlüpft in seinen Avatar: kleiner und
   * ausgeblendet – sie bleibt nicht auf Gesicht und Kartenzahl liegen, solange der Strom noch läuft */
  function sink(w) { J.tween(w._jb, { o: 0, s: w._jb.p.s * 0.55 }, { dur: 120, ease: 'outQuad', remove: true }); }
  function seatBox(seat, w) { return box(seatPoint(seat) || center(rectOf($('dkTable'))), Math.max(14, w * 0.35)); }

  /* Austeilen: 6 Karten je Spieler im Kreis vom Stapel, eigene drehen sich um; dann dreht sich der Trumpf auf */
  function animDeal(v) {
    var me = v.you, n = v.players.length, total = 6 * n, hold = {}, flights = [];
    v.players.forEach(function (p, i) { if (i !== me) hold[i] = p.n; });
    v.players[me].hand.forEach(function (c) { incoming[c] = 1; });
    var mine = T.ov = { hold: hold, stock: v.stock + total, tc: false, held: true, deal: true, table: [] };
    render();
    var from = rectOr('dkStack', 'dkStock'), w0 = from.w || 40, step = Math.min(70, 1500 / total);
    /* Jeder Klon entsteht erst, wenn seine Karte losfliegt (J.later, wie KARMA): Sonst lägen bei 8 Spielern 48 Klone
     * mit eigener Ebene gleichzeitig auf dem Stapel (DESIGN.md 2.10: höchstens 24 wache Körper, ≈ 40 Ebenen) */
    function deal(k) {
      var seat = k % n, id = seat === me ? v.players[me].hand[Math.floor(k / n)] : null, to = id ? handSpot(id) : seatBox(seat, w0);
      return new Promise(function (res) {
        J.later(k * step, function () {
          /* abgebrochen (neue Runde, Sprung): nichts mehr anlegen */
          if (T.ov !== mine) { if (id) reveal(id); return res(); }
          mine.stock = Math.max(v.stock, mine.stock - 1);
          $('dkStockN').textContent = String(mine.stock);
          if (k % 2 === 0) Snd.play('deal', 0, { gain: 0.5 });
          var w = id ? J.card(face(id), cardW(), back(), $('fx')) : J.card(back(), w0, null, $('fx'));
          J.fly(w, from, to, {
            dur: 260, arc: id ? 30 : 18, flip: !!id, land: id ? 0.6 : 0, still: k < total - 1, spin: 0,
            onLand: function () { if (id) reveal(id); else { rollChip(seat); sink(w); } }
          }).then(res, res);
        });
      });
    }
    for (var k = 0; k < total; k++) flights.push(deal(k));
    return Promise.all(flights).then(function () {
      if (T.ov !== mine) return null;
      /* Trumpf dreht sich auf und rutscht quer unter den Stapel; dann fliegt eine kleine Kopie in die Trumpf-Pille
       * (so ist klar, was die Pille oben bedeutet) */
      mine.tc = true; mine.deal = false; mine.tpw = true;
      render();
      if (!F.visible()) return null;
      var node = $('dkTrumpCard').firstChild, to = trumpRect(node), st = center(rectOf($('dkStock')));
      node.classList.add('inflight');
      var w = J.card(face(v.trumpCard), to.w, back(), $('fx'));
      return J.fly(w, box({ x: st.x, y: st.y - 6 }, to.w), to, { flip: true, dur: 540, arc: 22, land: 0.8, spin: 0, onLand: function () { node.classList.remove('inflight'); Snd.play('trump'); } }).then(function () {
        if (T.ov !== mine) return null;
        var pill = $('dkTrump').querySelector('.tp-c'), mw = pill.offsetHeight || 27, spot = box(center(rectOf(pill)), mw);
        spot.r = 83;
        return J.fly(J.card(face(v.trumpCard), mw, null, $('fx')), to, spot, { dur: 420, arc: 40, land: 0.4, spin: 0, onLand: function () {
          mine.tpw = false;
          renderTop(disp());
          pulseTrump();
          Snd.play('flip', 0, { gain: 0.4 });
        } });
      });
    });
  }

  /* Ein Ereignis (seq + 1) zeigen. Ablauf: Handlung (Flug aufs Feld) → Moment → ggf. Bito / Nehmen → Nachziehen → Raus → Ende.
   * pw = eigener Zug, dessen vorläufiger Klon noch fliegt (sync) */
  function animEv(pv, v, pw) {
    var ev = v.ev, me = v.you, seat = ev.seat, over = v.phase === 'over', close = ev.t === 'bita' || ev.t === 'took', act = close ? ev.act : ev.t;
    var ids = ev.cards || (ev.card ? [ev.card] : []), table = pv.table.map(function (x) { return { a: x.a, d: x.d, by: x.by }; });
    var fhide = {}, hold = {}, seen = optSeen, stock = v.stock, draws = close ? ev.draws : [];
    ids.forEach(function (c) {
      if (act === 'beat') table.forEach(function (x) { if (x.a === ev.on) x.d = c; });
      else table.push({ a: c, d: null, by: seat });
      /* Eigene Karten, die schon vorläufig liegen, fliegen nicht noch einmal; ein noch fliegender Klon fliegt weiter */
      if (!(seat === me && seen[c]) || pw && pw.card === c) fhide[c] = 1;
    });
    if (!T.pend) optSeen = {};   // gilt nur für genau diesen Zug (später, etwa per Zeitablauf gelegt, fliegt die Karte wieder)
    draws.forEach(function (q) { stock += q.n; if (q.seat !== me) hold[q.seat] = q.n; });
    if (ev.t === 'took' && ev.def !== me) hold[ev.def] = (hold[ev.def] || 0) + ev.n;
    /* Eigene neue Karten (aufgenommen oder gezogen) bleiben verborgen, bis sie landen */
    v.players[me].hand.forEach(function (c) { if (pv.players[me].hand.indexOf(c) < 0) incoming[c] = 1; });
    /* Endet die Partie mit diesem Zug, kommt die Strafe erst mit dem Stempel (nicht schon beim Flug) */
    if (over) T.endRun = { done: false };
    T.ov = {
      table: close ? table : null, fhide: fhide, hold: hold, held: true, roles: rolesOf(pv),
      stock: close ? stock : null, disc: ev.t === 'bita' ? pv.discard : null, tc: pv.stock > 0
    };
    render();
    /* 1. Handlung */
    var p = flyPlaced(ids, act, pw, seen).then(function () { return moment(act, ev, pv, v); });
    /* 2. Bito oder Nehmen */
    if (close) p = p.then(function () { return sweep(ev, pv, v); });
    /* 3. Nachziehen */
    if (draws.length) p = p.then(function () { return animDraws(ev, pv, v); });
    /* 4. Rollen springen um (Pfeil dreht), Raus, Ende */
    p = p.then(function () {
      if (!T.ov) return null;
      T.ov.roles = null;
      if (close) boutNotes = 0;
      render();
      if (over) { ev.out.forEach(function (s) { outFx(s, true); }); return null; }
      ev.out.forEach(function (s, i) { J.later(i * 160, function () { outFx(s); }); });
      return ev.out.length ? J.wait(420) : null;
    });
    return over ? p.then(function () { return endSeq(v, pv); }) : p;
  }
  /* Karten fliegen aufs Feld: eigene aus der Hand (oder vom vorläufigen Klon), fremde klein vom Chip, aufgedeckt */
  function flyPlaced(ids, act, pw, seen) {
    var v = view(), seat = v.ev.seat, mine = seat === v.you;
    return Promise.all(ids.map(function (id, i) {
      var to = fieldRect(id), node = cardNodes[id], own = pw && pw.card === id, from = null, w;
      if (mine && seen[id] && !own) return null;   // liegt schon (vorläufig gelandet)
      var o = {
        delay: i * 60, land: act === 'beat' ? 1.5 : i > 0 && i === ids.length - 1 ? 1.35 : 1,
        onLand: function (quiet) {
          if (T.ov) delete T.ov.fhide[id];
          node.classList.remove('inflight');
          if (!quiet) landFx(act === 'attack' && i > 0 ? 'throw' : act, id, v.ev.on, seat);
        }
      };
      if (own) { w = pw.wrap; o.dur = 170; o.arc = 0; o.spin = 0; }
      else {
        if (mine) from = T.handCenter();
        else { from = seatBox(seat, to.w); o.flip = true; o.fromScale = 0.35; T.nod(seat, 0.6); }
        w = J.card(face(id), to.w, mine ? null : back(), $('fx'));
      }
      clones[id] = w;
      return J.fly(w, from, to, o);
    }));
  }
  /* Was der Zug bedeutet – nach der Landung */
  function moment(act, ev, pv, v) {
    var me = v.you, seat = ev.seat;
    function setRoles(r) { if (T.ov) T.ov.roles = r; render(); }
    if (act === 'transfer') {
      chain++;
      if (seat === me) learn('shove');
      /* Pfeil dreht zum neuen Verteidiger, Schild und Schwert tauschen */
      setRoles(rolesOf(v));
      word(chain >= 3 ? 'Dreifach!' : chain === 2 ? 'Doppelt geschoben!' : 'Geschoben!', chain >= 2 ? 'chain' : 'def', ev.to);
      if (chain >= 2 && ev.to !== me) K.emoSuggest([3, 2, 0], ev.to);
      Snd.play('shove', 0, { semis: (chain - 1) * 5 });
      if (chain >= 3) J.later(200, function () { J.shake($('app'), 4); });
      if (ev.to === me) F.flashEdge('def');
      return J.wait(260);
    }
    chain = 0;
    if (act === 'take') {
      setRoles(rolesOf(pv, { taking: true }));
      word('Nimmt!', 'mute', seat);
      if (seat !== me) K.emoSuggest([0, 4, 1], seat);
      Snd.play('knock', 0, { gain: 0.6 });
      bump(seat, 1.6);
      return J.wait(ev.t === 'took' ? 220 : 120);
    }
    if (act === 'done') {
      var done = Object.assign({}, pv.done);
      done[seat] = true;
      setRoles(rolesOf(pv, { done: done }));
      bump(seat, 1.8);
      Snd.play('flip', 0, { gain: 0.5 });
      return ev.t === 'done' ? null : J.wait(140);
    }
    return null;
  }
  /* Bito: Paare schieben sich zusammen und gleiten gedreht zur Ablage. Nehmen: Sammeln, dann Strom zum Nehmer
   * („Nimmt!“ kam schon beim Ansagen, DESIGN.md 5.4). */
  function sweep(ev, pv, v) {
    var bita = ev.t === 'bita', list = [], taker = ev.def, mine = taker === v.you;
    ev.pile.forEach(function (id, i) {
      var r = fieldRect(id);
      /* Klone, die gerade erst gelandet sind und noch ausfedern, weichen den Sammel-Klonen (sonst läge die Karte doppelt) */
      if (clones[id]) { drop(clones[id]); delete clones[id]; }
      if (!r) return;
      /* Bito: Nur die obersten 4 Karten drehen sich im Flug um (3D, zwei Seiten); die darunter gleiten flach und
       * verblassen in den Stapel – so bleiben es bei 6 Paaren nicht 12 Umdreh-Klone (DESIGN.md 2.10).
       * Vorderseite zuerst (als „Rückseite“ des Klons bei ry 180), unterwegs dreht sie sich auf die Rückseite */
      var flip = bita && !J.reduced() && i >= ev.pile.length - 4;
      var w = flip ? J.card(back(), r.w, face(id), $('fx')) : J.card(face(id), r.w, null, $('fx'));
      J.set(w._jb, { x: r.x, y: r.y, r: r.r, ry: flip ? 180 : 0 });
      list.push({ id: id, w: w, r: r, flip: flip });
    });
    if (T.ov) { T.ov.table = []; T.ov.sweep = ev.t; T.ov.roles = rolesOf(pv, { taking: !bita, done: {}, clock: [] }); }
    render();
    var n = list.length, mid = center(rectOf($('dkField')));
    if (!n) return null;
    /* Karten rücken zusammen (120 ms); to(r, i) = wohin die i-te vom Rechteck r aus */
    function gather(to) {
      return J.reduced() ? Promise.resolve() : Promise.all(list.map(function (o, i) { return J.tween(o.w._jb, to(o.r, i), { dur: 120, ease: 'outQuad' }); }));
    }
    if (bita) {
      var perfect = ev.pile.length / 2 >= pv.cap, dr = rectOr('dkDiscStack', 'dkDisc');
      word(perfect ? 'Mauer!' : 'Bito!', '', null);
      if (perfect) { K.emoSuggest([1, 2, 3], ev.def); Snd.play('chord'); Snd.play('sparkle', 120); } else Snd.play('sweep');
      /* dann gleiten sie schräg zur Ablage und drehen sich unterwegs um */
      return gather(function (r) {
        return { x: r.x + (mid.x - r.x - r.w / 2) * 0.12, y: r.y + (mid.y - r.y - r.h / 2) * 0.12, r: r.r * 0.5, lift: 0.2 };
      }).then(function () {
        return Promise.all(list.map(function (o, i) {
          return J.fly(o.w, null, { x: dr.x, y: dr.y, w: dr.w, h: dr.h, r: -8 + (hash(o.id) % 9) - 4 }, {
            delay: i * 22, dur: 360, arc: 30, land: 0, still: i < n - 1, flip: o.flip, o: J.reduced() || !o.flip ? 0 : null,
            onLand: function () {
              if (T.ov) $('dkDiscN').textContent = String(++T.ov.disc);
              if (i === n - 1) { render(); J.kick(J.body($('dkDisc')), { s: -1.4 }, 'lift'); Snd.play('place', 0, { gain: 0.4 }); }
            }
          });
        }));
      });
    }
    Snd.play('gather', 0, { n: n, gain: mine ? 1 : 0.7 });
    return gather(function (r, i) {
      return { x: mid.x - r.w / 2 + (i - n / 2) * 1.2, y: mid.y - r.h / 2 - i * 0.9, r: 0, lift: 0.15 };
    }).then(function () {
      if (mine) render();   // Platz in der Hand entsteht (noch unsichtbar)
      return Promise.all(list.reverse().map(function (o, k) {
        return J.fly(o.w, null, mine ? handSpot(o.id) : seatBox(taker, o.r.w), {
          delay: k * 35, land: mine ? 0.6 : 0, dur: mine ? null : 360, still: k < n - 1,
          onLand: function () { if (mine) reveal(o.id); else { rollChip(taker); sink(o.w); } }
        });
      }));
    }).then(function () {
      if (mine) J.kick(J.body($('dkHand')), { y: 260 }, 'lift'); else bump(taker, 2.4);
    });
  }
  /* Nachziehen: Hauptangreifer, Mitangreifer, Verteidiger zuletzt; Karte für Karte vom Stapel, 70 ms Versatz.
   * Ist der Stapel danach leer, war die letzte Karte die offene Trumpfkarte: Sie richtet sich auf und fliegt offen. */
  function animDraws(ev, pv, v) {
    var me = v.you, list = [], from = rectOr('dkStack', 'dkStock');
    var got = v.players[me].hand.filter(function (c) { return pv.players[me].hand.indexOf(c) < 0 && ev.pile.indexOf(c) < 0; });
    ev.draws.forEach(function (q) { for (var i = 0; i < q.n; i++) list.push({ seat: q.seat, id: q.seat === me ? got.shift() : null }); });
    return Promise.all(list.map(function (o, i) {
      var id = o.id, isT = v.stock === 0 && i === list.length - 1, to = id ? handSpot(id) : seatBox(o.seat, from.w || 40), src = from, w;
      if (isT) {
        var tn = $('dkTrumpCard').firstChild;
        src = trumpRect(tn);
        tn.classList.add('inflight');
        w = J.card(face(v.trumpCard), id ? cardW() : src.w, null, $('fx'));
      } else w = id ? J.card(face(id), cardW(), back(), $('fx')) : J.card(back(), from.w || 40, null, $('fx'));
      return J.fly(w, src, to, {
        delay: 60 + i * 70, dur: isT ? 380 : 260, arc: id ? 26 : 18, flip: !!id && !isT, land: id ? 0.7 : 0, still: i < list.length - 1, spin: isT ? 0 : null,
        onStart: function () {
          if (T.ov) {
            T.ov.stock = Math.max(v.stock, T.ov.stock - 1);
            $('dkStockN').textContent = T.ov.stock > 0 ? String(T.ov.stock) : '';
            if (T.ov.stock <= 1 || isT) renderStrip(disp());
          }
          Snd.play('draw', 0, { gain: id ? 1 : 0.5, semis: v.stock <= 5 ? 2 : 0 });
          if (isT) { word('Letzte Karte!', 'small', null); Snd.play('glocke', 0, { semis: -12, group: 'fx', gain: 0.6 }); pulseTrump(); }
        },
        onLand: function () {
          if (!id) { rollChip(o.seat); sink(w); return; }
          reveal(id);
          var hc = handNodes[id];
          if (hc) { hc.classList.add('fresh'); setTimeout(function () { hc.classList.remove('fresh'); }, 2400); }
        }
      });
    })).then(function () { if (T.ov) T.ov.tc = false; });
  }
  /* quiet: Dieser Zug beendet auch die Runde – dann gehört der große Moment allein dem Durak-Stempel (4.1: nur ein
   * großer Moment zur Zeit). Kein Wort, kein Konfetti; nur die Platzzahl springt an den Chip. Ist die Runde
   * inzwischen vorbei (auch unentschieden), gilt das ebenso. */
  function outFx(seat, quiet) {
    var v = view(), c = chips[seat];
    if (!quiet && v.phase !== 'over') { word('Raus!', '', seat); Snd.play('win'); F.confetti(seatPoint(seat), 18); if (seat !== v.you) K.emoSuggest([1, 5, 2], seat); }
    if (c) { var b = J.body(c._role); J.set(b, { s: 1.4 }); J.to(b, { s: 1 }, 'stamp'); }
  }

  /* ---------- Spielende (DESIGN.md 4.4): Scheinwerfer, Stempel „DURAK“, Strafe, Wah-wah, dann Endkarte ----------
   * Zusammen ≈ 1,1 s bis zur Endkarte (ein Tipp kürzt alles auf ein Viertel). Bin ich der Durak, fällt der Stempel
   * groß auf meine Hand und die Strafe springt ans Band; sonst auf den Chip. */
  function endSeq(v, pv) {
    var loser = v.loser, mine = loser === v.you, run = T.endRun = { done: false };
    /* Der Stempel (oder „Unentschieden“) ist jetzt der einzige große Moment: offene Reaktions-Vorschläge weichen */
    K.emoCover();
    if (v.draw) {
      word('Unentschieden', 'mute', null);
      return J.wait(700).then(function () { T.endRun = null; T.overNow(); });
    }
    render();
    F.spotlight(seatPoint(loser), 58, 190, 0.62, 650);
    /* Nur ein großer Moment zur Zeit (4.1): Ein noch stehendes Wort („Nimmt!“, „Bito!“) blendet aus, bevor der
     * Stempel fällt */
    F.wordOff();
    return J.wait(160).then(function () {
      var c = seatPoint(loser), hand = handBox();
      if (!c) return null;
      if (mine) c.y = hand.y + hand.h * 0.55;
      var s = el('div', 'dk-stamp' + (mine ? ' big' : '')), inner = s.appendChild(el(mine ? 'b' : 'span', mine ? 'pp' : null, mine ? '' : 'Durak'));
      if (mine) inner.appendChild(el('span', null, 'Durak'));
      $('fx').appendChild(s);
      /* ganz im Bild halten (Chips am Rand): Breite und Höhe des gedrehten (−14°) Stempels einmal messen */
      var w = inner.offsetWidth, h = inner.offsetHeight, cs = Math.cos(14 * Math.PI / 180), sn = Math.sin(14 * Math.PI / 180);
      var bw = (w * cs + h * sn) / 2 + 8, bh = (w * sn + h * cs) / 2, top = rectOf(document.querySelector('#durak .dk-top'));
      return T.stamp(s, { x: Math.max(bw, Math.min(window.innerWidth - bw, c.x)), y: Math.max(top.y + top.h + bh + 4, Math.min(window.innerHeight - bh - 8, c.y)) }, -14, 6, mine);
    }).then(function () {
      /* Jetzt ist es heraus: Kopfleiste, Band und Strafe springen um */
      run.done = true;
      /* Die Strafe erscheint jetzt (display) – ihre Ohren schlenkern dreimal (ohne .wig, das wäre nur ein Durchgang) */
      Array.prototype.slice.call(document.querySelectorAll('#durak .wig')).forEach(function (n) { n.classList.remove('wig'); });
      render();
      var pen = mine ? $('dkPen') : chips[loser] && chips[loser]._pen;
      if (pen && penOn(loser) && !J.reduced()) {
        var b = J.body(pen);
        J.set(b, { y: -30, s: 0.4, r: -10 }); J.to(b, { y: 0, s: 1, r: 0 }, 'lift');
        J.later(300, function () { J.kick(b, { r: 160 }, 'wobble'); });
      }
      Snd.play('wahwah');
      return J.wait(J.reduced() ? 300 : 700);
    }).then(function () {
      /* Pogony (selten, 4.4 Schritt 7): Wurde der Durak zuletzt mit Sechsen erledigt, fliegen sie ihm als
       * Schulterklappen links und rechts an den Platz */
      var six = pogonyOf(pv, v);
      if (!six.length) return null;
      T.stampOff(160);
      return pogony(loser, six);
    }).then(function () {
      if (T.endRun === run) T.endRun = null;
      T.stampOff(220);
      T.overNow();
    });
  }
  /* Pogony: Die Runde endet damit, dass der Durak Sechsen nicht mehr loswird – er nimmt am Schluss einen Angriff mit
   * Sechsen auf, oder der letzte Zug gegen ihn legt Sechsen. Gezählt werden die zuletzt gelegten Angriffskarten der
   * anderen (höchstens 2). */
  function pogonyOf(pv, v) {
    var ev = v.ev, loser = v.loser, att = ev.seat !== loser && ev.cards || [];
    if (ev.t === 'took' && ev.def === loser) {
      att = pv.table.filter(function (x) { return x.by !== loser; }).map(function (x) { return x.a; }).concat(att);
    }
    return att.filter(function (c) { return rank(c) === 6; }).slice(-2);
  }
  function pogony(seat, six) {
    var mine = seat === view().you;
    if (!mine && !chips[seat]) return null;
    var r = rectOf(mine ? $('dkTag') : chips[seat]._av), c = center(r), half = r.w / 2 + (mine ? 4 : 0);
    word('Pogony!', '', seat);
    Snd.play('slap', 0, { gain: 0.8 });
    if (J.reduced()) return J.wait(600);
    var fr = rectOf($('dkField')), from = box({ x: fr.x + fr.w / 2, y: fr.y + fr.h * 0.45 }, fw());
    return Promise.all([-1, 1].map(function (side, i) {
      var to = box({ x: c.x + side * (half + 6), y: c.y - half * 0.55 }, 24);
      to.r = side * 74;
      return J.fly(J.card(face(six[i % six.length]), 24, null, $('fx')), from, to, { delay: i * 120, dur: 400, arc: 60, land: 1.2, keep: true, onLand: function () { Snd.play('place', 0, { gain: 0.6 }); bump(seat, 1.4); } });
    })).then(function () { return J.wait(450); });
  }

  /* ---------- Endkarte (Gerüst: T.renderOver) ---------- */
  /* Kopf: der Stempel IST die Überschrift – Durak mit großem Avatar, Strafe und Strichliste. Rückgabe: Zusatzklasse */
  function fillHero(host, v) {
    var seat = v.loser, mine = seat === v.you;
    host.appendChild(el('span', 'dk-hstamp', v.draw ? 'Unentschieden' : 'Durak'));
    if (!v.draw) {
      var av = T.overAvatar(seat, 'dk-hav');
      av.appendChild(el('i', 'dk-hpen'));
      host.appendChild(av);
      host.appendChild(el('span', 'dk-hname', T.overName(seat)));
      T.addTally(host, seat);
    }
    host.setAttribute('aria-label', v.draw ? 'Unentschieden' : (mine ? 'Du bist' : nameOf(seat) + ' ist') + ' Durak');
    /* Der Durak-Chip (mit Strafe) bleibt über dem Blatt sichtbar (5.5): Hochkant endet das Blatt unter seinem
     * Chip (die Liste scrollt dann), quer kommt es von links, wenn der Chip rechts sitzt */
    var left = false, max = '';
    if (!v.draw && !mine) {
      var r = rectOf(chips[seat]), W = window.innerWidth, H = window.innerHeight;
      if (K.isWide()) left = r.x + r.w > W - Math.min(380, W * 0.52) - 6;
      else if (r.y + r.h > H * 0.22) max = 'min(78%, 560px, ' + Math.max(250, Math.round(H - r.y - r.h - 12)) + 'px)';
    }
    $('dkOver').classList.toggle('lft', left);
    $('dkOver').querySelector('.dk-obox').style.maxHeight = max;
    return v.draw ? ' draw' : '';
  }
  /* Zeilen der Endkarte: Wer bei „Unentschieden“ gleichzeitig zuletzt fertig wurde, bekommt „–“ statt eines Platzes */
  function places(v) {
    return v.finished.map(function (seat, i) {
      var tie = v.draw && v.ev.out.indexOf(seat) >= 0;
      return { seat: seat, place: tie ? '–' : (i + 1) + '.', cls: tie ? 'draw' : i === 0 ? 'first' : '' };
    });
  }
  /* Persönliche Serie: Runden ohne Durak */
  function countStreak(s, v) {
    var was = s.dkStreak | 0, broke = v.loser === v.you;
    s.dkStreak = broke ? 0 : v.draw ? was : was + 1;
    return { n: broke ? was : s.dkStreak, broke: broke };
  }
  function streakText(node, s) {
    var txt = 'Serie: ' + s.n + (s.n === 1 ? ' Runde' : ' Runden') + ' ohne Durak';
    node.hidden = !s.n;
    node.className = 'dk-streak' + (s.broke ? ' broke' : '');
    node.innerHTML = s.broke ? '<s>' + txt + '</s>' : txt;
  }

  /* ---------- Geisterhand (DESIGN.md 5.6): zeigt die erste Geste vor, höchstens 2× je Hinweis ---------- */
  function ghost(d) {
    var my = d.my, need = myNeed(d), k = '', id = null;
    if (T.hold || !need) return;
    function low(list) { return sortHand(list, d.v.trump)[0]; }
    if (need === 'attack') { k = 'att'; id = low(my.playable); }
    else if (need === 'done' && my.canThrow) { k = 'throw'; id = low(my.throwable); }
    else if (need === 'defend') {
      var beats = Object.keys(my.canBeat);
      if (my.canTransfer.length && !learned('shove')) { k = 'shove'; id = my.canTransfer[0]; }
      else if (beats.length) { k = 'beat'; id = low(beats); }
      else if (!my.canTransfer.length) k = 'take';
    }
    if (!k || learned(k)) return;
    if (k === 'take') { T.ghostShow(k, center(rectOf($('dkTake'))), null, null); return; }
    /* Die Karte reist als blasse Kopie mit dem Finger mit und landet genau im Geisterfeld bzw. auf der Angriffskarte
     * (nicht daneben, nicht über dem Paar-Zähler) */
    var to = k === 'beat' ? fieldRect(my.canBeat[id][0]) : rectOf(slots[d.table.length]._g);
    T.ghostShow(k, T.handPoint(id), center(to), { node: handNodes[id]._card, r: T.handFrom(id), to: to });
  }

  /* ---------- Lupe bei langem Drücken: Ablage (letztes Bito) und Stapel (Trumpf) – DESIGN.md 3 ---------- */
  function holdOpen(h) {
    var G = L(), W = window.innerWidth;
    T.holdDim(h);
    if (h.kind === 'disc') {
      var ids = lastBito.slice(-12), n = ids.length, dr = rectOr('dkDiscStack', 'dkDisc');
      if (!n) { discBubble(dr); return; }
      var cw = Math.min(fw() * 1.12, W * 0.21), ch = cw * 1.4, gap = Math.min(cw * 0.62, (W - 24 - cw) / Math.max(1, n - 1)), cy = G.y + G.H * 0.46;
      ids.forEach(function (id, k) {
        /* Paare bleiben erkennbar: die Abwehrkarte liegt etwas tiefer */
        var t = k - (n - 1) / 2, to = { x: W / 2 + t * gap - cw / 2, y: cy - ch / 2 + (k % 2 ? ch * 0.14 : 0) + t * t * 1.4, w: cw, h: ch, r: t * 3 + (k % 2 ? 4 : 0) };
        T.holdCard(h, id, { x: dr.x, y: dr.y, w: dr.w, h: dr.h, r: -8 }, to, { dur: 240, delay: k * 16, arc: 10, land: 0.3 });
      });
      Snd.play('deal', 0, { gain: 0.35 });
      return;
    }
    /* Stapel: die Trumpfkarte groß in die Mitte, die Zahl darunter, solange der Finger liegt */
    var t = bigTrump('dkStock'), left = disp().stock;
    T.holdCard(h, view().trumpCard, t.from, t.to, { dur: 280, arc: 18 });
    h.back = t.back;
    J.later(200, function () { if (h.open) t.say(left ? 'Trumpf · ' + F.cards(left) + ' im Stapel' : 'Stapel leer'); });
    Snd.play('flip', 0, { gain: 0.5 });
  }
  /* Die Trumpfkarte groß in der Mitte: Sie kommt vom Stapel (dort fehlt sie bis back()); ist sie schon gezogen, aus dem
   * Element else */
  function bigTrump(other) {
    var node = $('dkTrumpCard').firstChild, r = rectOf($(other)), G = L(), w = Math.round(Math.min(150, G.W * 0.4, G.H * 0.5));
    var lies = !!node && node.classList.contains('card'), to = box({ x: G.x + G.W / 2, y: G.y + G.H / 2 }, w);
    to.r = -4;
    if (lies) node.classList.add('inflight');
    return {
      from: lies ? trumpRect(node) : { x: r.x, y: r.y, w: r.w * 0.8, h: r.w * 1.12, r: 0 }, to: to,
      back: function () { if (lies) node.classList.remove('inflight'); },
      say: function (txt) { bubble(to.x + w / 2, to.y + w * 1.4 + 18, txt); }
    };
  }

  /* ---------- Bedienung ---------- */
  /* Tipp auf den Trumpf (Pille oder Stapel): Die Trumpfkarte kippt heraus, fliegt groß in die Mitte, liegt dort
   * kurz und gleitet zurück unter den Stapel */
  var trumpShow = false;
  function showTrump() {
    var v = view();
    Hap.fire('tick');
    pulseTrump();
    if (trumpShow) return;
    var t = bigTrump('dkTrump'), big = J.card(face(v.trumpCard), t.to.w, null, $('fx'));
    trumpShow = true;
    Snd.play('flip', 0, { gain: 0.5 });
    J.fly(big, t.from, t.to, { dur: 300, land: 0.4, keep: true, spin: 0, arc: 20 }).then(function () {
      return J.wait(v.stock ? 850 : 1100);
    }).then(function () {
      return J.fly(big, null, t.from, { dur: 260, land: 0, spin: 0, arc: 10 });
    }).then(function () {
      trumpShow = false;
      t.back();
    });
    if (!v.stock) J.later(320, function () { t.say('Stapel leer'); });
  }
  function discTap() {
    Hap.fire('tick');
    J.kick(J.body($('dkDiscStack')), { y: -160, r: 90 }, 'lift');
    discBubble(rectOf($('dkDisc')));
  }
  function discBubble(r) {
    var n = disp().disc;
    bubble(r.x + r.w / 2, r.y + r.h + 22, n ? F.cards(n) + ' weg' : 'Noch leer');
  }
  function pipsTap() {
    var d = disp(), used = d.table.length, r = rectOf(pipsEl);
    if (d.phase !== 'play') return;
    Hap.fire('tick');
    /* Punkte hüpfen nacheinander, und mit jedem belegten Punkt federt sein Paar auf dem Feld */
    Array.prototype.slice.call(pipsEl.children).forEach(function (dot, k) {
      J.later(k * 40, function () {
        J.kick(J.body(dot), { s: 9 }, 'lift');
        if (k < used && slots[k]) J.kick(J.body(slots[k]), { s: -0.9 }, 'lift');
      });
    });
    bubble(r.x + r.w / 2, r.y + r.h + 22, used + ' / ' + (used + roomOf(d)) + ' Paare');
  }

  function onClick(id, fn) { $(id).addEventListener('click', fn); }
  onClick('dkField', tapField);
  onClick('dkTake', function () { btnTap('take', 'canTake'); });
  onClick('dkDone', function () { btnTap('done', 'canDone'); });
  onClick('dkShove', function () { if (canAct()) shoveTap(); });
  onClick('dkTrump', showTrump);
  onClick('dkStock', T.afterHold(showTrump));
  onClick('dkDisc', T.afterHold(discTap));
  onClick('dkPips', function (e) { e.stopPropagation(); pipsTap(); });
  ['dkTop', 'dkL', 'dkR'].forEach(function (id) { onClick(id, T.chipTap); });
  $('dkStock').addEventListener('pointerdown', function (e) { T.holdStart(e, 'stock'); });
  $('dkDisc').addEventListener('pointerdown', function (e) { T.holdStart(e, 'disc'); });
  /* Ein Tipp irgendwo gibt die Bedienung frei (der neue Stand gilt sofort), die Flüge laufen schnell zu Ende */
  $('durak').addEventListener('pointerdown', function () {
    var o = T.ov;
    if (o && o.held && !o.deal) { o.held = false; o.roles = null; o.sweep = ''; render(); }
    /* Spielende: ein Tipp kürzt den ganzen Ablauf bis zur Endkarte (Flüge, Warten, Stempel) */
    if (T.endRun) J.hurry(4);
  }, true);
  T.listen();
  T.watch($('dkField'), function () { return T.lay.W !== $('dkField').clientWidth || T.lay.H !== $('dkField').clientHeight; });

  return T.table({ avoid: function () { var r = rectOf(pipsEl); return r.w ? [r] : []; } });
};