/* fx-kit – gemeinsames Werkzeug der Effekt-Dateien (fx-impact, fx-ui, fx-screens, fx-motion, fx-moments).
 * Dazu zwei Ereignisse mehr für FX.on(typ, fn):
 *   'sheet' {node, open}   ein Blatt oder Dialog (.sheet-wrap) geht auf bzw. beginnt zu schließen
 *   'over'  {node, open}   der Ergebnis-Bildschirm eines Spiels geht auf bzw. zu */
var FXKit = (function () {
  'use strict';
  var win = window, doc = document, FX = win.FX;
  function now() { return win.performance.now(); }
  function $(id) { return doc.getElementById(id); }
  function all(root, sel) { return Array.from(root.querySelectorAll(sel)); }
  function view() { var s = FX.snap(); return s && s.view ? s.view : null; }
  /* Bildschirmwechsel d (Ereignis 'screen') führt zurück Richtung Startseite */
  var ORDER = ['start', 'connect', 'lobby', 'swap', 'game'];
  function back(d) { return ORDER.indexOf(d.id) < ORDER.indexOf(d.was); }
  /* Akzentfarbe des Tischs als CSS-Farbe */
  function accCss() { return 'rgba(' + FX.accent().join(',') + ',1)'; }

  /* ---------- Knoten ---------- */
  function mk(tag, cls) { var n = doc.createElement(tag); if (cls) n.className = cls; return n; }
  function gone(n) { if (n) n.remove(); }
  /* Rechteck {x, y, w, h} – oder null, wenn der Knoten fehlt oder nicht zu sehen ist */
  function rect(n) { var r = n && FX.rectOf(n); return r && r.w && r.h ? r : null; }
  /* eigene Ebene direkt am body (entsteht beim ersten Gebrauch) */
  function layer(id) {
    var n = $(id);
    if (!n) {
      n = mk('div');
      n.id = id;
      n.setAttribute('aria-hidden', 'true');
      doc.body.appendChild(n);
    }
    return n;
  }
  /* Text in einzelne Buchstaben zerlegen (Leerzeichen bleiben Text); each(span, wievielter Buchstabe, Stelle im Text) */
  function letters(node, cls, each) {
    var k = 0;
    var parts = Array.from(node.textContent).map(function (ch, i) {
      if (/\s/.test(ch)) return ch;
      var s = mk('span', cls);
      s.textContent = ch;
      each(s, k++, i);
      return s;
    });
    node.textContent = '';
    node.append.apply(node, parts);
  }

  /* ---------- Web Animations: null, wenn der Knoten fehlt oder der Browser es nicht kann ---------- */
  function anim(n, kf, o) { try { return n.animate(kf, o); } catch (e) { return null; } }
  /* bewegen und danach einen Knoten entfernen (host, sonst den bewegten selbst) */
  function animOff(n, kf, o, host) {
    var a = anim(n, kf, o), off = function () { gone(host || n); };
    if (a) a.onfinish = a.oncancel = off; else off();
  }

  /* ---------- Beobachter ---------- */
  function watch(n, opt, fn) { new MutationObserver(fn).observe(n, opt); }
  /* fn(ist), sobald test(classList) an diesem Knoten sein Ergebnis wechselt; was: Anfangswert (fehlt er, gilt der jetzige Zustand) */
  function onClass(n, test, fn, was) {
    if (was === undefined) was = test(n.classList);
    watch(n, { attributes: true, attributeFilter: ['class'] }, function () {
      var is = test(n.classList);
      if (is === was) return;
      was = is;
      fn(is);
    });
  }
  function isOpen(cl) { return cl.contains('open') && !cl.contains('closing'); }
  function watchOpen(sel, type, was) {
    all(doc, sel).forEach(function (n) { onClass(n, isOpen, function (open) { FX.emit(type, { node: n, open: open }); }, was); });
  }
  /* false: Nach dem Neuladen steht die Endkarte schon offen – ihr Finale kommt trotzdem */
  watchOpen('#over, #dkOver, #nrOver', 'over', false);
  watchOpen('.sheet-wrap', 'sheet');

  return {
    P: FX.power, now: now, $: $, all: all, view: view, back: back, accCss: accCss, mk: mk, gone: gone, rect: rect, layer: layer,
    letters: letters, anim: anim, animOff: animOff, watch: watch, onClass: onClass
  };
})();
