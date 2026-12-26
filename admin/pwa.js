'use strict';
(() => {
  const installButtons = [...document.querySelectorAll('[data-pwa-install]')];
  const updateButtons = [...document.querySelectorAll('[data-pwa-update]')];
  const status = [...document.querySelectorAll('[data-pwa-offline]')];
  let deferredPrompt = null;
  let registration = null;
  let updateRequested = false;
  const showInstall = visible => installButtons.forEach(b => b.hidden = !visible);
  const showUpdate = visible => updateButtons.forEach(b => b.hidden = !visible);
  const syncNetwork = () => status.forEach(element => element.hidden = navigator.onLine);
  syncNetwork();
  window.addEventListener('online', syncNetwork);
  window.addEventListener('offline', syncNetwork);
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    deferredPrompt = event;
    showInstall(true);
  });
  for (const button of installButtons) button.addEventListener('click', async () => {
    if (!deferredPrompt) return;
    const prompt = deferredPrompt;
    deferredPrompt = null;
    showInstall(false);
    try { await prompt.prompt(); } catch (error) { console.warn('Admin app installation unavailable.', error); }
  });
  window.addEventListener('appinstalled', () => { deferredPrompt = null; showInstall(false); });
  for (const button of updateButtons) button.addEventListener('click', () => {
    if (!registration?.waiting) return;
    if (!confirm('Finish any unsaved review or upload first. Updating will reload the admin app and require signing in again. Continue?')) return;
    updateRequested = true;
    showUpdate(false);
    registration.waiting.postMessage('ACTIVATE_ADMIN_UPDATE');
  });
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (updateRequested) location.reload();
  });
  navigator.serviceWorker.register('./service-worker.js', {scope:'./'}).then(reg => {
    registration = reg;
    if (reg.waiting && navigator.serviceWorker.controller) showUpdate(true);
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      if (!worker) return;
      const check = () => { if (worker.state === 'installed' && navigator.serviceWorker.controller) showUpdate(true); };
      worker.addEventListener('statechange', check);
      check();
    });
  }).catch(error => console.warn('Admin PWA could not be registered.', error));
})();
