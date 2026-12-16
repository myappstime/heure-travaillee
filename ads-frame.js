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
  const report = state => parent.postMessage({ type: 'ht-ad-state', state }, event.origin);
  script.addEventListener('error', () => report('error'));
  script.addEventListener('load', () => report('loaded'));
  function inspect() {
    const visible = [...document.querySelectorAll('iframe,img,video,canvas')].some(el => {
      const r = el.getBoundingClientRect();
      return r.width >= 40 && r.height >= 20 && getComputedStyle(el).visibility !== 'hidden';
    });
    report(visible ? 'candidate' : 'empty');
  }
  new MutationObserver(inspect).observe(document.body, { childList: true, subtree: true, attributes: true });
  setInterval(inspect, 2000);
  marker.before(script);
}

window.addEventListener('message', loadBanner);
