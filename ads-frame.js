function loadBanner(event) {
  if (parent === window || event.source !== parent || event.origin !== location.origin ||
      event.data !== 'load-hilltopads') return;
  window.removeEventListener('message', loadBanner);
  const marker = document.currentScript || document.querySelector('script');
  const script = document.createElement('script');
  script.settings = {};
  script.src = 'https://unfoldedtrade.com/biXEV.s/d/GalV0-YNWLcH/He-mx9BuhZZUslok/PHTHcS3fMuzcU/4xMOTKcmtnNrz/cMz/NUTegZylMNQW';
  script.async = true;
  script.referrerPolicy = 'no-referrer';
  marker.before(script);
}

window.addEventListener('message', loadBanner);
