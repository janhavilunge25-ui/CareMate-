/* CareMate: reminders even when the app is closed (Web Push).
 * Works with the service worker (sw.js) and the server (backend/push.js). Shows a card in Reminders. */
(function () {
  'use strict';
  var BASE = window.CAREMATE_API || (location.protocol === 'file:' ? 'http://localhost:3000' : '');
  var ON = 'careMatePushOn', OFF = 'careMatePushOff';   // OFF = the person switched it off on purpose
  var supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  var ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  var busy = false, msg = '';

  function tok() { try { return localStorage.getItem('careMateToken'); } catch (e) { return null; } }
  function call(method, path, body, token) {
    return fetch(BASE + path, { method: method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (token || tok()) }, body: body ? JSON.stringify(body) : undefined, keepalive: true })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, status: r.status, data: d }; }); })
      .catch(function () { return { ok: false, offline: true, data: {} }; });
  }
  function ready() { return Promise.race([navigator.serviceWorker.ready, new Promise(function (_, no) { setTimeout(function () { no(new Error('sw')); }, 10000); })]); }
  function who() { try { var u = JSON.parse(localStorage.getItem('careMateUser') || 'null'); return u && (u.email || u.phone) ? u : null; } catch (e) { return null; } }

  /* The server forgot this device's sign-in (it restarted). Ask for the password once, reconnect, keep all local data. */
  function reconnect() {
    return new Promise(function (done) {
      var u = who(), ov = document.createElement('div'); ov.className = 'cm-rcn';
      ov.innerHTML = '<form class="cm-rcn-box" autocomplete="on"><b>Reconnect to turn on notifications</b>' +
        '<p>For your safety CareMate asks for your password once to reconnect this device. Your data stays as it is.</p>' +
        '<input type="password" name="pw" placeholder="Your password" autocomplete="current-password" required minlength="6">' +
        '<small class="cm-rcn-err" role="alert"></small><div class="cm-rcn-btns"><button type="button" class="cm-pb ghost" data-x="1">Not now</button><button type="submit" class="cm-pb">Reconnect</button></div></form>';
      document.body.appendChild(ov);
      var f = ov.querySelector('form'), err = ov.querySelector('.cm-rcn-err'), go = f.querySelector('[type=submit]'), inp = f.pw;
      function close(ok) { ov.remove(); done(ok); }
      f.querySelector('[data-x]').onclick = function () { close(false); };
      ov.addEventListener('click', function (e) { if (e.target === ov) close(false); });
      setTimeout(function () { inp.focus(); }, 50);
      f.onsubmit = function (e) {
        e.preventDefault(); err.textContent = ''; go.disabled = true; go.textContent = 'Connecting...';
        var id = u.email ? { email: u.email } : { phone: u.phone }, pw = inp.value;
        fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ password: pw }, id)) })
          .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, status: r.status, d: d }; }); })
          .then(function (r) {
            if (r.ok && r.d.token) { localStorage.setItem('careMateToken', r.d.token); if (window.CareMateAPI) CareMateAPI.refresh(); return true; }
            if (r.status === 401 && window.CareMateAPI && pw.length >= 6)       // the server was reset and lost the account: create it again and keep this device's data
              return CareMateAPI.auth('register', Object.assign({ name: u.name || 'CareMate user', password: pw }, id)).then(function (a) { if (a && a.ok) return true; err.textContent = 'That password is not correct.'; return false; });
            err.textContent = r.d && r.d.error ? r.d.error : 'Could not connect. Check your internet and try again.'; return false;
          }).catch(function () { err.textContent = 'Could not connect. Check your internet and try again.'; return false; })
          .then(function (ok) { if (ok) close(true); else { go.disabled = false; go.textContent = 'Reconnect'; } });
      };
    });
  }

  function keyBytes(b64) { var p = '='.repeat((4 - b64.length % 4) % 4), s = atob((b64 + p).replace(/-/g, '+').replace(/_/g, '/')), o = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) o[i] = s.charCodeAt(i); return o; }
  function sameKey(sub, bytes) { try { var a = new Uint8Array(sub.options.applicationServerKey); if (a.length !== bytes.length) return false; for (var i = 0; i < a.length; i++) if (a[i] !== bytes[i]) return false; return true; } catch (e) { return false; } }

  function status() {
    if (!supported) return ios && !standalone ? 'ios-install' : 'unsupported';
    if (ios && !standalone) return 'ios-install';
    if (Notification.permission === 'denied') return 'blocked';
    if (Notification.permission === 'granted' && localStorage.getItem(ON) === '1') return 'on';
    return 'off';
  }

  /* register this device with the server (safe to call again and again) */
  function subscribe() {
    return ready().then(function (reg) {
      return call('GET', '/api/push/key').then(function (k) {
        if (!k.ok || !k.data.key) throw new Error(k.offline ? 'offline' : 'server');
        var bytes = keyBytes(k.data.key);
        return reg.pushManager.getSubscription().then(function (sub) {
          if (sub && !sameKey(sub, bytes)) return sub.unsubscribe().then(function () { return null; });
          return sub;
        }).then(function (sub) { return sub || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes }); })
          .then(function (sub) { return call('POST', '/api/push/subscribe', { subscription: sub.toJSON(), tz: -new Date().getTimezoneOffset() }); });
      });
    }).then(function (r) { if (!r.ok) throw new Error(r.offline ? 'offline' : 'server'); try { localStorage.setItem(ON, '1'); } catch (e) {} });
  }

  function enable(silent) {
    if (busy) return Promise.resolve();
    var s = status(); if (s === 'unsupported' || s === 'ios-install' || s === 'blocked') { draw(); return Promise.resolve(); }
    if (!tok()) { if (!who()) { msg = 'Please log in to turn this on.'; draw(); return Promise.resolve(); }
      return reconnect().then(function (ok) { if (ok) return enable(silent); msg = 'Not turned on yet. Enter your password to connect this device.'; draw(); }); }
    try { localStorage.removeItem(OFF); } catch (e) {}
    busy = true; msg = ''; draw();
    var ask = Notification.permission === 'granted' ? Promise.resolve('granted') : Promise.resolve(Notification.requestPermission());
    return ask.then(function (p) {
      if (p !== 'granted') { msg = 'Notifications are blocked. Allow them for this site in your browser settings.'; return; }
      return subscribe().then(function () { msg = silent ? '' : 'Done. CareMate will remind you even when it is closed.'; });
    }).catch(function (e) { msg = e && e.message === 'offline' ? 'No internet connection. Try again when you are online.' : 'Could not turn this on. Please try again in a moment.'; })
      .then(function () { busy = false; draw(); });
  }

  function disable() {
    var t0 = tok();                                     // remember it now: a log-out removes the token a moment later
    try { localStorage.removeItem(ON); localStorage.setItem(OFF, '1'); } catch (e) {}
    if (!supported) return Promise.resolve();
    return navigator.serviceWorker.ready.then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (sub) {
      if (!sub) return; var ep = sub.endpoint;
      return sub.unsubscribe().then(function () { return t0 ? call('POST', '/api/push/unsubscribe', { endpoint: ep }, t0) : null; });
    }).catch(function () {}).then(function () { msg = 'Background reminders are off.'; draw(); });
  }

  function test() {
    if (busy) return; busy = true; msg = 'Sending a test...'; draw();
    call('POST', '/api/push/test').then(function (r) {
      busy = false;
      msg = r.ok && r.data.ok ? 'Test sent. Close CareMate and it should arrive in a few seconds.' : (r.data && r.data.error) || 'The test could not be sent. Turn it off and on again.';
      draw();
    });
  }

  function draw() {
    try { document.dispatchEvent(new CustomEvent('caremate-push')); } catch (e) {}
    var box = document.getElementById('cmPush'); if (!box) return;
    var s = status(), on = s === 'on';
    var sub = { on: 'On for this device. You get reminders even when CareMate is closed.',
      off: 'Get your medicine, meal, yoga and water reminders even when CareMate is closed.',
      blocked: 'Notifications are blocked. Allow them for this site in your browser settings, then come back.',
      'ios-install': 'On iPhone: tap Share, then “Add to Home Screen”. Open CareMate from your home screen and turn this on.',
      unsupported: 'This browser cannot send reminders when closed. Try Chrome on Android, or install CareMate to your home screen.' }[s];
    box.innerHTML = '<div class="cm-rc-h"><span class="cm-rc-ico"><i class="fa-solid fa-bell"></i></span><div><b>Reminders when CareMate is closed</b><small></small></div>' +
      '<span class="cm-pstate ' + (on ? 'ok' : '') + '">' + (on ? 'ON' : 'OFF') + '</span></div>' +
      (s === 'off' || on ? '<div class="cm-pbtns">' + (on ? '<button type="button" class="cm-pb" data-a="test">Send test</button><button type="button" class="cm-pb ghost" data-a="off">Turn off</button>'
        : '<button type="button" class="cm-pb" data-a="on"' + (busy ? ' disabled' : '') + '>' + (busy ? 'Please wait...' : 'Turn on') + '</button>') + '</div>' : '') +
      '<p class="cm-pmsg" role="status"></p>';
    box.querySelector('small').textContent = sub; box.querySelector('.cm-pmsg').textContent = msg;
    box.querySelectorAll('.cm-pb').forEach(function (b) { b.addEventListener('click', function () { var a = b.dataset.a; if (a === 'on') enable(false); else if (a === 'off') disable(); else test(); }); });
  }

  window.cmPushDraw = draw;
  window.cmPushStatus = status;
  window.cmPushMsg = function () { return msg; };
  window.cmPushBusy = function () { return busy; };
  window.cmPushEnable = function (silent) { return enable(silent !== false); };
  window.cmPushDisable = disable;

  /* each visit: if the person turned it on before, quietly make sure the server still knows this device (also fixes a changed time zone or key) */
  window.addEventListener('load', function () {
    if (!supported || !tok()) return;
    var off = localStorage.getItem(OFF) === '1';
    if (Notification.permission === 'granted' && !off) subscribe().catch(function () {});            // ON by default
    else if (Notification.permission === 'default' && !off && !(ios && !standalone)) {
      /* ON by default: browsers only allow the permission question after a tap, so ask on the first tap */
      var ask = function () { document.removeEventListener('pointerdown', ask, true); setTimeout(function () { if (tok() && localStorage.getItem(OFF) !== '1') enable(true); }, 300); };
      document.addEventListener('pointerdown', ask, true);
    }
  });
})();
