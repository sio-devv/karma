/* Karma – Raum-Logik (Host/Mitspieler) über einen austauschbaren Transport.
 *
 * Ein Gerät ist Host und führt den Spielstand (KarmaEngine). Mitspieler schicken Aktionen,
 * der Host schickt jedem seine eigene Sicht zurück. Alle Nachrichten gelten als verlierbar:
 *  - Mitspieler wiederholen Aktionen, bis der Host sie bestätigt (ack).
 *  - Mitspieler pingen mit ihrer Versionsnummer (und den Spielen, die ihr Gerät kennt); weicht sie ab, schickt der Host den Stand neu.
 *
 * Transport-Schnittstelle (KarmaNet.transports[kind](roomCode) liefert so ein Objekt):
 *   start()                 verbinden (und bei Abbruch selbstständig neu verbinden)
 *   subscribe(chan)         Kanal abonnieren ('h' oder 'p/<pid>'); vor oder nach start() erlaubt
 *   publish(chan, obj)      JSON-Objekt senden, best effort; nie an sich selbst zustellen
 *   kick()                  Verbindung prüfen / sofort neu verbinden (z. B. nach App-Wechsel)
 *   close()                 alles beenden
 *   onMessage(chan, obj)    wird vom Transport aufgerufen (Duplikate bereits entfernt)
 *   onStatus(online)        wird vom Transport aufgerufen, wenn sich die Verbindung ändert
 */
(function (root, factory) {
  var api = factory(root, root.KarmaCards || require('./cards.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.KarmaNet = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root, KC) {
  'use strict';

  var CODE_ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var ID_ALPHA = 'abcdefghijklmnopqrstuvwxyz0123456789';
  var STORE_KEY = 'karma.session.v1';
  var MAX_AGE = 12 * 3600 * 1000;
  var BOT_NAMES = ['Bot Ada', 'Bot Ben', 'Bot Cleo', 'Bot Dino', 'Bot Elli', 'Bot Finn', 'Bot Gina', 'Bot Hugo', 'Bot Ida', 'Bot Jo', 'Bot Kim'];
  var MAX_PLAYERS = 12;
  var AI_LEVELS = ['schwach', 'mittel', 'stark'];   // Stärke der Bots (src/bots.js), wählt der Host
  /* x, wenn es in der Liste steht, sonst `other` */
  function oneOf(list, x, other) { return list.indexOf(x) >= 0 ? x : other; }
  function aiOf(x) { return oneOf(AI_LEVELS, x, 'mittel'); }
  var TURN_SECS = [20, 30, 50];       // Zugzeit in s, die der Host wählen kann (ohne Wahl gilt T.turn)
  /* Spiele im Raum: Höchstzahl Spieler, Deck-Wahl des Hosts (decksNow: was dann gelten kann) und wer anfangen kann
   * ("Wer fängt an?", der erste Eintrag ist die Vorgabe des Spiels). Die Vorgabe ist KARMA – alte Hosts schicken kein
   * Spiel mit.
   *  turns:   Zugzeiten, die der Host wählen kann
   *  loser:   das Spiel hat einen Verlierer, der gezählt und markiert wird (Strichliste = Niederlagen, room.lastDurak:
   *           Mütze/Teeglas bei Durak, Verlaufsstreifen der letzten Verlierer)
   *  winMark: der Sieger wird markiert (Naurang: Rosette, room.lastWin, Verlaufsstreifen der letzten Sieger)
   *  noLoser: wie die Runde ohne Verlierer beginnt ('trump' bei Durak, sonst ausgelost)
   *  after1:  der Regelkern rechnet bei startBy 'after' selbst einen Sitz weiter (dann kommt der Verlierer mit)
   *  rotate:  'after' heißt „reihum“ und folgt Spielern, nicht Sitzen (Naurang, siehe nextStarter)
   *  swap:    Tauschphase vor der Runde (nur KARMA: holdStart); early: Revanche schon, wenn der Sieger feststeht
   *  elf:     Schalter „elfte Karte“ (Naurang): der Startspieler bekommt eine Karte mehr und legt zuerst ab */
  var GAMES = {
    karma: { max: 12, decks: ['auto', 1, 1.5, 2], decksNow: [1, 1.5, 2], start: ['loser', 'after', 'random', 'set'], turns: TURN_SECS, swap: true, early: true },
    durak: { max: 8, decks: ['auto', 36, 52], decksNow: [36, 52], start: ['loser', 'after', 'random', 'set', 'trump'], turns: TURN_SECS, loser: true, noLoser: 'trump', after1: true },
    naurang: { max: 3, decks: ['auto'], decksNow: [1], start: ['after', 'random', 'set'], turns: TURN_SECS, winMark: true, rotate: true, elf: true }
  };
  var TALLY = ['wins', 'durak', 'loss'];   // 'loss' schicken nur ältere Hosts
  /* Emoji-Reaktionen (DESIGN.md 7): sechs feste, kein Freitext. Index = k in {t:'emo', k, to}. */
  var EMOJI = ['\uD83D\uDE02', '\uD83D\uDC4F', '\uD83D\uDD25', '\uD83D\uDE31', '\uD83D\uDC22', '\uD83C\uDF75'];
  var AGAIN_SOLO = 450;   // Revanche allein unter Bots: kurzer Takt statt Countdown
  var EMO_BURST = 3;   // Token-Eimer je Spieler: 3 auf einmal, dann eine je T.emo
  var HISTORY = 10;    // Verlaufsstreifen: die letzten 10 Verlierer (Durak) bzw. Sieger (Naurang)
  /* Welche Spiele ein Gerät kennt (hello.games). Ältere Apps schicken die Liste nicht – sie kennen nur KARMA und
   * würden ein Naurang-/Durak-Bild in den KARMA-Tisch füttern (cleanRoom macht aus Unbekanntem 'karma'). */
  function knownGames(m) {
    if (!m || !Array.isArray(m.games)) return ['karma'];
    return m.games.filter(function (g) { return typeof g === 'string' && g.length < 20; }).slice(0, 20);
  }
  function gameOf(x) { return typeof x === 'string' && Object.prototype.hasOwnProperty.call(GAMES, x) ? x : 'karma'; }
  /* Regelkern je Spiel – erst bei Bedarf nachschlagen: DurakEngine & Co. können nach net.js geladen werden oder fehlen. */
  var ENGINE_NAME = { karma: 'KarmaEngine', durak: 'DurakEngine', naurang: 'NaurangEngine' };
  /* Takt der Bots (ms bis zur nächsten Bot-Aktion nach dem Ereignis ev). Alle Werte skalieren mit T.bot (Vorgabe 900 ms).
   *  KARMA/Durak: T.bot, nach Joker, Konter, Aufnehmen, Schieben und Bito 1,7-fach (die Meldung soll lesbar bleiben).
   *  Naurang: Menschen-Tempo – Holen → Ablegen T.bot, neuer Zug 1,2-fach, Hand komplett → „Fertig“ 1,6-fach,
   *           nach dem Austeilen 1,9-fach (die Hand sortiert sich erst). */
  var SLOW_EV = ['pickup', 'flipfail', 'take', 'took', 'transfer', 'bita'];
  function botDelay(game, ev) {
    var t = ev && ev.t, fx = ev && ev.fx || [], f = 1;
    if (game === 'naurang') f = t === 'deal' ? 1.9 : t !== 'discard' ? 1 : ev.complete ? 1.6 : 1.2;
    else if (SLOW_EV.indexOf(t) >= 0 || fx.indexOf('joker') >= 0 || fx.indexOf('counter') >= 0) f = 1.7;
    return Math.round(T.bot * f);
  }
  /* Zeiten in ms – in Tests überschreibbar */
  var T = { tick: 400, ping: 3000, hostDead: 10000, playerDead: 10000, resend: 1200, hello: 1500, joinTimeout: 9000, bot: 900, sweep: 2000,
    turn: 50000,    // Zeit pro Zug; danach zieht der Host automatisch (0 = kein Zeitlimit)
    finish: 7000,   // Naurang: Hand komplett, nur noch „Fertig“ möglich – so lange, dann drückt die Automatik
    swap: 60000,    // Zeit für die Tauschphase; danach beginnt die Runde, auch wenn nicht alle bereit sind (0 = kein Limit)
    start: 3000,    // sind alle bereit: so lange kann man „Bereit“ noch zurücknehmen (0 = Runde beginnt sofort)
    mix: true,      // Plätze nach jeder Runde mischen, solange der Host nichts anderes einstellt
    emo: 1500,      // Reaktionen: so oft gibt es eine neue (Token-Eimer, höchstens EMO_BURST auf einmal)
    botEmo: 900,    // Reaktionen der Bots: frühestens so lange nach dem Ereignis (plus Zufall bis 1,5×)
    dirBeat: 4000,  // Aushang: so oft meldet der Host seinen Raum
    dirGone: 11000, // Aushang: so lange ohne Meldung, dann gilt ein Raum als geschlossen
    dirWait: 2500 };// Aushang: so lange nach dem Verbinden gilt die Liste noch als „wird gesucht“

  function randomBytes(n) { return crypto.getRandomValues(new Uint8Array(n)); }
  function randId(len, alpha) {
    alpha = alpha || ID_ALPHA;
    return Array.from(randomBytes(len), function (b) { return alpha.charAt(b % alpha.length); }).join('');
  }
  function normalizeCode(str) {
    return String(str || '').toUpperCase().replace(new RegExp('[^' + CODE_ALPHA + ']', 'g'), '').slice(0, 5);
  }
  function cleanName(n) {
    n = (typeof n === 'string' || typeof n === 'number' ? String(n) : '').replace(/\s+/g, ' ').trim().slice(0, 14);
    return n || 'Spieler';
  }

  /* Rückruf der Oberfläche: Fehler dort dürfen die Raum-Logik nicht anhalten */
  function safeCall(fn, a, b) {
    try { fn(a, b); } catch (e) { console.error(e); }
  }
  /* Verbindung schließen, ohne noch etwas zu melden. delay (ms): kurz offen lassen, damit ein Abschied noch rausgeht */
  function closeTransport(t, delay) {
    t.onMessage = null; t.onStatus = null;
    function close() { try { t.close(); } catch (e) {} }
    if (delay) setTimeout(close, delay); else close();
  }

  var transports = {};

  /* In-Process-Bus für Tests (Node). drop = Verlustrate 0..1, delay = ms. */
  var memBus = { rooms: {}, drop: 0, delay: 0 };
  transports.mem = function (code) {
    var t = { onMessage: null, onStatus: null }, subs = {}, open = false;
    t.start = function () {
      (memBus.rooms[code] = memBus.rooms[code] || []).push(t);
      open = true;
      setTimeout(function () { if (open && t.onStatus) t.onStatus(true); }, 0);
    };
    t.subscribe = function (ch) { subs[ch] = true; };
    t._has = function (ch) { return open && subs[ch]; };
    t._deliver = function (ch, data) { if (open && t.onMessage) t.onMessage(ch, JSON.parse(data)); };
    t.publish = function (ch, obj) {
      if (!open) return;
      var data = JSON.stringify(obj);
      (memBus.rooms[code] || []).forEach(function (o) {
        if (o === t || !o._has(ch)) return;
        if (memBus.drop && Math.random() < memBus.drop) return;
        setTimeout(function () { o._deliver(ch, data); }, memBus.delay);
      });
    };
    t.kick = function () {};
    t.close = function () {
      open = false;
      var list = memBus.rooms[code] || [], i = list.indexOf(t);
      if (i >= 0) list.splice(i, 1);
    };
    return t;
  };

  /* BroadcastChannel: mehrere Tabs desselben Browsers, ohne Internet (zum lokalen Testen). */
  transports.bc = function (code) {
    var t = { onMessage: null, onStatus: null }, subs = {}, bc = null;
    t.start = function () {
      bc = new BroadcastChannel('karma-room-' + code);
      bc.onmessage = function (e) {
        var m = e.data;
        if (m && subs[m.ch] && t.onMessage) t.onMessage(m.ch, JSON.parse(m.d));
      };
      setTimeout(function () { if (bc && t.onStatus) t.onStatus(true); }, 0);
    };
    t.subscribe = function (ch) { subs[ch] = true; };
    t.publish = function (ch, obj) { if (bc) bc.postMessage({ ch: ch, d: JSON.stringify(obj) }); };
    t.kick = function () {};
    t.close = function () { if (bc) { bc.close(); bc = null; } };
    return t;
  };

  /* Designs: Alle Tische und alle Kartensätze sind in jedem Spiel wählbar (DESIGN_ALL, jedes genau einmal). Je Spiel
   * gibt es nur noch eine Vorgabe (DESIGN_FIRST) – sie gilt, solange der Host nichts gewählt hat. DESIGNS[spiel] ist
   * dieselbe Liste mit der Vorgabe des Spiels an erster Stelle. Drachen und Kaschi stammen vom früheren Spiel Tartib. */
  var DESIGN_ALL = {
    table: ['stahl', 'hof', 'nacht', 'boss', 'datscha', 'teehaus', 'suzani', 'drachen', 'ruhig', 'dunkel'],
    cards: ['stift', 'schwarz', 'tattoo', 'hood', 'lubok', 'miniatur', 'lapis', 'kaschi', 'klassik', 'onyx']
  };
  var DESIGN_FIRST = { karma: ['stahl', 'stift'], durak: ['datscha', 'lubok'], naurang: ['suzani', 'lapis'] };
  var DESIGNS = {};
  Object.keys(DESIGN_FIRST).forEach(function (g) {
    DESIGNS[g] = {};
    ['table', 'cards'].forEach(function (k, i) {
      var first = DESIGN_FIRST[g][i];
      DESIGNS[g][k] = [first].concat(DESIGN_ALL[k].filter(function (n) { return n !== first; }));
    });
  });
  /* Kennt das Spiel das Design (heute: jedes bekannte)? Sonst gilt die Vorgabe des Spiels. kind = 'table' | 'cards' */
  function designFor(game, kind, name) { return oneOf(DESIGN_ALL[kind], name, DESIGNS[game][kind][0]); }
  var START_NOW = ['', 'loser', 'after', 'set', 'random', 'trump'];
  function seatOr(x, max) { return KC.isIndex(x, max) ? x : -1; }
  /* Gemeldete Höchstzahl Spieler: 2 bis G.max, sonst G.max */
  function maxOr(x, G) { return KC.isIndex(x, G.max + 1) && x >= 2 ? x : G.max; }
  /* Was vom Host kommt, wird nur in bekannter Form übernommen. */
  function cleanRoom(r) {
    if (!r || typeof r !== 'object') return null;
    var game = gameOf(r.game), G = GAMES[game];
    return {
      game: game,
      table: designFor(game, 'table', r.table),
      cards: designFor(game, 'cards', r.cards),
      wins: Array.isArray(r.wins) ? r.wins.slice(0, MAX_PLAYERS).map(function (n) { return typeof n === 'number' && n > 0 ? Math.min(999, n | 0) : 0; }) : [],
      tallyKind: oneOf(TALLY, r.tallyKind, 'wins'),
      decks: oneOf(G.decks, r.decks, 'auto'),
      decksNow: oneOf(G.decksNow, r.decksNow, G.decksNow[0]),
      start: oneOf(G.start, r.start, G.start[0]),
      startSeat: seatOr(r.startSeat, G.max),
      startNow: oneOf(START_NOW, r.startNow, ''),
      elf: r.elf !== false,
      ai: oneOf(AI_LEVELS, r.ai, 'schwach'),   // ältere Hosts kennen nur den einfachen Bot
      max: maxOr(r.max, G),
      mix: r.mix !== false,
      joinIn: r.joinIn === true,
      turn: typeof r.turn === 'number' && r.turn >= 0 && r.turn <= 600 ? r.turn : 50,
      lastDurak: seatOr(r.lastDurak, G.max),
      lastWin: seatOr(r.lastWin, G.max),
      history: Array.isArray(r.history) ? r.history.slice(-HISTORY).map(function (x) { return seatOr(x, G.max); }) : [],
      again: Array.isArray(r.again) ? r.again.slice(0, G.max).map(function (x) { return x === true; }) : []
    };
  }
  /* Neue Sitzordnung für die nächste Runde. ids = bisherige Reihenfolge im Kreis. Gesucht ist eine
   * Reihenfolge, in der möglichst niemand denselben Nachbarn behält: derselbe Hintermann zählt doppelt,
   * derselbe Nachbar auf der anderen Seite einfach. Zu zweit gibt es nichts zu mischen, zu dritt nur die
   * umgekehrte Richtung, ab fünf geht es meist ganz ohne alte Nachbarn. Sitz 0 bleibt, wo er ist (der Kreis
   * wird nur gedreht) – am Tisch zählt allein, wer neben wem sitzt. */
  function mixOrder(ids, rand) {
    var n = ids.length, next = {}, prev = {}, best = null, bestSc = Infinity;
    if (n < 3) return ids.slice();
    ids.forEach(function (id, i) { next[id] = ids[(i + 1) % n]; prev[id] = ids[(i + n - 1) % n]; });
    function score(a) {
      return a.reduce(function (sc, id, i) {
        var nx = a[(i + 1) % n];
        return sc + (next[id] === nx ? 2 : prev[id] === nx ? 1 : 0);
      }, 0);
    }
    for (var k = 0; k < 400 && bestSc > 0; k++) {
      var a = [ids[0]].concat(KC.shuffle(ids.slice(1), rand)), sc = score(a);
      if (sc < bestSc) { best = a; bestSc = sc; }
    }
    return best;
  }
  /* ---------- Aushang: Liste der offenen Räume ----------
   * Jeder Host meldet seinen Raum auf einem festen, allen bekannten Kanal: Code, Name des Hosts, Zahl der
   * Spieler und ob gerade gespielt wird. Die Startseite hört dort zu und zeigt die Liste. Es gibt keinen
   * Server, der sich etwas merkt: Der Host meldet sich alle T.dirBeat neu und sofort, wenn jemand fragt
   * (Kanal 'q'); bleibt die Meldung T.dirGone lang aus, verschwindet der Raum aus der Liste.
   * Der Kanal ist nicht geheim – wer die Seite kennt, sieht die Räume und kann beitreten. So gewollt. */
  var DIR_CODE = '#karma-aushang-1';   // kein gültiger Raumcode: kann mit keinem Raum zusammenfallen
  var DIR_OPTS = { max: 3 };           // für den Aushang reichen drei der Relays
  function cleanEntry(m) {
    if (!m || typeof m !== 'object') return null;
    var code = normalizeCode(m.code), n = m.n | 0, game = gameOf(m.game);
    if (code.length !== 5 || code !== m.code) return null;
    if (m.gone) return { code: code, gone: true };
    var max = maxOr(m.max, GAMES[game]);
    if (n < 1 || n > max) return null;
    return { code: code, host: cleanName(m.host), n: n, max: max, state: m.st === 'game' ? 'game' : 'lobby', game: game };
  }
  /* opts: { transport: 'mqtt'|'bc'|'mem', onChange({searching, rooms: [{code, host, n, max, state, game}]}),
   *         seed: rooms einer früheren Liste (optional) }
   * game: 'karma' | 'durak' | 'naurang' (alte Hosts melden kein Spiel: 'karma'); max meldet der Host, sonst
   *       die Höchstzahl des Spiels.
   * seed: Kommt die Seite aus dem Hintergrund zurück, startet die App den Aushang neu und gibt die zuletzt gezeigte
   *       Liste mit. Diese Räume stehen sofort wieder da (keine Leer-Zeichnung, kein Aus- und Einblenden); wer sich
   *       nicht binnen T.dirWait nach dem Verbinden erneut meldet, fällt heraus – spätestens nach T.dirGone.
   * Liefert { close(), kick() }. rooms: Lobbys zuerst, dann nach Name. */
  function watchRooms(opts) {
    opts = opts || {};
    var make = transports[opts.transport || 'mqtt'], onChange = opts.onChange || function () {};
    if (!make) throw new Error('Unbekannter Transport: ' + opts.transport);
    var tr = make(DIR_CODE, DIR_OPTS), rooms = {}, closed = false, since = 0, last = '';
    (opts.seed || []).forEach(function (r) {
      var e = r && cleanEntry({ code: r.code, host: r.host, n: r.n, st: r.state, game: r.game, max: r.max });
      if (e && !e.gone) rooms[e.code] = { e: e, seen: Date.now(), seed: true };
    });
    function report() {
      if (closed) return;
      var now = Date.now(), list = [];
      for (var c in rooms) {
        var x = rooms[c];
        if (now - x.seen > T.dirGone || (x.seed && since && now - since > T.dirWait)) delete rooms[c]; else list.push(x.e);
      }
      list.sort(function (a, b) {
        return (a.state === 'game') - (b.state === 'game') || (a.host < b.host ? -1 : a.host > b.host ? 1 : 0) || (a.code < b.code ? -1 : 1);
      });
      var out = { searching: !since || (!list.length && now - since < T.dirWait), rooms: list }, key = JSON.stringify(out);
      if (key === last) return;
      last = key;
      safeCall(onChange, out);
    }
    tr.onMessage = function (ch, m) {
      var e = ch === 'r' ? cleanEntry(m) : null;
      if (!e) return;
      if (e.gone) delete rooms[e.code]; else rooms[e.code] = { e: e, seen: Date.now() };
      report();
    };
    tr.onStatus = function (on) {
      if (!on || closed) return;
      if (!since) since = Date.now();
      tr.publish('q', { t: 'who' });
      report();
    };
    tr.subscribe('r');
    tr.start();
    var timer = setInterval(report, 1000);
    return {
      close: function () {
        if (closed) return;
        closed = true;
        clearInterval(timer);
        closeTransport(tr);
      },
      kick: function () { if (!closed) { tr.kick(); tr.publish('q', { t: 'who' }); } }
    };
  }

  function idleSnap() {
    return { stage: 'idle', error: null, code: null, isHost: false, seat: -1, conn: 'offline', hostOnline: false, pending: 0, lobby: null, view: null, room: null };
  }

  /* opts: { engine (ersetzt den KARMA-Regelkern, für Tests), engines: {karma, durak} (ersetzt einzelne Regelkerne),
   *         storage (localStorage-artig, optional), transport: 'mqtt'|'bc'|'mem', onUpdate(snap),
   *         announce: true = als Host den Raum im Aushang melden (siehe watchRooms) }
   *
   * snap = {
   *   stage: 'idle' | 'connecting' | 'lobby' | 'game' | 'error',
   *   error: null | 'not-found' (Raum antwortet nicht – es wird weiter versucht) |
   *          'full' | 'running' | 'kicked' | 'closed' | 'unknown' |
   *          'update' (das Gerät kennt das Spiel im Raum nicht – ältere App-Version: neu laden),
   *   code, isHost, seat,
   *   conn: 'offline' | 'connecting' | 'online'     eigene Verbindung zum Relay
   *   hostOnline: bool                              Host antwortet (für den Host immer true)
   *   pending: Anzahl noch unbestätigter eigener Aktionen
   *   lobby: { starter, players: [{name, bot, auto, online, left, old, idle}] }   Sitzreihenfolge = Uhrzeigersinn
   *          starter: Sitz, der die nächste Runde beginnt (nach room.start), sonst -1 (wird ausgelost, Trumpf entscheidet
   *                   oder steht erst nach dem Mischen der Plätze fest)
   *          old, idle (nur wenn wahr gesetzt): Gerät kennt nicht alle Spiele (ältere App) bzw. abwesend – nach zwei
   *                   Zügen in Folge mit Zeitablauf spielt ein Bot für ihn
   *   view: viewFor(...) des Regelkerns (KarmaEngine bzw. DurakEngine) oder null (in der Lobby)
   *   room: { game: 'karma'|'durak'|'naurang' (welches Spiel der Raum spielt; wechseln nur in der Lobby),
   *           table, cards, wins: [Striche je Sitz],  Design (stellt der Host ein, gilt für alle) und Strichliste
   *           tallyKind: 'wins' (KARMA, Naurang: Siege) | 'durak' (Durak: wie oft jemand Durak war),
   *           decks: Wahl des Hosts – KARMA 'auto'|1|1.5|2, Durak 'auto'|36|52, Naurang immer 'auto' (1 Deck),
   *           decksNow: was gerade gilt bzw. bei dieser Spielerzahl gelten würde – Durak 36|52, sonst 1|1.5|2,
   *           elf: Naurang: der Startspieler bekommt eine Karte mehr (andere Spiele: true, ohne Bedeutung),
   *           start: 'loser'|'after'|'random'|'set' (+ 'trump' bei Durak; Naurang ohne 'loser', 'after' = reihum) –
   *                  „Wer fängt an?“,
   *           startSeat: bei start 'set' der gewählte Sitz, sonst -1,
   *           startNow: wie die nächste Runde tatsächlich beginnt – wie start, außer es gibt (noch) keinen Verlierer bzw. der
   *                     gewählte Spieler ist weg: dann 'random' (KARMA) oder 'trump' (Durak); '' während einer Partie.
   *                     lobby.starter -1 mit startNow 'after' heißt: steht erst nach dem Mischen der Plätze fest,
   *           max: Höchstzahl Spieler (KARMA 12, Durak 8, Naurang 3),
   *           mix: bool (Plätze nach jeder Runde mischen), turn: Sekunden pro Zug (0 = kein Limit),
   *           lastDurak: Spiele mit Verlierer (Durak): Sitz dessen, der zuletzt verloren hat (Mütze/Teeglas
   *                      bleiben bis zum nächsten Verlierer), sonst -1,
   *           lastWin: Naurang: Sitz des letzten Siegers (Rosette bis zum nächsten Sieger), sonst -1,
   *           history: Durak: die letzten 10 Verlierer, Naurang: die letzten 10 Sieger (Sitze, ältester zuerst;
   *                    -1 = hat den Raum verlassen), KARMA [],
   *           again: nach einer Partie (phase 'over'): je Sitz, ob er für die Revanche bereit ist (Bots, Abwesende und
   *                  Spieler, für die ein Bot spielt, zählen als bereit); sonst []. Sind alle bereit, läuft ein
   *                  Countdown (clock.kind 'again', T.start), danach beginnt die Revanche. Bereit melden: act({t:'again', on}) }
   * }
   *
   * opts.onEmo({from, k, to}): Emoji-Reaktion eines anderen Spielers (from = Sitz, k = 0..5 siehe EMOJI, to = Sitz
   * oder -1 = steigt über dem eigenen Platz auf). Eigene Reaktionen (session.emo) zeigt die Oberfläche sofort selbst.
   */
  function createSession(opts) {
    opts = opts || {};
    /* Regelkern eines Spiels, null wenn er fehlt. E = der des laufenden Spiels (siehe useGame) */
    function engineFor(game) {
      return opts.engines && opts.engines[game] || game === 'karma' && opts.engine || root[ENGINE_NAME[game]] || null;
    }
    var E = engineFor('karma');
    var store = opts.storage || null;
    var kind = opts.transport || 'mqtt';
    var onUpdate = opts.onUpdate || function () {};
    var onEmo = opts.onEmo || function () {};
    var dir = null, dirTimer = null, dirSoon = null, dirLast = '';   // Host: Verbindung zum Aushang

    var tr = null, online = false, tickTimer = null, botTimer = null;
    var clock = null, clockTimer = null;   // Host: laufendes Zeitlimit {key, base, swapEnd, end, total, kind: 'turn'|'rush'|'swap'|'start'|'again'}
    /* H = Zustand als Host, C = als Gast; höchstens eins davon ist gesetzt */
    var H = null;   // {code, epoch, ver, players:[{pid,name,bot,local,auto,left,online,seen,ack}], kicked:[pid], game}
    var C = null;   // {code, pid, name, epoch, ver, got, seat, lobby, view, error, pending, seq, started, hostSeen, nextPing, nextHello, nextResend, hostOnline}
    var session = { snap: idleSnap() };

    function buildSnap() {
      var s = idleSnap();
      if (H) {
        s.stage = H.game ? 'game' : 'lobby';
        s.code = H.code; s.isHost = true; s.seat = 0;
        s.conn = online ? 'online' : 'connecting';
        s.hostOnline = true;
        s.lobby = lobbyInfo();
        s.view = H.game ? E.viewFor(H.game, 0) : null;
        s.room = roomInfo();
      } else if (C) {
        s.code = C.code; s.seat = C.seat;
        s.conn = online ? 'online' : 'connecting';
        s.error = C.error;
        if (C.errInfo) s.errInfo = C.errInfo;   // 'full': {max}
        s.pending = C.pending.length;
        if (C.error && C.error !== 'not-found') s.stage = 'error';
        else if (!C.got) s.stage = 'connecting';
        else {
          s.stage = C.view ? 'game' : 'lobby';
          s.hostOnline = C.hostOnline;
          s.lobby = C.lobby; s.view = C.view; s.room = C.room || null;
        }
      }
      return s;
    }
    function emit() {
      session.snap = buildSnap();
      safeCall(onUpdate, session.snap);
    }

    function save() {
      if (!store) return;
      var now = Date.now();
      try {
        store.setItem(STORE_KEY, JSON.stringify(H ? { role: 'host', at: now, H: H } : { role: 'client', at: now, code: C.code, pid: C.pid, name: C.name }));
      } catch (e) { /* Speicher voll oder gesperrt: Spiel läuft trotzdem weiter */ }
    }
    /* Nur löschen, was zu dieser Sitzung gehört (ein zweiter Tab kann denselben Speicher nutzen). */
    function forget() {
      if (!store) return;
      try {
        var cur = JSON.parse(store.getItem(STORE_KEY) || 'null');
        if (!cur || (H ? cur.H && cur.H.epoch === H.epoch : !C || cur.pid === C.pid)) store.removeItem(STORE_KEY);
      } catch (e) { try { store.removeItem(STORE_KEY); } catch (e2) {} }
    }

    function openTransport(code, chan, onMsg) {
      var make = transports[kind];
      if (!make) throw new Error('Unbekannter Transport: ' + kind);
      online = false;
      tr = make(code);
      tr.onMessage = function (ch, m) {
        try { onMsg(ch, m); } catch (e) { console.error('Karma: Nachricht verworfen', e); }
      };
      tr.onStatus = function (on) {
        if (on === online) return;
        online = on;
        if (on && C) clientNow();
        // Was der Host offline verschickt hat, ging verloren: nach dem Wiederverbinden allen den Stand schicken.
        if (on && H) sendAll();
        emit();
      };
      tr.subscribe(chan);
      tr.start();
      tickTimer = H ? setInterval(hostTick, T.sweep) : setInterval(clientTick, T.tick);
    }
    /* ---------- Host: Raum im Aushang melden ---------- */
    function dirEntry() {
      return { code: H.code, host: H.players[0].name, n: present().length, st: H.game ? 'game' : 'lobby', game: gameId(), max: maxNow() };
    }
    function dirSend() {
      var e = dirEntry();
      dirLast = JSON.stringify(e);
      dir.publish('r', e);
    }
    /* Nach einer Frage oder Änderung: gleich melden, aber mehrere Anlässe kurz hintereinander nur einmal. */
    function dirSendSoon() {
      if (!dir || dirSoon) return;
      dirSoon = setTimeout(function () { dirSoon = null; dirSend(); }, 150);
    }
    function dirOpen() {
      if (!opts.announce) return;
      dir = transports[kind](DIR_CODE, DIR_OPTS);
      dir.onMessage = function (ch) { if (ch === 'q') dirSendSoon(); };
      dir.onStatus = function (on) { if (on) dirSendSoon(); };
      dir.subscribe('q');
      dir.start();
      dirTimer = setInterval(dirSend, T.dirBeat);
    }
    function dirClose(bye) {
      clearInterval(dirTimer);
      clearTimeout(dirSoon);
      dirSoon = null;
      if (!dir) return;
      if (bye) dir.publish('r', { code: H.code, gone: true });
      closeTransport(dir, bye ? 300 : 0);
      dir = null; dirLast = '';
    }

    function teardown() {
      dirClose(false);
      clearInterval(tickTimer);
      clearTimeout(botTimer);
      clearTimeout(clockTimer);
      botTimer = clock = null;
      if (tr) closeTransport(tr);
      tr = null;
      online = false;
    }

    /* ---------- Host ---------- */

    function opt(name) { return (H.opts || {})[name]; }   // Einstellung des Hosts (undefined: nichts gewählt)
    function present() { return H.players.filter(function (p) { return !p.left; }); }
    function isGuest(p) { return !p.bot && !p.local; }
    function tell(pid, m) { if (tr) tr.publish('p/' + pid, m); }
    function lobbyInfo() {
      var starter = -1;
      if (!H.game) {
        var st = resolveStart(H.players);
        // „Sitz nach dem Verlierer“ steht erst fest, wenn die Plätze für die nächste Runde gemischt sind (reihum
        // bei Naurang folgt Spielern: der steht schon fest).
        starter = st.by === 'after' && !st.rot && willMix() ? -1 : st.seat;
      }
      return {
        starter: starter,
        players: H.players.map(function (p) {
          var o = { name: p.name, bot: !!p.bot, auto: !!p.auto, left: !!p.left, online: !!(p.bot || p.local || p.online) };
          if (oldDevice(p)) o.old = true;
          if (p.idle) o.idle = true;
          return o;
        })
      };
    }
    /* Design und Strichliste: gehören zum Raum, nicht zur Runde. */
    function roomInfo() {
      var d = H.design || {}, game = gameId(), G = GAMES[game], how = startOpt();
      return {
        game: game,
        table: designFor(game, 'table', d.table),
        cards: designFor(game, 'cards', d.cards),
        wins: H.players.map(function (p) { return p.wins | 0; }),
        tallyKind: G.loser ? 'durak' : 'wins',
        decks: decksOpt(),
        decksNow: H.game ? H.game.decks || G.decksNow[0] : decksNow(H.players.length),   // KARMA-Stände ohne decks: ein Deck
        start: how,
        startSeat: how === 'set' ? seatOfPid(H.players, opt('startPid')) : -1,
        startNow: H.game ? '' : resolveStart(H.players).by,
        elf: elfOn(),
        ai: aiNow(),
        max: maxNow(),
        mix: mixOn(),
        joinIn: game === 'durak' && !!opt('joinIn'),   // Durak „Mitangreifen“: alle dürfen sofort nachlegen
        turn: Math.round(turnMs() / 1000),
        lastDurak: G.loser ? seatOfPid(H.players, H.durakPid) : -1,   // wer zuletzt verloren hat (Mütze/Teeglas bis zum nächsten)
        lastWin: G.winMark ? seatOfPid(H.players, H.winPid) : -1,     // Naurang: Rosette des letzten Siegers
        history: G.loser || G.winMark ? (H.history || []).map(function (pid) { return seatOfPid(H.players, pid); }) : [],
        again: H.game && H.game.phase === 'over' ? H.players.map(againOf) : []
      };
    }
    function mixOn() { var m = opt('mix'); return !!(m == null ? T.mix : m); }
    /* Werden die Plätze vor der nächsten Runde gemischt? */
    function willMix() { return H.round > 0 && mixOn() && present().length >= 3; }
    /* Welches Spiel der Raum spielt ('karma' | 'durak' | 'naurang'); ohne Wahl KARMA. */
    function gameId() { return gameOf(opt('game')); }
    /* Ein Mitspieler, dessen Gerät das Spiel `game` (ohne Angabe: irgendeins) nicht kennt – eine ältere App */
    function oldDevice(p, game) {
      var kn = knownGames(p);
      return isGuest(p) && !p.left && (game ? [game] : Object.keys(GAMES)).some(function (g) { return kn.indexOf(g) < 0; });
    }
    function aiNow() { return aiOf(opt('ai')); }
    /* Zug eines Bots (auch für Abwesende): in der Stärke, die der Host gewählt hat. Fehlt bots.js, spielt der einfache Bot. */
    function botMove(g, i) {
      var B = root.KarmaBots;
      return B ? B.action(gameId(), E, g, i, aiNow()) : E.botAction(g, i);
    }
    function maxNow() { return GAMES[gameId()].max; }
    /* Naurang: bekommt der Startspieler eine Karte mehr? (Vorgabe ja; andere Spiele kennen den Schalter nicht) */
    function elfOn() { return opt('elf') !== false; }
    /* Regelkern passend zum Spiel des Raums einsetzen. Fehlt er (Durak & Co. nicht geladen), zurück zu KARMA. */
    function useGame() {
      E = engineFor(gameId());
      if (E) return;
      var start = opt('start'), was = GAMES[gameId()].start[0];
      H.opts = Object.assign({}, H.opts, { game: 'karma', decks: 'auto', start: start === was ? 'loser' : oneOf(GAMES.karma.start, start, 'loser') });
      H.game = null;
      E = engineFor('karma');
    }
    function decksOpt() { return oneOf(GAMES[gameId()].decks, opt('decks'), 'auto'); }
    /* Das Deck für n Spieler: die Wahl des Hosts, wenn sie reicht – sonst das kleinste, das reicht. */
    function decksNow(n) {
      var want = decksOpt();
      n = Math.max(2, n);
      if (E.deckFor) return E.deckFor(n, want);
      return want === 'auto' ? E.decksFor(n) : Math.max(want, E.decksFor(n));
    }
    /* „Wer fängt an?“ – Wahl des Hosts; ohne (gültige) Wahl die Vorgabe des Spiels (Verlierer, Naurang: reihum). */
    function startOpt() {
      var list = GAMES[gameId()].start;
      return oneOf(list, opt('start'), list[0]);
    }
    function seatOfPid(ps, pid) { return ps.findIndex(function (p) { return p.pid === pid && !p.left; }); }
    /* Startsitz für eine Runde mit der Sitzordnung ps: {seat (-1 = entscheidet der Regelkern), by, from (Sitz, von dem
     * aus gerechnet wurde)}.
     *  loser  – der Verlierer der letzten Runde (gemerkt über seine Spieler-ID)
     *  after  – der Sitz nach ihm (in der neuen Sitzordnung)
     *  set    – der Spieler, den der Host gewählt hat
     *  random – ausgelost;  trump (nur Durak) – wer den niedrigsten Trumpf hat
     *  after bei Naurang (rotate) – reihum: der nächste anwesende Spieler nach dem letzten Starter in der Beitritts-
     *          Reihenfolge (nextStarter), egal wo er nach dem Mischen sitzt; rot: true
     * Gibt es keinen Verlierer (erste Runde, Unentschieden, abgebrochen) oder ist der gewählte Spieler weg:
     * Durak geht nach Trumpf, die anderen losen aus. */
    function resolveStart(ps) {
      var how = startOpt(), G = GAMES[gameId()], rot = how === 'after' && G.rotate;
      if (how === 'random' || how === 'trump') return { seat: -1, by: how };
      var i = rot ? nextStarter(ps) : seatOfPid(ps, how === 'set' ? opt('startPid') : H.loserPid);
      if (i < 0) return { seat: -1, by: G.noLoser || 'random' };
      return { seat: how === 'after' && !rot ? (i + 1) % ps.length : i, by: how, from: i, rot: rot };
    }
    /* Reihum (Naurang): H.turnOrder = Spieler-IDs in Beitritts-Reihenfolge (Neue hinten, Gegangene fallen heraus, Mischen
     * ändert nichts); H.starterPid = wer die letzte Runde begonnen hat (auch ausgelost). Ist der letzte Starter gegangen,
     * bleibt seine ID in der Folge stehen, bis ein neuer beginnt – dann beginnt der nach ihm Beigetretene. */
    function syncOrder() {
      var here = present().map(function (p) { return p.pid; });
      var order = (H.turnOrder || []).filter(function (pid) { return here.indexOf(pid) >= 0 || pid === H.starterPid; });
      H.turnOrder = order.concat(here.filter(function (pid) { return order.indexOf(pid) < 0; }));
      return H.turnOrder;
    }
    function nextStarter(ps) {
      if (!H.starterPid) return -1;
      var o = syncOrder(), k = o.indexOf(H.starterPid);
      if (k < 0) return -1;
      for (var j = 1; j <= o.length; j++) {
        var s = seatOfPid(ps, o[(k + j) % o.length]);
        if (s >= 0) return s;
      }
      return -1;
    }
    /* Zeit pro Zug: stellt der Host ein (GAMES[game].turns); ohne Wahl gilt T.turn. T.turn = 0 schaltet das Limit ab. */
    function turnMs() {
      var sec = opt('turn');
      return T.turn > 0 && GAMES[gameId()].turns.indexOf(sec) >= 0 ? sec * 1000 : T.turn;
    }
    /* Ein Strich pro Runde, sobald er feststeht: KARMA und Naurang für den Sieger (KARMA schon, während die anderen
     * weiterspielen), Spiele mit Verlierer (Durak) für den Verlierer, wenn die Partie vorbei ist (Unentschieden:
     * kein Strich). Sitze und H.players decken sich während einer Partie. */
    function countWin() {
      var g = H.game, G = GAMES[gameId()];
      var p = g && H.players[G.loser ? (g.phase === 'over' ? g.loser : null) : g.winner];
      if (!p || H.wonRound === (H.round || 0)) return;
      H.wonRound = H.round || 0;
      p.wins = (p.wins | 0) + 1;
      if (G.loser) H.durakPid = p.pid;       // Strafe (Mütze, Teeglas) bleibt bis zum nächsten Verlierer
      else if (G.winMark) H.winPid = p.pid;  // Naurang: Rosette bis zum nächsten Sieger
      if (G.loser || G.winMark) H.history = (H.history || []).concat([p.pid]).slice(-HISTORY);   // Verlaufsstreifen
    }
    /* ---------- Revanche: alle melden sich bereit, dann Countdown ----------
     * Bots, Spieler, für die ein Bot spielt, Gegangene und gerade Abwesende halten niemanden auf. Beginnen kann der
     * Countdown erst, wenn mindestens ein Mensch bereit ist (sonst startete eine reine Bot-Runde von selbst). */
    function againOf(p) { return !!(p.bot || p.auto || p.idle || p.left || (!p.local && !p.online) || (H.again && H.again[p.pid])); }
    function againAll() {
      return !!H.game && H.game.phase === 'over' && H.players.every(againOf) &&
        H.players.some(function (p) { return !p.bot && H.again && H.again[p.pid]; });
    }
    /* Anwesende Menschen: kein Bot, kein Bot-Vertreter, nicht gegangen, gerade verbunden (oder dieses Gerät) */
    function humansHere() {
      return H.players.filter(function (p) { return !p.bot && !p.auto && !p.idle && !p.left && (p.local || p.online); }).length;
    }
    function setAgain(p, on) {
      if (H.game.phase !== 'over') return false;
      H.again = H.again || {};
      if (on) H.again[p.pid] = true; else delete H.again[p.pid];
      return true;
    }
    /* Sitze, auf die gerade gewartet wird (Zeitlimit, Bots). Durak: oft mehrere (alle Angreifer müssen „fertig“ sagen). */
    function waitSeats(g) { return g && g.phase === 'play' ? E.clockSeats(g) : []; }
    /* Sitze, deren Bot jetzt ziehen könnte: die auf der Uhr; Durak mit „Mitangreifen“ auch alle, die sofort nachlegen dürfen. */
    function botSeats(g) { return g && g.phase === 'play' && E.botSeats ? E.botSeats(g) : waitSeats(g); }
    function sendState(i) {
      var p = H.players[i];
      if (!isGuest(p)) return;
      tell(p.pid, {
        t: 'state', epoch: H.epoch, ver: H.ver, round: H.round || 0, ack: p.ack || 0, seat: i,
        lobby: lobbyInfo(), view: H.game ? E.viewFor(H.game, i) : null, clock: clockMsg(), room: roomInfo()
      });
    }
    function sendAll() { H.players.forEach(function (p, i) { sendState(i); }); }

    /* ---------- Zeitlimit (führt der Host) ----------
     * Zug: T.turn ab jedem neuen Spielstand; läuft die Zeit ab, zieht der Host für jeden Sitz, auf den noch
     * gewartet wird (E.clockSeats – bei KARMA nur der Spieler am Zug), mit E.autoAction.
     * Tauschphase: T.swap ab Rundenbeginn; danach beginnt die Runde, auch wenn nicht alle bereit sind.
     * Sind alle bereit, beginnt sie nach T.start – bis dahin kann jeder „Bereit“ noch zurücknehmen.
     * Die Gäste bekommen mit jedem Stand die Restzeit und rechnen sie auf ihre eigene Uhr um. */
    function clockMsg() {
      return clock && clock.end ? { left: Math.max(0, clock.end - Date.now()), total: clock.total, kind: clock.kind } : null;
    }
    function armClock() {
      var g = H.game, now = Date.now(), next = null;
      /* Uhr über ms; läuft schon eine mit diesem Schlüssel, läuft sie einfach weiter */
      function timer(key, ms, kind) {
        return clock && clock.key === key ? clock : { key: key, end: now + ms, total: ms, kind: kind };
      }
      if (g && g.phase === 'swap') {
        var base = 'swap:' + H.round;
        var swapEnd = clock && clock.base === base ? clock.swapEnd : (T.swap > 0 ? now + T.swap : 0);
        if (g.holdStart && g.players.every(function (q) { return q.ready; })) {
          next = timer(base + ':go', T.start, 'start');
          if (swapEnd) next.end = Math.min(next.end, swapEnd);
        } else next = { key: base, end: swapEnd, total: T.swap, kind: 'swap' };
        next.base = base;
        next.swapEnd = swapEnd;
      } else if (againAll()) {
        /* Allein unter Bots (kein anderer anwesender Mensch): niemand muss noch zurücknehmen können – nur ein kurzer
         * Takt, damit der Knopf sichtbar „Los“ sagt, dann gleich die Revanche */
        next = timer('again:' + H.round, humansHere() > 1 ? T.start : Math.min(T.start, AGAIN_SOLO), 'again');
      } else if (turnMs() > 0 && waitSeats(g).length) {
        /* Naurang führt die Uhr je Zug (turnSeq bleibt zwischen Holen, Ablegen und „Fertig“ gleich), die anderen je
         * Spielstand. Naurang-Fertig-Uhr: Hand komplett, nur noch „Fertig“ möglich → eigene kurze Uhr (T.finish). */
        var fin = g.game === 'naurang' && g.step === 'finish';
        next = timer('play:' + H.round + ':' + (g.turnSeq ? 't' + g.turnSeq : g.seq) + (fin ? ':fin' : ''),
          fin ? Math.min(T.finish, turnMs()) : turnMs(), fin ? 'rush' : 'turn');
      }
      clock = next;
      clearTimeout(clockTimer);
      if (clock && clock.end) clockTimer = setTimeout(onClock, Math.max(0, clock.end - now));
    }
    function onClock() {
      if (!clock || !clock.end) return;
      if (Date.now() < clock.end) return armClock();
      var g = H.game;
      if (clock.kind === 'again') {
        clock = null;
        if (againAll()) session.lobby({ op: 'rematch' });
        return;
      }
      if (g.phase === 'swap') {
        if (E.startPlay(g, clock.kind !== 'start').ok) return bump();
      } else if (g.phase === 'play') {
        var seats = waitSeats(g), moved = false;
        for (var k = 0; k < seats.length && g.phase === 'play'; k++) {
          var a = E.autoAction(g, seats[k]), tk = turnKey(g);
          if (a && E.applyAction(g, seats[k], a).ok) { g.ev.auto = true; moved = true; noteTimeout(seats[k], tk); }
        }
        if (moved) return bump();
      }
      clock.end = 0;   // nichts zu tun: nicht in einer Schleife weiter feuern
    }
    /* ---------- Emoji-Reaktionen (DESIGN.md 7) ----------
     * Laufen außerhalb von Stand und seq: Gast → Host {t:'emo', k, to}, keine Bestätigung, kein erneutes Senden. Der
     * Host lässt je Spieler höchstens EMO_BURST auf einmal durch, dann eine je T.emo (Token-Eimer), und schickt sie
     * als {t:'emo', from, k, to} an alle anderen. Der Absender zeigt seine Reaktion sofort selbst. */
    var emoB = {};
    function emoTake(key) {
      var now = Date.now(), b = emoB[key] || { n: EMO_BURST, at: now };
      var n = Math.min(EMO_BURST, b.n + Math.max(0, now - b.at) / T.emo), ok = n >= 1;
      emoB[key] = { n: ok ? n - 1 : n, at: now };
      return ok;
    }
    /* Nur bekannte Form: k 0..5, to ein anderer Sitz oder -1 */
    function emoClean(k, to, from, n) {
      return KC.isIndex(k, EMOJI.length) ? { from: from, k: k, to: KC.isIndex(to, n) && to !== from ? to : -1 } : null;
    }
    function hostEmo(e) {
      H.players.forEach(function (q, j) {
        if (j !== e.from && isGuest(q) && !q.left) tell(q.pid, { t: 'emo', from: e.from, k: e.k, to: e.to });
      });
      if (e.from !== 0) safeCall(onEmo, e);
    }
    /* Bots reagieren auch, selten (Durak: 30 % Lachen über den Durak, 15 % Klatschen nach eigenem Bito) */
    function botReact() {
      var g = H && H.game, ev = g && g.ev;
      if (!ev) return;
      var key = (H.round || 0) + ':' + ev.seq;
      if (H.emoKey === key) return;
      H.emoKey = key;
      var plan = [], R = api.emoRandom, late = 0, n = H.players.length;
      function isBot(i) { return !!H.players[i] && H.players[i].bot; }
      var bots = H.players.map(function (p, i) { return i; }).filter(isBot);
      if (!bots.length) return;
      function react(from, k, to) { if (from >= 0) plan.push({ from: from, k: k, to: to }); }
      /* irgendein Bot außer `not`, -1 = keiner da */
      function other(not) {
        var c = bots.filter(function (b) { return b !== not; });
        return c.length ? c[KC.pickIdx(R, c.length)] : -1;
      }
      /* Alle Bots außer `to`, jeder mit 30 %, höchstens zwei */
      function crowd(k, to) { bots.forEach(function (b) { if (b !== to && plan.length < 2 && R() < 0.3) react(b, k, to); }); }
      var over = g.phase === 'over' && !g.draw && KC.isIndex(g.loser, n);
      if (gameId() === 'naurang') {
        if (g.phase === 'over') {
          /* Klatschen für den Sieger – erst, wenn der Stempel „NAURANG“ gesessen hat (Reihen ≈ 0,9 s + Stempel), sonst
           * landete es auf den Buchstaben (DESIGN.md 12.10) */
          crowd(1, g.winner);
          late = Math.round(T.botEmo * 1.5);
        } else if (ev.t === 'take') {
          /* Jemand nimmt die Karte, die ein Bot gerade abgelegt hat (der Platz vor ihm): 15 % Schreck */
          var prev = (ev.seat + n - 1) % n;
          if (isBot(prev) && R() < 0.15) react(prev, 3, ev.seat);
        }
        /* Stapel umgedreht: 15 % ein Bot (nicht der Zieher) seufzt mit der Schildkröte über sich; Hand komplett bei einem
         * Menschen (Fertig-Uhr läuft): 25 % ein Bot Schreck auf ihn (bei Bots drückt „Fertig“ gleich, das Ende folgt) */
        else if (ev.t === 'draw' && ev.flip && R() < 0.15) react(other(ev.seat), 4, -1);
        else if (ev.t === 'discard' && ev.complete && !isBot(ev.seat) && R() < 0.25) react(other(ev.seat), 3, ev.seat);
      } else if (gameId() === 'durak') {
        if (over) crowd(0, g.loser);
        else if (ev.t === 'bita' && isBot(ev.def) && R() < 0.15) react(ev.def, 1, -1);
        else if (ev.t === 'took' && (ev.n | 0) >= 6 && R() < 0.2) react(other(ev.def), 0, ev.def);
      } else if (over && R() < 0.25) react(other(g.loser), 0, g.loser);
      else if (ev.t === 'pickup' && (ev.n | 0) >= 5 && R() < 0.25) react(other(ev.seat), 0, ev.seat);
      plan.forEach(function (e, j) {
        var pid = H.players[e.from].pid;
        setTimeout(function () {
          if (!H || !H.players[e.from] || H.players[e.from].pid !== pid) return;
          if (emoTake(pid)) hostEmo(emoClean(e.k, e.to, e.from, H.players.length));
        }, Math.round(T.botEmo * (1 + 0.5 * R())) + late + j * 450);
      });
    }
    function deny(pid, why, more) { tell(pid, Object.assign({ t: 'deny', why: why }, more)); }
    function bump() {
      H.ver++;
      syncOrder();
      countWin();
      armClock();
      save();
      sendAll();
      if (dir && JSON.stringify(dirEntry()) !== dirLast) dirSendSoon();
      emit();
      driveBots();
      botReact();
    }
    /* Zieht für diesen Sitz gerade ein Bot? */
    function isAuto(i) { var p = H.players[i]; return p.bot || p.auto || p.idle; }
    /* ---------- Abwesend (DESIGN.md 13.3 „Abwesend“ 2–5, 11.8 f) ----------
     * Naurang: Hatte derselbe Spieler in zwei Zügen in Folge einen Zeitablauf, setzt der Host p.idle – ab dann spielt
     * ein Bot für ihn (isAuto). p.idle endet nur mit einer eigenen Spielaktion oder mit {t:'idle', on:false} (Tipp auf
     * das Band „Du warst weg“) – nicht mit ping/hello und nicht mit der Runde. Ein eigener Zug ohne Zeitablauf (jede
     * eigene Spielaktion) setzt den Zähler auf 0. p.auto (selbst gewählt bzw. bei Gegangenen) bleibt davon getrennt.
     * KARMA: jeder Zeitablauf zählt, auch zwei nacheinander, wenn der Spieler am Zug bleibt. In der Tauschphase macht
     * der Bot einen Abwesenden gleich bereit (driveBots).
     * Durak: ein Zug = ein Durchgang (g.bouts) – mehrere Zeitabläufe im selben Durchgang (eröffnen, dann „fertig“)
     * zählen einmal; abwesend erst nach Zeitabläufen in zwei Durchgängen ohne eigene Aktion dazwischen. */
    function turnKey(g) { return (H.round || 0) + ':' + (g.game === 'durak' ? 'b' + (g.bouts | 0) : g.turnSeq || g.seq); }
    function noteTimeout(i, key) {
      var p = H.players[i];
      if (p.bot || p.auto || p.toKey === key) return;
      p.toKey = key;
      p.toN = (p.toN | 0) + 1;
      if (p.toN >= 2) p.idle = true;
    }
    function awake(p) { p.toN = 0; p.toKey = null; p.idle = false; }
    /* Aktion eines Menschen auf Sitz i: ein Spielzug, {t:'again', on} (Revanche bereit) oder {t:'idle', on:false} („Du
     * warst weg“; abwesend setzt nur der Host selbst). true, wenn sie galt – und dann ein Lebenszeichen, außer beim
     * selbsttätigen „Fertig“ der Spielhilfe (Durak, a.auto). Jedes Tippen auf „Revanche“ ist eines, auch das Abwählen:
     * Ein Abwesender gilt schon als bereit (againOf), sein erster Tipp sendet on:false. */
    function playerAct(i, a) {
      if (!H.game) return false;
      var p = H.players[i], t = a && a.t;   // a kann von außen Müll sein: den lehnt der Regelkern ab
      var ok = t === 'again' ? setAgain(p, a.on) : t === 'idle' ? !a.on : E.applyAction(H.game, i, a).ok;
      if (ok && !a.auto) awake(p);
      return ok;
    }
    /* Ein Bot-Zug für Sitz i. true, wenn dort ein Bot spielt und er etwas getan hat */
    function botAct(i) {
      var a = isAuto(i) && botMove(H.game, i);
      return !!a && E.applyAction(H.game, i, a).ok;
    }
    function driveBots() {
      if (!H || !H.game) return;
      var g = H.game;
      if (g.phase === 'swap') {
        var changed = false;
        g.players.forEach(function (q, i) { if (!q.ready && botAct(i)) changed = true; });
        if (changed) bump();
        return;
      }
      // Ein Bot-Zug nach dem anderen: der erste Bot unter den Sitzen, auf die gewartet wird; nach seinem Zug
      // (bump) geht es von vorn los – so kommen bei Durak nacheinander alle Bots dran, die noch etwas tun müssen.
      if (g.phase === 'play' && !botTimer && botSeats(g).some(isAuto)) {
        botTimer = setTimeout(function () {
          botTimer = null;
          if (botSeats(H.game).some(botAct)) bump();
        }, botDelay(gameId(), g.ev));
      }
    }
    /* Der Verlierer der letzten Runde (KARMA: wer übrig bleibt, Durak: der Durak) – für „Wer fängt an?“.
     * Gemerkt wird er über seine Spieler-ID, weil sich die Sitze ändern können (Mischen, jemand ist gegangen). */
    function rememberLoser() {
      var g = H.game, p = g.phase === 'over' && H.players[g.loser];
      H.loserPid = p ? p.pid : null;
    }
    /* Nach jeder gespielten Runde werden die Plätze neu gemischt (abschaltbar). Die Strichliste hängt am
     * Spieler, nicht am Platz. true, wenn sich die Reihenfolge geändert hat. */
    function mixSeats() {
      if (!willMix()) return false;
      var old = H.players, order = mixOrder(old.map(function (p, i) { return i; }), api.random);
      H.players = order.map(function (i) { return old[i]; });
      return order.some(function (x, i) { return x !== i; });
    }
    function newGame() {
      dropLeft();
      syncOrder();   // Beitritts-Reihenfolge festhalten, bevor gemischt wird (reihum folgt Spielern, nicht Sitzen)
      var mixed = mixSeats();
      var G = GAMES[gameId()], ps = H.players, st = resolveStart(ps), deck = decksNow(ps.length);
      var opts = gameId() === 'durak' ? { deck: deck, startBy: st.by, joinIn: !!opt('joinIn') } : { decks: deck };
      if (G.elf) opts.elf = elfOn();
      if (st.seat >= 0) {   // sonst entscheidet der Regelkern (Durak: Trumpf bzw. Los, die anderen losen aus)
        // Durak rechnet bei 'after' selbst einen Sitz weiter: dort kommt der Sitz des Verlierers mit.
        // Naurang reihum: der Starter steht schon fest (nextStarter) und geht als 'set' an den Regelkern.
        opts.startSeat = st.by === 'after' && G.after1 ? st.from : st.seat;
        opts.startBy = st.rot ? 'set' : st.by;
      }
      H.loserPid = null;
      H.round = (H.round || 0) + 1;   // Aktionen tragen die Rundennummer: Nachzügler aus einer alten Runde zählen nicht
      if (T.start > 0 && G.swap) opts.holdStart = true;   // alle bereit → kurzer Countdown, erst dann beginnt die Runde (siehe armClock)
      if (mixed) opts.mixed = true;
      var g = E.createGame(ps.map(function (q) { return { name: q.name, bot: !!q.bot }; }), opts);
      H.starterPid = ps[g.startSeat].pid;   // für reihum
      return g;
    }
    /* Neue Runde erlaubt? Wenn die Partie vorbei ist – bei KARMA schon, sobald der Sieger feststeht. */
    function rematchOk(g) { return g.phase === 'over' || (GAMES[gameId()].early && g.winner !== null); }
    /* Spieler, die mitten in der Partie gegangen sind, vor der nächsten Runde entfernen. */
    function dropLeft() { H.players = present(); }
    /* Vor einer neuen Runde und zurück in der Lobby: niemand wird mehr vertreten, niemand ist für die Revanche bereit */
    function clearTable() {
      dropLeft();
      H.players.forEach(function (q) { q.auto = false; });
      H.again = {};
    }
    function hostOnMsg(ch, m) {
      if (ch !== 'h' || !m || typeof m.pid !== 'string' || !m.pid) return;
      var now = Date.now(), i = H.players.findIndex(function (p) { return p.pid === m.pid && isGuest(p); });
      if (i < 0) {
        if (m.t === 'bye') return;
        if (H.kicked.indexOf(m.pid) >= 0) return deny(m.pid, 'kicked');
        if (m.t !== 'hello' || m.pid === 'local' || m.pid.indexOf('bot-') === 0) return deny(m.pid, 'unknown');
        if (H.game) return deny(m.pid, 'running');
        var kn = knownGames(m);
        if (kn.indexOf(gameId()) < 0) return deny(m.pid, 'update');
        if (H.players.length >= maxNow()) return deny(m.pid, 'full', { max: maxNow() });
        H.players.push({ pid: m.pid, name: cleanName(m.name), online: true, seen: now, ack: 0, games: kn });
        fixBotNames();
        return bump();
      }
      var p = H.players[i], changed = !p.online;
      if (m.t === 'bye') {
        // In der Lobby verschwindet der Spieler; in einer laufenden Partie spielt ein Bot für ihn zu Ende.
        if (H.game) { p.online = false; p.left = true; p.auto = true; } else H.players.splice(i, 1);
        return bump();
      }
      if (p.left) return deny(m.pid, 'unknown');
      p.seen = now;
      p.online = true;
      if (m.t === 'emo') {
        var e = emoTake(p.pid) && emoClean(m.k, m.to, i, H.players.length);
        if (e) hostEmo(e);
        if (changed) bump();
        return;
      }
      if (p.auto) { p.auto = false; changed = true; }
      // Welche Spiele das Gerät kennt, steht in hello und (seit Naurang) in jedem ping: so wird ein Gast, dessen
      // gespeicherter Eintrag nach einem Fortsetzen des Hosts keine Liste hat, ohne neues hello wieder als aktuell erkannt.
      var kg = (m.t === 'hello' || m.t === 'ping') && Array.isArray(m.games) ? knownGames(m) : p.games;
      if (String(kg) !== String(p.games)) { p.games = kg; changed = true; }
      if (m.t === 'hello' && !H.game && m.name != null && cleanName(m.name) !== p.name) {
        p.name = cleanName(m.name);
        fixBotNames();
        changed = true;
      }
      if (m.t === 'act') {
        // Nur die nächste Nummer zählt (sonst Duplikat oder Lücke) und nur aus dieser Runde, sonst geht der Stand erneut hinaus
        var n = typeof m.n === 'number' ? m.n | 0 : 0, isNext = n === (p.ack || 0) + 1;
        var stale = typeof m.r === 'number' && m.r !== (H.round || 0);
        if (isNext) p.ack = n;
        if (isNext && !stale && playerAct(i, m.a) || changed) return bump();
        if (isNext) save();
        return sendState(i);
      }
      if (changed) return bump();
      if (m.t === 'hello' || m.t === 'ping' && (m.ver !== H.ver || m.epoch !== H.epoch)) sendState(i);
      else if (m.t === 'ping') tell(p.pid, { t: 'pong', ver: H.ver });
    }
    function hostTick() {
      var now = Date.now(), changed = false;
      H.players.forEach(function (p) {
        if (isGuest(p) && p.online && now - p.seen > T.playerDead) { p.online = false; changed = true; }
      });
      // Falls der Zeitgeber des Zeitlimits verschluckt wurde (Seite war im Hintergrund): hier nachholen.
      if (clock && clock.end && now >= clock.end) onClock();
      if (changed) bump();
    }
    /* Am Tisch und in der Lobby steht ein Bot ohne „Bot “ („Ben“). Heißt schon jemand so, nimmt der Bot einen
     * anderen Namen – sonst stünde dort „Ben greift Ben an“. */
    function shortName(n) { return String(n || '').replace(/^Bot /, '').toLowerCase(); }
    function botNameFree(name, skip) {
      return !H.players.some(function (p, k) { return k !== skip && shortName(p.name) === shortName(name); });
    }
    function nextBotName(skip) {
      return BOT_NAMES.find(function (name) { return botNameFree(name, skip); }) || 'Bot ' + randId(3);
    }
    /* Kommt in der Lobby ein Mensch mit dem Namen eines Bots dazu (oder benennt sich so), heißt der Bot um. */
    function fixBotNames() {
      H.players.forEach(function (p, i) { if (p.bot && !botNameFree(p.name, i)) p.name = nextBotName(i); });
    }
    function startHost() {
      useGame();
      openTransport(H.code, 'h', hostOnMsg);
      dirOpen();
      armClock();
      save();
      emit();
      driveBots();
    }

    /* Raum eröffnen. Der Host sitzt auf Platz 0. */
    session.host = function (name) {
      session.leave(true);
      H = {
        code: randId(5, CODE_ALPHA), epoch: randId(8), ver: 1,
        players: [{ pid: 'local', local: true, name: cleanName(name) }],
        kicked: [], game: null
      };
      startHost();
      return H.code;
    };

    /* Host-Befehle:
     *  {op:'addBot'}  {op:'kick', seat}            nur in der Lobby
     *  {op:'start'}                                Partie starten (2 bis room.max Spieler; wer beginnt, regelt room.start)
     *  {op:'rematch'}                              neue Runde, sobald die Partie vorbei ist (KARMA: schon sobald es einen Sieger gibt)
     *  {op:'toLobby'}                              Partie abbrechen / zurück in die Lobby
     *  {op:'auto', seat, on}                       Bot übernimmt für einen abwesenden Spieler
     *  {op:'design', table, cards}                 Tisch- und Karten-Design für alle (jederzeit; fehlt ein Wert, bleibt er).
     *                                              Jedes bekannte Design ist in jedem Spiel wählbar (DESIGN_ALL); die Wahl bleibt
     *                                              beim Spielwechsel, ohne Wahl gilt die Vorgabe des Spiels.
     *  {op:'opts', decks, mix, joinIn, turn}       Spiel-Einstellungen (jederzeit; fehlt ein Wert, bleibt er): decks (Durak 'auto'|36|52,
     *                                              KARMA 'auto'|1|1.5|2), mix (Plätze mischen) und joinIn (nur Durak, „Mitangreifen“:
     *                                              alle dürfen sofort nachlegen) gelten ab der nächsten Runde, turn (20|30|50 s je Zug)
     *                                              ab dem nächsten Zug
     *  {op:'opts', ai}                             Stärke der Bots 'schwach'|'mittel'|'stark' (jederzeit, gilt ab dem nächsten Bot-Zug,
     *                                              auch für Bots, die für Abwesende spielen)
     *  {op:'opts', elf}                            Naurang „elfte Karte“ (ab der nächsten Runde): true = der Startspieler bekommt eine
     *                                              Karte mehr und legt zuerst ab, false = alle gleich viele, der Startspieler zieht zuerst
     *  {op:'opts', game}                           Spiel wechseln: 'karma'|'durak'|'naurang' – nur in der Lobby und nur, wenn die
     *                                              Spielerzahl passt (Durak höchstens 8, Naurang 3). Setzt die Strichliste zurück und
     *                                              die Deck-Wahl auf 'auto'; „Wer fängt an?“ war die Vorgabe des alten Spiels → Vorgabe des
     *                                              neuen; die Zugzeit bleibt.
     *  {op:'opts', start, startSeat}               „Wer fängt an?“ (ab der nächsten Runde): 'loser' (Vorgabe), 'after' (Sitz nach dem
     *                                              Verlierer), 'random', 'set' (mit startSeat = Sitz des gewählten Spielers) und bei
     *                                              Durak 'trump'. Ohne Verlierer: KARMA lost aus, Durak nach Trumpf.
     *                                              startSeat allein (ohne start) wählt einen anderen Spieler und heißt 'set'; startSeat
     *                                              zusammen mit einer anderen Wahl als 'set' wird abgelehnt. Statt startSeat geht auch
     *                                              startPid (Host-interne Spieler-ID); im Raum steht immer nur room.startSeat.
     * Ein ungültiger Wert lehnt den ganzen Befehl ab (false), es ändert sich dann nichts.
     */
    session.lobby = function (op) {
      if (!H || !op) return false;
      var seat = op.seat | 0, p = H.players[seat];
      switch (op.op) {
        case 'addBot':
          if (H.game || H.players.length >= maxNow()) return false;
          H.players.push({ pid: 'bot-' + randId(6), name: nextBotName(), bot: true });
          break;
        case 'kick':
          if (H.game || seat <= 0 || !p) return false;
          H.players.splice(seat, 1);
          if (!p.bot) {
            H.kicked = H.kicked.concat([p.pid]).slice(-12);
            deny(p.pid, 'kicked');
          }
          break;
        case 'start':
        case 'rematch':
          if (op.op === 'start' ? H.game : !H.game || !rematchOk(H.game)) return false;
          var here = present().length;
          if (here > maxNow() || here < 2 && !H.game) return false;
          if (H.game) rememberLoser();
          H.game = here < 2 ? null : newGame();   // zu wenige übrig: zurück in die Lobby
          clearTable();
          break;
        case 'toLobby':
          if (!H.game) return false;
          rememberLoser();
          H.game = null;
          clearTable();
          break;
        case 'auto':
          if (!H.game || !p || !isGuest(p) || p.left) return false;
          if (op.on && p.online) return false;   // nur für abwesende Spieler
          p.auto = !!op.on;
          break;
        case 'design':
          /* Gemerkt wird nur, was der Host selbst gewählt hat: Der andere Teil folgt weiter der Vorgabe des Spiels. */
          var cd = roomInfo(), hd = H.design || {};
          var nt = op.table == null ? cd.table : op.table, nc = op.cards == null ? cd.cards : op.cards;
          if (DESIGN_ALL.table.indexOf(nt) < 0 || DESIGN_ALL.cards.indexOf(nc) < 0) return false;
          if (nt === cd.table && nc === cd.cards) return true;
          H.design = { table: op.table == null ? hd.table : nt, cards: op.cards == null ? hd.cards : nc };
          break;
        case 'opts':
          var cur = gameId(), np = H.players.length;
          var no = { game: cur, decks: decksOpt(), mix: opt('mix'), joinIn: !!opt('joinIn'), turn: opt('turn'),
            start: startOpt(), startPid: opt('startPid') || null, elf: elfOn(), ai: aiNow() };
          var switched = op.game != null && op.game !== cur;
          if (switched) {
            if (gameOf(op.game) !== op.game || H.game || !engineFor(op.game)) return false;   // nur in der Lobby, und der Regelkern muss da sein
            if (np > GAMES[op.game].max) return false;                     // zu viele Spieler für dieses Spiel
            if (H.players.some(function (p) { return oldDevice(p, op.game); })) return false;   // ein Gerät kennt das Spiel nicht
            no.game = op.game; no.decks = 'auto';
            /* Vorgabe des alten Spiels (oder unbekannt im neuen) → Vorgabe des neuen; eine andere Wahl wird mitgenommen */
            var list = GAMES[op.game].start;
            no.start = no.start === GAMES[cur].start[0] ? list[0] : oneOf(list, no.start, list[0]);
          }
          var G = GAMES[no.game];
          if (op.decks != null) { if (G.decks.indexOf(op.decks) < 0) return false; no.decks = op.decks; }
          if (op.mix != null) no.mix = !!op.mix;
          if (op.joinIn != null) no.joinIn = !!op.joinIn;
          if (op.ai != null) { if (AI_LEVELS.indexOf(op.ai) < 0) return false; no.ai = op.ai; }
          if (op.turn != null) { if (G.turns.indexOf(op.turn) < 0) return false; no.turn = op.turn; }
          if (op.elf != null) { if (!G.elf) return false; no.elf = !!op.elf; }
          /* Ein gewählter Spieler (startSeat bzw. startPid) ohne start heißt „der fängt an“, also 'set'. Mit einer anderen
           * Wahl als 'set' widerspricht er sich: abgelehnt, statt still nichts zu tun. startPid ist nur die Host-interne
           * Spieler-ID (ein Ersatz für startSeat); über das Netz geht nur der Sitz, denn die ID weist Gäste beim Host aus. */
          var picked = op.startSeat != null || op.startPid != null;
          var want = op.start != null ? op.start : picked ? 'set' : null;
          if (want != null) {
            if (G.start.indexOf(want) < 0) return false;
            if (want === 'set') {
              var ss = op.startSeat;
              if (ss != null && (!KC.isIndex(ss, np) || H.players[ss].left)) return false;
              if (op.startPid != null) {
                var ps = seatOfPid(H.players, op.startPid);
                if (ps < 0 || (ss != null && ss !== ps)) return false;   // unbekannt, gegangen oder passt nicht zum Sitz
                ss = ps;
              }
              if (ss != null) no.startPid = H.players[ss].pid;
              else if (seatOfPid(H.players, no.startPid) < 0) return false;   // ohne Sitz: der bisher gewählte Spieler muss noch da sein
            } else if (picked) return false;
            no.start = want;
          }
          if (no.start !== 'set') no.startPid = null;
          H.opts = no;
          if (switched) {
            /* neue Strichliste für das neue Spiel; „abwesend“ aus dem alten Spiel gilt im neuen nicht – jeder
             * beginnt die erste Partie selbst */
            H.players.forEach(function (q) { q.wins = 0; awake(q); });
            H.loserPid = H.durakPid = H.winPid = null;          // ein Verlierer aus dem anderen Spiel zählt nicht
            H.starterPid = null;                                // reihum beginnt neu (erste Runde ausgelost)
            H.history = [];
            /* Das Design gehört zum Raum, nicht zum Spiel: Was der Host gewählt hat, bleibt beim Spielwechsel; ohne
             * Wahl gilt die Vorgabe des neuen Spiels (Durak: Datscha + Lubok). */
            useGame();
          }
          break;
        default:
          return false;
      }
      bump();
      return true;
    };

    /* ---------- Mitspieler ---------- */

    function clientSend(m) { m.pid = C.pid; tr.publish('h', m); }
    function sendAct(x) { clientSend({ t: 'act', n: x.n, r: x.r, a: x.a }); }
    function tableSize() { return C.lobby && C.lobby.players ? C.lobby.players.length : 0; }
    function clientFail(why, info) {
      var code = C.code, pid = C.pid;
      teardown();
      forget();
      C = { code: code, pid: pid, error: why, errInfo: info || null, pending: [], got: false, seat: -1 };
      emit();
    }
    function clientOnMsg(ch, m) {
      if (!C || C.error && C.error !== 'not-found' || ch !== 'p/' + C.pid || !m) return;
      var wasOnline = C.hostOnline;
      C.hostSeen = Date.now();
      C.hostOnline = true;
      if (m.t === 'deny') {
        if (m.why === 'unknown' && !C.got) return;   // Antwort auf einen alten Ping – hello läuft noch
        var info = m.why === 'full' && typeof m.max === 'number' ? { max: m.max | 0 } : null;
        return clientFail(typeof m.why === 'string' && m.why ? m.why : 'unknown', info);
      }
      if (m.t === 'state') {
        if (C.got && C.epoch === m.epoch && m.ver < C.ver) return;
        var fresh = !C.got || C.epoch !== m.epoch || C.ver !== m.ver;
        var before = C.pending.length;
        C.epoch = m.epoch; C.ver = m.ver; C.got = true; C.error = null;
        C.seat = m.seat; C.lobby = m.lobby; C.view = m.view;
        C.room = cleanRoom(m.room);
        C.round = typeof m.round === 'number' ? m.round : 0;
        C.clock = m.clock && typeof m.clock.left === 'number'
          ? { end: Date.now() + m.clock.left, total: m.clock.total, kind: m.clock.kind } : null;
        var ack = typeof m.ack === 'number' ? m.ack | 0 : 0;
        C.pending = C.pending.filter(function (x) { return x.n > ack; });
        if (C.seq < ack) C.seq = ack;
        if (fresh || before !== C.pending.length || !wasOnline) emit();
        return;
      }
      var n = tableSize();
      var e = m.t === 'emo' && KC.isIndex(m.from, n) && m.from !== C.seat && emoClean(m.k, m.to, m.from, n);
      if (!wasOnline) emit();
      if (e) safeCall(onEmo, e);
    }
    function clientTick() {
      if (!C || !tr || C.error && C.error !== 'not-found') return;
      var now = Date.now(), changed = false;
      if (!C.got) {
        if (now >= C.nextHello) { C.nextHello = now + T.hello; clientSend({ t: 'hello', name: C.name, games: Object.keys(GAMES) }); }
        if (!C.error && now - C.started > T.joinTimeout) { C.error = 'not-found'; changed = true; }
      } else {
        if (now >= C.nextPing) { C.nextPing = now + T.ping; clientSend({ t: 'ping', ver: C.ver, epoch: C.epoch, games: Object.keys(GAMES) }); }
        if (C.pending.length && now >= C.nextResend) {
          C.nextResend = now + T.resend;
          C.pending.forEach(sendAct);
        }
        var alive = now - C.hostSeen < T.hostDead;
        if (alive !== C.hostOnline) { C.hostOnline = alive; changed = true; }
      }
      if (changed) emit();
    }
    /* Sofort neu abgleichen, ohne auf die Takte zu warten */
    function clientNow() {
      C.nextPing = C.nextHello = C.nextResend = 0;
      clientTick();
    }
    function startClient(code, name, pid) {
      C = {
        code: code, pid: pid || randId(12), name: cleanName(name),
        epoch: null, ver: 0, got: false, seat: -1, lobby: null, view: null, error: null,
        pending: [], seq: 0, started: Date.now(), hostSeen: 0, hostOnline: false,
        nextPing: 0, nextHello: 0, nextResend: 0
      };
      openTransport(code, 'p/' + C.pid, clientOnMsg);
      save();
      emit();
    }

    /* Raum beitreten. Gibt false zurück, wenn der Code nicht 5 Zeichen hat. */
    session.join = function (code, name) {
      code = normalizeCode(code);
      if (code.length !== 5) return false;
      session.leave(true);
      startClient(code, name, null);
      return true;
    };

    /* ---------- gemeinsam ---------- */

    /* Spielaktion für den eigenen Sitz (siehe KarmaEngine.applyAction). Daneben auf demselben Weg (bestätigt, neu gesendet):
     * {t:'again', on} (Revanche bereit) und {t:'idle', on:false} („Du warst weg – tippen zum Weiterspielen“). */
    session.act = function (a) {
      if (H) {
        var ok = playerAct(0, a);
        if (ok) bump();
        return ok;
      }
      if (!C || !C.got) return false;
      var x = { n: ++C.seq, r: C.round, a: a };
      C.pending.push(x);
      C.nextResend = Date.now() + T.resend;
      sendAct(x);
      emit();
      return true;
    };

    /* Emoji-Reaktion senden: k = 0..5 (EMOJI), to = Sitz eines anderen Spielers oder -1 (steigt über dem eigenen Platz
     * auf). false, wenn es gerade nicht geht (kein Raum) oder zu viele auf einmal kamen (Token-Eimer wie beim Host) –
     * dann zeigt die Oberfläche sie auch nicht. */
    session.emo = function (k, to) {
      var seat = H ? 0 : C && C.got ? C.seat : -1;
      var e = seat >= 0 && emoClean(k, to, seat, H ? H.players.length : tableSize());
      if (!e || !emoTake(H ? 'local' : 'me')) return false;
      if (H) hostEmo(e); else clientSend({ t: 'emo', k: e.k, to: e.to });
      return true;
    };

    /* Gespeicherte Sitzung (nach Neuladen) fortsetzen. true, wenn eine gefunden wurde. */
    session.resume = function () {
      if (!store || H || C) return false;
      var saved = null;
      try { saved = JSON.parse(store.getItem(STORE_KEY) || 'null'); } catch (e) { /* unlesbar: wie keine */ }
      if (!saved || !saved.at || Date.now() - saved.at > MAX_AGE) { forget(); return false; }
      if (saved.role === 'host' && saved.H && saved.H.code && Array.isArray(saved.H.players)) {
        // Anwesenheit wie gespeichert übernehmen; wer wirklich weg ist, fällt nach T.playerDead heraus.
        saved.H.players.forEach(function (p) { if (isGuest(p)) p.seen = Date.now(); });
        H = saved.H;
        if (!Array.isArray(H.kicked)) H.kicked = [];
        startHost();
        return true;
      }
      if (saved.role === 'client' && saved.code && saved.pid) {
        startClient(saved.code, saved.name, saved.pid);
        return true;
      }
      forget();
      return false;
    };

    /* Raum verlassen (Host: Raum schließen). */
    session.leave = function (silent) {
      if (C && tr && !C.error) clientSend({ t: 'bye' });
      if (H) {
        H.players.forEach(function (p) { if (isGuest(p)) deny(p.pid, 'closed'); });
        dirClose(true);
      }
      if (tr) closeTransport(tr, 300);
      tr = null;
      teardown();
      forget();
      H = C = null;
      if (!silent) emit(); else session.snap = idleSnap();
    };

    /* Nach App-Wechsel / Bildschirm an: Verbindung prüfen und sofort neu abgleichen. */
    session.wake = function () {
      if (tr) tr.kick();
      if (dir) { dir.kick(); dirSendSoon(); }
      if (C) clientNow();
    };

    /* Laufendes Zeitlimit auf der eigenen Uhr: {end (ms), total (ms), kind (siehe clock)} oder null. */
    session.clock = function () {
      if (H) return clock && clock.end ? { end: clock.end, total: clock.total, kind: clock.kind } : null;
      return C && C.clock || null;
    };

    /* Diagnose: Zustand der Relay-Verbindungen (falls der Transport das anbietet). */
    session.debug = function () { return tr && tr._brokers ? tr._brokers() : null; };

    return session;
  }

  var api = {
    createSession: createSession, watchRooms: watchRooms, transports: transports, memBus: memBus, T: T,
    normalizeCode: normalizeCode, cleanName: cleanName, randId: randId,
    CODE_ALPHA: CODE_ALPHA, STORE_KEY: STORE_KEY, DESIGNS: DESIGNS, DESIGN_ALL: DESIGN_ALL,
    MAX_PLAYERS: MAX_PLAYERS, AI_LEVELS: AI_LEVELS, GAMES: GAMES, botDelay: botDelay,
    cleanRoom: cleanRoom,
    EMOJI: EMOJI, randomBytes: randomBytes, safeCall: safeCall,   // auch für mqtt.js
    mixOrder: mixOrder, random: Math.random,   // random: in Tests überschreibbar
    emoRandom: Math.random                     // Zufall der Bot-Reaktionen (eigener, damit er random nicht verschiebt)
  };
  return api;
});
