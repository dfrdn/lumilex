/* Lumilex panel SDK v1. docs/developers/panels.md. AGPL-3.0. */
(function (w) {
  'use strict';
  var parentOrigin = null;
  var listeners = [];
  function send(msg) { w.parent.postMessage(msg, '*'); }
  w.addEventListener('message', function (e) {
    if (e.source !== w.parent || !e.data || e.data.type !== 'lumilex:context' || typeof e.data.token !== 'string') return;
    if (parentOrigin && e.origin !== parentOrigin) return;
    parentOrigin = e.origin;
    for (var i = 0; i < listeners.length; i++) listeners[i]({ token: e.data.token, expiresAt: e.data.expiresAt, origin: e.origin });
  });
  w.Lumilex = {
    /** Say the panel is ready; cb gets { token, expiresAt, origin } each time a context arrives. Call again for a fresh one. */
    ready: function (cb) { if (typeof cb === 'function' && listeners.indexOf(cb) < 0) listeners.push(cb); send({ type: 'lumilex:ready' }); },
    /** Ask for a height in pixels (120 to 1200). */
    resize: function (height) { send({ type: 'lumilex:resize', height: Number(height) }); },
    /** Show a short notice: tone 'info', 'success' or 'error'. */
    toast: function (message, tone) { send({ type: 'lumilex:toast', message: String(message), tone: tone || 'info' }); }
  };
})(window);
