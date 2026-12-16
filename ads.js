const choiceKey = 'ht-hilltopads-consent';

export function startAds(client, viewer) {
  const panel = document.getElementById('advertising');
  const prompt = document.getElementById('advertisingPrompt');
  const slot = document.getElementById('advertisingSlot');
  const preferences = document.getElementById('adPrivacyChoice');
  const summary = document.getElementById('workApp');
  let choice = '', frame, permitted = false, previous, revision = 0, adState = 'empty';
  try { choice = localStorage.getItem(choiceKey) || ''; } catch { /* Keep the choice in memory. */ }

  function show() {
    prompt.hidden = choice === 'yes';
    if (!permitted || choice !== 'yes') {
      frame?.remove();
      frame = undefined;
      adState = 'empty';
    } else if (!frame) {
      adState = 'pending';
      frame = document.createElement('iframe');
      frame.title = 'Publicité HilltopAds';
      frame.setAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox');
      frame.referrerPolicy = 'no-referrer';
      frame.addEventListener('load', event => {
        if (event.currentTarget === frame) frame.contentWindow.postMessage('load-hilltopads', '*');
      }, { once: true });
      frame.src = './ads-frame.html';
      slot.replaceChildren(frame);
    }
    panel.hidden = !permitted || choice === 'no' || (choice === 'yes' && !['pending','loaded','candidate'].includes(adState));
  }

  function setChoice(value) {
    const wasPermitted = permitted;
    choice = value;
    preferences.value = choice;
    try { localStorage.setItem(choiceKey, choice); } catch { /* Keep the choice in memory. */ }
    show();
    if (choice !== 'no') refresh();
    else if (wasPermitted) {
      document.querySelector('[data-tab="settings"]')?.click();
      document.getElementById('settingsAccount').open = true;
      const offer = document.getElementById('paypalOffers');
      const details = offer?.closest('details');
      if (details) { details.hidden = false; details.open = true; }
      offer?.scrollIntoView({ block: 'center' });
    }
  }

  function reset() {
    ++revision;
    previous = undefined;
    permitted = false;
    show();
  }

  async function refresh() {
    const current = viewer();
    if (summary.hidden || document.hidden || !current || navigator.onLine === false || choice === 'no') {
      reset();
      return;
    }
    if (previous !== current) reset();
    previous = current;
    const turn = ++revision;
    let eligible = current === 'visitor';
    try {
      if (current.admin) {
        const { data, error } = await client.from('ht_ad_settings').select('ads_enabled').eq('singleton', true).single();
        eligible = !error && data?.ads_enabled === true;
      } else if (current !== 'visitor') {
        const { data, error } = await client.from('ht_premium').select('premium_until')
          .eq('user_id', current.id).maybeSingle();
        eligible = !error && (!data?.premium_until || Date.parse(data.premium_until) <= Date.now());
      }
    } catch { eligible = false; }
    if (turn !== revision || summary.hidden || viewer() !== current) return;
    permitted = eligible;
    show();
  }

  window.addEventListener('message', event => {
    if (!frame || event.source !== frame.contentWindow || event.origin !== 'null' ||
        event.data?.type !== 'ht-ad-state') return;
    if (!['candidate', 'empty', 'error', 'loaded'].includes(event.data.state)) return;
    if ((adState === 'pending' && event.data.state === 'empty') ||
        (adState === 'candidate' && event.data.state === 'loaded')) return;
    adState = event.data.state;
    show();
  });
  preferences.value = choice;
  preferences.onchange = () => setChoice(preferences.value);
  document.getElementById('adAccept').onclick = () => setChoice('yes');
  document.getElementById('adDecline').onclick = () => setChoice('no');
  window.addEventListener('storage', event => {
    if (event.key === choiceKey || event.key === null) {
      choice = event.newValue || '';
      preferences.value = choice;
      show();
      refresh();
    }
  });
  document.addEventListener('ht-tab-change', refresh);
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('focus', refresh);
  window.addEventListener('online', refresh);
  window.addEventListener('offline', reset);
  setInterval(refresh, 15000);
  return { refresh, reset };
}

