/* Naurang-Tisch (DESIGN.md 12 Naurang, 3 Gesten, 4.1 Grundregeln, 5.4/5.5 Tisch- und Endkarten-Muster, 14 Einbau).
 * Eigener Bildschirm #naurang im Spiel – KARMA (#game) und Durak (#durak) bleiben unberührt. app.js ruft
 * NaurangTisch(K) einmal auf und reicht seine Werkzeuge (K: el, $, rectOf, flatRect, cardFace, Snd, Hap, toast,
 * startPress …) herein. Zustand und Gerüst (T) teilt er sich mit Durak: table-ui.js; hier steht nur, was Naurang ausmacht.
 * Die Sicht kommt aus NaurangEngine.viewFor (Kopf von naurang.js: 2–3 Spieler, ein Deck, 10 Karten); gezogen wird nur
 * über session.act({t:'draw'|'take'|'discard'|'finish', …}).
 *
 * Grundsätze wie bei Durak: Rendern ist idempotent. Animiert wird nur, wenn view.seq um genau 1 steigt; dann zeigt der
 * Tisch bis zur Landung einen Zwischenstand (ov.S), danach den echten Stand. Ein Zeitablauf ({t:'auto'}) bringt seine
 * früheren Schritte in ev.steps mit – sie laufen der Reihe nach vom Zwischenstand aus. Eigene Züge sind optimistisch
 * (pend): Die Karte fliegt sofort; lehnt der Host ab, fliegt sie zurück. Ein Tipp irgendwo kürzt laufende Flüge
 * (hurry 4). */
var NaurangTisch = function (K) {
  'use strict';
  var NE = window.NaurangEngine, J = K.J, Snd = K.Snd, Hap = K.Hap, doc = document;
  if (!NE || !J) return null;
  var $ = K.$, el = K.el, clear = K.clear, drop = K.drop, rectOf = K.rectOf, flatRect = K.flatRect, suitSvg = K.suitSvg;
  var face = K.cardFace, back = K.cardBack, rank = NE.rank, suit = NE.suit;

  /* Zustand und Gerüst des Tischs. T.ov = {S: Tischstand wie gezeigt, held (Bedienung ruht), deal, down (Hand verdeckt)},
   * T.sel = gewählte Handkarte (Schritt discard) */
  var T = Tisch(K, {
    pre: 'nr', game: 'naurang',
    disp: disp, render: render, renderTop: renderTop, renderBand: renderBand, resize: refit, measure: measure, clock: clock, cardW: cardW,
    syncChip: syncChip, chipText: function (seat) { return lastTxt(disp(), seat); },
    parts: { _n: ['dkc-n'], _pen: ['dkc-pen'], _nx: ['nrc-next', 'i-next'], _bot: ['nrc-idle', 'i-bot'], _mark: ['nrc-last'], _to: ['nrc-to', 'i-clock'] },
    pen: { cls: 'swing', mine: 'nrRos', ms: 1000 },      // Bänder der Rosette schwingen
    band: { cls: ' nr-band', from: { y: 8, s: 0.92, o: 0 }, each: true },
    bubble: ' nr-bub', idleMs: 1600,
    handBox: function () { return L().hs; }, press: press, tapHand: tapHand,
    ghost: ghost, ghostMs: 1300, holdBusy: function () { return od && od.wrap; }, holdOpen: holdOpen, wordAt: wordAt, wordMs: 760,
    fresh: onFresh, reset: onReset, leave: function () {}, settling: onSettle, settled: onSettled, sync: sync, jump: jump,
    animDeal: animDeal, animEv: animEv, turnSignal: turnSignal, announce: announce, auto: onAuto,
    autoText: 'Zeit um – automatisch gespielt',
    star: function (v) { return v.winner; }, hero: fillHero, places: places, over: onOver, lift: liftHand,
    overEmo: [[1, 2, 5], [2, 5, 1]], hist: { cls: ' nr-hc', label: 'Die letzten Sieger: ' },
    stats: { pre: 'nr:', key: 'nrLastKey', show: 'nrLastShow' }, countStreak: countStreak, streakText: streakText
  });
  var F = T.fx, center = F.center, box = F.box, setText = F.setText, view = T.view, nameOf = T.nameOf, L = T.L;
  var bump = T.bump, bubble = T.bubble, learned = T.learned, learn = T.learn, revealed = T.revealed, reveal = T.reveal, handSpot = T.handSpot;
  var chips = T.chips, handNodes = T.handNodes, incoming = T.incoming;

  var SUIT_NAME = { S: 'Pik', H: 'Herz', D: 'Karo', C: 'Kreuz' };
  var SUIT_SYM = { S: '♠', H: '♥', D: '♦', C: '♣' };
  var SUIT_ORDER = { S: 0, H: 1, C: 2, D: 3 };          // abwechselnd schwarz/rot wie Durak
  var RANK_TXT = { 11: 'B', 12: 'D', 13: 'K', 14: 'A' };
  /* Anheben in der Hand: gewählt (−21 %, ×1,06), frisch gezogen (−8 %) */
  var LIFT = { sel: [-.21, 1.06], drawn: [-.08, 1], ok: [0, 1] };
  var LIFT_SCROLL = { sel: [-.15, 1.04], drawn: [-.06, 1], ok: [0, 1] };

  var peek = null;           // gezogene Karte am Blick-Punkt {b: Klon, id (sobald bekannt), p: Flug dorthin, cancel}
  var handMode = '';         // Rundenende: 'won' (meine Hand liegt in der Mitte) | 'reveal' (Vergleich in Reihen)
  var turnKey = '', rowsDone = {}, rowsArmed = false, autoSeq = -1;
  var drawnId = null;        // frisch gezogene Karte (weißer Ring, gehoben) – bis ich ablege
  var lastDisc = null;       // zuletzt von mir abgelegte Karte (für „Genommen!“)
  var myTurns = 0, myTurnAt = 0, flipShown = '', afterSettle = null, warned = '', drawMiss = 0;

  /* ---------- kleine Helfer ---------- */
  /* Lage der offenen Karte: ±4° aus der Karten-ID (bei allen gleich) */
  function spotOf(id) { return id ? ((F.hash(id + id) % 81) - 40) / 10 : 0; }
  function rankTxt(r) { return RANK_TXT[r] || r; }
  function cardTxt(c) { return SUIT_SYM[suit(c)] + rankTxt(rank(c)); }
  function cardName(s, r) { return SUIT_NAME[s] + ' ' + rankTxt(r); }
  function sortRS(ids) {
    return ids.slice().sort(function (x, y) { return SUIT_ORDER[suit(x)] - SUIT_ORDER[suit(y)] || rank(x) - rank(y); });
  }
  var planKey = '', planVal = null;
  function planFor(v, hand) {
    var k = hand.slice().sort().join(',');
    if (k !== planKey) { planKey = k; planVal = NE.planOf(hand, v.lens); }
    return planVal;
  }
  /* Was dieser Gegner zuletzt tat: „Ada nahm ♥7“, „Ada zog verdeckt“ (vor seinem ersten Zug: Kartenzahl) */
  function lastTxt(d, seat) {
    var last = d.last[seat], nm = nameOf(seat);
    return !last ? nm + ': ' + F.cards(d.n[seat]) : last.how === 'take' ? nm + ' nahm ' + cardTxt(last.card) : nm + ' zog verdeckt';
  }
  /* Sprechblase unter einem Rechteck */
  function under(r, txt, ms) { bubble(r.x + r.w / 2, r.y + r.h + 22, txt, ms); }

  /* ---------- Gemessene Lage (T.L) ---------- */
  function measure() {
    var hs = $('nrHandScroll'), root = doc.documentElement.style;
    var G = { root: rectOf($('naurang')), stock: rectOf($('nrStock')), pile: rectOf($('nrPile')), hand: rectOf($('nrHand')), hs: rectOf(hs), hw: hs.clientWidth,
      band: rectOf($('nrBand')), center: rectOf($('nrCenter')), mine: rectOf($('nrMine')), mid: rectOf($('nrMid')), chip: T.chipSpots(), mark: {} };
    /* „Zuletzt“-Marken, ohne die Federn ihres Avatars */
    for (var s in G.chip) {
      var r = G.mark[s] = flatRect(chips[s]._mark), b = chips[s]._av._jb;
      if (b) { r.x -= b.p.x; r.y -= b.p.y; }
      r.r = 8;
    }
    if (G.band.h) root.setProperty('--nrt', Math.round(window.innerHeight - G.band.y + 46) + 'px');
    /* Meldungen hochkant über der Mitte (nicht über Band, Fehl-Pille und Blick-Punkt, wo die eigene Karte landet) */
    var tb = rectOf($('naurang').querySelector('.nr-top'));
    if (G.mid.h) root.setProperty('--nrtt', Math.round(Math.max(tb.y + tb.h + 4, G.mid.y - 52)) + 'px');
    return G;
  }
  /* Kartenbreite der Hand: fest für die ganze Runde (N = Handkarten + 1, DESIGN.md 12.3) */
  var cwKey = '', cwNow = 64;
  function sizeHand(v) {
    var N = v.hand + 1, W = window.innerWidth, H = window.innerHeight, k = [W, H, K.isWide(), handMode].join(':'), cw;
    if (k === cwKey) return;
    cwKey = k;
    if (K.isWide()) cw = Math.max(40, Math.min(70, H * 0.17));
    else if (K.isDesk()) cw = Math.max(76, Math.min(124, H * 0.135, (Math.min(W, 1120) - 64) / (1 + 0.42 * (N - 1))));   // Mac/Desktop: Bühne, große Hand
    else cw = Math.max(56, Math.min(76, (W - 32) / (1 + 0.35 * (N - 1))));
    cwNow = Math.floor(cw * 10) / 10;
    $('naurang').style.setProperty('--cw', cwNow + 'px');
    T.relayout();
  }
  var cwHand = 0;             // Rundenende: meine Hand in Reihen + Lücken darf bis 44 pt schrumpfen (12.7)
  function cardW() { return cwHand || cwNow; }
  function nw() { return L().stock.w || 76; }

  /* ---------- Anzeigezustand ----------
   * S (Tisch wie gezeigt): stock, pile, top ('' = Kante ohne bekannte Karte), flips, turn, step, phase, n[], last[],
   * hand (meine Karten). Ohne ov gilt der echte Stand, darüber legt sich ein offener eigener Zug (pend). */
  function stateOf(v) {
    return {
      stock: v.stock, pile: v.pile, top: v.top, flips: v.flips, turn: v.turn, step: v.step, phase: v.phase,
      n: v.players.map(function (p) { return p.n; }), last: v.players.map(function (p) { return p.last; }), hand: v.players[v.you].hand
    };
  }
  /* Schritte an so einem Stand: seat hat eine Karte bekommen (id: die offene genommen, sonst verdeckt gezogen) … */
  function gets(S, seat, id) {
    S.n[seat]++;
    S.last[seat] = id ? { how: 'take', card: id } : { how: 'draw' };
    S.step = 'discard';
  }
  /* … id liegt oben auf der Ablage … */
  function puts(S, id) { S.pile++; S.top = id; }
  /* … die Ablage ist umgedreht (die oberste Karte bleibt liegen) … */
  function turnOver(S) { S.stock = S.pile - 1; S.pile = 1; S.flips++; }
  /* … id hat meine Hand verlassen */
  function loses(S, seat, id) { S.n[seat]--; S.hand = S.hand.filter(function (c) { return c !== id; }); }

  function disp() {
    var v = T.cur.view, me = v.you, o = T.ov || {}, p = T.pend;
    var d = Object.assign({ v: v, me: me, my: o.held ? null : v.my, deal: !!o.deal, down: !!o.down }, o.S || stateOf(v));
    if (handMode === 'won') d.hand = [];
    if (p && !o.S) {
      if (p.t === 'take') { d.hand = d.hand.concat([p.card]); d.pile--; d.top = d.pile ? '' : null; gets(d, me, p.card); }
      if (p.t === 'discard') { loses(d, me, p.card); if (p.landed) puts(d, p.card); }
      if (p.t === 'draw') { if (p.flip) turnOver(d); d.stock--; }
      d.my = null;
    }
    return d;
  }
  /* Was ich gerade tun soll: 'draw' | 'discard' | 'finish' | '' */
  function myNeed(d) { return d.my && d.my.step || ''; }

  /* ---------- Rendern ---------- */
  function render() {
    var d = disp();
    sizeHand(d.v);
    renderTop(d);
    T.renderOpps(d);
    renderCenter(d);
    renderBand(d);
    renderHand(d);
    renderActs(d);
    renderPeek();
    renderReveal(d.v);
    renderOver(d);
    K.tension(tension(d));
    T.tick();
  }

  /* ---------- Spannung (DESIGN.md 12.8): Runde 6 → 1, Runde 9 → 2, jemand ist fertig → 3 ---------- */
  var lateShown = false;
  function tension(d) {
    var v = d.v, lv = 0, one = K.help() && v.my.missing === 1, rd = Math.floor(v.turns / v.players.length) + 1;
    if (d.phase !== 'play' || d.deal) return 0;
    /* lange Partie: ab der 6. Runde – oder sobald der Stapel zum zweiten Mal umgedreht ist (öffentlich) */
    if (rd >= 6 || d.flips >= 2) lv = 1;
    if (rd >= 9 || one) lv = 2;
    if ((d.step === 'finish' && d.turn !== d.me) || (one && d.turn === d.me)) lv = 3;
    if (rd >= 9 && !lateShown && !T.ov) { lateShown = true; flashTop('Runde ' + rd); }
    return lv;
  }
  var topFlash = '', topFlashT = 0;
  function flashTop(t) {
    topFlash = t;
    clearTimeout(topFlashT);
    topFlashT = setTimeout(function () { topFlash = ''; if (T.active) renderTop(disp()); }, 1200);
  }

  /* Der Sieger ist heraus, sobald der Stempel fällt */
  function winnerOut() { return revealed() || T.endRun.stamp; }
  function renderTop(d) {
    var txt, mine = false, t = $('nrTurn'), g = $('nrGoal');
    if (d.phase === 'over' && !winnerOut()) txt = $('nrTurnText').textContent;
    else if (d.phase === 'over') txt = 'Runde vorbei';
    else if (d.deal) txt = 'Es wird gegeben …';
    else if (topFlash) txt = topFlash;
    else if (d.turn === d.me && T.meAway(d)) txt = 'Bot spielt für dich';   // abwesend: kein Gold, das Band sagt, wie es zurückgeht
    else if (d.turn === d.me) { mine = true; txt = 'Du bist dran'; }
    else txt = nameOf(d.turn) + (d.step === 'finish' ? ' ist fertig' : ' ist dran');
    setText($('nrCode'), T.cur.code || '');
    setText($('nrTurnText'), txt);
    t.classList.toggle('me', mine);
    t.classList.toggle('fin', d.step === 'finish' && d.phase === 'play');
    /* Ziel-Pille: die geforderten Reihen als Balkengruppen (zeigt keinen Fortschritt) */
    if (F.changed(g, d.v.lens.join(''))) {
      g.innerHTML = '<span class="nr-gp">' + d.v.lens.map(function (n) { return '<span class="nr-gg">' + new Array(n + 1).join('<i></i>') + '</span>'; }).join('') + '</span>';
      g.setAttribute('aria-label', 'Ziel: Reihen ' + d.v.lens.join(' + '));
    }
  }

  /* --- Gegner: Chips (Avatar, Kartenzahl, „Zuletzt“-Marke, Zugzeit-Ring, Haken am Nächsten) --- */
  function rosOn(seat) { return !!T.cur.room && T.cur.room.lastWin === seat && (revealed() || !!T.endRun.ros); }
  function syncChip(c, d, seat) {
    var p = d.v.players[seat], play = d.phase === 'play' && !d.deal, turn = play && d.turn === seat;
    /* Klasse „champ“, nicht „won“: .won ist KARMAs Sieg-Overlay (padding, pointer-events: none, z-index) */
    var cls = 'dkc nrc' + (turn ? ' turn' : '') + (turn && d.step === 'finish' ? ' fin' : '') + T.awayCls(c, p, seat, play) + (rosOn(seat) ? ' pen' : '') +
      (d.phase === 'over' && d.v.winner === seat && winnerOut() ? ' champ' : '') + (play && seat === (d.me + 1) % d.v.players.length ? ' nx' : '') +
      (turn ? ' wait' : '') + (c.classList.contains('to') ? ' to' : '');
    if (c.className !== cls) c.className = cls;
    setText(c._n, String(d.n[seat]));
    /* „Zuletzt“-Marke: offen = genommen, Rückseite = gezogen, leer bei Rundenbeginn */
    var last = d.last[seat], took = last && last.how === 'take';
    if (!c._markHold && F.changed(c._mark, took ? last.card : last ? 'd' : '')) {
      clear(c._mark);
      c._mark.classList.toggle('on', !!last);
      if (last) c._mark.appendChild(took ? face(last.card, 'nrc-mini') : back('nrc-mini'));
    }
    c.setAttribute('aria-label', nameOf(seat) + ': ' + d.n[seat] + ' Karten' + (took ? ', nahm ' + cardTxt(last.card) : last ? ', zog verdeckt' : ''));
  }
  function rollChip(seat) {
    if (J.reduced()) return;
    var b = J.body(chips[seat]._n);
    J.set(b, { y: 7, o: 0.3 }); J.to(b, { y: 0, o: 1 }, 'snap');
  }
  /* Zeitablauf (12.6): ein Uhr-Symbol klappt auf den Chip und bleibt kurz */
  function clockMark(seat) { if (chips[seat]) flashCls(chips[seat], 'to', 2700); }
  function popMark(seat, gold) {
    var m = chips[seat]._mark;
    if (!J.reduced()) { var b = J.body(m); J.set(b, { s: 1.35 }); J.to(b, { s: 1 }, 'stamp'); }
    if (gold) flashCls(m, 'gold', 650);
  }
  /* Klasse kurz zeigen (startet ihre Animation von vorn) */
  function flashCls(node, cls, ms) {
    F.replay(node, cls);
    clearTimeout(node['_flash-' + cls]);
    node['_flash-' + cls] = setTimeout(function () { node.classList.remove(cls); }, ms);
  }

  /* --- Mitte: Stapel (verdeckt, Zahl, ↻) und offene Karte --- */
  function renderCenter(d) {
    var st = $('nrStock'), pl = $('nrPile'), topc = $('nrTopC'), need = myNeed(d);
    var n = d.stock > 0 ? Math.max(1, Math.min(8, Math.ceil(d.stock / 6))) : 0, canFlip = d.stock <= 0 && d.pile >= 2, drawStep = need === 'draw' && !peek;
    F.layers($('nrStack'), n, function (i) {
      var b = back('nr-sc'), off = (n - 1 - i) * 1.5;
      b.style.transform = 'translate(' + off + 'px,' + off + 'px)';
      return b;
    });
    st.classList.toggle('empty', d.stock <= 0);
    st.classList.toggle('can', canFlip);
    st.classList.toggle('glow', drawStep && d.my.canDraw);
    setText($('nrStockN'), d.stock > 0 ? String(d.stock) : '');
    setText($('nrBack'), canFlip ? String(d.pile - 1) : '');
    setText($('nrFlips'), d.flips > 0 ? '↻ ' + d.flips : '');
    st.setAttribute('aria-label', d.stock ? 'Stapel: ' + d.stock + ' Karten' : canFlip ? 'Stapel leer – antippen: Ablage umdrehen (' + (d.pile - 1) + ' Karten)' : 'Stapel leer');
    /* Ablage: nur die oberste offen, darunter je 5 Karten eine Kante (höchstens 6) */
    F.layers($('nrUnder'), d.pile > 1 ? Math.min(6, Math.ceil((d.pile - 1) / 5)) : 0, function (j) {
      var e = el('i', 'nr-edge-l');
      e.style.transform = 'translate(' + (-(j + 1) * 1.2) + 'px,' + ((j + 1) * 1.6) + 'px) rotate(' + ((F.hash('u' + j) % 9) - 4) + 'deg)';
      return e;
    });
    if (F.changed(topc, d.top === '' ? '-' : d.top || '')) {
      clear(topc);
      if (d.top != null) {
        var tn = topc.appendChild(d.top ? face(d.top) : el('div', 'card blank'));
        tn.style.transform = 'rotate(' + spotOf(d.top) + 'deg)';
      }
    }
    pl.classList.toggle('empty', !d.pile);
    pl.classList.toggle('glow', drawStep && d.my.canTake);
    pl.classList.toggle('tgt', need === 'discard' && !T.pend);
    pl.setAttribute('aria-label', d.top ? 'Offene Karte: ' + cardName(suit(d.top), rank(d.top)) + (d.pile > 1 ? ', ' + (d.pile - 1) + ' darunter' : '') : 'Ablage leer');
    $('nrMid').classList.toggle('ended', revealOn);
    $('naurang').classList.toggle('rv', revealOn);
    if (!revealOn) $('nrMid').style.transform = '';
  }
  /* Rechteck der offenen Karte (ohne Drehung) – Flugziel; Winkel aus der Karten-ID */
  function pileRect(id) { return Object.assign({}, L().pile, { r: spotOf(id) }); }
  function stockRect() { return Object.assign({}, L().stock, { r: 0 }); }
  /* Offene Karte id, wie sie gerade liegt – Start eines Flugs */
  function pileTop() { return $('nrTopC').firstChild; }
  function topRect(id) {
    var tn = pileTop(), r = tn && tn.getAttribute('data-card') === id ? flatRect(tn) : pileRect(id);
    r.r = spotOf(id);
    return r;
  }
  /* Avatar eines Gegners als Start bzw. Ziel eines Flugs (Karte der Breite w, klein) */
  function seatBox(seat, w) { return box(L().chip[seat], Math.max(14, w * 0.35)); }
  /* Blick-Punkt (DESIGN.md 12.5): Kartenmitte 0,6·nw über der Hand-Oberkante, Breite 1,2·cw, mittig über der Hand */
  function peekRect() {
    var G = L(), c = { x: G.hs.x + G.hs.w / 2, y: G.hand.y - 0.6 * nw() + (K.isWide() ? 18 : 0) };
    return box(c, cardW() * 1.2);
  }

  /* --- Band über der Hand: Gold im eigenen Zug, Aufgabe (nur mit Spielhilfe oder in den ersten 3 eigenen Zügen) --- */
  function taskText(d) {
    var my = d.my, need = myNeed(d), help = K.help();
    /* Schritt finish: Knopf „Fertig!“ und das große Wort sagen es schon – das Band bleibt golden, aber ohne Text */
    if (!need || need === 'finish') return '';
    if (T.flashTxt) return T.flashTxt;
    if (!help && myTurns > 3) return '';
    var tip = help ? tipFor(d) : '';
    if (tip) return tip;
    if (need === 'discard') return help && my.missing === 0 ? 'Freie Karte ablegen' : 'Karte ablegen';
    return !my.canTake ? 'Stapel antippen' : !my.canDraw ? 'Offene Karte nehmen' : 'Ziehen oder nehmen';
  }
  function renderBand(d) {
    var me = d.me, miss = d.v.my.missing, on = d.phase === 'play' && d.turn === me && !d.deal, kind = on ? 'on' : '', txt = on ? taskText(d) : '';
    if (!d.deal && T.meAway(d)) { kind = (on ? 'on ' : '') + 'away'; txt = 'Du warst weg – tippen zum Weiterspielen'; }
    if (d.phase === 'over' && revealed()) {
      if (d.v.winner === me) { kind = 'win'; txt = T.stampNode ? '' : 'Naurang!'; }
      else if (miss > 0) { kind = 'miss'; txt = 'Dir fehlten ' + miss; }
    }
    if (kind === 'on' && drawing()) txt = '';
    T.setBand(kind, txt, '', rosOn(me), txt ? ' txt' : '');
  }
  /* Die gezogene Karte ist unterwegs oder liegt am Blick-Punkt */
  function drawing() { return !!peek || !!T.pend && T.pend.t === 'draw'; }

  /* --- Hand: sortiert (ohne Hilfe Farbe und Rang, mit Hilfe nach Plan in Reihen-Blöcken), Lücken zwischen Gruppen ---
   * ids und dazu br, die Lücke vor jeder Karte: 0 keine, 1 klein (zwischen Reihen bzw. vor dem Rest einer Farbe), 2 groß
   * (Farbwechsel mit der Spielhilfe; Rest am Rundenende bzw. bei kompletter Hand). row: Karte → {k: Reihe, ok: vollständig},
   * ph: Platzhalter fehlender Karten, rs: Rest-Karten, missing: so viele fehlen */
  var curOrd = null;
  function orderOf(d) {
    var hand = d.hand, out = { ids: [], br: [], row: {}, ph: {}, rs: {} }, rows = handMode === 'reveal', lastSuit = '';
    /* Hand komplett (Schritt finish bei mir): die Karten schieben sich in Reihen + Rest – auch ohne Spielhilfe */
    var fin = out.fin = d.phase === 'play' && d.turn === d.me && d.step === 'finish';
    if (d.down || !hand.length) { out.ids = hand; return out; }
    /* Karte anhängen, davor die Lücke gap (die allererste hat keine) */
    function put(id, gap) { out.br.push(out.ids.length ? gap : 0); out.ids.push(id); }
    if (!K.help() && !rows && !fin) {
      sortRS(hand).forEach(function (c) { put(c, suit(c) !== lastSuit ? 1 : 0); lastSuit = suit(c); });
      return out;
    }
    var pl = rows ? d.v.my : planFor(d.v, hand), rest = sortRS(pl.rest), was = {};
    out.missing = pl.missing;
    /* bisheriger Platz jeder Karte (aus der zuletzt gezeigten Hand) – Blöcke behalten damit ihre Reihenfolge */
    T.handOrder.forEach(function (id, i) { was[id] = i; });
    /* Blöcke: r Karten der Reihe (null = fehlt), s Farbe, st erster Wert (Ass unten = 1), k Stelle im Plan, pm bisheriger Platz */
    var blocks = pl.rows.map(function (r, k) {
      var j = r.findIndex(Boolean), c = r[j], pm = Infinity;
      r.forEach(function (x) { if (x && was[x] < pm) pm = was[x]; });
      return { r: r, s: suit(c), st: rank(c) === 14 && j === 0 ? 1 : rank(c) - j, k: k, pm: pm };
    });
    /* Farben in SUIT_ORDER; innerhalb einer Farbe Blöcke in ihrer bisherigen Reihenfolge (nur ganz neue nach Rang) */
    blocks.sort(function (a, b) {
      return SUIT_ORDER[a.s] - SUIT_ORDER[b.s] || (a.pm < Infinity && b.pm < Infinity ? a.pm - b.pm : a.st - b.st) || a.st - b.st || a.k - b.k;
    });
    function putBlock(bl, bi) {
      var ok = bl.r.every(Boolean), gap = !rows && !fin && bl.s !== lastSuit ? 2 : 1;
      bl.r.forEach(function (c, j) {
        var id = c || 'ph:' + bi + ':' + j;
        if (!c && !rows) return;
        if (!c) out.ph[id] = { s: bl.s, r: bl.st + j === 1 ? 14 : bl.st + j };
        put(id, gap);
        out.row[id] = { k: bi, ok: ok };
        gap = 0;
      });
      lastSuit = bl.s;
    }
    function putRest(cards, gap) { cards.forEach(function (c) { put(c, gap); out.rs[c] = 1; gap = 0; }); }
    if (rows || fin) {
      /* Rundenende und komplette Hand: erst alle Reihen, dann der Rest abgesetzt (der Lernmoment bzw. das Einrasten) */
      blocks.forEach(putBlock);
      putRest(rest, 2);
      return out;
    }
    /* Im Spiel mit der Spielhilfe: Farb-Bereiche – je Farbe erst ihre Reihen, dann ihre übrigen Karten. So steht nie
     * eine Karte zwischen einer anderen Farbe, und neu verplante Karten wandern nur innerhalb ihrer Farbe. */
    Object.keys(SUIT_ORDER).forEach(function (su) {
      blocks.forEach(function (bl, bi) { if (bl.s === su) putBlock(bl, bi); });
      var own = rest.filter(function (c) { return suit(c) === su; });
      putRest(own, lastSuit !== su ? 2 : 1);
      if (own.length) lastSuit = su;
    });
    return out;
  }
  /* Lage der Hand: Schritt 0,35·cw, Lücken 0,12·cw (Reihen) und 0,2·cw (Farbwechsel; am Ende/bei kompletter Hand
   * 0,25 und 0,4·cw). Passt es nicht, sinkt zuerst der Schritt bis 0,32·cw (der Index bleibt frei), dann schrumpfen die
   * kleinen Lücken, dann die großen, erst danach sinkt der Schritt bis 0,30·cw, darunter rollt die Hand. Rest-Karten
   * (mit Reihen-Anzeige) liegen REST_Y tiefer – so liest man die Gruppen auch, wenn für Lücken kein Platz ist. */
  var REST_Y = 5;
  function handAvail() { return Math.max(120, L().hw - 40); }
  function geoOf(ord) {
    var n = ord.ids.length, cw = cardW(), avail = handAvail(), rv = handMode === 'reveal', wideGaps = rv || ord.fin, i;
    var step = 0.35 * cw, g = [0, (wideGaps ? 0.25 : 0.12) * cw, (wideGaps ? 0.4 : 0.2) * cw], g1 = 0, g2 = 0;
    /* Rundenende, zu breit für eine Zeile (12.7 Schritt 5): die Rest-Karten stehen in einer zweiten Zeile davor */
    var split = revFit && revFit.two ? ord.br.indexOf(2) : n;
    for (i = 0; i < split; i++) { if (ord.br[i] === 1) g1 += g[1]; else if (ord.br[i] === 2) g2 += g[2]; }
    /* Vollständige Reihe (Spielhilfe, Hand komplett, Rundenende): ihre Karten rücken zusammen – nur so weit, dass der
     * Index ganz frei bleibt (Schritt nie unter 0,32·cw) */
    var tight = Math.max(0, Math.min(0.03 * cw, step - 0.32 * cw)), tl = [], tsum = 0;
    for (i = 0; i < split; i++) {
      var a = ord.row[ord.ids[i]], b = i ? ord.row[ord.ids[i - 1]] : null;
      tl.push(a && b && a.ok && b.k === a.k && !ord.br[i] ? tight : 0);
      tsum += tl[i];
    }
    var k1 = 1, k2 = 1, m = Math.max(1, split - 1);
    var total = split ? cw + step * (split - 1) + g1 + g2 - tsum : 0;
    if (total > avail && split > 1) {
      var base = cw + 0.32 * cw * (split - 1) - tsum, room = avail - base;
      if (room >= g1 + g2) step = (avail - cw - g1 - g2 + tsum) / m;
      else {
        step = 0.32 * cw;
        if (room >= g2) k1 = g1 ? (room - g2) / g1 : 0;
        else { k1 = 0; k2 = room > 0 && g2 ? room / g2 : 0; }
        if (room < 0) step = Math.max(0.3 * cw, (avail - cw + tsum) / m);
      }
      total = cw + step * (split - 1) + g1 * k1 + g2 * k2 - tsum;
    }
    var xs = [], ys = [], x = 0;
    for (i = 0; i < split; i++) {
      if (i) x += step + (ord.br[i] === 1 ? g[1] * k1 : ord.br[i] === 2 ? g[2] * k2 : 0) - tl[i];
      xs.push(x); ys.push(ord.rs[ord.ids[i]] && !rv ? REST_Y : 0);
    }
    if (split < n) {
      var st2 = 0.3 * cw, w2 = 0.8 * cw + st2 * (n - split - 1), x2 = 0;
      /* Rest-Zeile links oder rechts bündig – dort, wo sie weniger Platzhalter (fehlende Karten) deckt */
      var cntL = 0, cntR = 0, right = Math.max(0, total - w2);
      for (i = 0; i < split; i++) if (ord.ph[ord.ids[i]]) { if (xs[i] < w2) cntL++; if (xs[i] + cw > right) cntR++; }
      if (cntR < cntL) x2 = right;
      for (i = split; i < n; i++) { xs.push(x2 + (i - split) * st2); ys.push(TWO_Y * cw * 1.4); }
      total = Math.max(total, x2 + w2);
    }
    var scrolls = total > avail + 1;
    return { step: n > 1 ? (total - cw) / (n - 1) : 0, total: total, scrolls: scrolls, split: split,
      fan: n > 1 && !scrolls && !rv ? Math.min(0.75 * (n - 1), 9) : 0,
      at: function (i) { return { x: xs[i], y: ys[i], t: xs[i] / Math.max(1, total - cw) }; } };
  }
  /* Vergleichshand am Rundenende (12.7 Schritt 5): Kartenbreite einmal aus den Plätzen gerechnet (keine Messung je Bild).
   * Schritt 0,35·cw (Index frei); cw schrumpft bis 44 pt; passt es dann noch nicht, rückt der Rest in eine zweite Zeile
   * (s 0,8, Schritt 0,3·cw, links bündig, um TWO_Y·ch versetzt – die Indizes der Reihen bleiben darüber frei). */
  var TWO_Y = 0.56, revFit = null;
  function revealFit(v) {
    /* die Reihen (samt Platzhaltern) sind so lang wie die Hand, dazu m Rest-Karten */
    var nr = v.hand, m = v.my.rest.length, avail = handAvail(), gR = 0.25 * (v.lens.length - 1);
    var cw = avail / (1 + 0.35 * (nr + m - 1) + gR + (m ? 0.4 : 0)), two = cw < 44 && m > 0;
    if (two) cw = Math.min(avail / (1 + 0.35 * (nr - 1) + gR), avail / (0.8 + 0.3 * (m - 1)));
    cw = Math.floor(Math.min(cwNow, Math.max(44, cw)) * 10) / 10;
    return { cw: cw, two: two, h: cw * 1.4 * (two ? TWO_Y + 0.8 : 1) };
  }
  /* Hand komplett (12.6): Reihen + Rest mit Lücken 0,25/0,4·cw passen in eine Zeile – cw schrumpft dafür bis 56 pt,
   * einmal aus den Plätzen gerechnet wie revealFit (die Hand rollt nie, das Einrasten bleibt sichtbar) */
  function finFit(ord) {
    var gaps = 0;
    ord.br.forEach(function (b) { gaps += b === 1 ? 0.25 : b === 2 ? 0.4 : 0; });
    var cw = handAvail() / (1 + 0.35 * (ord.ids.length - 1) + gaps);
    return Math.floor(Math.min(cwNow, Math.max(56, cw)) * 10) / 10;
  }
  function handCard(id) {
    var c = face(id);
    ['nr-bk', 'nr-edge', 'nr-free', 'nr-wr', 'dk-sh', 'nr-lock'].forEach(function (cls) { c.appendChild(el('i', cls)); });
    c.lastChild.innerHTML = K.svgUse('i-lock');
    return c;
  }
  /* Platzhalter für eine fehlende Karte {s: Farbe, r: Wert} */
  function missCard(ph) {
    var c = el('div', 'card nr-ph' + (ph.s === 'H' || ph.s === 'D' ? ' red' : ''));
    c.innerHTML = '<div class="ci"><span class="rk' + (ph.r === 10 ? ' ten' : '') + '">' + rankTxt(ph.r) + '</span>' + suitSvg(ph.s) + '</div>';
    c.setAttribute('aria-label', 'Fehlt: ' + cardName(ph.s, ph.r));
    return c;
  }
  function renderHand(d) {
    var ord = curOrd = orderOf(d), need = myNeed(d), help = K.help(), last = d.last[d.me], newOk = [], okNow = {};
    revFit = handMode === 'reveal' ? revealFit(d.v) : null;
    var fitW = revFit ? revFit.cw : ord.fin ? finFit(ord) : 0;
    if (fitW !== cwHand) {
      cwHand = fitW;
      if (fitW) $('nrMine').style.setProperty('--cw', fitW + 'px'); else $('nrMine').style.removeProperty('--cw');
    }
    var G = geoOf(ord), free = help && need === 'discard' && d.my.missing === 0;
    /* Gerade offen genommen: diese Karte trägt das Schloss */
    var lock = d.turn === d.me && d.step === 'discard' && last && last.how === 'take' ? last.card : '';
    T.syncHand(ord.ids, G, {
      make: function (id) { return ord.ph[id] ? missCard(ord.ph[id]) : handCard(id); },
      lift: G.scrolls ? LIFT_SCROLL : LIFT, quiet: d.deal,
      state: function (id, hc) {
        if (ord.ph[id]) { hc.classList.add('ph'); return null; }
        var st = T.sel === id ? 'sel' : drawnId === id && need === 'discard' ? 'drawn' : 'ok', rw = ord.row[id], ok = !!rw && rw.ok;
        hc.classList.toggle('sel', st === 'sel');
        hc.classList.toggle('drawn', st === 'drawn');
        hc.classList.toggle('down', d.down);
        hc.classList.toggle('lock', id === lock);
        hc.classList.toggle('rk-ok', ok);
        hc.classList.toggle('rk-part', !!rw && !ok);
        hc.classList.toggle('free', free && !rw);
        if (ok && !rowsDone[id]) newOk.push(id);
        if (ok && (help || revFit)) okNow[id] = 1;
        return st;
      }
    });
    ord.ids.forEach(function (id, i) { handNodes[id].classList.toggle('r2', i >= G.split); });
    var hh = G.split < ord.ids.length ? Math.ceil(revFit.h) + 'px' : '';
    if ($('nrHand').style.height !== hh) $('nrHand').style.height = hh;
    /* Reihe wird vollständig (Spielhilfe): ihre Karten klicken nacheinander ein */
    if (newOk.length && rowsArmed && !d.deal && handMode === '' && !(T.ov && T.ov.held)) rowClick(newOk);
    rowsDone = okNow;
    rowsArmed = !d.deal && !d.down;
    $('nrMine').classList.toggle('acting', !!need);
    renderMiss(help && d.phase === 'play' && !d.deal && !d.down ? ord.missing : 0);
  }
  /* Reihe rastet ein (12.1 „Reihen rasten ein“): die Karten ziehen sich wie Perlen zur Mitte der Reihe zusammen (Stoß nach
   * innen, federt in die engere Lage), heben kurz an und klicken nacheinander */
  function rowClick(ids) {
    if (J.reduced() || !F.visible()) return;
    var mid = {}, cnt = {};
    ids.forEach(function (id) { var k = curOrd.row[id].k; mid[k] = (mid[k] || 0) + T.handTf[id].x; cnt[k] = (cnt[k] || 0) + 1; });
    ids.forEach(function (id, i) {
      J.later(i * 60, function () {
        var hc = handNodes[id], rw = curOrd.row[id], tf = T.handTf[id];
        if (!hc) return;
        var dx = rw && cnt[rw.k] ? mid[rw.k] / cnt[rw.k] - tf.x : 0;
        J.kick(J.body(hc._card), { y: -140, x: Math.max(-160, Math.min(160, dx * 6)) }, 'lift');
        Snd.play('rowclick', 0, { semis: i * 2 });
      });
    });
  }
  /* Fehl-Pille (nur Spielhilfe): so viele Karten fehlen noch */
  function renderMiss(miss) {
    var m = $('nrMiss'), was = m._k, txt = miss === 1 ? 'Noch 1!' : miss ? 'Noch ' + miss : '';
    m.classList.toggle('one', miss === 1);
    m.classList.toggle('hide', drawing());
    if (!F.changed(m, txt)) return;
    m.innerHTML = txt ? '<span>' + txt + '</span>' : '';
    if (txt && was && !J.reduced()) { var b = J.body(m.firstChild); J.set(b, { y: 14, o: 0 }); J.to(b, { y: 0, o: 1 }, 'snap'); }
  }

  /* --- Aktionsleiste: genau ein Knopf, nur im Schritt finish: „Fertig!“ --- */
  function renderActs(d) {
    var b = $('nrFinish'), show = myNeed(d) === 'finish' && !T.pend;
    if (show !== b.hidden) return;
    b.hidden = !show;
    $('nrMine').classList.toggle('fin', show);
    J.later(280, T.relayout);
    if (show && !J.reduced()) { var bb = J.body(b); J.set(bb, { y: 40, o: 0 }); J.to(bb, { y: 0, o: 1 }, 'lift'); }
  }

  /* ---------- Einstiegshinweise (DESIGN.md 12.9): einer zur Zeit, gelernt sobald die Aktion einmal klappte ---------- */
  function tipFor(d) {
    var my = d.my, first = !d.last[d.me];
    /* Eine elfte Karte: mein erster Zug der Runde ist gleich das Ablegen – das Ziel steht trotzdem zuerst da */
    if (!learned('goal') && (my.step === 'draw' || first)) { goalSoon(); return 'Sammle Reihen: ' + d.v.lens.join(' · '); }
    if (my.step === 'draw') {
      if (d.stock <= 0 && d.pile >= 2 && !learned('flip')) return 'Leer? Antippen: umdrehen';
      if (!learned('draw')) return 'Stapel antippen: ziehen';
      return my.canTake && !learned('take') && myTurns <= 3 ? 'Oder offene Karte nehmen' : '';
    }
    if (first) return 'Eine Karte zu viel: leg eine ab';
    if (learned('disc')) return '';
    if (!learned('flick') && myTurns <= 4) return 'Karte nach oben schnippen';
    /* wer immer wirft, erfährt einmal, dass ein Tipp auch reicht (12.9) */
    if (T.seen('flk') < 2 || T.seen('ortap') && !T.countNow('ortap')) return '';
    T.count('ortap');
    return 'Oder einfach antippen';
  }
  /* „Sammle Reihen“ steht 3 s (die Ziel-Pille blinkt einmal mit), dann folgt „Stapel antippen: ziehen“ (12.9) */
  var goalT = 0;
  function goalSoon() {
    if (goalT) return;
    if (!J.reduced()) J.later(200, function () { J.kick(J.body($('nrGoal')), { s: 2.4 }, 'lift'); });
    goalT = setTimeout(function () {
      goalT = 0;
      learn('goal');
      if (T.active) renderBand(disp());
      /* erst jetzt (Band sagt „Stapel antippen“) darf die Geisterhand vorführen */
      T.ghostKey = '';
      T.ghostPlan();
    }, 3000);
  }

  /* ---------- eigene Züge ---------- */
  function canAct() { return view().phase === 'play' && !T.pend && !(peek && !peek.id) && !T.endRun; }
  /* Läuft noch ein Zwischenstand, wird er sofort beendet und der Tipp danach ausgeführt (nie länger gesperrt) */
  function whenSettled(fn) {
    if (!T.ov) { fn(); return; }
    afterSettle = fn;
    J.finishAll();
  }
  /* Ich habe schon eine Karte geholt */
  function notYet() {
    J.wobble($('nrStock')); J.wobble($('nrPile'));
    Hap.fire('bad');
    T.flashTip('first', 'Erst ablegen');
  }
  function tapStock() {
    whenSettled(function () {
      var d = disp(), need = myNeed(d);
      if (need === 'discard') notYet();
      else if (need === 'draw' && canAct()) { if (d.my.canDraw) drawNow(null); else T.bad($('nrStock')); }
    });
  }
  function tapPile() {
    whenSettled(function () {
      var d = disp(), need = myNeed(d);
      if (!need) pileBubble();
      else if (need === 'discard') { if (T.sel) discardNow(T.sel, null); else notYet(); }
      else if (need === 'draw' && canAct()) { if (d.my.canTake) takeNow(null); else T.bad($('nrPile')); }
    });
  }
  /* Tipp auf eine Handkarte. clean = sauberer Tipp (< 8 px, < 350 ms); pick = nur wählen (Gleiten, Lupe) */
  function tapHand(id, clean, pick) {
    whenSettled(function () {
      var d = disp(), need = myNeed(d), node = handNodes[id] && handNodes[id]._card;
      if (!node) return;
      if (!need || need === 'draw') J.kick(J.body(node), { y: need ? -260 : -220 }, 'lift');
      if (need === 'draw' && ++drawMiss >= 3) T.flashTip('drawfirst', 'Erst ziehen oder nehmen', 1);
      if (need !== 'discard' || !canAct()) return;
      if (d.my.discardable.indexOf(id) < 0) {
        T.bad(node);
        T.flashTip('locked', 'Gerade genommen');
        return;
      }
      /* Gewählt und noch einmal getippt oder gleich sauber getippt: ablegen – sonst (auch nach einer Warnung) nur wählen */
      if (!pick && (T.sel === id || clean && !T.sel && !neighborWarn(d, id))) discardNow(id, null);
      else if (T.sel !== id) { select(id); if (pick) neighborWarn(d, id); }
    });
  }
  function select(id) {
    T.sel = id;
    Hap.fire('tick');
    Snd.play('flip', 0, { gain: 0.4 });
    render();
    showGhost(id);
  }
  function unselect() { T.sel = null; hideGhost(); }
  /* Geist der gewählten bzw. gedrückten Karte auf der Ablage (35 %) – Vorschau, wohin sie ginge */
  var ghostNode = null;
  function showGhost(id) {
    if (myNeed(disp()) !== 'discard') { hideGhost(); return; }
    /* Die Geisterhand (Hinweis „schnippen“) trägt ihre eigene blasse Karte zur Ablage – sobald ich selbst wähle, geht sie */
    K.ghostStop();
    if (ghostNode && ghostNode._id === id) return;
    hideGhost();
    ghostNode = $('nrTopC').appendChild(face(id, 'nr-pv'));
    ghostNode._id = id;
    ghostNode.style.transform = 'rotate(' + spotOf(id) + 'deg)';
  }
  function hideGhost() { drop(ghostNode); ghostNode = null; }
  /* Nachbar-Hilfe (12.9, nur Spielhilfe): passt die Karte zu dem, was der Nächste zuletzt offen nahm? Einmal je Zug */
  function neighborWarn(d, id) {
    var nx = (d.me + 1) % d.v.players.length, last = d.last[nx], key = T.cur.code + ':' + d.v.turnSeq;
    if (!K.help() || !last || last.how !== 'take' || warned === key || suit(last.card) !== suit(id)) return false;
    var a = rank(last.card), b = rank(id);
    /* das Ass liegt oben (14) und unten (1) */
    function low(r) { return r === 14 ? 1 : r; }
    if (Math.min(Math.abs(a - b), Math.abs(low(a) - low(b))) > 2) return false;
    warned = key;
    flashCls(chips[nx]._mark, 'warn', 1300);
    T.flashBand(lastTxt(d, nx), 1600);
    return true;
  }

  /* Eigener Zug: vorläufig gezeigt (pend) und gesendet; lehnt der Host ab, geht alles zurück */
  function start(t, card) {
    unselect();
    return T.pend = { seq: view().seq, after: K.snapCount(), t: t, card: card, wrap: null, landed: false };
  }
  function send(a) { if (!T.act(a)) rejectPend(true); }
  /* Meine Karte fliegt los (drag: vom Finger weg). Als gelandet gilt sie, wenn der Flug zu Ende ist – abgebrochen (quiet)
   * nur, wenn der Zug schon bestätigt war */
  function launch(p, drag, from, to, o, landed) {
    p.wrap = drag ? drag.wrap : J.card(face(p.card), from.w, null, $('fx'));
    if (drag) { o.dur = null; o.vel = drag.vel; }
    o.onLand = function (quiet) {
      if (quiet && !p.done) return;
      p.landed = true;
      landed();
    };
    J.fly(p.wrap, drag ? null : from, to, o);
  }

  /* Ziehen vom Stapel: die oberste Karte fliegt verdeckt zum Blick-Punkt und wartet dort auf den Stand */
  function drawNow(drag) {
    var d = disp(), p = start('draw');
    p.flip = d.stock <= 0;
    Hap.fire('tap');
    Snd.play('draw', 0, { gain: 1 });
    learn('draw'); learn('goal');
    render();
    if (p.flip) (p.flipping = flipFx(null)).then(function () { toPeek(p, null); }); else toPeek(p, drag);
    send({ t: 'draw' });
  }
  function toPeek(p, drag) {
    /* schon beantwortet, während das Umdrehen lief: die Karte kommt dann direkt vom Stapel (stepDraw) */
    if (T.pend !== p) return;
    var w = nw(), pr = peekRect(), b = drag ? drag.wrap : stockCard(), to = box(center(pr), w);
    var pk = peek = { b: b, id: null, cancel: false };
    pk.p = J.tween(b._jb, { x: to.x, y: to.y, s: pr.w / w, ry: 180 }, J.reduced() ? { dur: 150, ease: 'outQuad' } : { dur: 260, ease: 'outCubic' });
    pk.p.then(function () {
      if (peek !== pk || pk.id) return;
      /* Warten: atmet nach 600 ms, Toast nach 4 s – die Karte bewegt sich nicht zurück */
      pk.br = setTimeout(function () { if (peek === pk && !pk.id && !J.reduced()) pk.b.classList.add('breathe'); }, 600);
      pk.slow = setTimeout(function () { if (peek === pk && !pk.id) K.toast('Verbindung …'); }, 4000);
    });
    render();
  }
  /* Eine verdeckte Karte, die auf dem Stapel liegt (wer sie ist, weiß erst peekReveal) */
  function stockCard() {
    var r = stockRect(), w = J.card(el('div', 'card'), r.w, back(), $('fx'));
    J.set(w._jb, { x: r.x, y: r.y, ry: 180 });
    return w;
  }
  /* Nehmen: die offene Karte fliegt offen an ihren Platz in der Hand (Bogen, Landung, Schloss) */
  function takeNow(drag) {
    var id = disp().top, from = topRect(id), p = start('take', id);
    incoming[id] = 1;
    Hap.fire('tap');
    Snd.play('snatch', 0, { gain: 1 });
    learn('take'); learn('goal');
    render();
    var to = handSpot(id);
    launch(p, drag, from, to, drag ? { land: 1.2 } : { dur: 360, land: 1.2, spin: to.x >= from.x ? 8 : -8 }, function () { reveal(id); lockPop(id); });
    send({ t: 'take' });
  }
  function lockPop(id) {
    var hc = handNodes[id];
    if (!hc || J.reduced()) return;
    var b = J.body(hc._card.querySelector('.nr-lock'));
    J.set(b, { s: 0.2, y: 6 }); J.to(b, { s: 1, y: 0 }, 'lift');
  }
  /* Ablegen: die Karte verlässt die Hand (die Lücke schließt sich) und fliegt auf die Ablage */
  function discardNow(id, drag) {
    var d = disp(), from = drag ? null : T.handFrom(id), p = start('discard', id), vel = drag && drag.vel;
    var complete = !!NE.rowsOf(d.hand.filter(function (c) { return c !== id; }), d.v.lens);
    if (drawnId === id) drawnId = null;
    Hap.fire(complete ? 'win' : 'tap');
    lastDisc = id;
    myTurnAt = Date.now();
    learn(drag ? 'flick' : 'disc');
    if (drag) T.count('flk');
    render();
    launch(p, drag, from, pileRect(id), { dur: 300, land: 1, spin: vel ? F.spinOf(vel, 10, 20) : null }, function () {
      if (T.pend === p) render();
      landFx(d.me);
    });
    send({ t: 'discard', card: id });
  }
  function finishNow() {
    whenSettled(function () {
      if (myNeed(disp()) !== 'finish' || !canAct()) return;
      learn('fin');
      Hap.fire('win');
      start('finish');
      render();
      send({ t: 'finish' });
    });
  }
  /* Der Host hat abgelehnt: zurück, wie es war (Ziehen: Karte sinkt auf den Stapel, ohne Toast) */
  function rejectPend(quiet) {
    var p = T.pend, id = p.card, hr = p.t === 'take' ? handSpot(id) : null;
    T.pend = null;
    if (p.t === 'draw') { sinkPeek(10); render(); return; }
    drop(p.wrap);
    delete incoming[id];
    render();
    if (hr) J.fly(J.card(face(id), hr.w, null, $('fx')), hr, pileRect(id), { dur: 300, land: 0.5, spin: 0 });
    if (p.t === 'discard') T.flyBack(id, pileRect(id));
    Snd.play('knock', 0, { gain: 0.7 });
    Hap.fire('bad');
    if (!quiet) K.toast('Das hat nicht geklappt – bitte nochmal');
  }

  /* ---------- Blick-Punkt: die gezogene Karte ---------- */
  /* Sie verlässt den Blick-Punkt; der Klon bleibt übrig (Rückgabe) */
  function killPeek() {
    var pk = peek;
    if (!pk) return null;
    peek = null;
    calmPeek(pk);
    renderPeek();
    return pk.b;
  }
  function calmPeek(pk) {
    clearTimeout(pk.br); clearTimeout(pk.slow);
    pk.b.classList.remove('breathe');
  }
  /* … und sinkt auf den Stapel zurück */
  function sinkPeek(arc) {
    var b = killPeek();
    if (b && b.parentNode) J.fly(b, null, stockRect(), { dur: 240, land: 0, spin: 0, arc: arc });
  }
  /* Trefferfläche am Blick-Punkt (#fx nimmt keine Tipps) */
  function renderPeek() {
    var b = $('nrPeek'), on = !!peek && !!peek.b.parentNode;
    b.hidden = !on;
    if (!on) return;
    var r = peekRect(), root = L().root;
    b.style.left = Math.round(r.x - root.x - 6) + 'px';
    b.style.top = Math.round(r.y - root.y - 6) + 'px';
    b.style.width = Math.round(Math.max(44, r.w + 12)) + 'px';
    b.style.height = Math.round(Math.max(44, r.h + 12)) + 'px';
  }
  /* Aufdrehen (260 ms), 140 ms offen liegen, dann an ihren Platz gleiten */
  function peekReveal(pk, id) {
    var f = face(id), shell = pk.b.querySelector('.jb-face');
    /* Tipp auf die Karte: sie ist schon abgelegt (peekDiscard) */
    function gone() { return peek !== pk || pk.cancel; }
    pk.id = id;
    calmPeek(pk);
    shell.className = f.className + ' jb-face';
    shell.innerHTML = f.innerHTML;
    shell.setAttribute('data-card', id);
    renderPeek();
    return pk.p.then(function () {
      if (gone()) return null;
      Snd.play('flip', 0, { gain: 0.6 });
      if (J.reduced()) { J.set(pk.b._jb, { ry: 0, o: 0.35 }); return J.tween(pk.b._jb, { o: 1 }, { dur: 120 }); }
      return J.tween(pk.b._jb, { ry: 0 }, { dur: 260, ease: 'outCubic' });
    }).then(function () {
      if (gone()) return null;
      T.ov.held = false;     // offen ist sie schon eine Handkarte (Schnellweg über #nrPeek)
      render();
      return J.wait(140);
    }).then(function () {
      if (gone()) return null;
      render();
      var to = handSpot(id);
      return J.wait(60).then(function () {
        return gone() ? null : J.fly(pk.b, null, to, { dur: 300, arc: 16, land: 1, spin: 0, onLand: function () { if (peek === pk) { reveal(id); freshMark(id); } } });
      });
    }).then(function () { if (peek === pk) { killPeek(); reveal(id); } });
  }
  /* Vom Finger losgelassen: sie gleitet doch in die Hand */
  function peekLand(pk) {
    J.fly(pk.b, null, handSpot(pk.id), { dur: 260, land: 0.8, spin: 0, onLand: function () {
      if (peek === pk) killPeek();
      reveal(pk.id);
      freshMark(pk.id);
    } });
  }
  /* Gleich wieder ablegen (dg: gezogen oder geworfen, sonst getippt) */
  function peekDiscard(pk, dg) {
    var d = disp();
    if (T.pend || myNeed(d) !== 'discard' || d.my.discardable.indexOf(pk.id) < 0) return false;
    pk.cancel = true;
    J.finish(pk.b._jb);
    killPeek();
    reveal(pk.id);
    discardNow(pk.id, { wrap: pk.b, vel: dg && dg.vel });
    return true;
  }
  function freshMark(id) { if (handNodes[id]) flashCls(handNodes[id], 'fresh', 900); }

  /* ---------- Ziehen mit dem Finger (Stapel, offene Karte, Blick-Punkt) – Handkarten laufen über K.startPress ----------
   * o: tap(), make() → Klon unter dem Finger (null: hier geht nur Tippen), target(x, y), flick(rel), drop(dg), cancel(Klon),
   * dazu nach Bedarf up() (Finger weg bzw. Zug beginnt), hover(an), magnet() */
  var od = null;
  function ownPress(e, o) {
    if (od || (e.pointerType === 'mouse' && e.button !== 0)) return;
    od = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, o: o, wrap: null, over: false };
    try { e.target.setPointerCapture(e.pointerId); } catch (err) {}
  }
  doc.addEventListener('pointermove', function (e) {
    var p = od;
    if (!p || e.pointerId !== p.id || p.dead) return;
    if (!p.wrap) {
      if (!far(p, e)) return;
      if (p.o.up) p.o.up();
      p.wrap = p.o.make ? p.o.make() : null;
      if (!p.wrap) { p.dead = true; return; }
      J.grab(p.wrap._jb, p.x, p.y, p.t);
      var m = p.o.magnet && p.o.magnet();
      if (m) J.magnet(p.wrap._jb, m, m.R);
      Hap.fire('tick');
    }
    J.move(p.wrap._jb, e.clientX, e.clientY, e.timeStamp);
    var over = p.o.target(e.clientX, e.clientY);
    if (over !== p.over) { p.over = over; p.o.hover(over); if (over && !Hap.ios()) Hap.fire('tick'); }
  });
  function far(p, e) { var dx = e.clientX - p.x, dy = e.clientY - p.y; return dx * dx + dy * dy >= 64; }
  function ownUp(e, cancel) {
    var p = od;
    if (!p || e.pointerId !== p.id) return;
    od = null;
    if (p.o.up) p.o.up();
    if (!p.wrap) {
      if (!cancel && !p.dead && !far(p, e)) p.o.tap();
      return;
    }
    var rel = J.release(p.wrap._jb);
    p.o.hover(false);
    if (!cancel && (p.o.target(e.clientX, e.clientY) || rel.flick && p.o.flick(rel)) && p.o.drop({ wrap: p.wrap, vel: { vx: rel.vx, vy: rel.vy } })) return;
    p.o.cancel(p.wrap);
  }
  doc.addEventListener('pointerup', function (e) { ownUp(e, false); });
  doc.addEventListener('pointercancel', function (e) { ownUp(e, true); });
  function cancelOwn() {
    var p = od;
    if (!p) return;
    od = null;
    if (p.wrap) { J.release(p.wrap._jb); p.o.cancel(p.wrap); }
    if (p.o.up) p.o.up();
  }
  /* Karte holen: Stapel bzw. Ablage antippen (tap) oder ihre oberste Karte (top) mit dem Finger zur Hand ziehen */
  function pickPress(e, tap, can, top, o) {
    if (myNeed(disp()) !== 'draw' || !canAct() || !can) { ownPress(e, { tap: T.afterHold(tap) }); return; }
    if (top && !J.reduced()) J.to(J.body(top), { y: -6, s: 1.04 }, 'lift');
    ownPress(e, Object.assign({
      tap: T.afterHold(tap),
      up: function () { if (top) J.to(J.body(top), { y: 0, s: 1 }, 'lift'); },
      target: function (x, y) { var r = L().mine; return x >= r.x && x <= r.x + r.w && y >= r.y - 30 && y <= r.y + r.h; },
      flick: function (rel) { return rel.vy > 0.5; },
      hover: function (on) { $('nrMine').classList.toggle('drop', on); }
    }, o));
  }
  function stockPress(e) {
    T.holdStart(e, 'stock');
    pickPress(e, tapStock, view().my.canDraw, $('nrStack').lastChild, {
      make: function () { return disp().stock > 0 && canAct() ? stockCard() : null; },
      magnet: function () { return Object.assign(peekRect(), { R: 140 }); },
      drop: function (dg) { if (!canAct()) return false; drawNow(dg); return true; },
      cancel: function (w) { J.fly(w, null, stockRect(), { dur: 220, land: 0, spin: 0, arc: 6 }); }
    });
  }
  function pilePress(e) {
    var id = disp().top, tn = pileTop();
    function show() { tn.style.visibility = ''; }
    T.holdStart(e, 'pile');
    pickPress(e, tapPile, view().my.canTake, tn, {
      make: function () {
        if (!canAct()) return null;
        var r = topRect(id), w = J.card(face(id), r.w, null, $('fx'));
        J.set(w._jb, { x: r.x, y: r.y, r: r.r });
        tn.style.visibility = 'hidden';
        return w;
      },
      drop: function (dg) { show(); if (!canAct()) return false; takeNow(dg); return true; },
      cancel: function (w) { J.fly(w, null, pileRect(id), { dur: 220, land: 0.3, spin: 0, arc: 6 }).then(show); }
    });
  }
  /* Blick-Punkt: Tipp legt die gezogene Karte gleich wieder ab (sobald sie offen ist), Ziehen/Wurf nach oben ebenso */
  function peekPress(e) {
    var pk = peek;
    if (!pk || !pk.id) return;
    ownPress(e, {
      tap: function () { if (peek === pk) peekDiscard(pk, null); },
      make: function () { if (peek !== pk) return null; pk.cancel = true; return pk.b; },
      target: function (x, y) { var r = L().pile, c = center(r); return Math.abs(x - c.x) < Math.max(90, r.w * 1.3) && Math.abs(y - c.y) < Math.max(90, r.h); },
      flick: function (rel) { return rel.vy < -0.5; },
      hover: hoverPile,
      drop: function (dg) { return peekDiscard(pk, dg); },
      cancel: function () { if (peek === pk) peekLand(pk); }
    });
  }
  function hoverPile(on) { $('nrPile').classList.toggle('drop', !!on); }

  /* ---------- Ziehen der Handkarten (DESIGN.md 12.5 „Ablegen: Tippen, Gleiten, Halten“) ---------- */
  function press(id, node) {
    return {
      canDrag: function () { var d = disp(); return canAct() && myNeed(d) === 'discard' && d.my.discardable.indexOf(id) >= 0; },
      lift: function (on, long) {
        K.pressLift(node, on, long);
        if (on) showGhost(id); else if (T.sel !== id) hideGhost();
      },
      tap: function () { tapHand(id, Date.now() - T.downAt < 350, false); },
      measure: function () {
        var r = pileRect(id);
        this.list = [{ t: 'pile', c: center(r), land: Object.assign(r, { s: r.w / cardW(), snap: true }) }];
        this.R = Math.max(90, r.w * 1.3);
        neighborWarn(disp(), id);
      },
      flick: function (x, y, rel, dist) {
        if (dist < 30 || !this.list) return null;
        /* Wurf nach oben zur Ablage: Im Schritt discard ist die Ablage das einzige Ziel – jeder klare Wurf nach oben gilt,
         * auch senkrecht von einer Karte ganz links (die Ablage liegt rechts der Mitte; ein Winkel-Kegel ab der Loslass-
         * Stelle verfehlte sie). Schräge Würfe zählen, wenn sie ungefähr auf die Ablage zielen. */
        if (rel.vy < -0.6 && Math.abs(rel.vy) > Math.abs(rel.vx)) return 'pile';
        var c = this.list[0].c, vl = Math.sqrt(rel.vx * rel.vx + rel.vy * rel.vy), tx = c.x - x, ty = c.y - y, tl = Math.sqrt(tx * tx + ty * ty);
        if (!tl || rel.vy > -0.3) return null;
        return (tx * rel.vx + ty * rel.vy) / (tl * vl) > Math.cos(40 * Math.PI / 180) ? 'pile' : null;
      },
      hover: hoverPile,
      drop: function (t, dg, rel) {
        if (!canAct() || myNeed(disp()) !== 'discard') return false;
        discardNow(id, { wrap: dg.items[0].wrap, vel: { vx: rel.vx, vy: rel.vy } });
        return true;
      }
    };
  }

  /* ---------- Momente: Ton, Feder, großes Wort ---------- */
  /* Karte ist auf der Ablage gelandet */
  function landFx(seat) {
    Snd.play('place', 0, { gain: seat === view().you ? 1 : 0.5 });
    J.kick(J.body($('nrTopC')), { s: -1.2 }, 'lift');
  }
  /* Wo ein großes Wort steht: über dem Stapel, bei mir über dem Band */
  function wordAt(seat) {
    var r = seat === 'stock' ? L().stock : L().band;
    return { x: r.x + r.w / 2, y: r.y - (seat === 'stock' ? 18 : 36) };
  }
  /* „Du bist dran“ (12.6, Weckregel): Glocke nur nach > 8 s Wartezeit oder verstecktem Tab, sonst ein leiser Tick */
  var hiddenSince = 0;
  doc.addEventListener('visibilitychange', function () { if (!F.visible()) hiddenSince = Date.now(); });
  function turnSignal(skip) {
    var need = myNeed(disp()), key = T.cur.code + ':' + view().turnSeq;
    if (!need) turnKey = '';
    if (need !== 'draw' || key === turnKey) return;
    turnKey = key;
    myTurns++;
    drawMiss = 0;
    K.emoTurn();
    if (skip) return;
    if (!myTurnAt || Date.now() - myTurnAt > 8000 || (hiddenSince > myTurnAt && Date.now() - hiddenSince < 60000)) { Snd.turn(); Hap.fire('turn'); F.flashEdge(''); }
    else Snd.play('tick', 0, { gain: 0.5 });
    T.handWave(22);
    if (!J.reduced()) { J.kick(J.body($('nrStock')), { s: 1.2 }, 'lift'); J.later(60, function () { J.kick(J.body($('nrPile')), { s: 1.2 }, 'lift'); }); }
  }

  /* ---------- Haken für neue Stände (T.apply, DESIGN.md 12.6) ---------- */
  function onReset() {
    cancelOwn();
    killPeek();
    hideGhost();
    drawnId = lastDisc = afterSettle = null;
    handMode = ''; revealOn = false; revealHide = {};
    var rv = $('nrReveal'), mn = $('nrMine');
    clear(rv);
    rv._k = '';
    $('nrOver').classList.remove('full');
    if (mn._ly || (mn._jb && mn._jb.p.y)) { mn._ly = 0; J.set(J.body(mn), { y: 0 }); }
  }
  function onFresh() { myTurns = 0; lateShown = false; flipShown = ''; rowsDone = {}; rowsArmed = false; }
  function onSettle() { if (peek && !peek.id && !(T.pend && T.pend.t === 'draw')) sinkPeek(8); }
  function onSettled() {
    var f = afterSettle;
    afterSettle = null;
    if (f) f();
  }
  /* Eigener vorläufiger Zug: bestätigt (Rückgabe), abgelehnt oder vom Zeitablauf überholt? */
  function sync(snap) {
    var v = snap.view, ev = v.ev, me = v.you, p = T.pend, own = null;
    if (p && v.seq > p.seq) {
      T.pend = null;
      if (v.seq === p.seq + 1 && ev.seat === me && ev.t === p.t && !ev.auto) { own = p; own.done = true; }
      else {
        /* überholt (Zeitablauf, Sprung): still aufräumen – kein Toast, kein Zurückfliegen */
        if (!p.landed) drop(p.wrap);
        if (p.t === 'take') delete incoming[p.card];
        if (p.t === 'draw' && !(ev.auto && ev.seat === me)) sinkPeek();
      }
    } else if (p && T.answered(snap)) rejectPend(p.seq < autoSeq);
    if (T.sel && (v.my.step !== 'discard' || v.players[me].hand.indexOf(T.sel) < 0)) unselect();
    return own;
  }
  /* Der Zug lief automatisch ab */
  function onAuto(ev) {
    if (ev.seat !== view().you) { clockMark(ev.seat); return; }
    cancelOwn();
    autoSeq = view().seq;
    unselect();
  }
  /* Neuer Stand ohne Animation */
  function jump(own) {
    if (own && own.wrap && !own.landed) J.finish(own.wrap._jb);
    if (!(T.pend && T.pend.t === 'draw')) drop(killPeek());
    if (view().phase === 'over') { revealHide = {}; T.relayout(); }
  }
  function refit() { cwKey = ''; $('nrReveal')._k = ''; render(); }
  function clock(v) { return { seats: [T.ov ? T.ov.S.turn : v.turn], quiet: !!T.ov, key: v.turnSeq }; }
  function announce() {
    J.later(J.reduced() ? 200 : 500, function () { if (T.active && view().seq <= 2) K.toast(K.startText(view())); });
  }

  /* Austeilen (12.6): Päckchen zu 3 Karten im Kreis vom Stapel; meine landen verdeckt, drehen sich als Welle um und
   * sortieren sich dann sichtbar (≤ 1,6 s) */
  function animDeal(v) {
    var S = stateOf(v), hand = S.hand, jobs = [];
    S.n.forEach(function (n) { S.stock += n; });
    S.n = S.n.map(function () { return 0; });
    S.hand = [];
    var mine = T.ov = { S: S, held: true, deal: true, down: true };
    render();
    /* Päckchen reihum; mit elfter Karte bekommt der Startspieler zum Schluss eine einzelne Karte dazu */
    for (var off = 0; off < v.hand; off += 3) {
      for (var j = 0; j < v.players.length; j++) jobs.push({ seat: j, off: off, cnt: Math.min(3, v.hand - off) });
    }
    if (v.elf) jobs.push({ seat: v.startSeat, off: v.hand, cnt: 1 });
    var from = stockRect(), step = Math.min(55, 1000 / jobs.length);
    return Promise.all(jobs.map(function (job, k) {
      return new Promise(function (res) {
        J.later(k * step, function () {
          if (T.ov !== mine) return res();
          S.stock -= job.cnt;
          setText($('nrStockN'), String(S.stock));
          if (k % 2 === 0) Snd.play('deal', 0, { gain: 0.5 });
          var ids = job.seat === v.you ? hand.slice(job.off, job.off + job.cnt) : null;
          if (ids) { S.hand = S.hand.concat(ids); ids.forEach(function (c) { incoming[c] = 1; }); renderHand(disp()); }
          J.fly(J.card(back('stk'), from.w, null, $('fx')), from, ids ? handSpot(ids[0]) : seatBox(job.seat, from.w), {
            dur: 240, arc: ids ? 26 : 16, land: ids ? 0.5 : 0, still: k < jobs.length - 1, spin: 0, o: ids ? null : 0,
            onLand: function () {
              if (ids) { ids.forEach(reveal); return; }
              S.n[job.seat] += job.cnt;
              setText(chips[job.seat]._n, String(S.n[job.seat]));
              rollChip(job.seat);
            }
          }).then(res, res);
        });
      });
    })).then(function () {
      if (T.ov !== mine) return null;
      render();
      /* Welle: verdeckt → offen (2D-Stauchen, keine 3D-Ebenen in der Hand) */
      return Promise.all(T.handOrder.map(function (id, i) {
        return new Promise(function (res) {
          J.later(i * 40, function () {
            var hc = handNodes[id];
            if (!hc || T.ov !== mine) return res();
            if (J.reduced()) { hc.classList.remove('down'); return res(); }
            var cb = J.body(hc._card);
            J.tween(cb, { sx: 0.05 }, { dur: 80, ease: 'inQuad' }).then(function () {
              hc.classList.remove('down');
              return J.tween(cb, { sx: 1 }, { dur: 110, ease: 'outQuad' });
            }).then(res, res);
          });
        });
      }));
    }).then(function () {
      if (T.ov !== mine) return null;
      mine.down = false;
      Snd.play('sweep', 0, { gain: 0.5 });
      render();
      return J.wait(J.reduced() ? 100 : 380);
    }).then(function () {
      if (T.ov !== mine) return;
      Snd.play('riffle', 0, { gain: 0.5 });
      announce();
    });
  }

  /* Ein Ereignis (seq + 1) zeigen; ein Zeitablauf bringt seine früheren Schritte in ev.steps mit. pw = eigener, schon
   * optimistisch gezeigter Zug: der Zwischenstand beginnt dort, wo das Bild schon ist */
  function animEv(pv, v, pw) {
    var S = stateOf(pv), steps = (v.ev.steps || []).concat([v.ev]), chain = Promise.resolve();
    S.hand = S.hand.slice();
    if (pw && pw.t === 'take') { S.hand.push(pw.card); S.pile--; S.top = v.top; gets(S, v.you, pw.card); }
    if (pw && pw.t === 'discard') { loses(S, v.you, pw.card); if (pw.landed) { puts(S, pw.card); pw.shown = true; } }
    if (pw && pw.flip) turnOver(S);
    T.ov = { S: S, held: !pw };
    if (v.phase === 'over') T.endRun = { done: false };
    render();
    steps.forEach(function (st, i) {
      var last = i === steps.length - 1;
      chain = chain.then(function () { return T.ov && T.ov.S === S ? STEP[st.t](st, S, v, pw, last) : null; });
      if (!last) chain = chain.then(function () { return J.wait(140); });
    });
    return chain;
  }
  var STEP = { draw: stepDraw, take: stepTake, discard: stepDiscard, finish: endSeq };
  /* Wartet, bis meine schon fliegende Karte liegt (höchstens 700 ms) */
  function landed(pw) {
    if (pw.landed || !pw.wrap.parentNode) return Promise.resolve();
    return new Promise(function (res) { J.on(pw.wrap._jb, 'rest', res); setTimeout(res, 700); });
  }
  function stepDraw(st, S, v, pw) {
    var seat = st.seat, id = st.card, mine = seat === v.you, pre = pw && pw.flipping;
    if (st.flip && flipShown === flipKey(v, seat)) turnOver(S);
    else if (st.flip) {
      pre = flipFx(S);
      /* Umgedreht (ein Gegner): der Tisch stöhnt – Schildkröte/Lachen/Schreck auf den, der umgedreht hat (12.10) */
      if (!mine) K.emoSuggest([4, 0, 3], seat, 500);
    }
    return Promise.resolve(pre).then(function () {
      S.stock = st.stock;
      if (mine) {
        S.hand = S.hand.concat([id]);
        gets(S, seat);
        drawnId = id;
        incoming[id] = 1;
        if (peek && !peek.id && peek.b.parentNode) return peekReveal(peek, id);
      }
      render();
      Snd.play('draw', 0, { gain: mine ? 1 : 0.5 });
      var from = stockRect();
      if (mine) return J.fly(J.card(face(id), cardW(), back(), $('fx')), from, handSpot(id), { dur: 320, arc: 30, flip: true, land: 0.8, onLand: function () { reveal(id); freshMark(id); } }).then(render);
      return J.fly(J.card(back(), from.w, null, $('fx')), from, seatBox(seat, from.w), { dur: 280, arc: 18, land: 0, spin: 0, o: 0.2, onLand: function () {
        gets(S, seat);
        render(); rollChip(seat); T.nod(seat, 0.6); popMark(seat, false);
      } }).then(function () { return J.wait(60); });
    });
  }
  function stepTake(st, S, v, pw, last) {
    var seat = st.seat, id = st.card, mine = seat === v.you;
    /* schon unterwegs bzw. gelandet (optimistisch, in animEv vorweggenommen) */
    if (pw) { render(); return landed(pw).then(function () { reveal(id); render(); }); }
    if (mine) sinkPeek(8);
    var from = topRect(id);
    S.pile--;
    S.top = last ? v.top : S.pile ? '' : null;
    if (mine) { S.hand = S.hand.concat([id]); gets(S, seat, id); incoming[id] = 1; }
    render();
    Snd.play('snatch', 0, { gain: mine ? 1 : 0.5 });
    var w = J.card(face(id), from.w, null, $('fx'));
    if (mine) return J.fly(w, from, handSpot(id), { dur: 340, land: 1.2, onLand: function () { reveal(id); lockPop(id); } });
    chips[seat]._markHold = true;
    return J.fly(w, from, L().mark[seat], { dur: 340, arc: 26, land: 0, spin: 4, onLand: function () {
      gets(S, seat, id);
      chips[seat]._markHold = false;
      render(); rollChip(seat); popMark(seat, true);
      if (lastDisc === id) { T.word('Genommen!', 'mute small', seat, 0.85); K.emoSuggest([3, 0, 4], seat, 300); lastDisc = null; }
    } }).then(function () { return J.wait(80); });
  }
  function stepDiscard(st, S, v, pw) {
    var seat = st.seat, id = st.card, mine = seat === v.you, fly;
    if (pw) fly = landed(pw).then(function () { if (!pw.shown) puts(S, id); });
    else {
      var to = pileRect(id), from = mine ? T.handFrom(id) || T.handCenter() : seatBox(seat, to.w);
      loses(S, seat, id);
      lastDisc = mine ? id : null;
      render();
      if (!mine) T.nod(seat, 0.5);
      fly = J.fly(J.card(face(id), mine ? from.w : to.w, mine ? null : back(), $('fx')), from, to, { dur: mine ? 300 : 320, flip: !mine, fromScale: mine ? null : 0.35, land: 1, onLand: function () {
        puts(S, id);
        render();
        landFx(seat);
      } });
    }
    return fly.then(function () {
      S.turn = st.next;
      S.step = st.complete ? 'finish' : 'draw';
      if (mine) drawnId = null;
      render();
      if (!st.complete) return null;
      if (mine) return completeFx(v);
      /* Gegner ist fertig: goldener Puls am Chip, Trommelwirbel; Schreck/Feuer/Klatschen auf ihn (12.10) – nur bei Menschen:
       * ein Bot drückt „Fertig“ nach ≈ 1,4 s, die Chips wichen dann sofort wieder dem Rundenende */
      bump(seat, 2);
      if (!v.players[seat].bot) K.emoSuggest([3, 2, 1], seat, 900);
      Snd.play('drum');
      return null;
    });
  }
  /* Hand komplett (ich): Reihen rasten nacheinander ein, „Fertig!“ springt herein */
  function completeFx(v) {
    var ord = curOrd, n = v.lens.length;
    v.lens.forEach(function (len, k) {
      J.later(k * 90, function () {
        ord.ids.forEach(function (id) { if (ord.row[id].k === k && handNodes[id] && !J.reduced()) J.kick(J.body(handNodes[id]._card), { y: -200 }, 'lift'); });
        Snd.play('rowclick', 0, { semis: k * 3 });
      });
    });
    Snd.play('complete', n * 90, { n: n });
    T.word('Fertig!', '', v.you);
    return J.wait(J.reduced() ? 150 : n * 90 + 200);
  }
  /* Umgedreht (12.6): die Ablage außer der obersten hebt als ein Stapel-Knoten ab, dreht sich um und landet auf dem
   * Stapelplatz. S null: eigenes Ziehen (optimistisch, 600 ms) */
  function flipKey(v, seat) { return T.cur.code + ':' + v.turnSeq + ':' + seat; }
  function flipFx(S) {
    var v = view(), pr = L().pile, n = S && S.pile;
    flipShown = flipKey(v, v.turn);
    var w = J.card(back('stk'), L().stock.w, el('div', 'card stk nr-paper'), $('fx'));
    if (S) S.pile = 1;
    render();
    T.word('Umgedreht!', 'small', 'stock', 0.85);
    Snd.play('riffle');
    return J.fly(w, { x: pr.x + 3, y: pr.y + 4, w: pr.w, h: pr.h, r: -3 }, stockRect(), { dur: S ? 520 : 420, arc: 34, flip: true, land: 1.3, spin: 0, onLand: function () {
      if (S) { S.stock = n - 1; S.flips++; }
      render();
      if (!J.reduced()) { var b = J.body($('nrFlips')); J.set(b, { s: 1.6 }); J.to(b, { s: 1 }, 'stamp'); }
      J.kick(J.body($('nrStock')), { s: -1.4 }, 'lift');
      learn('flip');
    } });
  }

  /* ---------- Rundenende (12.7): Scheinwerfer, Sieger-Hand in Reihen, Stempel „NAURANG“, Rosette, Endkarte ---------- */
  var revealOn = false, revealHide = {};      // Sieger-Hand liegt in der Mitte; Karten davon, die noch fliegen
  function sheetFull() { return $('nrOver').classList.contains('full'); }
  /* Höhe des Vorschau-Blatts (12.10; muss zu .nr-obox in style.css passen): offen gemessen, sonst geschätzt */
  function sheetH() {
    var o = $('nrOver'), ob = o.querySelector('.nr-obox');
    if (o.classList.contains('open') && !sheetFull() && ob.offsetHeight) return ob.offsetHeight;
    var pb = parseFloat(getComputedStyle($('nrMine')).paddingBottom) || 8;
    return (window.innerHeight < 600 && !K.isWide() ? 160 : 200) + Math.max(0, pb - 8);
  }
  /* Sieger-Hand in der Mitte (12.7 Schritt 2). Hochkant über die ganze Tischbreite, zwischen Kopf-Chips und meiner
   * hochgerückten Vergleichshand; quer links neben dem Blatt. Größe: die größte Kartenbreite rw (Spalten 2, sonst 3), die
   * passt – bin ich der Sieger, ist meine Hand leer, und die Reihen dürfen bis fast Handkarten-Größe wachsen (der eine
   * goldene Moment). Passt auch rw 40 in drei Spalten nicht, bleibt der Block so, und meine Hand rückt nur so weit hoch,
   * dass sie ihn nicht deckt (liftHand). */
  function revealGeo(v) {
    var G = L(), W = window.innerWidth, H = window.innerHeight, wide = K.isWide(), big = v.winner === v.you && !wide, cb = G.center, rows = v.reveal.rows, area;
    if (wide) {
      area = { x: cb.x, y: cb.y, w: Math.min(cb.w, W - 320 - cb.x), h: cb.h };
      /* Safari quer (Chips in der Kopfzeile): das Namensschild des Siegers beginnt unter den Namen der Chips */
      var nb = 0;
      for (var s in chips) { var nr = rectOf(chips[s].lastChild); nb = Math.max(nb, nr.y + nr.h); }
      if (nb + 4 > area.y) { var dy = Math.min(nb + 4 - area.y, area.h * 0.25); area.y += dy; area.h -= dy; }
    } else {
      var bot;
      /* bin ich Sieger, steht das Band (mit der Rosette) über dem Vorschau-Blatt und darunter bleibt die Lücke für die
       * Emoji-Vorschläge (liftHand, sugAt) – der Block endet über dem Band */
      if (big) bot = Math.min(G.band.y, H - sheetH() - SUG_GAP - G.band.h) - 6;
      else {
        /* die Endkarte nimmt der Hand den Hebe-Raum oben und die 20 pt Versatz (style.css #naurang.ended) */
        var hs = $('nrHandScroll'), padNow = parseFloat(getComputedStyle(hs).paddingTop) || 0;
        var endGain = $('naurang').classList.contains('ended') ? 0 : Math.max(0, padNow - 8) + Math.max(0, rectOf(hs).y - rectOf($('nrWrap')).y);
        var dh = revealFit(v).h - G.hand.h - endGain;
        bot = G.mine.y + Math.min(0, H - sheetH() - 12 - (G.hs.y + G.hs.h + dh)) - 4;
      }
      area = { x: G.root.x + 8, y: cb.y, w: G.root.w - 16, h: Math.max(60, bot - cb.y) };
    }
    /* Block mit Karten der Breite rw, per Reihen nebeneinander */
    function build(rw, per) {
      var st = 0.45 * rw, gap = 0.3 * rw, items = [], y = 24, maxW = 0;
      function widthOf(r) { return rw + st * (r.length - 1); }
      rows.forEach(function (first, i) {
        if (i % per) return;
        var line = rows.slice(i, i + per), lw = line.map(widthOf).reduce(function (a, b) { return a + b; }) + gap * (line.length - 1), x = (area.w - lw) / 2;
        maxW = Math.max(maxW, lw);
        line.forEach(function (r, k) {
          r.forEach(function (c, j) { items.push({ id: c, x: x + j * st, y: y, w: rw, row: i + k }); });
          x += widthOf(r) + gap;
        });
        y += rw * 1.4 + 0.16 * rw;
      });
      return { items: items, h: y, w: maxW };
    }
    var cands = big ? [[70, 2], [64, 2], [58, 2], [52, 2], [46, 2], [52, 3], [46, 3], [40, 2], [40, 3]]
      : [[Math.max(40, Math.min(52, W * 0.12)), 2], [46, 2], [40, 2], [46, 3], [40, 3]];
    var layout = null, small = null, t;
    for (var i = 0; i < cands.length && !layout; i++) {
      t = build(cands[i][0], cands[i][1]);
      if (t.w > area.w) continue;
      if (!small || t.h < small.h) small = t;
      if (t.h <= area.h) layout = t;
    }
    layout = layout || small || t;
    /* Platz unter dem Block: Stapel und offene Karte rücken darunter (klein, 30 %), sonst blenden sie aus. Bin ich der
     * Sieger, steht der Block senkrecht mittig (die Mitte blendet aus). */
    var midH = G.mid.h * 0.72, free = area.h - layout.h, oy;
    layout.midY = null;
    if (big) oy = Math.max(0, free * 0.42);
    else if (free > midH + 24) { oy = Math.max(4, (free - midH - 16) * 0.3); layout.midY = area.y + oy + layout.h + (area.h - oy - layout.h) / 2; }
    else oy = Math.max(0, free * 0.4);
    /* zu breit für die Fläche: links bündig */
    var ox = area.x - cb.x + Math.max(0, (layout.w - area.w) / 2);
    layout.ny = area.y - cb.y + oy;
    layout.items.forEach(function (it) { it.x += ox; it.y += layout.ny; });
    layout.cx = ox + area.w / 2;
    layout.bottom = area.y + oy + layout.h;    // absolut (Bildschirm), für liftHand
    return layout;
  }
  function renderReveal(v) {
    var host = $('nrReveal'), mid = $('nrMid'), p = v.players[v.winner];
    if (!revealOn || !F.changed(host, T.seqKey() + ':' + window.innerWidth + 'x' + window.innerHeight)) return;
    clear(host);
    var g = host._g = revealGeo(v), mr = L().mid, tag = el('div', 'nr-rname'), av = el('span', 'nr-rav', (p.name.charAt(0) || '?').toUpperCase());
    av.style.setProperty('--av-h', K.avatarHue(p.name));
    tag.appendChild(av);
    tag.appendChild(el('span', null, v.winner === v.you ? 'Deine Hand' : nameOf(v.winner)));
    tag.style.top = Math.round(g.ny) + 'px';
    tag.style.left = Math.round(g.cx) + 'px';
    host.appendChild(tag);
    g.items.forEach(function (it, i) {
      var c = it.node = face(it.id, 'nr-rc');
      c.classList.toggle('jhide', !!revealHide[it.id]);
      c.style.setProperty('--w', it.w + 'px');
      c.style.transform = 'translate(' + Math.round(it.x) + 'px,' + Math.round(it.y) + 'px)';
      c.style.zIndex = String(i + 1);
      host.appendChild(c);
    });
    mid.style.transform = g.midY != null && mr.h ? 'translateY(' + Math.round(g.midY - (mr.y + mr.h / 2)) + 'px) scale(.72)' : 'scale(.7)';
    mid.classList.toggle('far', g.midY == null);
  }
  function endSeq(st, S, v) {
    var w = v.winner, mine = w === v.you, run = T.endRun, host = $('nrReveal'), fromRects = {}, g;
    K.emoCover();
    S.phase = 'over';
    render();
    F.spotlight(mine ? { x: center(L().hs).x, y: L().hs.y + L().hs.h * 0.45 } : L().chip[w], mine ? 120 : 58, mine ? 260 : 198, 0.6, 900);
    F.wordOff();
    /* Hand des Siegers: Karten fliegen aus dem Chip (bzw. aus meiner Hand) in die Mitte und legen sich als Reihen */
    v.reveal.rows.forEach(function (r) { r.forEach(function (c) { revealHide[c] = 1; if (mine) fromRects[c] = T.handFrom(c); }); });
    return J.wait(120).then(function () {
      revealOn = true;
      if (mine) handMode = 'won';
      render();
      g = host._g;
      var base = rectOf(host), rowsSeen = {};
      return Promise.all(g.items.map(function (it, i) {
        var to = { x: base.x + it.x, y: base.y + it.y, w: it.w, h: it.w * 1.4, r: 0 }, cl = J.card(face(it.id), it.w, mine ? null : back(), $('fx'));
        return J.fly(cl, mine ? fromRects[it.id] : seatBox(w, it.w), to, { delay: i * 40, dur: 300, arc: 24, flip: !mine, fromScale: mine ? null : 0.35, land: 0.4, still: i < g.items.length - 1, spin: 0, onLand: function () {
          delete revealHide[it.id];
          it.node.classList.remove('jhide');
          if (rowsSeen[it.row]) return;
          rowsSeen[it.row] = 1;
          Snd.play('rowclick', 0, { semis: Object.keys(rowsSeen).length * 2 });
        } });
      }));
    }).then(function () { return rowsUp(g.items, v.lens.length); }).then(function () {
      g = host._g;   // nach einem Drehen neu gerechnet
      /* Stempel „NAURANG“ auf den Chip des Siegers – bei mir über die Reihen (nicht auf das Band, dort steht danach „Naurang!“) */
      var rb = rectOf(host), G = L(), W = window.innerWidth, s = el('div', 'dk-stamp nr-stamp' + (mine ? ' big' : '')), inner = s.appendChild(el('span', null, 'Naurang'));
      var c = mine ? { x: rb.x + g.cx, y: rb.y + g.ny + Math.min(g.h * 0.45, 120) } : { x: G.chip[w].x, y: G.chip[w].y + 4 };
      $('fx').appendChild(s);
      var hw = inner.offsetWidth / 2, hh = inner.offsetHeight / 2;
      c = { x: Math.max(hw + 10, Math.min(W - hw - 10, c.x)), y: Math.max(G.root.y + 50 + hh, c.y) };
      run.stamp = true;
      var done = T.stamp(s, c, -10, 4, mine);
      render();
      return done.then(function () { return J.wait(200); }).then(function () { return rosetteFx(w, c, run); });
    }).then(function () {
      if (mine) confettiRows(host._g);
      /* Zum Vergleich: meine Hand ordnet sich in Reihen + Rest, fehlende Karten als Platzhalter */
      else handMode = 'reveal';
      run.done = true;
      render();
      if (!mine && v.my.missing > 0) Snd.play('sweep', 0, { gain: 0.5 });
      return J.wait(J.reduced() ? 400 : 900);
    }).then(function () {
      if (T.endRun === run) T.endRun = null;
      T.stampOff(240);
      T.overNow();
    });
  }
  /* Die n gelandeten Reihen klicken nacheinander aufwärts (12.1 Punkt 2) – Rhythmus vor dem Stempel */
  function rowsUp(items, n) {
    if (J.reduced() || !F.visible()) return null;
    function up(k) {
      items.filter(function (it) { return it.row === k; }).forEach(function (it, j) {
        if (!it.node.parentNode) return;
        var b = it.node._jb || J.body(it.node, { x: Math.round(it.x), y: Math.round(it.y) });
        J.later(j * 18, function () { J.kick(b, { y: -150 }, 'lift'); });
      });
      Snd.play('rowclick', 0, { semis: 2 + k * 3 });
    }
    for (var k = 0; k < n; k++) J.later(k * 85, up.bind(null, k));
    return J.wait(n * 85 + 120);
  }
  /* Eigener Sieg: Konfetti aus der Mitte der Reihen, weit nach außen */
  function confettiRows(g) {
    if (J.reduced()) return;
    var rb = rectOf($('nrReveal')), cx = rb.x + g.cx, cy = rb.y + g.ny + g.h * 0.4, bits = [];
    for (var i = 0; i < 30; i++) {
      var a = (i / 30) * Math.PI * 2 + Math.random() * 0.4, sp = 150 + Math.random() * 170;
      var n = F.confettiBit(i, cx + Math.cos(a) * 30, cy + Math.sin(a) * 20, Math.cos(a) * sp, Math.sin(a) * sp * 0.8 - 90, 900, 0.15);
      n.style.animationDuration = '1.5s';
      bits.push(n);
    }
    setTimeout(function () { bits.forEach(drop); }, 1900);
  }
  /* Rosette (nur Suzani): fällt aus dem Stempel und heftet sich oben links an den Avatar; die Bänder schwingen */
  function rosetteFx(w, c, run) {
    var pn = w === view().you ? $('nrRos') : chips[w]._pen;
    run.ros = true;
    render();
    if (doc.documentElement.getAttribute('data-table') !== 'suzani' || !rosOn(w) || !pn.offsetParent) return null;
    var to = flatRect(pn), img = el('div', 'nr-rosfall');
    Snd.play('rosette');
    if (J.reduced()) return J.wait(200);
    img.style.width = to.w + 'px'; img.style.height = to.h + 'px';
    $('fx').appendChild(img);
    pn.style.visibility = 'hidden';
    var b = J.body(img, null, { fx: true });
    J.set(b, { x: c.x - to.w / 2, y: c.y - to.h / 2, s: 1.8, r: 20, o: 0 });
    J.tween(b, { o: 1 }, { dur: 80 });
    return J.tween(b, { x: to.x, y: to.y, s: 1, r: -8 }, { dur: 420, ease: 'outCubic' }).then(function () {
      drop(img);
      pn.style.visibility = '';
      F.replay(pn, 'swing');
      bump(w, 1.4);
      return J.wait(200);
    });
  }

  /* ---------- Endkarte (Gerüst: T.renderOver) ---------- */
  /* Das Blatt ist offen: die Hand des Siegers liegt in der Mitte, meine steht zum Vergleich in Reihen */
  function onOver(v) {
    revealOn = true;
    handMode = v.winner === v.you ? 'won' : 'reveal';
  }
  function renderOver(d) {
    var cls = $('naurang').classList, open = d.v.phase === 'over' && T.overShown;
    if (open && !cls.contains('ended')) endLayout();
    if (!open && cls.contains('ended')) { cls.remove('ended'); T.relayout(); }
    T.renderOver(d);
  }
  /* Rundenende: die Hand verliert oben Hebe-Raum und Versatz – ohne Sprung: der Unterschied geht in den Körper von #nrMine,
   * von dort federt liftHand sie an ihren Platz. Quer rücken die Gegner-Chips links neben das Blatt (sonst lägen rechte
   * Chips darunter) – gleitend, nicht springend */
  function endLayout() {
    var hs = $('nrHandScroll'), mn = $('nrMine'), wide = K.isWide(), y = rectOf(hs).y, xs = {}, s;
    for (s in chips) xs[s] = rectOf(chips[s]).x;
    $('naurang').classList.add('ended');
    y -= rectOf(hs).y;
    if (!wide && Math.abs(y) > 0.5) { var mb = J.body(mn); J.set(mb, { y: mb.p.y + y }); mn._ly = null; }
    if (wide && !J.reduced()) for (s in chips) {
      var dx = xs[s] - rectOf(chips[s]).x;
      if (Math.abs(dx) < 1) continue;
      J.set(J.body(chips[s]), { x: dx });
      J.to(chips[s]._jb, { x: 0 }, 'snap');
    }
    T.relayout();
    cwKey = '';
    if (wide) J.later(30, function () { if (T.active) { T.relayout(); render(); } });
  }
  /* Kopf: Avatar mit Rosette, der Stempel als Überschrift, Name und Strichliste. Rückgabe: Zusatzklasse */
  function fillHero(host, v) {
    var w = v.winner, av = T.overAvatar(w, 'dk-hav'), col = el('span', 'nr-hcol');
    av.appendChild(el('i', 'nr-hros'));
    host.appendChild(av);
    col.appendChild(el('span', 'dk-hstamp nr-hstamp', 'Naurang'));
    col.appendChild(el('span', 'dk-hname', T.overName(w)));
    host.appendChild(col);
    T.addTally(host, w);
    host.setAttribute('aria-label', T.overName(w) + (w === v.you ? ' hast' : ' hat') + ' gewonnen');
    return ' nr-hero';
  }
  /* Zeilen: die meisten Siege zuerst, bei Gleichstand der Sieger der Runde */
  function places(v) {
    var w = v.winner, seats = v.players.map(function (p, s) { return s; });
    seats.sort(function (a, b) { return K.winsOf(b) - K.winsOf(a) || (a === w ? -1 : b === w ? 1 : a - b); });
    return seats.map(function (s) { return { seat: s, cls: s === w ? 'first' : '' }; });
  }
  /* Persönliche Serie: Siege in Folge */
  function countStreak(s, v) {
    var won = v.winner === v.you;
    s.nrStreak = won ? (s.nrStreak | 0) + 1 : 0;
    s.nrBest = Math.max(s.nrBest | 0, s.nrStreak);
    return { n: s.nrStreak, best: s.nrBest, won: won };
  }
  function streakText(node, s) {
    node.textContent = s.n > 1 ? s.n + ' Siege in Folge' : s.n ? 'Sieg! Bester: ' + s.best : s.best ? 'Bester: ' + s.best + (s.best > 1 ? ' Siege' : ' Sieg') + ' in Folge' : '';
    node.hidden = !node.textContent;
  }
  /* Beim Aufgehen der Endkarte gleitet meine Hand nach oben, bis sie 12 pt über der Blattkante steht */
  function liftHand() {
    var over = $('nrOver'), mn = $('nrMine'), won = handMode === 'won', y = mn._jb ? mn._jb.p.y : 0, g = $('nrReveal')._g;
    if (!over.classList.contains('open') || K.isWide()) { if (mn._ly) glide(0); return; }
    if (sheetFull() && mn._ly) return;   // ganz offen: das Blatt deckt die Hand, sie bleibt, wo sie in der Vorschau stand
    function bottomOf(id) { return $(id).getBoundingClientRect().bottom - y; }
    function glide(to) {
      if (mn._ly === to) return;
      mn._ly = to;
      J.to(J.body(mn), { y: to }, 'snap');
    }
    /* bin ich Sieger, ist die Hand leer: das Band („Naurang!“, Rosette an #nrMe) steht über dem Blatt, darunter die
     * Lücke für die Emoji-Vorschläge */
    var edge = window.innerHeight - over.querySelector('.nr-obox').offsetHeight, top = rectOf(mn).y - y;
    var to = Math.min(0, won ? Math.round(edge - SUG_GAP - bottomOf('nrBand')) : edge - 12 - bottomOf('nrHandScroll'));
    /* nie über die Sieger-Hand: Band und Hand bleiben unter dem Block (bei Platznot liegt der untere Teil meiner Hand dann
     * unter dem Blatt – die Indizes oben bleiben lesbar) */
    if (g && top + to < g.bottom + 2) to = Math.min(0, Math.round(g.bottom + 2 - top));
    glide(to);
  }
  function sheetToggle(full) {
    $('nrOver').classList.toggle('full', full);
    Hap.fire('tick');
    /* ganz offen deckt das Blatt die Stelle der Vorschläge (Sieger-Held, Bereit-Chips): sie weichen */
    if (full) K.emoCover();
    setTimeout(liftHand, 30);
  }

  /* ---------- Geisterhand (5.6, 12.9): zeigt die erste Geste vor, höchstens 2× je Hinweis ---------- */
  function ghost(d) {
    var G = L(), need = myNeed(d), to;
    /* solange „Sammle Reihen“ im Band steht, wartet die Geisterhand (goalSoon plant sie danach neu) */
    if (peek || od || goalT) return;
    if (need === 'draw' && !learned('draw')) T.ghostShow('draw', center(G.stock), null, null);
    else if (need === 'draw' && d.stock <= 0 && d.pile >= 2 && !learned('flip')) T.ghostShow('flip', center(G.stock), null, null);
    else if (need === 'draw' && d.my.canTake && !learned('take') && myTurns <= 3) {
      /* „Oder offene Karte nehmen“: der Finger zieht eine blasse Kopie der offenen Karte an ihren Platz in der Hand –
       * mitten auf die mittlere Karte, nicht in den Hebe-Raum darüber */
      to = box(center(rectOf(handNodes[T.handOrder[T.handOrder.length >> 1]]._card)), cardW());
      T.ghostShow('take', center(G.pile), center(to), { node: pileTop(), r: topRect(d.top), to: to });
    } else if (need === 'finish' && !learned('fin')) {
      /* „Alle Reihen! Fertig drücken“: der Finger tippt auf den Knopf (ohne Text – Knopf und großes Wort sagen es) */
      to = rectOf($('nrFinish'));
      T.ghostShow('fin', { x: to.x + to.w * 0.62, y: to.y + to.h * 0.5 }, null, null);
    } else if (need === 'discard' && !learned('flick') && !learned('disc')) {
      var id = d.my.discardable.indexOf(drawnId) >= 0 ? drawnId : d.my.discardable[0];
      T.ghostShow('flick', T.handPoint(id), center(G.pile), { node: handNodes[id]._card, r: T.handFrom(id), to: G.pile });
    }
  }

  /* ---------- Lupe bei langem Drücken: Stapel (nur ein Schild), Ablage und „Zuletzt“-Marke eines Gegners ---------- */
  function holdOpen(h) {
    var d = disp(), G = L(), W = window.innerWidth;
    if (od && od.id === h.id) od.dead = true;
    if (h.kind === 'chip') { holdMark(h, d); return; }
    if (h.kind === 'stock') {
      under(G.stock, d.stock ? F.cards(d.stock) + (d.flips ? ' · ' + d.flips + '× umgedreht' : '') : d.pile >= 2 ? 'Leer – antippen dreht um' : 'Leer');
      return;
    }
    if (!d.top) { under(G.pile, 'Noch leer'); return; }
    /* Ablage: die oberste Karte groß, darunter „12 Karten darunter“ */
    var to = box(center(G.center), Math.round(Math.min(150, W * 0.4, G.center.h * 0.6)));
    to.r = -3;
    holdBig(h, d.top, pileTop(), topRect(d.top), to, { dur: 260, arc: 16 }, 200, function () {
      bubble(to.x + to.w / 2, to.y + to.h + 18, d.pile > 1 ? F.cards(d.pile - 1) + ' darunter' : 'Nichts darunter');
    });
  }
  /* Karte id aus ihrem Knoten node (Rechteck from) groß herausheben; nach late ms sagt say(), was sie bedeutet – das Schild
   * gehört zur Karte und geht mit ihr */
  function holdBig(h, id, node, from, to, opt, late, say) {
    T.holdDim(h);
    node.style.visibility = 'hidden';
    h.back = function () { node.style.visibility = ''; };
    h.bub = true;
    T.holdCard(h, id, from, to, opt);
    J.later(late, function () { if (h.open) say(); });
    Snd.play('flip', 0, { gain: 0.5 });
  }
  /* „Zuletzt“-Marke eines Gegners (26 × 36 pt): langes Drücken auf den Chip – die genommene Karte groß unter dem Chip (zur
   * Tischmitte hin), darunter „Ada nahm ♥7“; gezogen bzw. leer: nur die Sprechblase */
  function holdMark(h, d) {
    var seat = h.seat, c = chips[seat], G = L().chip[seat], last = d.last[seat], W = window.innerWidth, H = window.innerHeight;
    J.kick(J.body(c._av), { s: 1.6 }, 'lift');
    if (!last || last.how !== 'take') { T.chipBubble(seat, lastTxt(d, seat)); return; }
    var mark = c._mark.firstChild, from = flatRect(mark), w = Math.round(Math.min(108, W * 0.28, H * 0.22)), ch = w * 1.4;
    var cx = Math.max(w / 2 + 10, Math.min(W - w / 2 - 10, G.x)), y = Math.max(8, Math.min(H - ch - 48, G.y + G.w / 2 + 22));
    from.r = K.isWide() ? 5 : 8;
    /* das Schild hängt an der Unterkante der großen Karte (nicht auf Stapel und Ablage darunter) */
    holdBig(h, last.card, mark, from, { x: cx - w / 2, y: y, w: w, h: ch, r: -3 }, { dur: 240, arc: 10 }, 180, function () { bubble(cx, y + ch - 2, lastTxt(d, seat), 1400); });
  }

  /* ---------- Bedienung ---------- */
  function pileBubble() {
    var d = disp();
    Hap.fire('tick');
    J.kick(J.body($('nrPile')), { y: -120 }, 'lift');
    under(L().pile, !d.top ? 'Noch leer' : d.pile > 1 ? F.cards(d.pile - 1) + ' darunter' : 'Nur diese');
  }
  function goalTap() {
    var v = view(), g = $('nrGoal');
    if (!T.active) return;
    Hap.fire('tick');
    var r = rectOf(g);
    J.kick(J.body(g), { s: 2 }, 'lift');
    under(r, v.hand + ' Karten · Reihen ' + v.lens.join(' + '), 1400);
  }
  function onDown(id, fn) { $(id).addEventListener('pointerdown', function (e) { if (T.active) fn(e); }); }
  onDown('nrStock', stockPress);
  onDown('nrPile', pilePress);
  onDown('nrPeek', peekPress);
  /* langes Drücken auf einen Gegner-Chip: Lupe auf seine „Zuletzt“-Marke */
  onDown('nrTop', function (e) {
    var c = e.target.closest('.nrc');
    if (c) T.holdStart(e, 'chip', +c.getAttribute('data-seat'));
  });
  $('nrTop').addEventListener('click', T.afterHold(T.chipTap));
  $('nrFinish').addEventListener('click', finishNow);
  $('nrGoal').addEventListener('click', goalTap);
  /* Griff des Blatts: Tipp schaltet um, Wischen nach oben bzw. unten öffnet und schließt */
  var grip = null;
  $('nrGrip').addEventListener('click', function () { sheetToggle(!sheetFull()); });
  $('nrGrip').addEventListener('pointerdown', function (e) { grip = { y: e.clientY, id: e.pointerId }; });
  doc.addEventListener('pointerup', function (e) {
    if (!grip || e.pointerId !== grip.id) return;
    var dy = e.clientY - grip.y;
    grip = null;
    if (Math.abs(dy) > 24) sheetToggle(dy < 0);
  });
  /* Ein Tipp irgendwo kürzt die Flüge; neben Hand und Ablage hebt er die Wahl auf */
  $('naurang').addEventListener('pointerdown', function (e) {
    if (T.ov || T.endRun || J.busy()) J.hurry(4);
    if (T.sel && !e.target.closest('#nrHand, #nrPile, #nrPeek')) { unselect(); render(); }
  }, true);
  T.listen();
  T.watch($('nrCenter'));

  /* ---------- Für die Emoji-Reaktionen (emo.js) ---------- */
  /* Rundenende, ich bin Sieger: Reaktionen auf mich landen über meinen Reihen (über dem Namensschild), nicht auf dem Text */
  function spot(seat) {
    var v = view(), host = $('nrReveal'), g = host._g;
    if (!v || !g || seat !== v.you || seat !== v.winner) return T.spot(seat);
    var r = rectOf(host), y = r.y + g.ny - 20;
    return { x: r.x + g.cx, y: y, r: 16, ly: y };
  }
  /* Vorschlags-Chips (emo.js suggest): drei Chips in einer Reihe (≈ 144 × 46 pt) an einer freien Stelle.
   * Rundenende hochkant: bin ich Sieger, zwischen Band und Blatt (liftHand hält dort SUG_GAP frei); sonst in die Lücke
   * zwischen Sieger-Hand und Band; ist keine frei, auf die Oberkante des Blatts (dort liegt nur der untere Teil meiner
   * Karten). Ganz offenes Blatt: keine (sheetToggle). Im Spiel: der freie Filz zwischen Mitte und Band (bzw. über der
   * Mitte), nie über Chips, „Zuletzt“-Marken oder der Fehl-Pille – sonst wie emo.js es macht (Bogen über dem Knopf). */
  var SUG_GAP = 56;
  function sugAt() {
    var v = view(), mn = $('nrMine'), g = $('nrReveal')._g, x = window.innerWidth / 2;
    if (!T.active || K.isWide()) return null;
    if (v.phase !== 'over') return playSpot();
    if (sheetFull()) return null;
    var edge = window.innerHeight - sheetH(), b = rectOf($('nrBand')), top = b.y + (mn._ly || 0) - (mn._jb ? mn._jb.p.y : 0), low = top + b.h;
    if (v.winner === v.you && edge - low >= 48) return { x: x, y: (low + edge) / 2 + 3 };
    if (g && top - g.bottom >= 52) return { x: x, y: (g.bottom + top) / 2 + 4 };
    return { x: x, y: edge + 4 };
  }
  function obstacles() {
    var out = [], miss = $('nrMiss');
    for (var s in chips) {
      out.push(rectOf(chips[s]));
      if (chips[s]._mark.classList.contains('on')) out.push(rectOf(chips[s]._mark));
    }
    if (miss.firstChild && !miss.classList.contains('hide')) out.push(rectOf(miss.firstChild));
    return out.filter(function (r) { return r.w; });
  }
  function playSpot() {
    var W = window.innerWidth, mid = rectOf($('nrMid')), band = rectOf($('nrBand')), hand = rectOf($('nrHand')), tag = $('nrTag');
    if (!mid.w || !band.w) return null;
    var obs = obstacles().concat([mid, rectOf($('nrEmo'))], tag.firstChild ? [rectOf(tag)] : []);
    /* nicht dran: das Band ist unsichtbar – frei ist der Filz bis zur Oberkante der Karten */
    var low = $('nrBand').classList.contains('on') || !hand.h ? band.y : Math.max(band.y, hand.y - 6), ys = [];
    /* darüber: bis unter Kopfleiste und Chips */
    var high = $('naurang').querySelector('.nr-top').getBoundingClientRect().bottom;
    for (var s in chips) high = Math.max(high, chips[s].getBoundingClientRect().bottom);
    if (low - (mid.y + mid.h) >= 50) ys.push((mid.y + mid.h + low) / 2 + 2);
    if (mid.y - high >= 50) ys.push((high + mid.y) / 2 + 2);
    var xs = [W / 2, W / 2 + 46, W / 2 - 46, W / 2 + 90, W / 2 - 90];
    for (var i = 0; i < ys.length; i++) {
      for (var j = 0; j < xs.length; j++) {
        var r = { x: xs[j] - 76, y: ys[i] - 30, w: 152, h: 54 };
        if (r.x < 6 || r.x + r.w > W - 6) continue;
        if (!obs.some(function (o) { return r.x < o.x + o.w && r.x + r.w > o.x && r.y < o.y + o.h && r.y + r.h > o.y; })) return { x: xs[j], y: ys[i] };
      }
    }
    return null;
  }
  function avoid() { return [rectOf($('nrMid'))].concat(obstacles()).filter(function (r) { return r.w; }); }
  /* Applaus der Bots (12.7) kommt erst nach dem Stempel: Reaktionen auf den Sieger warten, solange Reihen fliegen
   * und „NAURANG“ auf seinem Chip liegt */
  function emoHold(seat) {
    var v = view();
    if (!T.active || v.phase !== 'over' || seat !== v.winner) return 0;
    return T.stampNode || !revealed() ? 250 : 0;
  }

  return T.table({ spot: spot, avoid: avoid, sugAt: sugAt, emoHold: emoHold });
};
