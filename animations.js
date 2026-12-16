/* CareMate 3D animated GIF guides (yoga + meditation).
 * Tap a picture to see it larger. Files live in the /animations folder. */
(function () {
  'use strict';
  var box = null;
  function close() { if (box) { box.remove(); box = null; document.body.style.overflow = ''; } }
  function open(src, label) {
    close();
    box = document.createElement('div'); box.className = 'vd-ov'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', label || 'Animation');
    box.innerHTML = '<div class="vd-card"><button type="button" class="vd-x" aria-label="Close">&times;</button><img alt=""><p></p></div>';
    var im = box.querySelector('img'); im.src = src; im.alt = label || '';
    box.querySelector('p').textContent = label || '';
    box.addEventListener('click', function (e) { if (e.target === box || e.target.className === 'vd-x') close(); });
    document.body.appendChild(box); document.body.style.overflow = 'hidden';
    box.querySelector('.vd-x').focus();
  }
  function trigger(el) {
    var im = el.querySelector('img'); if (!im) return;
    open(im.dataset.full || im.src, (im.getAttribute('alt') || '').replace(/^3D animation of /, ''));
  }
  document.addEventListener('click', function (e) { var w = e.target.closest('.cm-pfig.vid, .yg-wrap.vid'); if (w) trigger(w); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') close();
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('.cm-pfig.vid, .yg-wrap.vid')) { e.preventDefault(); trigger(e.target); }
  });
})();
