// Applies the saved light or dark theme before the page draws, so it never flashes.
(function () {
  var t = 'dark';
  try { t = localStorage.getItem('tfx-theme') || 'dark'; } catch (e) { /* storage unavailable */ }
  if (t !== 'light' && t !== 'dark') t = 'dark';
  document.documentElement.setAttribute('data-theme', t);
}());
