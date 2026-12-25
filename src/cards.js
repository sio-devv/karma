/* Gemeinsame Helfer der Regelkerne (engine.js, durak.js, naurang.js), Bots und Raum-Logik – reine Logik ohne eigenen
 * Zustand, läuft im Browser und in Node → globalThis.KarmaCards. Muss vor allen anderen geladen sein (in Node laden sie es selbst).
 *
 * Karten-IDs: Farbe + Rang, z. B. "H7", "S14" (Ass). Farben: S ♠, H ♥, D ♦, C ♣. Ränge 2..14 (11 B, 12 D, 13 K, 14 Ass).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.KarmaCards = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var SUITS = ['S', 'H', 'D', 'C'];
  function rank(id) { return +id.slice(1); }
  function suit(id) { return id.charAt(0).toUpperCase(); }
  /* Alle Karten ab Rang `low`: 2 → 52 Karten, 6 → 36 Karten */
  function deckFrom(low) {
    var d = [];
    SUITS.forEach(function (s) { for (var r = low; r <= 14; r++) d.push(s + r); });
    return d;
  }

  function defaultRng() { return crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296; }
  function pickIdx(rng, n) { return Math.min(n - 1, Math.floor((rng || Math.random)() * n) || 0); }
  function shuffle(a, rng) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = pickIdx(rng, i + 1), t = a[i];
      a[i] = a[j];
      a[j] = t;
    }
    return a;
  }

  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  /* Ganze Zahl 0..n-1 (Sitz, Fach …)? */
  function isIndex(x, n) { return typeof x === 'number' && x % 1 === 0 && x >= 0 && x < n; }
  /* Erstes Element mit dem kleinsten Wert val(x), null bei leerer Liste */
  function minBy(list, val) {
    var best = null, low = Infinity;
    list.forEach(function (x) {
      var v = val(x);
      if (v < low) { low = v; best = x; }
    });
    return best;
  }
  /* Karten nach Wert gruppiert, in der Reihenfolge des ersten Auftretens: [[Karten eines Werts], …] */
  function byRank(cards, rankOf) {
    var g = {}, groups = [];
    cards.forEach(function (c) {
      var r = rankOf(c);
      if (!g[r]) groups.push(g[r] = []);
      g[r].push(c);
    });
    return groups;
  }

  /* Rückgaben von applyAction: abgelehnt bzw. ausgeführt (mit dem Ereignis `ev` als neuem Stand s.seq) */
  function fail(err) { return { ok: false, err: err }; }
  function commit(s, ev) {
    s.seq++;
    ev.seq = s.seq;
    s.ev = ev;
    return { ok: true };
  }

  return {
    SUITS: SUITS, rank: rank, suit: suit, deckFrom: deckFrom, defaultRng: defaultRng, pickIdx: pickIdx, shuffle: shuffle,
    clone: clone, isIndex: isIndex, minBy: minBy, byRank: byRank, fail: fail, commit: commit
  };
});
