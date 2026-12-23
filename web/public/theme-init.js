// Shows the chosen theme before the first paint; the app's own code loads too late for that.
// A file of its own because the site's CSP blocks inline scripts. Does what setTheme in
// src/theme.ts does; src/theme.test.ts checks that both end up the same.
(() => {
  let theme;
  try {
    theme = localStorage.getItem('theme');
  } catch {
    return; // storage refused: follow the device
  }
  if (theme !== 'light' && theme !== 'dark') return;
  document.documentElement.dataset.theme = theme;
  for (const bar of document.querySelectorAll('meta[name="theme-color"]')) {
    bar.media = bar.dataset.for === theme ? 'all' : 'not all';
  }
})();
