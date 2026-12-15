function loadBanner(event) {
  if (parent === window || event.source !== parent || event.origin !== location.origin ||
      event.data !== 'load-hilltopads') return;
  window.removeEventListener('message', loadBanner);
  const marker = document.currentScript || document.querySelector('script');
  const script = document.createElement('script');
  script.settings = {};
  script.src = 'https://unfoldedtrade.com/bQXOV.sHdDGllZ0YYUW/cH/UeOm/9KuLZOUrlFk/PITDcq3/MXzLUD4nMMT_c/tiN/zVczz_NrTZgayeMlQF';
  script.async = true;
  script.referrerPolicy = 'no-referrer';
  marker.before(script);
}

window.addEventListener('message', loadBanner);
