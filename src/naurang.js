/* Naurang (vorläufiger Name) – Regelkern nach NAURANG.md (Regelentwurf, nicht im Repo) (Abschnitte 1–4).
 * Reine Logik ohne DOM/Netzwerk, läuft im Browser und in Node (gleiche Hülle wie engine.js → globalThis.NaurangEngine).
 *
 * Karten-IDs wie bei KARMA: Farbe + Rang, z. B. "H7", "S14" (Ass). Farben: S ♠, H ♥, D ♦, C ♣. Ränge 2..14
 * (11 B, 12 D, 13 K, 14 Ass). Keine Joker. Gespielt wird immer mit genau EINEM Deck (52 Karten): jede Karte gibt
 * es einmal.
 *
 * Regeln, wie sie hier umgesetzt sind:
 *  - 2 oder 3 Spieler, jeder 10 Karten. Ziel: Reihen 4 + 3 + 3 – die Hand passt genau, es bleibt keine Karte übrig.
 *  - Reihe = Karten derselben Farbe lückenlos hintereinander; Ass unten (A-2-3) oder oben (Q-K-A), nicht über die
 *    Ecke (K-A-2). Mehrere Reihen gleicher Farbe erlaubt. Längere Folgen teilen sich (Herz 2–8 → 4er + 3er).
 *  - Austeilen: jeder 10 Karten, Rest verdeckt als Stapel (gezogen wird vom Ende), Ablage leer.
 *  - Elfte Karte (opts.elf, Vorgabe an): Der Startspieler bekommt EINE Karte mehr und beginnt gleich mit dem Ablegen
 *    (Schritt 'discard', jede Karte erlaubt). Aus (opts.elf === false): alle bekommen gleich viele, der Startspieler
 *    beginnt mit dem Ziehen (Schritt 'draw'; offen liegt noch nichts).
 *  - Zug in Schritten (s.step):
 *      'draw'    → {t:'draw'} verdeckt ziehen oder {t:'take'} oberste offene Karte nehmen (nur wenn vorhanden)
 *      'discard' → {t:'discard', card}: nach 'take' ist die genommene Karte gesperrt (s.taken), nach 'draw' darf
 *                  jede Karte abgelegt werden, auch die gezogene (s.drawn).
 *      Danach: Hand komplett → 'finish' (derselbe Platz, Uhr läuft weiter), nur {t:'finish'} → Sieg;
 *      sonst ist der nächste Platz dran (Uhrzeigersinn = Sitz + 1) mit Schritt 'draw'.
 *  - Stapel leer beim Ziehen: alle offenen Karten außer der obersten werden UNGEMISCHT umgedreht (die unterste
 *    offene liegt dann oben auf dem Stapel), die oberste bleibt offen; ev.flip = true.
 *  - Sieg: Runde endet sofort, genau ein Sieger (winner), loser = null. Die Hand des Siegers sehen danach alle
 *    (s.reveal / viewFor().reveal = {seat, rows, rest}).
 *  - Startspieler (opts.startBy): 'random' | 'set' / 'loser' (startSeat beginnt) | 'after' (startSeat + 1 beginnt;
 *    die App reicht den letzten Startplatz herein → Start wandert reihum). Ungültiger/fehlender startSeat → Zufall.
 *
 * Auslegungen (wo die Regeln schweigen):
 *  - Gibt es weder Stapel noch umdrehbare Karten (höchstens eine offene Karte), ist nur 'take' erlaubt. Hängen bleibt
 *    das Spiel dabei nie: Nach jedem Ablegen liegt mindestens eine offene Karte, die der Nächste nehmen kann.
 *  - Unwichtigste Karte bei Gleichstand: wenigste Nachbarn gleicher Farbe im Abstand 1–2 (Ass neben 2 und K),
 *    dann der niedrigere Rang (Ass zählt hoch), dann Farbe in der Reihenfolge S, H, D, C. Kein Zufall.
 *  - Bot (botAction) = Automatik + Gedächtnis: Unter gleich guten Ablagekarten meidet er Karten, die zu dem passen
 *    (gleiche Farbe, Abstand 0–2), was der nächste Spieler zuletzt offen genommen hat (öffentlich sichtbar).
 *  - Zeitablauf: autoAction liefert {t:'auto'} (im Schritt 'finish' {t:'finish'}); applyAction spielt damit den
 *    GANZEN restlichen Zug nach Abschnitt 3 (nehmen/ziehen, unwichtigste Karte ablegen, bei kompletter Hand „Fertig“).
 *    net.js ruft autoAction pro Zeitablauf genau einmal – so kostet ein Zug höchstens einen Zeitablauf. s.turnSeq =
 *    seq zu Beginn des laufenden Zugs (ändert sich nicht zwischen ziehen, ablegen und „Fertig“): Wer die Uhr pro Zug
 *    statt pro Spielstand führen will, nimmt turnSeq statt seq als Schlüssel.
 *  - Sicherheitsnetz gegen Partien, die sich ohne Mischen ewig im Kreis drehen: siehe chooseDiscard.
 *
 * Aktionen (applyAction(s, seat, a) → {ok:true} | {ok:false, err}; s bleibt bei Fehler unverändert):
 *  {t:'draw'} · {t:'take'} · {t:'discard', card} · {t:'finish'} · {t:'auto'} (Rest des Zugs wie die Automatik)
 *
 * Ereignisse (s.ev, immer mit seq):
 *  {t:'deal', start, startBy, decks, hand, lens, elf}                                Rundenbeginn (seq 1)
 *  {t:'draw', seat, card, stock, flip?}      card sieht in viewFor nur der Zieher
 *  {t:'take', seat, card}
 *  {t:'discard', seat, card, next, complete?}   next = wer jetzt dran ist (bei complete derselbe Platz)
 *  {t:'finish', seat, rows, rest, over:true, winner}
 *  Nach {t:'auto'} ist ev der letzte Schritt, die früheren stehen ohne seq in ev.steps (gezogene Karte auch dort nur
 *  für den Zieher).
 */
(function (root, factory) {
  var api = factory(root.KarmaCards || require('./cards.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.NaurangEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (KC) {
  'use strict';

  var SUITS = KC.SUITS, rank = KC.rank, suit = KC.suit, fail = KC.fail, clone = KC.clone;
  var DECK_OPTS = ['auto'];
  /* Die Hand passt genau auf die Reihen (HAND = Summe von LENS). Immer ein Deck, höchstens 3 Spieler. */
  var HAND = 10, LENS = [4, 3, 3];
  var MAX_PLAYERS = 3;

  function face(id) { return suit(id) + rank(id); }
  function none() { return false; }   // Joker gibt es nicht
  function maxPlayers() { return MAX_PLAYERS; }
  /* Immer ein Deck – die Funktionen bleiben, weil net.js und die App sie wie bei den anderen Spielen fragen. */
  function cardsOf() { return 52; }
  function oneDeck() { return 1; }
  function deckOk(n, decks) { return decks === 1; }
  function fullDeck() { return KC.deckFrom(2); }

  /* ================= Bewertung einer Hand (Abschnitt 4) ================= */

  /* Position in einer Reihe (1..14, 1 und 14 = Ass) → Rang der Karte (2..14). */
  function posRank(p) { return p === 1 ? 14 : p; }
  function sortLens(lens) { return lens.slice().sort(function (a, b) { return b - a; }); }

  /* Gerechnet wird mit Bitmustern je Farbe: Bit r = Karte mit Rang r (jede Karte gibt es einmal). */
  function masksOf(hand) {
    var m = [0, 0, 0, 0];
    hand.forEach(function (id) { m[SUITS.indexOf(suit(id))] |= 1 << rank(id); });
    return m;
  }
  /* Reihe der Länge L ab Position st: als Bitmuster bzw. als Karten der Farbe si */
  function rowMask(st, L) {
    var m = 0;
    for (var q = 0; q < L; q++) m |= 1 << posRank(st + q);
    return m;
  }
  function rowCards(si, st, L) {
    var row = [];
    for (var q = 0; q < L; q++) row.push(SUITS[si] + posRank(st + q));
    return row;
  }
  function bits(m) {
    var n = 0;
    for (; m; m &= m - 1) n++;
    return n;
  }

  /* Wenigste Lücken, wenn die Reihen `lens` (absteigend) in EINE Farbe mit dem Bitmuster `mask` gelegt werden:
   * {cost, starts: [Anfang je Reihe]}. Jede Karte darf nur in einer Reihe stehen. cost 99 = geht nicht. */
  function suitMiss(mask, lens) {
    var best = { cost: 99, starts: null };
    (function rec(starts, used, cost) {
      var i = starts.length, L = lens[i];
      if (cost >= best.cost) return;
      if (i === lens.length) { best = { cost: cost, starts: starts }; return; }
      for (var st = i > 0 && lens[i - 1] === L ? starts[i - 1] : 1; st <= 15 - L; st++) {
        var row = rowMask(st, L);
        if (!(row & used)) rec(starts.concat(st), used | row, cost + bits(row & ~mask));
      }
    })([], 0, 0);
    return best;
  }

  /* Vorbereitung je Längenliste: alle Teillisten (je Farbe) und alle Verteilungen der Reihen auf die 4 Farben. */
  var PREP = {};
  function prep(lens) {
    var sl = sortLens(lens), key = sl.join(',');
    if (PREP[key]) return PREP[key];
    var subs = [], asg = [];
    /* Stelle von `list` in `all`; Neues kommt hinten dazu */
    function idxIn(all, list) {
      var i = all.findIndex(function (x) { return String(x) === String(list); });
      return i < 0 ? all.push(list) - 1 : i;
    }
    for (var a = 0; a < Math.pow(4, sl.length); a++) {
      var per = [[], [], [], []];
      for (var i = 0, x = a; i < sl.length; i++, x = Math.floor(x / 4)) per[x % 4].push(sl[i]);
      idxIn(asg, per.map(function (list) { return idxIn(subs, list); }));
    }
    return PREP[key] = { subs: subs, asg: asg, cache: {} };
  }
  /* Fehlende Karten je Teilliste von P.subs für eine Farbe (zwischengespeichert nach Bitmuster) */
  function suitVec(P, mask) {
    return P.cache[mask] || (P.cache[mask] = P.subs.map(function (sub) { return suitMiss(mask, sub).cost; }));
  }
  /* Beste Verteilung der Reihen auf die Farben: {m: fehlende Karten, split: [Teilliste je Farbe]} */
  function bestSplit(P, masks) {
    var v = masks.map(function (mask) { return suitVec(P, mask); }), best = { m: 99, split: null };
    P.asg.forEach(function (a) {
      var m = v[0][a[0]] + v[1][a[1]] + v[2][a[2]] + v[3][a[3]];
      if (m < best.m) best = { m: m, split: a };
    });
    return best;
  }
  /* Wie viele Karten fehlen der Hand noch zu den Reihen `lens`? 0 = alle Reihen stehen. */
  function missing(hand, lens) { return bestSplit(prep(lens), masksOf(hand)).m; }

  /* Abstand zweier Ränge in einer Reihe (Ass steht neben 2 und K) */
  function dist(r1, r2) {
    var d = Math.abs(r1 - r2);
    return r1 === 14 || r2 === 14 ? Math.min(d, 13 - d) : d;
  }
  /* Wie viele Karten der Farbe liegen im Abstand 1–2 von Rang r? */
  function neighbors(mask, r) {
    var nb = 0;
    for (var r2 = 2; r2 <= 14; r2++) if (mask >> r2 & 1 && dist(r, r2) <= 2) nb++;
    return nb;
  }

  /* Alle ablegbaren Karten mit Bewertung: [{id, m (fehlende Karten danach), nb, r, si}] in Handreihenfolge. */
  function discardScores(hand, lens, forbid) {
    var P = prep(lens), masks = masksOf(hand);
    return hand.filter(function (id) { return id !== forbid; }).map(function (id) {
      var si = SUITS.indexOf(suit(id)), r = rank(id), rest = masks.slice();
      rest[si] &= ~(1 << r);
      return { id: id, m: bestSplit(P, rest).m, nb: neighbors(rest[si], r), r: r, si: si };
    });
  }
  /* Die unwichtigste daraus (undefined bei leerer Liste) */
  function worstOf(scores) {
    return scores.sort(function (a, b) { return a.m - b.m || a.nb - b.nb || a.r - b.r || a.si - b.si; })[0];
  }
  /* Unwichtigste Karte (ID aus der Hand) – ohne die Karte `forbid`. null, wenn nichts ablegbar ist. */
  function worstCard(hand, lens, forbid) {
    var worst = worstOf(discardScores(hand, lens, forbid));
    return worst ? worst.id : null;
  }

  /* Reihen der Hand nach Abschnitt 4 (Backtracking) → [[IDs], …] in der Reihenfolge der (absteigenden) Längen,
   * jede Reihe aufsteigend (Ass unten zuerst bzw. oben zuletzt); null, wenn die Hand nicht komplett ist. */
  function rowsOf(hand, lens) {
    var sl = sortLens(lens), free = masksOf(hand), rows = [];
    /* key = Farbe·16 + Anfang: gleich lange Reihen nur in einer Reihenfolge probieren */
    function rec(j, minKey) {
      if (j === sl.length) return true;
      var L = sl[j];
      for (var key = j > 0 && sl[j - 1] === L ? minKey : 0; key < 64; key++) {
        var si = key >> 4, st = key & 15, row = rowMask(st, L);
        if (st < 1 || st > 15 - L || (free[si] & row) !== row) continue;
        free[si] ^= row;
        rows.push(rowCards(si, st, L));
        if (rec(j + 1, key)) return true;
        rows.pop();
        free[si] ^= row;
      }
      return false;
    }
    return rec(0, 0) ? rows : null;
  }
  /* Rest einer Hand ohne die Karten in rows (Handreihenfolge). */
  function restOf(hand, rows) {
    return hand.filter(function (c) { return !rows.some(function (row) { return row.indexOf(c) >= 0; }); });
  }

  /* Beste Verteilung für die Spielhilfe: {missing, rows:[[ID | null (Lücke)], …], rest:[IDs]}. */
  function planOf(hand, lens) {
    var P = prep(lens), masks = masksOf(hand), best = bestSplit(P, masks), plan = [];
    best.split.forEach(function (sub, si) {
      suitMiss(masks[si], P.subs[sub]).starts.forEach(function (st, j) { plan.push({ L: P.subs[sub][j], si: si, st: st }); });
    });
    plan.sort(function (x, y) { return y.L - x.L || x.si - y.si || x.st - y.st; });
    var rows = plan.map(function (x) {
      return rowCards(x.si, x.st, x.L).map(function (c) { return hand.indexOf(c) >= 0 ? c : null; });
    });
    return { missing: best.m, rows: rows, rest: restOf(hand, rows) };
  }

  /* ================= Spiel ================= */

  /* players: [{name, bot}] (2 oder 3). opts: {rng, elf (false: keine Karte mehr für den Startspieler),
   * startSeat, startBy ('random' | 'set' | 'loser' | 'after'), mixed} */
  function createGame(players, opts) {
    opts = opts || {};
    var n = players.length;
    if (!(n >= 2 && n <= MAX_PLAYERS)) throw new Error('Naurang braucht 2 oder 3 Spieler');
    var rng = opts.rng || KC.defaultRng, elf = opts.elf !== false;
    var deck = KC.shuffle(fullDeck(), rng);
    var ps = players.map(function (p) {
      return { name: String(p.name), bot: !!p.bot, hand: [], ready: false, last: null, took: [] };
    });
    for (var k = 0; k < HAND; k++) for (var i = 0; i < n; i++) ps[i].hand.push(deck.pop());

    var by = opts.startBy, start = opts.startSeat;
    if (by === 'random' || !KC.isIndex(start, n)) {
      start = KC.pickIdx(rng, n);
      by = 'random';
    } else if (by === 'after') start = (start + 1) % n;
    else if (by !== 'loser') by = 'set';
    if (elf) ps[start].hand.push(deck.pop());   // die elfte Karte: der Startspieler legt zuerst ab
    return {
      game: 'naurang',
      hand: HAND,            // Handkarten (der Startspieler mit elfter Karte hat anfangs eine mehr)
      lens: LENS.slice(),    // geforderte Reihen
      players: ps,           // hand, last ({how:'take', card} | {how:'draw'} | null), took (zuletzt offen genommene Karten)
      decks: 1,
      cards: 52,
      elf: elf,              // der Startspieler hat eine Karte mehr bekommen und legt zuerst ab
      mixed: !!opts.mixed,
      holdStart: false,      // keine Tauschphase
      phase: 'play',         // 'play' → 'over'
      step: elf ? 'discard' : 'draw',   // 'draw' → 'discard' → ('finish'); mit elfter Karte beginnt die Runde beim Ablegen
      turn: start,
      startSeat: start,      // wer tatsächlich beginnt
      startBy: by,
      stock: deck,           // verdeckter Stapel, gezogen wird vom Ende
      pile: [],              // offene Ablage, letzte Karte liegt oben
      taken: null,           // in diesem Zug offen genommene Karte (gesperrt)
      drawn: null,           // in diesem Zug verdeckt gezogene Karte (nur für den Zieher)
      turns: 0,              // beendete Züge
      flips: 0,              // wie oft der Stapel umgedreht wurde
      loops: [],             // Fingerabdrücke beim Umdrehen (Schleifen-Erkennung, siehe loopKey)
      stall: false,          // true: die Partie hat sich nachweislich wiederholt (nur dann weicht die Automatik ab)
      turnSeq: 1,            // seq zu Beginn des laufenden Zugs (für eine Uhr pro Zug statt pro Schritt)
      winner: null,
      loser: null,           // gibt es bei Naurang nicht
      draw: false,
      winRows: null,         // Reihen des Siegers
      reveal: null,          // {seat, rows, rest} nach dem Sieg
      seq: 1,
      ev: { seq: 1, t: 'deal', start: start, startBy: by, decks: 1, hand: HAND, lens: LENS.slice(), elf: elf }
    };
  }

  /* ---------- Hilfsfunktionen ---------- */
  function validSeat(s, seat) { return KC.isIndex(seat, s.players.length); }
  function top(s) { return s.pile.length ? s.pile[s.pile.length - 1] : null; }
  function canDraw(s) { return s.stock.length > 0 || s.pile.length > 1; }
  function canTake(s) { return s.pile.length > 0; }
  function clockSeats(s) { return s.phase === 'play' ? [s.turn] : []; }

  /* Karten, die der Spieler am Zug ablegen darf: alle außer der gerade offen genommenen */
  function discardable(s) { return s.players[s.turn].hand.filter(function (c) { return c !== s.taken; }); }

  /* ---------- Aktionen ---------- */
  /* Fingerabdruck des Spielstands beim Umdrehen (Hände, Stapel, Ablage, wer dran ist, Bot-Gedächtnis). Wiederholt er
   * sich, dreht sich die Partie nachweislich im Kreis (ohne Mischen kehrt die Ablage in gleicher Reihenfolge zurück). */
  function fnv(str, h) {
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function loopKey(s) {
    var j = JSON.stringify([s.turn, s.stock, s.pile, s.players.map(function (p) { return [p.hand, p.took]; })]);
    return fnv(j, 2166136261).toString(36) + '.' + fnv(j, 374761393).toString(36);
  }

  /* Ein einzelner Schritt (ohne seq/ev). Liefert das Ereignis oder {err}. s bleibt bei Fehler unverändert. */
  function doStep(s, seat, a) {
    var p = s.players[seat];

    if (a.t === 'draw') {
      if (s.step !== 'draw') return { err: 'Du hast schon eine Karte' };
      if (!canDraw(s)) return { err: 'Der Stapel ist leer' };
      var flip = !s.stock.length;
      if (flip) {
        // alle offenen Karten außer der obersten ungemischt umdrehen: die unterste liegt dann oben
        s.stock = s.pile.slice(0, -1).reverse();
        s.pile = s.pile.slice(-1);
        s.flips++;
      }
      var c = s.stock.pop();
      p.hand.push(c);
      s.drawn = c;
      s.taken = null;
      s.step = 'discard';
      p.last = { how: 'draw' };
      if (flip) {
        var key = loopKey(s);
        var loops = s.loops || (s.loops = []);
        if (loops.indexOf(key) >= 0) s.stall = true;
        else loops.push(key);
      }
      var ev = { t: 'draw', seat: seat, card: c, stock: s.stock.length };
      if (flip) ev.flip = true;
      return ev;
    }

    if (a.t === 'take') {
      if (s.step !== 'draw') return { err: 'Du hast schon eine Karte' };
      if (!canTake(s)) return { err: 'Keine offene Karte' };
      var tc = s.pile.pop();
      p.hand.push(tc);
      s.taken = tc;
      s.drawn = null;
      s.step = 'discard';
      p.last = { how: 'take', card: tc };
      p.took.push(tc);
      if (p.took.length > 8) p.took.shift();
      return { t: 'take', seat: seat, card: tc };
    }

    if (a.t === 'discard') {
      if (s.step !== 'discard') return { err: s.step === 'draw' ? 'Erst ziehen oder die offene Karte nehmen' : 'Drück „Fertig“' };
      var card = a.card;
      if (typeof card !== 'string' || p.hand.indexOf(card) < 0) return { err: 'Karte nicht auf der Hand' };
      if (card === s.taken) return { err: 'Die genommene Karte darfst du nicht gleich wieder ablegen' };
      p.hand.splice(p.hand.indexOf(card), 1);
      s.pile.push(card);
      p.took = p.took.filter(function (c) { return c !== card; });
      s.taken = null;
      s.drawn = null;
      var dev = { t: 'discard', seat: seat, card: card };
      if (rowsOf(p.hand, s.lens)) {
        s.step = 'finish';
        dev.complete = true;
      } else {
        s.step = 'draw';
        s.turn = (seat + 1) % s.players.length;
        s.turns++;
      }
      dev.next = s.turn;
      return dev;
    }

    if (a.t === 'finish') {
      var rows = s.step === 'finish' && rowsOf(p.hand, s.lens);
      if (!rows) return { err: 'Deine Reihen sind noch nicht komplett' };
      s.phase = 'over';
      s.winner = seat;
      s.turn = -1;
      s.turns++;
      s.winRows = rows;
      s.reveal = { seat: seat, rows: rows, rest: restOf(p.hand, rows) };
      return Object.assign({ t: 'finish' }, s.reveal, { over: true, winner: seat });
    }

    return { err: 'Ungültige Aktion' };
  }

  function applyAction(s, seat, a) {
    if (!a || typeof a !== 'object') return fail('Ungültige Aktion');
    if (!validSeat(s, seat)) return fail('Ungültiger Platz');
    if (s.phase !== 'play') return fail('Runde ist vorbei');
    if (seat !== s.turn) return fail('Du bist nicht dran');

    if (a.t === 'auto') {
      // Zeitablauf: den ganzen restlichen Zug auf einmal; ev = letzter Schritt, die früheren stehen in ev.steps.
      var steps = [], turns = s.turns, x, e;
      while (s.phase === 'play' && s.turn === seat && s.turns === turns && (x = autoStep(s, seat))) {
        e = doStep(s, seat, x);
        if (e.err) break;   // kommt nicht vor: autoStep schlägt nur gültige Schritte vor
        steps.push(e);
      }
      if (!steps.length) return fail('Ungültige Aktion');
      var last = steps.pop();
      if (steps.length) last.steps = steps;
      return bump(s, last);
    }

    var ev = doStep(s, seat, a);
    if (ev.err) return fail(ev.err);
    return bump(s, ev);
  }
  /* Wie KC.commit, merkt sich aber den Beginn jedes Zugs (s.turnSeq). */
  function bump(s, ev) {
    var done = KC.commit(s, ev);
    if (s.phase !== 'play' || ev.t === 'discard' && !ev.complete) s.turnSeq = s.seq;
    return done;
  }

  /* ---------- Abfragen ---------- */
  /* Was darf `seat` gerade tun? Dazu die Spielhilfe (fehlende Karten, erkannte Reihen) für die eigene Hand. */
  function options(s, seat) {
    var o = {
      myTurn: false, step: null, canDraw: false, canTake: false, take: null, canDiscard: false, discardable: [],
      locked: null, drawn: null, canFinish: false, missing: null, rows: [], rest: []
    };
    if (!validSeat(s, seat)) return o;
    var hand = s.players[seat].hand, pl = planOf(hand, s.lens);
    o.missing = pl.missing;
    o.rows = pl.rows;
    o.rest = pl.rest;
    if (s.phase !== 'play' || s.turn !== seat) return o;
    o.myTurn = true;
    o.step = s.step;
    if (s.step === 'draw') {
      o.canDraw = canDraw(s);
      o.canTake = canTake(s);
      o.take = top(s);
    } else if (s.step === 'discard') {
      o.canDiscard = true;
      o.locked = s.taken;
      o.drawn = s.drawn;
      o.discardable = discardable(s);
    } else if (s.step === 'finish') {
      o.canFinish = true;
    }
    return o;
  }

  function legalActions(s, seat) {
    var acts = [];
    if (s.phase !== 'play' || !validSeat(s, seat) || seat !== s.turn) return acts;
    if (s.step === 'draw') {
      if (canDraw(s)) acts.push({ t: 'draw' });
      if (canTake(s)) acts.push({ t: 'take' });
    } else if (s.step === 'discard') {
      discardable(s).forEach(function (c) { acts.push({ t: 'discard', card: c }); });
    } else if (s.step === 'finish') acts.push({ t: 'finish' });
    return acts;
  }

  /* Sicht eines Spielers: eigene Hand ja, fremde Hände und Stapel nie (außer der Hand des Siegers nach dem Ende).
   * seat = -1: Zuschauer. */
  function viewFor(s, seat) {
    var ev = clone(s.ev), over = s.phase === 'over';
    [ev].concat(ev.steps || []).forEach(function (e) { if (e.t === 'draw' && e.seat !== seat) delete e.card; });
    return {
      game: 'naurang',
      phase: s.phase,
      hand: s.hand,
      lens: s.lens.slice(),
      decks: s.decks,
      cards: s.cards,
      elf: !!s.elf,
      mixed: !!s.mixed,
      you: seat,
      turn: s.turn,
      clock: clockSeats(s),
      step: s.phase === 'play' ? s.step : null,
      startSeat: s.startSeat,
      startBy: s.startBy,
      stock: s.stock.length,
      pile: s.pile.length,
      top: top(s),
      taken: s.taken,
      flips: s.flips,
      turns: s.turns,
      turnSeq: s.turnSeq,
      winner: s.winner,
      loser: s.loser,
      draw: !!s.draw,
      reveal: clone(s.reveal),
      seq: s.seq,
      ev: ev,
      players: s.players.map(function (p, i) {
        return {
          name: p.name,
          bot: p.bot,
          n: p.hand.length,
          hand: i === seat || (over && i === s.winner) ? p.hand.slice() : null,
          ready: p.ready,
          last: clone(p.last)
        };
      }),
      my: validSeat(s, seat) ? options(s, seat) : null
    };
  }

  /* ---------- Automatik (Zeitablauf) und Bots ---------- */
  /* Senkt die offene Karte die Zahl der fehlenden Karten (beste Ablage danach, ohne die genommene)? */
  function takeHelps(s, hand, t) {
    var now = missing(hand, s.lens);
    return discardScores(hand.concat([t]), s.lens, t).some(function (x) { return x.m < now; });
  }
  function drawStep(s, seat) {
    var t = top(s);
    if (t && (!canDraw(s) || takeHelps(s, s.players[seat].hand, t))) return { t: 'take' };
    return canDraw(s) ? { t: 'draw' } : null;
  }

  /* Sicherheitsnetz gegen Endlosschleifen. Ohne Mischen kehrt die Ablage in derselben Reihenfolge zurück; mit festen
   * Regeln kann so dieselbe Karte immer beim Falschen landen und die Partie endet nie.
   *  - Bots: ab STALL_FLIPS Umdrehungen wählen sie unter gleich guten Ablagekarten per Prüfsumme aus seq, Platz und
   *    Karte (gleicher Zustand → gleicher Zug, kein Zufallsgenerator); ab STALL_FLIPS2 Umdrehungen geben sie jeden
   *    dritten Zug auch eine Karte her, die eine Lücke mehr kostet.
   *  - Automatik (Zeitablauf eines Menschen): hält sich streng an Abschnitt 4 (worstCard). Erst wenn sich der
   *    Spielstand beim Umdrehen nachweislich wiederholt hat (s.stall, siehe loopKey) – die Partie also sonst nie
   *    enden würde –, greift dasselbe Netz wie bei den Bots. */
  var STALL_FLIPS = 3, STALL_FLIPS2 = 6;
  function mix(s, seat, str) {
    var h = fnv(str, 2166136261 ^ (s.seq * 977 + seat * 131));
    h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13;
    return h >>> 0;
  }
  function chooseDiscard(s, seat, bot) {
    var sc = discardScores(s.players[seat].hand, s.lens, s.taken);
    if (!sc.length) return null;
    if (bot ? s.flips >= STALL_FLIPS : s.stall) {
      var lim = Math.min.apply(null, sc.map(function (x) { return x.m; }));
      if ((!bot || s.flips >= STALL_FLIPS2) && lim > 0 && mix(s, seat, '#') % 3 === 0) lim++;
      return KC.minBy(sc.filter(function (x) { return x.m <= lim; }), function (x) { return -mix(s, seat, x.id); }).id;
    }
    if (bot) sc.forEach(function (x) { x.nb += 100 * danger(s, seat, x.id); });   // Gefahr zählt vor den Nachbarn
    return worstOf(sc).id;
  }

  /* Nächster Einzelschritt der Automatik (Abschnitt 3): offene Karte nehmen, wenn sie hilft, sonst ziehen;
   * unwichtigste Karte ablegen (worstCard); Hand komplett → „Fertig“. Nur für den Platz am Zug, sonst null. */
  function nextStep(s, seat, bot) {
    if (clockSeats(s).indexOf(seat) < 0) return null;
    if (s.step === 'finish') return { t: 'finish' };
    if (s.step === 'draw') return drawStep(s, seat);
    var c = chooseDiscard(s, seat, bot);
    return c ? { t: 'discard', card: c } : null;
  }
  function autoStep(s, seat) { return nextStep(s, seat, false); }
  /* Bot: wie die Automatik, mit etwas Gedächtnis beim Ablegen (deterministisch, rng wird nicht gebraucht). */
  function botAction(s, seat) { return nextStep(s, seat, true); }
  /* Zug bei Zeitablauf (siehe oben). Nur für den Platz am Zug, sonst null. */
  function autoAction(s, seat) {
    if (clockSeats(s).indexOf(seat) < 0) return null;
    return { t: s.step === 'finish' ? 'finish' : 'auto' };
  }

  /* Gefahr einer Ablagekarte für den nächsten Spieler: passt sie zu dem, was er zuletzt offen genommen hat? */
  function danger(s, seat, f) {
    var v = 0;
    s.players[(seat + 1) % s.players.length].took.forEach(function (g) {
      var d = suit(g) === suit(f) ? dist(rank(f), rank(g)) : 99;
      if (d <= 1) v += 2; else if (d === 2) v += 1;
    });
    return v;
  }
  /* Keine Tauschphase – nur der Vollständigkeit halber (gleiche Schnittstelle wie KarmaEngine). */
  function startPlay() { return fail('Keine Tauschphase'); }

  return {
    id: 'naurang',
    DECK_OPTS: DECK_OPTS, HAND: HAND, LENS: LENS, MAX_PLAYERS: MAX_PLAYERS,
    rank: rank, suit: suit, face: face, isJoker: none, isRedJoker: none, isBlackJoker: none,
    fullDeck: fullDeck, buildDeck: fullDeck, cardsOf: cardsOf,
    decksFor: oneDeck, deckFor: oneDeck, deckOk: deckOk, maxPlayers: maxPlayers,
    createGame: createGame, applyAction: applyAction, viewFor: viewFor, options: options,
    legalActions: legalActions, clockSeats: clockSeats, botAction: botAction, autoAction: autoAction, autoStep: autoStep,
    startPlay: startPlay, STALL_FLIPS: STALL_FLIPS, STALL_FLIPS2: STALL_FLIPS2,
    rowsOf: rowsOf, missing: missing, worstCard: worstCard, planOf: planOf, danger: danger
  };
});
