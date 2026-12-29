/* Thème clair / sombre du site : mémorisé dans localStorage (clé « ifsi_theme »),
   sinon suit la préférence système. Pose data-theme="dark" sur <html> et ajoute
   le bouton bascule en haut à droite de chaque page. */
(function () {
  var KEY = 'ifsi_theme';
  var root = document.documentElement;
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function stored() {
    try { return localStorage.getItem(KEY); } catch (e) { return null; }
  }
  function system() { return mq && mq.matches ? 'dark' : 'light'; }
  function apply(theme) {
    if (theme === 'dark') root.setAttribute('data-theme', 'dark');
    else root.removeAttribute('data-theme');
    var b = document.getElementById('theme-toggle');
    if (b) {
      b.textContent = theme === 'dark' ? '☀️' : '🌙';
      b.setAttribute('aria-label', theme === 'dark' ? 'Passer en mode clair' : 'Passer en mode sombre');
      b.title = b.getAttribute('aria-label');
    }
  }
  function toggle() {
    var next = (root.getAttribute('data-theme') === 'dark') ? 'light' : 'dark';
    try { localStorage.setItem(KEY, next); } catch (e) {}
    apply(next);
  }

  apply(stored() || system());

  function addButton() {
    if (document.getElementById('theme-toggle')) return;
    var b = document.createElement('button');
    b.id = 'theme-toggle';
    b.type = 'button';
    b.addEventListener('click', toggle);
    var host = document.querySelector('.wrap') || document.body;
    host.insertBefore(b, host.firstChild);
    apply(root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addButton);
  else addButton();

  if (mq) {
    var onChange = function () { if (!stored()) apply(system()); };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }
})();
