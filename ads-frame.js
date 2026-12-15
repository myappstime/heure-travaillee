function loadBanner(event) {
  if (parent === window || event.source !== parent || event.origin !== location.origin ||
      event.data !== 'load-hilltopads') return;
  window.removeEventListener('message', loadBanner);
  const marker = document.currentScript || document.querySelector('script');
  const script = document.createElement('script');
  script.settings = {};
  script.src = 'https://unfoldedtrade.com/b/XIVisTd.G_lX0UYyWlcC/pe/ma9CurZuU/lIkiPITPcy3GMwzkUd4gMNTOcctPN-z/cizVNfTugByzMuQp';
  script.async = true;
  script.referrerPolicy = 'no-referrer';
  marker.before(script);
}

window.addEventListener('message', loadBanner);
