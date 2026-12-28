/* CareMate free trial + subscription screen (profile page).
 * - Shows "Free trial: N days left" while the trial runs, and the plans + payment screen when it ends.
 * - Payment: the user pays through the owner's scanner (put the image at  payment-qr.png  next to index.html),
 *   then sends the payment reference. The owner approves it in the admin panel. */
(function () {
  'use strict';
  var API = function () { return window.CareMateAPI; };
  var $ = function (id) { return document.getElementById(id); };
  var info = null, ov = null, locked = false;

  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
  function user() { try { return JSON.parse(localStorage.getItem('careMateUser') || 'null') || {}; } catch (e) { return {}; } }

  /* owner shortcut to the admin panel */
  function adminLink() {
    var right = document.querySelector('.pf-right');
    if (!user().admin || !right || $('pfAdmin')) return;
    var b = el('button', 'pf-back', '<i class="fa-solid fa-user-shield"></i> Admin'); b.id = 'pfAdmin'; b.type = 'button';
    b.onclick = function () { location.href = 'admin.html'; }; right.insertBefore(b, right.firstChild);
  }

  /* small pill, bottom-left */
  /* the Subscription button in the bottom bar carries the trial / premium days */
  var lastSt = null;
  window.cmSubPaint = function () {
    var b = document.querySelector('[data-a="sub"]'); if (!b) return false;
    var o = b.querySelector('.bn-badge'); if (o) o.remove();
    var st = lastSt; if (!st || st.state === 'admin') return true;
    var t = st.state === 'expired' ? 'Subscribe' : st.state === 'trial' ? 'Free trial · ' + st.daysLeft + 'd left' : 'Premium · ' + st.daysLeft + 'd';
    var s = document.createElement('small'); s.className = 'bn-badge' + (st.state === 'expired' || (st.state === 'trial' && st.daysLeft <= 1) ? ' warn' : ''); s.textContent = t; b.appendChild(s); return true;
  };
  function pill(st) {
    lastSt = st; var p = $('subPill'); if (p) p.remove();
    if (window.cmSubPaint() ) { if (st && st.state === 'expired') return; return; }
    if (!st || st.state === 'admin' || st.state === 'expired') return;
    var days = st.daysLeft + (st.daysLeft === 1 ? ' day' : ' days');
    p = el('button', 'sub-pill' + (st.state === 'trial' && st.daysLeft <= 1 ? ' warn' : ''),
      st.state === 'trial' ? '<i class="fa-solid fa-gift"></i> Free trial: ' + days + ' left' : '<i class="fa-solid fa-crown"></i> Premium: ' + days + ' left');
    p.id = 'subPill'; p.type = 'button'; p.onclick = function () { open(false); };
    document.body.appendChild(p);
  }

  /* during the 3-day trial: ask the user (once a day) to take a subscription plan before the trial ends */
  function nudge(st) {
    if (!st || st.state !== 'trial' || $('subNudge')) return;
    if (info && (info.payments || []).some(function (p) { return p.status === 'pending'; })) return;
    var today = new Date().toDateString(), seen = null;
    try { seen = localStorage.getItem('careMateSubNudge'); } catch (e) {}
    if (seen === today) return;
    setTimeout(async function () {
      if ($('subNudge') || busy()) return;
      if (!info) await load();
      if (info && (info.payments || []).some(function (p) { return p.status === 'pending'; })) return;   // already paid: do not ask again
      var from = '';
      if (info && info.plans) { var pr = Object.keys(info.plans).map(function (k) { return info.plans[k].price; }); if (pr.length) from = ' Plans start at ₹' + Math.min.apply(null, pr) + '.'; }
      var d = st.daysLeft, last = d <= 1;
      var head = last ? 'Last day of your free trial' : d >= 3 ? 'Your 3-day free trial has started' : d + ' days of free trial left';
      var body = last ? 'Take a subscription plan today so your diet plan, yoga and reminders keep working without a break.'
        : 'Enjoy full access. Please take a subscription plan before the trial ends so nothing stops.';
      var n = el('div', 'sub-nudge' + (last ? ' warn' : ''), '<i class="fa-solid fa-crown"></i><div><b></b><span></span><div class="sub-nb"><button type="button" class="go">View plans</button><button type="button" class="later">Later</button></div></div>');
      n.id = 'subNudge'; n.setAttribute('role', 'status');
      n.querySelector('b').textContent = head; n.querySelector('span').textContent = body + from;
      var close = function () { n.remove(); try { localStorage.setItem('careMateSubNudge', today); } catch (e) {} };
      n.querySelector('.go').onclick = function () { close(); open(false); };
      n.querySelector('.later').onclick = close;
      document.body.appendChild(n);
    }, 2500);
  }

  function build() {
    if (ov) return;
    ov = el('div', 'sub-ov'); ov.hidden = true; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'Subscription');
    document.body.appendChild(ov);
    ov.addEventListener('click', function (e) { if (e.target === ov && !locked) ov.hidden = true; });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !locked && !ov.hidden) ov.hidden = true; });
  }

  function render(extend) {
    var st = info.access, plans = info.plans, pending = (info.payments || []).filter(function (p) { return p.status === 'pending'; })[0];
    var chosen = 'quarterly', keys = Object.keys(plans);
    var head = st.state === 'expired' ? 'Your free ' + info.trialDays + '-day trial has ended' : st.state === 'trial' ? 'Free trial: ' + st.daysLeft + ' day' + (st.daysLeft === 1 ? '' : 's') + ' left' : 'Your Premium plan';
    var lead = st.state === 'expired' ? 'Subscribe to keep your diet plan, yoga, reminders and progress. Everything you saved is safe and comes back as soon as you subscribe.'
      : st.state === 'trial' ? 'Enjoy full access. Please take a plan before your free trial ends. The days you buy are added after your trial, so you lose nothing.' : 'Active for ' + st.daysLeft + ' more day' + (st.daysLeft === 1 ? '' : 's') + '. You are subscribed.';
    ov.innerHTML = '';
    var c = el('div', 'sub-card'); ov.appendChild(c);
    if (!locked) { var x = el('button', 'sub-x', '&times;'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.onclick = function () { ov.hidden = true; }; c.appendChild(x); }
    c.appendChild(el('h2', '', head)); c.appendChild(el('p', 'sub-lead', lead));

    if (st.state === 'trial' && !locked) {
      var tb = el('button', 'sub-trial', '<i class="fa-solid fa-gift"></i> Continue my free trial <small>' + st.daysLeft + ' day' + (st.daysLeft === 1 ? '' : 's') + ' left</small>');
      tb.type = 'button'; tb.onclick = function () { ov.hidden = true; }; c.appendChild(tb);
    }

    if (pending) c.appendChild(el('div', 'sub-pend', '<b>Payment received for review.</b> We are checking reference ' + pending.reference.replace(/[<>&"]/g, '') + '. Your plan will be switched on shortly (usually within a few hours).'));

    /* already paid or subscribed: no "join" form again */
    if (pending) return;
    if (st.state === 'active' && !extend) {
      var more = el('button', 'sub-go', 'Extend my plan'); more.type = 'button'; more.onclick = function () { render(true); }; c.appendChild(more);
      return;
    }

    var grid = el('div', 'sub-plans'); c.appendChild(grid);
    keys.forEach(function (k) {
      var p = plans[k], b = el('button', 'sub-plan' + (k === chosen ? ' on' : ''), (k === 'quarterly' ? '<em>Popular</em>' : '') + '<span>' + p.label + '</span><b>₹' + p.price + '</b><span>' + p.days + ' days</span>');
      b.type = 'button'; b.dataset.k = k; b.onclick = function () { chosen = k; grid.querySelectorAll('.sub-plan').forEach(function (n) { n.classList.toggle('on', n.dataset.k === k); }); upd(); };
      grid.appendChild(b);
    });

    if (info.razorpayKey) {
      var online = el('button', 'sub-go', 'Pay online (plan starts instantly)'); online.type = 'button'; c.appendChild(online);
      var omsg = el('p', 'sub-msg'); omsg.setAttribute('role', 'alert'); c.appendChild(omsg);
      online.onclick = function () { payOnline(chosen, online, omsg); };
      c.appendChild(el('p', 'sub-lead', 'Or pay with the scanner and send us the reference:'));
    }
    var pay = el('div', 'sub-pay'); c.appendChild(pay);
    var qr = el('div', 'sub-qr', 'Payment scanner<br>will appear here'); pay.appendChild(qr);
    var probe = new Image(); probe.alt = 'Scan to pay'; probe.onload = function () { qr.innerHTML = ''; qr.style.border = '0'; qr.appendChild(probe); }; probe.src = 'payment-qr.png';
    var steps = el('div', ''); pay.appendChild(steps);
    var amount = el('b', '', ''), upi = null;
    function upd() { amount.textContent = '₹' + plans[chosen].price; if (upi) upi.href = 'upi://pay?pa=' + encodeURIComponent(info.pay.upiId) + '&pn=' + encodeURIComponent(info.pay.payee || 'CareMate') + '&am=' + plans[chosen].price + '&cu=INR&tn=' + encodeURIComponent('CareMate ' + plans[chosen].label); }
    var ol = el('ol', 'sub-steps', '<li>Scan the code with any UPI app</li><li>Pay <span id="subAmt"></span></li><li>Type the payment reference (UTR) below</li>'); steps.appendChild(ol);
    ol.querySelector('#subAmt').replaceWith(amount);
    if (info.pay && info.pay.upiId) steps.appendChild(el('div', 'sub-upi', '').appendChild(document.createTextNode('UPI ID: ' + info.pay.upiId)).parentNode);

    if (info.pay && info.pay.upiId) { upi = el('a', 'sub-upi-btn', '<i class="fa-solid fa-mobile-screen-button"></i> Pay with my UPI app'); steps.appendChild(upi); }
    upd();
    c.appendChild(el('label', '', 'Payment reference (UTR / transaction ID)'));
    var inp = el('input'); inp.id = 'subRef'; inp.maxLength = 30; inp.autocomplete = 'off'; inp.placeholder = 'e.g. 412345678901'; inp.disabled = !!pending; c.appendChild(inp);
    var go = el('button', 'sub-go', pending ? 'Waiting for approval' : 'I have paid'); go.type = 'button'; go.disabled = !!pending; c.appendChild(go);
    var msg = el('p', 'sub-msg'); msg.setAttribute('role', 'alert'); c.appendChild(msg);
    go.onclick = async function () {
      var ref = inp.value.trim(); msg.className = 'sub-msg';
      if (!/^[A-Za-z0-9-]{6,30}$/.test(ref)) { msg.textContent = 'Enter the reference from your payment app (6 to 30 letters or digits).'; return; }
      go.disabled = true; go.textContent = 'Sending...';
      var r = await API().request('POST', '/api/subscription/claim', { plan: chosen, reference: ref });
      if (r.ok) { await load(); render(); return; }
      msg.textContent = r.offline ? 'Cannot reach the server. Please try again.' : r.error; go.disabled = false; go.textContent = 'I have paid';
    };
    if (locked && !pending) {
      var out = el('button', 'sub-out', 'Log out'); out.type = 'button';
      out.onclick = function () { try { localStorage.removeItem('careMateUser'); } catch (e) {} location.replace('index.html'); }; c.appendChild(out);
    }
  }

  function checkout() {
    return new Promise(function (ok, no) {
      if (window.Razorpay) return ok();
      var s = document.createElement('script'); s.src = 'https://checkout.razorpay.com/v1/checkout.js'; s.onload = ok; s.onerror = function () { s.remove(); no(); }; document.head.appendChild(s);
    });
  }
  async function payOnline(plan, btn, msg) {
    btn.disabled = true; msg.textContent = '';
    var fail = function (t) { msg.textContent = t || 'Online payment could not open. Please use the scanner.'; btn.disabled = false; };
    try { await checkout(); } catch (e) { return fail(); }
    var r = await API().request('POST', '/api/subscription/order', { plan: plan });
    if (!r.ok) return fail(r.error);
    new window.Razorpay({ key: info.razorpayKey, order_id: r.data.orderId, amount: r.data.amount, currency: 'INR', name: 'CareMate', description: info.plans[plan].label + ' plan',
      prefill: { name: user().name || '', email: user().email || '', contact: user().phone || '' }, theme: { color: '#0a7075' },
      modal: { ondismiss: function () { btn.disabled = false; } },
      handler: async function (res) {
        var v = await API().request('POST', '/api/subscription/verify', res);
        if (!v.ok) return fail(v.error || 'Could not confirm yet. Payment ID: ' + res.razorpay_payment_id);
        await load(); render(); API().checkStatus(); say('Payment successful. Your plan is active.');
      } }).open();
  }

  /* one pop-up at a time */
  function busy() { return !!document.querySelector('.sub-ov:not([hidden]), .sec-panel:not([hidden]), .bn-sheet:not([hidden]), .hp-modal:not([hidden]), .cover_box.active'); }
  function clearSmall() { var n = $('subNudge'); if (n) n.remove(); var t = $('cmToast'); if (t) t.classList.remove('show'); }

  var lastError = null;
  async function load() { var r = await API().request('GET', '/api/subscription'); lastError = r.ok ? null : r; if (r.ok) { info = r.data; return true; } return false; }
  function say(text) { if (window.CareMatePlan) CareMatePlan.say(text); else window.alert(text); }

  /* sign-in ran out: ask for the password here instead of going back to the home page */
  function signIn() {
    build(); locked = false; ov.innerHTML = '';
    var c = el('div', 'sub-card'); ov.appendChild(c);
    var x = el('button', 'sub-x', '&times;'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.onclick = function () { ov.hidden = true; }; c.appendChild(x);
    c.appendChild(el('h2', '', 'Confirm your password'));
    var who = el('p', 'sub-lead'); who.textContent = 'To open your subscription, enter the password for ' + (user().email || '+' + user().phone) + '.'; c.appendChild(who);
    var inp = el('input'); inp.type = 'password'; inp.autocomplete = 'current-password'; inp.setAttribute('aria-label', 'Password'); c.appendChild(inp);
    var go = el('button', 'sub-go', 'Continue'); go.type = 'button'; c.appendChild(go);
    var msg = el('p', 'sub-msg'); msg.setAttribute('role', 'alert'); c.appendChild(msg);
    go.onclick = async function () {
      if (inp.value.length < 6) { msg.textContent = 'Password must be at least 6 characters.'; return; }
      go.disabled = true;
      var r = await API().reconnect(inp.value);
      go.disabled = false;
      if (r.ok) { info = null; open(false); return; }
      msg.textContent = r.offline ? 'Cannot reach the server. Please try again.' : r.error;
    };
    inp.onkeydown = function (e) { if (e.key === 'Enter') go.click(); };
    clearSmall(); ov.hidden = false; inp.focus();
  }
  async function open(lock) {
    if (!API()) return;
    if (!API().loggedIn()) { signIn(); return; }
    build(); locked = !!lock || (info && info.access.state === 'expired');
    if (!info || lock !== false) await load();
    if (lastError && lastError.status === 401) { signIn(); return; }
    if (!info) { say('Cannot reach the server. Please try again.'); return; }
    locked = info.access.state === 'expired';
    document.body.style.overflow = ''; clearSmall(); render(); ov.hidden = false;
    var f = ov.querySelector('#subRef'); if (f && !f.disabled && locked) setTimeout(function () { f.focus(); }, 50);
  }

  function apply(st) {
    adminLink();
    if (!st) return;
    if (st.state === 'expired') open(true); else { if (ov && locked) ov.hidden = true; pill(st); nudge(st); }
  }
  document.addEventListener('caremate-status', function (e) { apply(e.detail); });
  document.addEventListener('caremate-paywall', function () { open(true); });
  window.CareMateSub = { open: function () { open(false); } };
  document.addEventListener('DOMContentLoaded', function () { adminLink(); if (API() && API().status()) apply(API().status()); if (location.hash === '#subscribe') open(false); });
})();
