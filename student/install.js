'use strict';
// A browser may only show its native installation UI in response to a user gesture.
(() => {
  const dialog = document.getElementById('dduInstallDialog');
  if (!dialog) return;
  const manual = [...document.querySelectorAll('[data-pwa-install]')];
  const primary = dialog.querySelector('[data-install-primary]');
  const dismiss = [...dialog.querySelectorAll('[data-install-dismiss]')];
  const instructions = dialog.querySelector('[data-install-instructions]');
  const details = dialog.querySelector('[data-install-details]');
  const note = dialog.querySelector('[data-install-note]');
  const media = window.matchMedia('(display-mode: standalone)');
  const ios = /iPad|iPhone|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(navigator.userAgent);
  const key = 'ddu.installOffer.v1:' + new URL('./', location.href).pathname;
  let pending = null, dismissed = false, installedThisPage = false, busy = false;
  let promptedAutomatically = false;
  try { dismissed = localStorage.getItem(key) === 'dismissed'; } catch (_) {}
  const installed = () => installedThisPage || navigator.standalone === true || media.matches;
  function remember() {
    dismissed = true;
    try { localStorage.setItem(key, 'dismissed'); } catch (_) {}
  }
  function close() {
    if (dialog.open) dialog.close();
  }
  function syncButtons() {
    manual.forEach(b => b.hidden = installed() || !navigator.onLine || !window.isSecureContext || typeof dialog.showModal !== 'function');
    if (installed()) close();
  }
  function render() {
    const native = !!pending;
    primary.hidden = !native;
    primary.disabled = busy;
    details.hidden = native;
    instructions.replaceChildren();
    if (native) {
      note.textContent = 'Your browser will ask you to confirm. No app store is needed.';
      return;
    }
    const steps = ios ?
      ['Open this page in Safari.', 'Tap Share (the square with an upward arrow).', 'Choose Add to Home Screen, then tap Add. If offered, enable Open as Web App.'] :
      android ?
      ['Open this page in Chrome or another browser that supports web apps.', 'Open the browser menu (⋮).', 'Choose Install app or Add to Home screen, if available.'] :
      ['Look for the install icon beside the browser address bar.', 'Or open the browser menu and look for Install app, Apps, or Add to Dock (on supported Safari versions).'];
    for (const step of steps) {
      const li = document.createElement('li');
      li.textContent = step;
      instructions.append(li);
    }
    note.textContent = 'Installation options depend on your browser and device.';
  }
  function offer(automatic) {
    if (installed() || !navigator.onLine || !window.isSecureContext || busy) return;
    if (automatic && (dismissed || promptedAutomatically || (!pending && !ios))) return;
    render();
    if (dialog.open) return;
    if (typeof dialog.showModal !== 'function') return;
    if (automatic) promptedAutomatically = true;
    dialog.showModal();
  }
  for (const button of manual) button.addEventListener('click', () => offer(false));
  for (const button of dismiss) button.addEventListener('click', () => { remember(); close(); });
  dialog.addEventListener('cancel', event => { event.preventDefault(); remember(); close(); });
  primary.addEventListener('click', async () => {
    if (!pending || busy || installed()) return;
    const prompt = pending;
    pending = null;
    busy = true;
    primary.disabled = true;
    remember();
    // Close our dialog first; prompt() is invoked directly within the trusted click.
    close();
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      if (choice?.outcome === 'accepted') { installedThisPage = true; }
    } catch (error) {
      console.warn('Native installation prompt unavailable.', error);
      if (!installed()) { busy = false; offer(false); }
    } finally {
      busy = false;
      syncButtons();
      if (dialog.open) render();
    }
  });
  window.addEventListener('beforeinstallprompt', event => {
    if (installed()) return;
    event.preventDefault();
    pending = event;
    syncButtons();
    if (dialog.open) render();
    else offer(true);
  });
  window.addEventListener('appinstalled', () => {
    pending = null;
    installedThisPage = true;
    remember();
    close();
    syncButtons();
  });
  window.addEventListener('online', () => { syncButtons(); offer(true); });
  window.addEventListener('offline', () => { syncButtons(); close(); });
  media.addEventListener?.('change', syncButtons);
  syncButtons();
  // iOS does not expose beforeinstallprompt; offer the home-screen steps instead.
  if (ios) offer(true);
})();
