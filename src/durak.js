/* Durak – Regelkern (Variante „Perevodnoy“ / mit Schieben), wie vom Besitzer festgelegt.
 * Reine Logik ohne DOM/Netzwerk, läuft im Browser und in Node (gleiche Hülle wie engine.js → globalThis.DurakEngine).
 *
 * Karten-IDs wie bei KARMA: Farbe + Rang, z. B. "H7", "S14" (Ass). Farben: S ♠, H ♥, D ♦, C ♣.
 * Ränge 6..14 (36 Karten) bzw. 2..14 (52 Karten). Keine Joker (isJoker() ist immer false).
 *
 * Regeln, wie sie hier umgesetzt sind:
 *  - 2–6 Spieler: 36 Karten (6 bis Ass); 7–8 Spieler: automatisch 52 Karten (2 bis Ass). Host-Option deck:
 *    'auto' | 36 | 52 – 52 geht immer, 36 nur bis 6 Spieler (sonst 52). Höchstens 8 Spieler.
 *  - Jeder bekommt 6 Karten (reihum ab Platz 0). Die unterste Karte des Stapels (stock[0]) liegt offen und
 *    bestimmt Trumpf; sie wird als letzte gezogen. Ist der Stapel nach dem Geben leer (36 Karten, 6 Spieler),
 *    bestimmt die zuletzt gegebene Karte (Platz n-1) Trumpf; trumpCard bleibt für alle sichtbar.
 *  - Angriff: Der Hauptangreifer eröffnet mit einer Karte oder mehreren Karten gleichen Werts.
 *  - Nachlegen: ALLE aktiven Spieler außer dem Verteidiger dürfen jederzeit im Durchgang Karten legen, deren
 *    Wert schon auf dem Tisch liegt (Angriffs- oder Verteidigungskarte). Wer zuerst kommt, legt zuerst.
 *    Host-Option joinIn („Mitangreifen“): AUS (Vorgabe) – solange der Verteidiger noch offene Karten vor sich hat
 *    und nicht aufnimmt, darf nur der Hauptangreifer nachlegen; die anderen warten, bis er geantwortet hat.
 *    AN – alle dürfen sofort mit angreifen, auch bevor der Verteidiger geantwortet hat (auch die Bots tun das).
 *  - Grenzen: höchstens 6 Angriffskarten pro Durchgang, im allerersten Durchgang höchstens 5. Unbeantwortete
 *    Angriffskarten dürfen nie mehr sein als der Verteidiger gerade auf der Hand hat.
 *  - Schlagen: höhere Karte derselben Farbe oder (gegen Nicht-Trumpf) irgendein Trumpf; Trumpf nur mit
 *    höherem Trumpf. Jede Verteidigungskarte schlägt genau eine Angriffskarte, der Verteidiger wählt welche.
 *  - Schieben: nur solange noch keine Angriffskarte geschlagen ist und alle Angriffskarten denselben Wert haben.
 *    Der Verteidiger LEGT eine Karte dieses Werts als weitere Angriffskarte; Verteidiger wird der nächste aktive
 *    Spieler nach ihm (Sitzreihenfolge). Nur wenn der neue Verteidiger mindestens so viele Karten hat, wie danach
 *    Angriffskarten liegen, und die Obergrenze (5/6) nicht überschritten wird. Der alte Verteidiger wird
 *    Hauptangreifer. Schieben darf sich wiederholen, zu zweit auch zurück zum ursprünglichen Angreifer.
 *  - Aufnehmen: Der Verteidiger sagt „nehmen“. Danach dürfen die Angreifer noch nachlegen (Obergrenze; unbeantwortete
 *    Karten <= aktuelle Handkarten des Verteidigers, die Tischkarten zählen nicht mit). Haben alle Angreifer
 *    „fertig“ gesagt, nimmt der Verteidiger ALLE Tischkarten. Nächster Hauptangreifer: der nächste aktive
 *    Spieler nach dem Verteidiger.
 *  - Bita: Sind alle Angriffskarten geschlagen und haben alle Angreifer (jeder aktive Nicht-Verteidiger mit Karten)
 *    „fertig“ gesagt, gehen die Tischkarten auf den Abwurf. Der Verteidiger greift als Nächster an.
 *    Nachlegen setzt alle „fertig“-Marken zurück.
 *  - Nachziehen nach jedem Durchgang auf 6: zuerst der Hauptangreifer, dann die anderen in Sitzreihenfolge ab dem
 *    Hauptangreifer (ohne Verteidiger), der Verteidiger zuletzt; solange der Stapel reicht (Trumpfkarte zuletzt).
 *  - Raus: Wer bei leerem Stapel keine Karten hat, ist raus (sicher) und kommt in finished[]. Der Letzte mit Karten
 *    ist der Durak (loser). Werden die letzten Spieler gleichzeitig leer, ist die Runde unentschieden
 *    (loser = null, draw = true).
 *  - Wäre der nächste Angreifer/Verteidiger schon raus, wird zum nächsten aktiven Spieler weitergegangen.
 *  - Erster Angreifer (opts.startBy): 'trump' (niedrigster Trumpf auf der Hand; hat niemand Trumpf: ausgelost),
 *    'random', 'set' (opts.startSeat), 'loser' (opts.startSeat = Durak der Vorrunde greift an), 'after'
 *    (opts.startSeat = Durak der Vorrunde, der Platz NACH ihm greift an). Ohne gültigen startSeat: 'trump'.
 *    Verteidiger ist immer der nächste aktive Spieler nach dem Angreifer.
 *
 * Auslegungen (wo die Vorgabe schweigt):
 *  - 'after': opts.startSeat ist der Platz des Durak der Vorrunde (wie bei 'loser'); angreifen darf (startSeat+1) % n.
 *    s.startSeat ist danach immer der Platz, der tatsächlich zuerst angreift. Findet 'trump' keinen Trumpf,
 *    wird ausgelost und s.startBy = 'random'.
 *  - Der Durchgang endet von selbst (ohne weitere „fertig“), sobald niemand mehr nachlegen kann, und zwar nur
 *    aufgrund öffentlicher Information: Obergrenze erreicht, Verteidiger hat keine Karten mehr für weitere
 *    unbeantwortete Karten, oder kein Angreifer hat überhaupt noch Karten. Wer Karten hat, muss sonst „fertig“
 *    sagen (auch wenn er nichts Passendes hat – sonst würde das Spiel seine Hand verraten).
 *  - „fertig“ geht nur, wenn alles geschlagen ist oder der Verteidiger aufnimmt (also wenn auf die Angreifer
 *    gewartet wird). Nachlegen geht dagegen jederzeit im Durchgang.
 *  - Aufnehmen geht nur, solange mindestens eine Angriffskarte unbeantwortet ist und noch nicht aufgenommen wird.
 *    Nach „nehmen“ kann der Verteidiger weder schlagen noch schieben.
 *  - Schieben mit genau einer Karte pro Aktion; danach darf der neue Hauptangreifer wie jeder Angreifer nachlegen.
 *  - Mehrere Karten in einem Nachlegen dürfen verschiedene Werte haben, jeder Wert muss aber schon auf dem Tisch
 *    liegen (vor diesem Zug). legalActions() listet alle diese Würfe (jede Teilmenge bis zur Grenze room()).
 *  - Raus ist man sofort, wenn man bei leerem Stapel die letzte Karte legt (auch mitten im Durchgang);
 *    entschieden (Durak/unentschieden) wird erst am Ende des Durchgangs.
 *  - Sicherheitsnetz gegen Endlosschleifen nur für Bots/Zeitablauf: Enden 3·n Durchgänge hintereinander mit
 *    Aufnehmen (s.stall; Bita setzt zurück) und sind noch mindestens 3 Spieler aktiv, spielen botAction und
 *    autoAction den festen, vorsichtigen Zug safeAction. Das gilt bewusst auch für einen Menschen, dessen Zeit
 *    abläuft (net.js nutzt autoAction). Grund: Mit „Verteidiger nimmt immer“ drehen sich 3+ Spieler sonst ewig im
 *    Kreis (jeder hat >= 6 Karten, niemand zieht, niemand wird leer). Zu zweit braucht es das Netz nicht (siehe
 *    stalled) – außer ein Bot schiebt jedes Mal zurück; deshalb schiebt botAction nach 3·n Aufnahmen in Folge nicht
 *    mehr (auch zu zweit).
 *
 * Aktionen (applyAction(s, seat, a) → {ok:true} | {ok:false, err:'kurzer deutscher Grund'}; s bleibt bei Fehler unverändert):
 *  {t:'attack', cards:[...]}   Hauptangreifer eröffnet (Tisch leer), eine oder mehrere Karten gleichen Werts
 *  {t:'throw', cards:[...]}    jeder außer dem Verteidiger legt nach (auch der Hauptangreifer nach der Eröffnung)
 *  {t:'beat', card, on}        Verteidiger schlägt die Angriffskarte `on` mit `card`
 *  {t:'transfer', card}        Verteidiger schiebt
 *  {t:'take'}                  Verteidiger nimmt auf
 *  {t:'done'}                  Angreifer ist fertig (passt)
 *
 * Ereignisse (s.ev, immer mit seq; attacker/defender = Rollen NACH dem Schritt, out = Plätze, die dadurch raus sind):
 *  {t:'deal', attacker, defender, trump, trumpCard, deck, startBy}                       Rundenbeginn (seq 1)
 *  {t:'attack', seat, cards, attacker, defender, out}
 *  {t:'throw',  seat, cards, attacker, defender, out}
 *  {t:'beat',   seat, card, on, attacker, defender, out}
 *  {t:'transfer', seat, card, from, to, attacker, defender, out}   from = alter, to = neuer Verteidiger
 *  {t:'take',   seat, attacker, defender, out}
 *  {t:'done',   seat, attacker, defender, out}
 *  Schließt eine Aktion den Durchgang, beschreibt DASSELBE ev das Ende:
 *  {t:'bita'|'took', act:'beat'|'done'|'take'|'throw', seat (wer gehandelt hat), card?, on?, cards? (Felder der Aktion),
 *   def (Verteidiger des Durchgangs), pile:[alle Tischkarten in Tischreihenfolge a,d,a,d…], n (Anzahl),
 *   draws:[{seat, n}] (wer wie viele nachzog, in Reihenfolge), out:[…], attacker, defender (Rollen des nächsten
 *   Durchgangs), over:true?, loser, draw}
 *
 * Zustand (reines JSON, wird von net.js gespeichert): siehe createGame.
 */
(function (root, factory) {
  var api = factory(root.KarmaCards || require('./cards.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.DurakEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (KC) {
  'use strict';

  var rank = KC.rank, suit = KC.suit, fail = KC.fail, pickIdx = KC.pickIdx;
  var HAND_SIZE = 6;
  var MAX_PLAYERS = 8;
  var DECK_OPTS = ['auto', 36, 52];
  function none() { return false; }   // Joker gibt es nicht

  /* Wie viele Spieler ein Deck trägt und welches Deck eine Runde bekommt. */
  function maxPlayers(deck) { return deck === 36 ? 6 : 8; }
  function deckFor(n, want) { return want === 52 || n > 6 ? 52 : 36; }
  function fullDeck(size) { return KC.deckFrom(size === 52 ? 2 : 6); }

  /* players: [{name, bot}] (2–8). opts: {rng, deck ('auto' | 36 | 52), startSeat, startBy, mixed, joinIn} */
  function createGame(players, opts) {
    opts = opts || {};
    var n = players.length;
    if (!(n >= 2 && n <= MAX_PLAYERS)) throw new Error('Durak braucht 2 bis ' + MAX_PLAYERS + ' Spieler');
    var rng = opts.rng || KC.defaultRng;
    var size = deckFor(n, opts.deck);
    var deck = KC.shuffle(fullDeck(size), rng);
    var ps = players.map(function (p) { return { name: String(p.name), bot: !!p.bot, hand: [], ready: false }; });
    for (var k = 0; k < HAND_SIZE; k++) for (var i = 0; i < n; i++) ps[i].hand.push(deck.pop());
    // Unterste Karte des Stapels (wird zuletzt gezogen); ist der Stapel leer, die zuletzt gegebene Karte.
    var trumpCard = deck.length ? deck[0] : ps[n - 1].hand[HAND_SIZE - 1];
    var trump = suit(trumpCard);

    var by = opts.startBy, ss = opts.startSeat, valid = KC.isIndex(ss, n), att = -1;
    if (valid && (by === 'set' || by === 'loser')) att = ss;
    else if (valid && by === 'after') att = (ss + 1) % n;
    else if (by !== 'random') {
      by = 'trump';
      var low = fullDeck(size).find(function (c) { return suit(c) === trump && deck.indexOf(c) < 0; });   // niedrigster ausgeteilter
      att = ps.findIndex(function (p) { return p.hand.indexOf(low) >= 0; });
    }
    if (att < 0) { att = pickIdx(rng, n); by = 'random'; }
    var def = (att + 1) % n;
    return {
      game: 'durak',
      players: ps,
      deck: size,           // 36 oder 52
      decks: size,          // dasselbe, Name wie bei KARMA (net.js)
      mixed: !!opts.mixed,
      joinIn: !!opts.joinIn, // „Mitangreifen“: alle dürfen sofort nachlegen, ohne auf den Verteidiger zu warten
      holdStart: false,     // keine Tauschphase
      phase: 'play',        // 'play' → 'over'
      turn: att,            // Sitz, auf den die Uhr vor allem wartet (Hervorhebung); -1 wenn vorbei
      startSeat: att,       // wer tatsächlich zuerst angreift
      startBy: by,          // 'trump' | 'random' | 'set' | 'loser' | 'after'
      trump: trump,         // Trumpffarbe
      trumpCard: trumpCard, // offen liegende Trumpfkarte (bleibt bekannt, auch wenn sie gezogen ist)
      stock: deck,          // Nachziehstapel, gezogen wird vom Ende, Trumpfkarte an Index 0
      discard: [],          // Abwurf (Bita)
      table: [],            // [{a: Angriffskarte, d: Verteidigungskarte|null, by: Sitz, der sie gelegt hat}]
      attacker: att,        // Hauptangreifer
      defender: def,
      taking: false,        // Verteidiger hat „nehmen“ gesagt
      done: {},             // {Sitz: true} – Angreifer, die „fertig“ gesagt haben
      firstBout: true,      // erster Durchgang der Partie (höchstens 5 Angriffskarten)
      bouts: 0,             // beendete Durchgänge
      stall: 0,             // Durchgänge in Folge, die mit Aufnehmen endeten (Sicherheitsnetz für Bots/Zeitablauf)
      finished: [],         // Plätze in der Reihenfolge, in der sie raus sind
      winner: null,         // erster Platz, der raus war
      loser: null,          // Durak
      draw: false,          // unentschieden (die Letzten wurden gleichzeitig leer)
      seq: 1,
      ev: { seq: 1, t: 'deal', attacker: att, defender: def, trump: trump, trumpCard: trumpCard, deck: size, startBy: by }
    };
  }

  /* ---------- Hilfsfunktionen ---------- */
  function isOut(s, seat) { return s.finished.indexOf(seat) >= 0; }
  function validSeat(s, seat) { return KC.isIndex(seat, s.players.length); }
  /* Nächster Platz nach `seat` (im Uhrzeigersinn = aufsteigend), der noch nicht raus ist; -1 wenn keiner. */
  function nextActive(s, seat) {
    var n = s.players.length;
    for (var i = 1; i <= n; i++) {
      var c = (seat + i) % n;
      if (!isOut(s, c)) return c;
    }
    return -1;
  }
  /* Alle Plätze in Sitzreihenfolge ab dem Hauptangreifer */
  function ring(s) { return s.players.map(function (p, i) { return (s.attacker + i) % s.players.length; }); }
  function roleOf(s, seat) {
    return isOut(s, seat) ? 'out' : seat === s.defender ? 'defender' : seat === s.attacker ? 'attacker' : 'thrower';
  }
  function cap(s) { return s.firstBout ? 5 : 6; }
  /* Angriffskarten, die noch niemand geschlagen hat, und ihre Zahl */
  function openCards(s) { return s.table.filter(function (x) { return !x.d; }).map(function (x) { return x.a; }); }
  function unbeaten(s) { return openCards(s).length; }
  /* Alle Tischkarten in Tischreihenfolge a,d,a,d… */
  function tableCards(s) {
    return s.table.reduce(function (all, x) { return all.concat(x.d ? [x.a, x.d] : x.a); }, []);
  }
  /* Wie viele Karten dürfen jetzt noch auf den Tisch (Obergrenze und Handkarten des Verteidigers)? */
  function room(s) {
    if (s.phase !== 'play') return 0;
    var dh = s.players[s.defender].hand.length;
    return Math.max(0, Math.min(cap(s) - s.table.length, dh - unbeaten(s)));
  }
  /* Welche Werte kommen vor? {Rang: true} */
  function ranksOf(cards) {
    var r = {};
    cards.forEach(function (c) { r[rank(c)] = true; });
    return r;
  }
  /* Schlägt `d` die Angriffskarte `a` bei Trumpf `trump`? */
  function beats(trump, d, a) {
    if (suit(d) === suit(a)) return rank(d) > rank(a);
    return suit(d) === trump && suit(a) !== trump;
  }
  /* Schieben möglich? → {rank, to} oder null */
  function transferInfo(s) {
    if (s.phase !== 'play' || s.taking || !s.table.length) return null;
    var r = rank(s.table[0].a);
    if (s.table.some(function (x) { return x.d || rank(x.a) !== r; })) return null;
    var to = nextActive(s, s.defender);
    if (to < 0 || to === s.defender) return null;
    var need = s.table.length + 1;
    if (need > cap(s) || s.players[to].hand.length < need) return null;
    return { rank: r, to: to };
  }
  /* Darf `seat` jetzt nachlegen (vom Zeitpunkt her)? Ohne joinIn warten alle außer dem Hauptangreifer, bis der
   * Verteidiger geantwortet hat (alles geschlagen oder er nimmt). */
  function throwOpen(s, seat) {
    if (seat === s.defender || !s.table.length) return false;
    return !!s.joinIn || seat === s.attacker || !!s.taking || !unbeaten(s);
  }
  /* Angreifer, auf deren „fertig“ gewartet wird (ab dem Hauptangreifer in Sitzreihenfolge). */
  function waitingAttackers(s) {
    return ring(s).filter(function (c) { return c !== s.defender && !isOut(s, c) && s.players[c].hand.length && !s.done[c]; });
  }
  /* Auf wen wartet das Spiel? */
  function clockSeats(s) {
    if (s.phase !== 'play') return [];
    if (!s.table.length) return [s.attacker];
    if (unbeaten(s) > 0 && !s.taking) return [s.defender];
    return waitingAttackers(s);
  }
  /* „Mitangreifen“: Dürfen gerade auch die Angreifer dazulegen, auf die niemand wartet (der Verteidiger antwortet noch)? */
  function joinNow(s) { return !!s.joinIn && !s.taking && unbeaten(s) > 0; }
  function activeCount(s) { return s.players.length - s.finished.length; }
  function stallLimit(s) { return 3 * s.players.length; }
  /* Sicherheitsnetz nur, wo eine Endlosschleife überhaupt möglich ist: mindestens 3 aktive Spieler (zu zweit
   * greift nach dem Aufnehmen derselbe wieder an und wird zwangsläufig leer), nach 3·n Aufnahmen in Folge. */
  function stalled(s) { return activeCount(s) >= 3 && (s.stall || 0) >= stallLimit(s); }

  /* Karten-Liste prüfen: Array, 1..6 verschiedene Karten aus der Hand. */
  function checkCards(hand, cards) {
    if (!Array.isArray(cards) || !cards.length || cards.length > 6) return 'Keine Karten gewählt';
    for (var i = 0; i < cards.length; i++) {
      var c = cards[i];
      if (typeof c !== 'string' || hand.indexOf(c) < 0) return 'Karte nicht auf der Hand';
      if (cards.indexOf(c) !== i) return 'Karte doppelt gewählt';
    }
    return null;
  }
  function removeCard(hand, card) { hand.splice(hand.indexOf(card), 1); }
  /* Karte von der Hand als Angriffskarte auf den Tisch; alle „fertig“-Marken verfallen. */
  function lay(s, seat, card) {
    removeCard(s.players[seat].hand, card);
    s.table.push({ a: card, d: null, by: seat });
    s.done = {};
  }

  /* ---------- Aktionen ---------- */
  /* Eröffnen oder nachlegen: Bei leerem Tisch müssen alle Karten so viel wert sein wie die erste, sonst muss jeder Wert
   * schon liegen. */
  function layCards(s, seat, a, wrongRank) {
    var err = checkCards(s.players[seat].hand, a.cards);
    if (err) return fail(err);
    var cards = a.cards.slice(), ranks = ranksOf(s.table.length ? tableCards(s) : [cards[0]]);
    if (!cards.every(function (c) { return ranks[rank(c)]; })) return fail(wrongRank);
    if (s.table.length + cards.length > cap(s)) return fail('Höchstens ' + cap(s) + ' Karten');
    if (unbeaten(s) + cards.length > s.players[s.defender].hand.length) return fail('Verteidiger hat zu wenige Karten');
    cards.forEach(function (c) { lay(s, seat, c); });
    return after(s, seat, { t: a.t, seat: seat, cards: cards });
  }
  function applyAction(s, seat, a) {
    if (!a || typeof a !== 'object') return fail('Ungültige Aktion');
    if (!validSeat(s, seat)) return fail('Ungültiger Platz');
    if (s.phase !== 'play') return fail('Runde ist vorbei');
    if (isOut(s, seat)) return fail('Du bist schon raus');
    var p = s.players[seat], isDef = seat === s.defender;

    if (a.t === 'attack') {
      if (seat !== s.attacker) return fail('Du greifst nicht an');
      if (s.table.length) return fail('Angriff läuft schon');
      return layCards(s, seat, a, 'Nur Karten gleichen Werts');
    }

    if (a.t === 'throw') {
      if (!s.table.length) return fail('Noch kein Angriff');
      if (isDef) return fail('Der Verteidiger legt nicht nach');
      if (!throwOpen(s, seat)) return fail('Erst antwortet der Verteidiger');
      return layCards(s, seat, a, 'Wert liegt nicht auf dem Tisch');
    }

    if (a.t === 'beat') {
      if (!isDef) return fail('Du verteidigst nicht');
      if (s.taking) return fail('Du nimmst schon auf');
      if (typeof a.card !== 'string' || p.hand.indexOf(a.card) < 0) return fail('Karte nicht auf der Hand');
      var target = s.table.find(function (x) { return x.a === a.on && !x.d; });
      if (!target) return fail('Diese Karte ist nicht offen');
      if (!beats(s.trump, a.card, a.on)) return fail('Die Karte schlägt nicht');
      removeCard(p.hand, a.card);
      target.d = a.card;
      return after(s, seat, { t: 'beat', seat: seat, card: a.card, on: a.on });
    }

    if (a.t === 'transfer') {
      if (!isDef) return fail('Du verteidigst nicht');
      if (typeof a.card !== 'string' || p.hand.indexOf(a.card) < 0) return fail('Karte nicht auf der Hand');
      var ti = transferInfo(s);
      if (!ti) return fail('Schieben geht nicht');
      if (rank(a.card) !== ti.rank) return fail('Schieben nur mit gleichem Wert');
      lay(s, seat, a.card);
      s.attacker = seat;
      s.defender = ti.to;
      return after(s, seat, { t: 'transfer', seat: seat, card: a.card, from: seat, to: ti.to });
    }

    if (a.t === 'take') {
      if (!isDef) return fail('Du verteidigst nicht');
      if (s.taking) return fail('Du nimmst schon auf');
      if (!unbeaten(s)) return fail('Nichts zum Aufnehmen');
      s.taking = true;
      s.done = {};
      return after(s, seat, { t: 'take', seat: seat });
    }

    if (a.t === 'done') {
      if (isDef) return fail('Der Verteidiger ist nicht fertig');
      if (!s.table.length) return fail('Noch kein Angriff');
      if (unbeaten(s) > 0 && !s.taking) return fail('Der Verteidiger ist dran');
      if (!p.hand.length) return fail('Du hast keine Karten');
      if (s.done[seat]) return fail('Schon fertig');
      s.done[seat] = true;
      return after(s, seat, { t: 'done', seat: seat });
    }

    return fail('Ungültige Aktion');
  }

  function markOut(s, seat, out) {
    if (!s.stock.length && !s.players[seat].hand.length && !isOut(s, seat)) {
      s.finished.push(seat);
      out.push(seat);
      if (s.winner === null) s.winner = seat;
    }
  }
  function shouldClose(s) {
    if (!s.table.length || (unbeaten(s) > 0 && !s.taking)) return false;
    return room(s) <= 0 || !waitingAttackers(s).length;
  }
  /* Gemeinsamer Abschluss jeder gültigen Aktion: raus?, Durchgang zu Ende?, Uhr, Ereignis. */
  function after(s, seat, ev) {
    var out = [];
    markOut(s, seat, out);
    if (shouldClose(s)) ev = closeBout(s, ev, out);
    ev.out = out;
    ev.attacker = s.attacker;
    ev.defender = s.defender;
    var cl = clockSeats(s);
    s.turn = cl.length ? cl[0] : -1;
    return KC.commit(s, ev);
  }
  function closeBout(s, act, out) {
    var took = s.taking, def = s.defender, pile = tableCards(s), draws = [];
    // Nachziehen: Hauptangreifer, dann reihum (ohne Verteidiger), Verteidiger zuletzt.
    var order = ring(s).filter(function (c) { return c !== def; }).concat(def);
    // Gedächtnis für starke Bots (src/bots.js): Karten, die jeder offen auf eine Hand gehen sah. Steht nicht in viewFor.
    var known = s.known || (s.known = {});
    function note(q, cards) {
      var h = s.players[q].hand;
      known[q] = (known[q] || []).filter(function (c) { return h.indexOf(c) >= 0; }).concat(cards);
    }
    if (took) {
      s.players[def].hand = s.players[def].hand.concat(pile);
      note(def, pile);
    } else s.discard = s.discard.concat(pile);
    s.table = [];
    s.taking = false;
    s.done = {};
    s.firstBout = false;
    s.bouts = (s.bouts || 0) + 1;

    order.forEach(function (q) {
      if (isOut(s, q)) return;
      var h = s.players[q].hand, k = 0;
      while (h.length < HAND_SIZE && s.stock.length) { h.push(s.stock.pop()); k++; }
      if (k && !s.stock.length && h[h.length - 1] === s.trumpCard) note(q, [s.trumpCard]);   // die offene Trumpfkarte
      if (k) draws.push({ seat: q, n: k });
    });
    order.forEach(function (q) { markOut(s, q, out); });

    var ev = Object.assign({ t: '', act: act.t }, act, { t: took ? 'took' : 'bita', def: def, pile: pile, n: pile.length, draws: draws });
    s.stall = took ? (s.stall || 0) + 1 : 0;

    var next = took || isOut(s, def) ? nextActive(s, def) : def;
    if (activeCount(s) <= 1) {
      s.phase = 'over';
      s.loser = next < 0 ? null : next;
      s.draw = next < 0;
      return Object.assign(ev, { over: true, loser: s.loser, draw: s.draw });
    }
    s.attacker = next;
    s.defender = nextActive(s, next);
    return ev;
  }

  /* ---------- Abfragen ---------- */
  function subsets(cards, max) {
    var res = [], m = cards.length;
    for (var mask = 1; mask < (1 << m); mask++) {
      var sub = [];
      for (var i = 0; i < m; i++) if (mask & (1 << i)) sub.push(cards[i]);
      if (sub.length <= max) res.push(sub);
    }
    return res;
  }
  /* Alle Teilmengen von `cards` mit 1..max Karten (Reihenfolge wie in `cards`). */
  function combos(cards, max) {
    var res = [];
    (function rec(start, cur) {
      for (var i = start; i < cards.length; i++) {
        cur.push(cards[i]);
        res.push(cur.slice());
        if (cur.length < max) rec(i + 1, cur);
        cur.pop();
      }
    })(0, []);
    return res;
  }

  /* Was darf `seat` gerade tun? (für die Anzeige) */
  function options(s, seat) {
    var o = {
      role: null, canAttack: false, maxAttack: 0, canThrow: false, throwable: [], canBeat: {}, canTransfer: [],
      canTake: false, canDone: false, playable: []
    };
    if (!validSeat(s, seat)) return o;
    if (isOut(s, seat)) { o.role = 'out'; return o; }
    if (s.phase !== 'play') return o;
    var hand = s.players[seat].hand;
    o.role = roleOf(s, seat);
    if (seat === s.attacker && !s.table.length) {
      o.maxAttack = Math.min(cap(s), s.players[s.defender].hand.length);
      o.canAttack = o.maxAttack > 0 && hand.length > 0;
    }
    if (throwOpen(s, seat) && room(s) > 0) {
      var tr = ranksOf(tableCards(s));
      o.throwable = hand.filter(function (c) { return tr[rank(c)]; });
      o.canThrow = o.throwable.length > 0;
    }
    if (seat === s.defender && s.table.length && !s.taking) {
      hand.forEach(function (c) {
        var targets = openCards(s).filter(function (a) { return beats(s.trump, c, a); });
        if (targets.length) o.canBeat[c] = targets;
      });
      var ti = transferInfo(s);
      if (ti) {
        o.canTransfer = hand.filter(function (c) { return rank(c) === ti.rank; });
        o.transferTo = ti.to;
      }
      o.canTake = unbeaten(s) > 0;
    }
    o.canDone = seat !== s.defender && s.table.length > 0 && (!!s.taking || !unbeaten(s)) && hand.length > 0 && !s.done[seat];
    o.playable = hand.filter(function (c) {
      return o.canAttack || o.throwable.indexOf(c) >= 0 || !!o.canBeat[c] || o.canTransfer.indexOf(c) >= 0;
    });
    return o;
  }

  /* Alle erlaubten Aktionen von `seat`: Angriff alle Teilmengen je Wert, Nachlegen alle Teilmengen der passenden
   * Karten bis zur Grenze room() – auch gemischte Werte, wie applyAction sie annimmt. */
  function legalActions(s, seat) {
    var acts = [];
    if (s.phase !== 'play' || !validSeat(s, seat) || isOut(s, seat)) return acts;
    var o = options(s, seat);
    if (o.canAttack) KC.byRank(s.players[seat].hand, rank).forEach(function (g) {
      subsets(g, o.maxAttack).forEach(function (sub) { acts.push({ t: 'attack', cards: sub }); });
    });
    if (o.canThrow) combos(o.throwable, room(s)).forEach(function (sub) { acts.push({ t: 'throw', cards: sub }); });
    Object.keys(o.canBeat).forEach(function (c) {
      o.canBeat[c].forEach(function (on) { acts.push({ t: 'beat', card: c, on: on }); });
    });
    o.canTransfer.forEach(function (c) { acts.push({ t: 'transfer', card: c }); });
    if (o.canTake) acts.push({ t: 'take' });
    if (o.canDone) acts.push({ t: 'done' });
    return acts;
  }

  /* Sicht eines Spielers: eigene Hand ja, fremde Hände und Stapelreihenfolge nie. */
  function viewFor(s, seat) {
    return {
      game: 'durak',
      phase: s.phase,
      deck: s.deck,
      decks: s.decks,
      mixed: !!s.mixed,
      joinIn: !!s.joinIn,
      you: seat,
      turn: s.turn,
      clock: clockSeats(s),
      startSeat: s.startSeat,
      startBy: s.startBy,
      trump: s.trump,
      trumpCard: s.trumpCard,
      stock: s.stock.length,
      discard: s.discard.length,
      table: s.table.map(function (x) { return { a: x.a, d: x.d, by: x.by }; }),
      attacker: s.attacker,
      defender: s.defender,
      taking: !!s.taking,
      done: KC.clone(s.done || {}),
      firstBout: !!s.firstBout,
      cap: cap(s),
      room: room(s),
      unbeaten: unbeaten(s),
      transfer: transferInfo(s),
      finished: s.finished.slice(),
      winner: s.winner,
      loser: s.loser,
      draw: !!s.draw,
      seq: s.seq,
      ev: KC.clone(s.ev),
      players: s.players.map(function (p, i) {
        return {
          name: p.name,
          bot: p.bot,
          n: p.hand.length,
          hand: i === seat ? p.hand.slice() : null,
          ready: p.ready,
          out: isOut(s, i),
          place: s.finished.indexOf(i) + 1,   // 0 = noch im Spiel
          role: roleOf(s, i),
          done: !!(s.done && s.done[i])
        };
      }),
      my: validSeat(s, seat) ? options(s, seat) : null
    };
  }

  /* ---------- Bots und Zeitablauf ---------- */
  function value(s, c) { return rank(c) + (suit(c) === s.trump ? 20 : 0); }
  function lowest(s, cards) { return KC.minBy(cards, function (c) { return value(s, c); }); }
  /* Gierige Verteidigung: teuerste Angriffskarte zuerst mit der billigsten passenden Karte. null = geht nicht. */
  function defensePlan(s, hand) {
    var open = openCards(s).sort(function (x, y) { return value(s, y) - value(s, x); }), left = hand.slice();
    var plan = open.map(function (on) {
      var c = lowest(s, left.filter(function (x) { return beats(s.trump, x, on); }));
      if (c) removeCard(left, c);
      return { card: c, on: on };
    });
    return plan.every(function (x) { return x.card; }) ? plan : null;
  }
  /* Eröffnungskarte im Sicherheitsnetz (der Host kennt alle Hände): die billigste Karte, die der Verteidiger
   * schlagen KANN – dann endet der Durchgang mit Bita und Karten verlassen das Spiel. Sonst die billigste Karte,
   * die der nächste aktive Spieler nach dem Verteidiger schlagen kann (dann der übernächste …): Nach dem Aufnehmen
   * wandern die Karten genau in diese Richtung weiter. Kann niemand eine Karte des Eröffners schlagen, wechselt die
   * Karte mit jedem eigenen Angriff (floor(stall / aktive Spieler)) durch die nach Wert sortierte Hand.
   * Mit „immer die niedrigste Karte“ konnte das Netz selbst ewig laufen (z. B. 3 Spieler, kein Trumpf mehr). */
  function safeOpener(s, hand) {
    var n = s.players.length, q = s.defender;
    for (var i = 0; i < n; i++) {
      if (q === s.attacker) break;
      var h = s.players[q].hand;
      var ok = hand.filter(function (c) { return h.some(function (d) { return beats(s.trump, d, c); }); });
      if (ok.length) return lowest(s, ok);
      q = nextActive(s, q);
    }
    var all = hand.slice().sort(function (x, y) { return value(s, x) - value(s, y) || (x < y ? -1 : x > y ? 1 : 0); });
    return all[Math.floor((s.stall || 0) / activeCount(s)) % all.length];
  }
  /* Zug im Sicherheitsnetz (deterministisch, kein Zufall) für einen Platz auf der Uhr: Der Eröffner legt eine Karte, die
   * der Verteidiger schlagen kann (safeOpener), Angreifer legen nie nach, und der Verteidiger schlägt, wenn er ALLE
   * offenen Karten schlagen kann (billigste Karten zuerst), sonst nimmt er auf. */
  function safeAction(s, seat) {
    var hand = s.players[seat].hand;
    if (!s.table.length) return { t: 'attack', cards: [safeOpener(s, hand)] };
    if (seat !== s.defender) return { t: 'done' };
    var plan = defensePlan(s, hand);
    return plan ? { t: 'beat', card: plan[0].card, on: plan[0].on } : { t: 'take' };
  }

  /* Einfacher Bot (deterministisch; rng wird nicht gebraucht). Gibt null zurück, wenn dieser Platz gerade nichts
   * tun will/muss. */
  function botAction(s, seat) {
    if (s.phase !== 'play' || !validSeat(s, seat) || isOut(s, seat)) return null;
    var inClock = clockSeats(s).indexOf(seat) >= 0;
    if (stalled(s)) return inClock ? safeAction(s, seat) : null;
    if (!inClock && !joinNow(s)) return null;
    var p = s.players[seat], o = options(s, seat);
    var stockEmpty = !s.stock.length;

    if (o.canAttack) {
      var c = lowest(s, p.hand);
      var group = suit(c) !== s.trump && (rank(c) <= 10 || stockEmpty)
        ? p.hand.filter(function (x) { return rank(x) === rank(c) && suit(x) !== s.trump; }) : [c];
      return { t: 'attack', cards: group.slice(0, o.maxAttack) };
    }

    if (seat === s.defender) {
      if (o.canTransfer.length && (s.stall || 0) < stallLimit(s)) {
        var tcard = lowest(s, o.canTransfer);
        if (suit(tcard) !== s.trump) return { t: 'transfer', card: tcard };
      }
      var plan = defensePlan(s, p.hand);
      if (!plan) return { t: 'take' };
      if (!stockEmpty) {
        // Früh im Spiel keine hohen Trümpfe verschwenden: lieber aufnehmen.
        var trumps = plan.filter(function (x) { return suit(x.card) === s.trump; });
        var expensive = trumps.some(function (x) { return rank(x.card) >= 12; });
        if (s.stock.length > s.players.length && (expensive || trumps.length > 1)) return { t: 'take' };
      }
      return { t: 'beat', card: plan[0].card, on: plan[0].on };
    }

    if (o.canThrow) {
      var cand = o.throwable.filter(function (x) {
        if (suit(x) !== s.trump) return rank(x) <= 11 || stockEmpty;
        return stockEmpty && rank(x) <= 9;
      });
      if (cand.length) return { t: 'throw', cards: [lowest(s, cand)] };
    }
    return o.canDone ? { t: 'done' } : null;
  }
  /* Sitze, deren Bot jetzt etwas tun könnte (für net.js): die Sitze auf der Uhr und – mit joinIn – alle, die sofort
   * mit angreifen dürfen. Nach einem Angriff, Schlagen oder Schieben kommen die Mitangreifer zuerst, nach einem
   * Nachlegen der Verteidiger: so wechseln sich Bots ab, statt dass einer alles auf einmal erledigt. */
  function botSeats(s) {
    var cl = clockSeats(s);
    if (!joinNow(s) || stalled(s)) return cl;
    var extra = ring(s).filter(function (c) { return c !== s.defender && !isOut(s, c); });
    return s.ev && s.ev.t === 'throw' ? cl.concat(extra) : extra.concat(cl);
  }

  /* Zug bei Zeitablauf: Verteidiger nimmt, Angreifer sind fertig, der Eröffner legt seine niedrigste Karte
   * (Nicht-Trumpf bevorzugt); im Sicherheitsnetz (stalled) gilt safeAction. Nur für Plätze auf der Uhr, sonst null. */
  function autoAction(s, seat) {
    if (clockSeats(s).indexOf(seat) < 0) return null;
    if (stalled(s)) return safeAction(s, seat);
    if (!s.table.length) return { t: 'attack', cards: [lowest(s, s.players[seat].hand)] };
    return { t: seat === s.defender ? 'take' : 'done' };
  }

  /* Keine Tauschphase – nur der Vollständigkeit halber (gleiche Schnittstelle wie KarmaEngine). */
  function startPlay() { return fail('Keine Tauschphase'); }

  return {
    id: 'durak',
    MAX_PLAYERS: MAX_PLAYERS, DECK_OPTS: DECK_OPTS,
    rank: rank, suit: suit, isJoker: none, isRedJoker: none, isBlackJoker: none,
    fullDeck: fullDeck, deckFor: deckFor, maxPlayers: maxPlayers,
    createGame: createGame, applyAction: applyAction, viewFor: viewFor, options: options,
    legalActions: legalActions, clockSeats: clockSeats, botSeats: botSeats, botAction: botAction, autoAction: autoAction,
    startPlay: startPlay, beats: beats, cap: cap, room: room, unbeaten: unbeaten, isOut: isOut,
    openCards: openCards, tableCards: tableCards, ranksOf: ranksOf, activeCount: activeCount, stalled: stalled, joinNow: joinNow
  };
});
