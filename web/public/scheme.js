// Runs before the first paint (classic script in <head>, allowed by the CSP as
// 'self'): sets the colour scheme and swaps in the chosen design, so the page
// never flashes in the wrong colours. The app keeps both in sync afterwards.
(function () {
  var root = document.documentElement;
  var scheme = null;
  var design = null;
  try {
    scheme = localStorage.getItem('scheme') || localStorage.getItem('theme');
    design = localStorage.getItem('design');
  } catch (e) {
    /* storage unavailable */
  }
  if (scheme !== 'light' && scheme !== 'dark') {
    scheme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  root.setAttribute('data-scheme', scheme);
  if (design && /^[a-z0-9][a-z0-9-]{0,39}$/.test(design)) {
    var link = document.getElementById('theme-css');
    if (link) link.setAttribute('href', '/theme/' + design + '/theme.css');
  }
})();
