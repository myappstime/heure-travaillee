const TAG = 'AW-18634057053';
const SIGN_UP = TAG + '/mefHCPCih8wdEN3KtLVF';
const CONSENT = 'ht-google-ads-consent';
const PENDING = 'ht-google-ads-signup';

function load(key) {
  try { return localStorage.getItem(key); }
  catch { return null; }
}

function store(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Tracking is optional even if the browser blocks storage.
  }
}

export function googleAds() {
  const panel = document.getElementById('adsConsent');
  let allowed = load(CONSENT) === 'yes';
  let tag;

  function consent(granted) {
    return {
      ad_storage: granted ? 'granted' : 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
      analytics_storage: 'denied'
    };
  }

  function start() {
    const current = new URL(location.href);
    if (!allowed || current.hash || ['code', 'error', 'access_token'].some(key => current.searchParams.has(key))) return false;
    if (tag) return true;
    const page = new URL(current.pathname, current.origin);
    for (const key of ['gclid', 'gbraid', 'wbraid', 'dclid']) {
      const identifier = current.searchParams.get(key);
      if (identifier && /^[a-zA-Z0-9._-]{1,256}$/.test(identifier)) page.searchParams.set(key, identifier);
    }

    window.dataLayer = window.dataLayer || [];
    tag = function gtag() { window.dataLayer.push(arguments); };
    window.gtag = tag;
    tag('consent', 'default', consent(false));
    tag('set', 'ads_data_redaction', true);
    tag('consent', 'update', consent(true));
    tag('js', new Date());
    tag('config', TAG, {
      page_location: page.href,
      page_referrer: '',
      send_page_view: false,
      allow_google_signals: false,
      allow_ad_personalization_signals: false
    });
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://www.googletagmanager.com/gtag/js?id=' + TAG;
    document.head.append(script);
    return true;
  }

  function applyChoice(choice) {
    allowed = choice === 'yes';
    panel.hidden = true;
    if (!allowed) {
      store(PENDING, null);
      tag?.('consent', 'update', consent(false));
    } else if (tag) {
      tag('consent', 'update', consent(true));
    } else {
      start();
    }
  }

  for (const choice of panel.querySelectorAll('[data-ads-consent]')) {
    choice.onclick = () => {
      store(CONSENT, choice.dataset.adsConsent);
      applyChoice(choice.dataset.adsConsent);
    };
  }
  for (const button of document.querySelectorAll('[data-ads-settings]')) {
    button.onclick = () => {
      panel.hidden = !panel.hidden;
      if (!panel.hidden) {
        panel.scrollIntoView({ block: 'nearest' });
        panel.querySelector('button').focus({ preventScroll: true });
      }
    };
  }
  window.addEventListener('storage', event => {
    if (event.key === CONSENT) applyChoice(event.newValue);
  });
  panel.hidden = load(CONSENT) !== null;
  start();

  return {
    start,
    remember(user) {
      if (!allowed || !user?.id || !user.identities?.length) return;
      store(PENDING, JSON.stringify({ id: user.id, event: crypto.randomUUID(), time: Date.now() }));
    },
    complete(user) {
      if (!allowed || !user?.email_confirmed_at) return;
      let pending;
      try { pending = JSON.parse(load(PENDING)); }
      catch { return; }
      if (!pending) return;
      if (Date.now() - pending.time > 7 * 86400000) {
        store(PENDING, null);
        return;
      }
      if (pending.id !== user.id || !start()) return;
      store(PENDING, null);
      tag('event', 'conversion', {
        send_to: SIGN_UP,
        value: 1.0,
        currency: 'EUR',
        transaction_id: pending.event
      });
    }
  };
}
