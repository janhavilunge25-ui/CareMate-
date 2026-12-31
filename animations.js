/* CareMate 3D animated GIF guides (yoga + meditation).
 * Tap a picture to see it larger. Files live in the /animations folder.
 * Photo guides (folder /photos) open a practice screen: the picture breathes with you and a timer counts down. */
(function () {
  'use strict';
  var box = null, tick = null;
  function close() { if (tick) { clearInterval(tick); tick = null; } if (box) { box.remove(); box = null; document.body.style.overflow = ''; } }
  var clock = function (s) { return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2); };
  /* Start / Pause, time left, and a breathe in / breathe out cue every 4 seconds */
  function practice(card, total) {
    var bar = document.createElement('div'); bar.className = 'vd-do';
    bar.innerHTML = '<p class="vd-cue" aria-live="polite">Get into the pose, then press Start</p><b class="vd-time"></b><button type="button" class="vd-go">Start</button>';
    card.appendChild(bar);
    var cue = bar.querySelector('.vd-cue'), time = bar.querySelector('.vd-time'), go = bar.querySelector('.vd-go'), left = total, done = 0;
    time.textContent = clock(left);
    go.addEventListener('click', function () {
      if (tick) { clearInterval(tick); tick = null; go.textContent = 'Resume'; card.classList.remove('running'); cue.textContent = 'Paused'; return; }
      if (!left) { left = total; done = 0; time.textContent = clock(left); }
      go.textContent = 'Pause'; card.classList.add('running'); cue.textContent = done % 8 < 4 ? 'Breathe in' : 'Breathe out';
      tick = setInterval(function () {
        left--; done++; time.textContent = clock(left);
        if (left <= 0) { clearInterval(tick); tick = null; card.classList.remove('running'); go.textContent = 'Again'; cue.textContent = 'Well done!'; if (window.cmPlayTone) window.cmPlayTone(); return; }
        var say = done % 8 < 4 ? 'Breathe in' : 'Breathe out'; if (cue.textContent !== say) cue.textContent = say;
      }, 1000);
    });
  }
  function open(src, label, secs) {
    close();
    box = document.createElement('div'); box.className = 'vd-ov'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', label || 'Animation');
    box.innerHTML = '<div class="vd-card"><button type="button" class="vd-x" aria-label="Close">&times;</button><img alt=""><p></p></div>';
    var im = box.querySelector('img'); im.src = src; im.alt = label || '';
    box.querySelector('p').textContent = label || '';
    if (secs) { var card = box.querySelector('.vd-card'); card.classList.add('photo'); practice(card, secs); }
    box.addEventListener('click', function (e) { if (e.target === box || e.target.className === 'vd-x') close(); });
    document.body.appendChild(box); document.body.style.overflow = 'hidden';
    box.querySelector('.vd-x').focus();
  }
  function trigger(el) {
    var im = el.querySelector('img'); if (!im) return;
    open(im.dataset.full || im.src, (im.getAttribute('alt') || '').replace(/^3D animation of /, ''), +im.dataset.secs || 0);
  }
  document.addEventListener('click', function (e) { var w = e.target.closest('.cm-pfig.vid, .yg-wrap.vid, .cm-medpic.vid'); if (w) trigger(w); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') close();
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('.cm-pfig.vid, .yg-wrap.vid, .cm-medpic.vid')) { e.preventDefault(); trigger(e.target); }
  });
})();
