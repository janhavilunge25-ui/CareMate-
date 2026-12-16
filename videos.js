/* CareMate 3D animated guides (yoga + meditation).
 * - Clips load only when they scroll into view and pause when they leave (saves mobile data and battery).
 * - Tap a clip to watch it larger with play / pause. Folder: /videos  (.mp4 + .jpg poster). */
(function () {
  'use strict';
  var still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var seen = new WeakSet();
  var io = 'IntersectionObserver' in window ? new IntersectionObserver(function (list) {
    list.forEach(function (e) {
      var v = e.target;
      if (e.isIntersecting) {
        if (!v.getAttribute('src')) v.src = v.dataset.src;
        if (!still) { var p = v.play(); if (p && p.catch) p.catch(function () {}); }
      } else if (!v.paused) v.pause();
    });
  }, { threshold: 0.35 }) : null;

  function scan() {
    document.querySelectorAll('video[data-src]').forEach(function (v) {
      if (seen.has(v)) return; seen.add(v);
      if (io) io.observe(v); else { v.src = v.dataset.src; }
    });
  }
  new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', scan);

  /* tap to enlarge */
  var box = null;
  function close() { if (!box) return; var v = box.querySelector('video'); if (v) v.pause(); box.remove(); box = null; document.body.style.overflow = ''; }
  function open(src, poster, label) {
    close();
    box = document.createElement('div'); box.className = 'vd-ov'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', label || 'Animation');
    box.innerHTML = '<div class="vd-card"><button type="button" class="vd-x" aria-label="Close">&times;</button><video controls loop muted playsinline autoplay></video><p></p></div>';
    var v = box.querySelector('video'); v.poster = poster || ''; v.src = src; box.querySelector('p').textContent = label || '';
    box.addEventListener('click', function (e) { if (e.target === box || e.target.className === 'vd-x') close(); });
    document.body.appendChild(box); document.body.style.overflow = 'hidden';
    var pl = v.play(); if (pl && pl.catch) pl.catch(function () {});
    box.querySelector('.vd-x').focus();
  }
  function trigger(el) {
    var v = el.querySelector('video'); if (!v) return;
    open(v.dataset.src, v.getAttribute('poster'), (v.getAttribute('aria-label') || '').replace(/^3D animation of /, ''));
  }
  document.addEventListener('click', function (e) { var w = e.target.closest('.cm-pfig.vid, .yg-wrap.vid'); if (w) trigger(w); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') close();
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('.cm-pfig.vid, .yg-wrap.vid')) { e.preventDefault(); trigger(e.target); }
  });
})();
