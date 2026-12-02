// Compatibility layer for the iPad app (iOS 12 WebKit, the engine of Safari 12.1). It is injected before
// the game script in the iOS build only; the floppy build does not contain it. Written in ES5 on purpose.
(function () {
  'use strict';
  // Engines older than about 2018 cannot even read the game script: say so instead of a blank page.
  try { new Function('async function f(){for await(var x of[]){}}var o={...{}}'); } catch (e) {
    document.addEventListener('DOMContentLoaded', function () {
      document.body.innerHTML = '<p style="font:18px sans-serif;color:#fff;padding:2em;text-align:center">This browser is too old for FLOPPY FRAG.<br>Install an up-to-date Chrome or Firefox (on Android 5+: update "Android System WebView").<br><br>Questo browser è troppo vecchio per FLOPPY FRAG.<br>Installa Chrome o Firefox aggiornati (su Android 5+: aggiorna "Android System WebView").</p>';
    });
    return;
  }
  // Show script errors on screen: there is no console on the device.
  window.addEventListener('error', function (e) {
    var d = document.getElementById('fferr') || document.body.appendChild(document.createElement('pre'));
    d.id = 'fferr';
    d.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99;margin:0;padding:8px;background:#400;color:#fff;font:12px monospace;white-space:pre-wrap;max-height:40%;overflow:auto';
    d.textContent += (e.message || 'error') + ' @' + (e.lineno || 0) + ':' + (e.colno || 0) + '\n';
  });

  if (!Array.prototype.at) {
    var at = function (i) { i = Math.trunc(i) || 0; if (i < 0) i += this.length; return this[i]; };
    [Array, String, Int8Array, Uint8Array, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array].forEach(function (C) {
      Object.defineProperty(C.prototype, 'at', { value: at, writable: true, configurable: true });
    });
  }
  [Element, Document, DocumentFragment].forEach(function (C) {
    if (!C.prototype.replaceChildren) C.prototype.replaceChildren = function () {
      while (this.lastChild) this.removeChild(this.lastChild);
      this.append.apply(this, arguments);
    };
  });
  if (!Blob.prototype.text) Blob.prototype.text = function () {
    var b = this;
    return new Promise(function (ok, fail) { var r = new FileReader(); r.onload = function () { ok(r.result); }; r.onerror = function () { fail(r.error); }; r.readAsText(b); });
  };
  if (!Blob.prototype.arrayBuffer) Blob.prototype.arrayBuffer = function () {
    var b = this;
    return new Promise(function (ok, fail) { var r = new FileReader(); r.onload = function () { ok(r.result); }; r.onerror = function () { fail(r.error); }; r.readAsArrayBuffer(b); });
  };

  // Pointer events (Safari 13+) rebuilt from touch events. A touch keeps targeting the element it
  // started on, which is exactly what setPointerCapture would give, so capture is a no-op.
  if (!window.PointerEvent) {
    var P = Element.prototype;
    P.setPointerCapture = P.releasePointerCapture = function () {};
    P.hasPointerCapture = function () { return false; };
    var fire = function (type, t, src, first) {
      var e = document.createEvent('Event');
      e.initEvent(type, true, true);
      e.pointerId = t.identifier + 2; e.pointerType = 'touch'; e.isPrimary = first; e.button = 0; e.buttons = type === 'pointerup' || type === 'pointercancel' ? 0 : 1;
      e.clientX = t.clientX; e.clientY = t.clientY; e.pageX = t.pageX; e.pageY = t.pageY; e.screenX = t.screenX; e.screenY = t.screenY;
      e.shiftKey = src.shiftKey; e.ctrlKey = src.ctrlKey; e.altKey = src.altKey; e.metaKey = src.metaKey;
      e.width = e.height = 1; e.pressure = e.buttons ? 0.5 : 0;
      var stop = false, sp = e.stopPropagation;
      e.stopPropagation = function () { stop = true; sp.call(e); };
      var target = t.target && t.target.nodeType === 1 ? t.target : document.body;
      target.dispatchEvent(e);
      // element.onpointerdown = fn is only a plain property on this engine: call those by hand
      for (var n = target; n && !stop; n = n.parentNode) if (typeof n['on' + type] === 'function') n['on' + type](e);
      if (e.defaultPrevented && src.cancelable) src.preventDefault();
    };
    var map = { touchstart: 'pointerdown', touchmove: 'pointermove', touchend: 'pointerup', touchcancel: 'pointercancel' };
    Object.keys(map).forEach(function (name) {
      document.addEventListener(name, function (src) {
        for (var i = 0; i < src.changedTouches.length; i++) {
          var t = src.changedTouches[i];
          fire(map[name], t, src, src.touches.length <= 1 || src.touches[0].identifier === t.identifier);
        }
      }, { capture: true, passive: false });
    });
  }

  // Flex-box "gap" (Safari 14.5+): the property parses here (it is valid for grids) but does nothing
  // in a flex container, so the same spacing is rebuilt with margins on the children.
  var probe = document.createElement('div');
  probe.style.cssText = 'display:flex;flex-direction:column;row-gap:1px;position:absolute;visibility:hidden';
  probe.appendChild(document.createElement('div')); probe.appendChild(document.createElement('div'));
  var setup = function () {
    document.body.appendChild(probe);
    var ok = probe.scrollHeight === 1;
    document.body.removeChild(probe);
    if (ok) return;
    var pending = false;
    var fix = function () {
      pending = false;
      var all = document.body.getElementsByTagName('*');
      for (var i = 0; i < all.length; i++) {
        var el = all[i];
        if (el.tagName === 'CANVAS' || !el.firstElementChild) continue;
        var cs = getComputedStyle(el);
        if (cs.display !== 'flex' && cs.display !== 'inline-flex') continue;
        var cg = parseFloat(cs.columnGap) || 0, rg = parseFloat(cs.rowGap) || 0;
        if (!cg && !rg) continue;
        var col = cs.flexDirection.indexOf('column') === 0, wrap = cs.flexWrap !== 'nowrap';
        var main = col ? rg : cg, cross = col ? cg : rg, first = true;
        for (var c = el.firstElementChild; c; c = c.nextElementSibling) {
          var want = '', s = c.style;
          if (wrap) want = (col ? 'margin-bottom:' : 'margin-right:') + main + 'px;' + (col ? 'margin-right:' : 'margin-bottom:') + cross + 'px;';
          else if (!first) want = (col ? 'margin-top:' : 'margin-left:') + main + 'px;';
          if (getComputedStyle(c).display !== 'none' && getComputedStyle(c).position !== 'absolute') first = false;
          if (c.__gap === want) continue;
          if (c.__gap) c.__gap.split(';').forEach(function (d) { if (d) s.removeProperty(d.split(':')[0]); });
          want.split(';').forEach(function (d) { if (d) s.setProperty(d.split(':')[0], d.split(':')[1]); });
          c.__gap = want;
        }
      }
    };
    var later = function () { if (!pending) { pending = true; setTimeout(fix, 30); } };
    new MutationObserver(later).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
    window.addEventListener('resize', later);
    later();
  };
  if (document.body) setup(); else document.addEventListener('DOMContentLoaded', setup);
})();
