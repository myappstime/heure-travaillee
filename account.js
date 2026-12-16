import { createClient } from './vendor/supabase.js';
import { SUPABASE_KEY, SUPABASE_URL } from './supabase-public.js';
import { readCache } from './work-data.js';
import { startSync } from './sync.js';
import { startSupport } from './support.js';
import { openGuest } from './guest.js';
import { startAds } from './ads.js';

const el = id => document.getElementById(id);
const work = window.htWork;
const recoveryKey = 'ht-password-recovery';
const guestKey = 'ht-visitor';
const link = new URL(location.href);
const returnedFromEmail = link.searchParams.has('code') || link.searchParams.has('error')
  || link.hash.includes('error_code=');
const oldPath = '/heure-travaillee/', newPath = '/timepilot/';
const legacyAddress = [oldPath, oldPath + 'index.html'].includes(link.pathname);
const canonicalAddress = [newPath, newPath + 'index.html'].includes(link.pathname);
const emailRouteKey = 'ht-timepilot-email-route';
// The old Supabase callback remains authorized. Same-origin storage and PKCE
// are retained; only a request originating on the new address is forwarded.
const redirectTo = canonicalAddress ? new URL(oldPath, link.origin).href : new URL('./', link).href;
function rememberEmailRoute() {
  try {
    if (canonicalAddress) localStorage.setItem(emailRouteKey, newPath);
    else localStorage.removeItem(emailRouteKey);
  } catch { /* The legacy callback remains usable. */ }
}
let returnToNewAddress = false;
if (returnedFromEmail) {
  try {
    returnToNewAddress = legacyAddress && localStorage.getItem(emailRouteKey) === newPath;
    if (canonicalAddress) localStorage.removeItem(emailRouteKey);
  } catch { /* Keep processing the callback on this address. */ }
}
if (returnToNewAddress) {
  const destination = new URL(newPath, link.origin);
  destination.search = link.search;
  destination.hash = link.hash;
  location.replace(destination.href);
  // Do not exchange the one-use PKCE code twice during navigation.
  await new Promise(() => {});
}

for (const id of ['newAddressLogin', 'newAddressLink']) el(id).hidden = !legacyAddress;
el('newAddressLink').onclick = async event => {
  event.preventDefault();
  const account = window.htAccount;
  try {
    if (work.hasDayDraft()) {
      alert('Enregistrez d’abord la journée en cours avant de changer d’adresse.');
      return;
    }
    await account?.flush();
    if (account && !account.canExit()) {
      alert('Une saisie doit encore être sauvegardée. Réessayez après synchronisation.');
      return;
    }
    location.assign(new URL(newPath, link.origin).href);
  } catch {
    alert('La sauvegarde est indisponible. Restez sur cette adresse et réessayez.');
  }
};

const client = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { flowType: 'pkce', storageKey: 'ht-auth-v1' },
  global: {
    fetch: async (url, options) => {
      const controller = new AbortController();
      const cancel = () => controller.abort();
      options?.signal?.addEventListener('abort', cancel, { once: true });
      if (options?.signal?.aborted) cancel();
      const timer = setTimeout(cancel, 25000);
      try {
        return await fetch(url, { ...options, signal: controller.signal });
      } finally {
        clearTimeout(timer);
        options?.signal?.removeEventListener('abort', cancel);
      }
    }
  }
});

const modes = {
  login: ['Connexion', 'Se connecter'],
  signup: ['Créer un compte', 'S’inscrire'],
  forgot: ['Mot de passe oublié', 'Envoyer le lien'],
  recovery: ['Nouveau mot de passe', 'Enregistrer le mot de passe'],
  suspended: ['Compte suspendu', ''],
  unavailable: ['Connexion au compte', '']
};

let mode = 'login', active, identity, loginNotice, entering, generation = 0, logoutInProgress = false;
let emailAction, admin, support, checkingAccess, guestMode = false, guestTransition = false;
const ads = startAds(client, () => {
  if (el('workApp').hidden) return;
  if (guestMode) return 'visitor';
  if (!active?.current()) return;
  if (!active.admin && active.user.email?.toLowerCase() === 'tm--13@msn.com') return;
  return active;
});
const notify = message => { el('authNotice').textContent = message; };

function authMode(next, message = '') {
  mode = next;
  const [title, submit] = modes[mode];
  const canSubmit = !!submit;
  el('authTitle').textContent = title;
  el('authSubmit').textContent = submit;
  el('authForm').hidden = !canSubmit;
  el('authLinks').hidden = false;
  el('authEmailLabel').hidden = next === 'recovery';
  el('authEmail').disabled = next === 'recovery';
  el('authPasswordLabel').hidden = next === 'forgot';
  const password = el('authPassword');
  password.disabled = next === 'forgot';
  password.value = '';
  password.autocomplete = next === 'login' ? 'current-password' : 'new-password';
  password.minLength = next === 'login' ? 0 : 8;
  el('authLogin').hidden = !['signup', 'forgot'].includes(next);
  el('authSignup').hidden = next !== 'login';
  el('authForgot').hidden = next !== 'login';
  el('authVisit').hidden = next === 'recovery';
  el('authLogout').hidden = !['suspended', 'unavailable', 'recovery'].includes(next);
  el('authResend').hidden = next !== 'login' || !emailAction;
  notify(message);
}

function authError(error) {
  switch (error?.code) {
    case 'invalid_credentials': return 'Adresse e-mail ou mot de passe incorrect.';
    case 'email_not_confirmed': return 'Confirmez votre adresse avec le lien reçu par e-mail.';
    case 'weak_password': return 'Choisissez un mot de passe plus long et moins prévisible.';
    case 'same_password': return 'Choisissez un mot de passe différent de l’ancien.';
    case 'over_email_send_rate_limit':
    case 'over_request_rate_limit': return 'Trop de tentatives. Réessayez dans quelques minutes.';
    case 'signup_disabled': return 'Les inscriptions sont temporairement indisponibles.';
    case 'email_address_not_authorized': return 'L’envoi d’e-mails de confirmation est indisponible pour cette adresse.';
    default: return 'L’opération a échoué. Vérifiez la connexion et réessayez.';
  }
}

function hideWork() {
  el('workApp').hidden = true;
  ads.reset();
  work.setAdmin(false);
  work.setPremium(null);
  for (const item of document.querySelectorAll('.settings-item')) item.open = false;
  el('accountGate').hidden = false;
  work.clear();
  el('accountEmail').textContent = '';
  for (const id of ['legacyPanel', 'syncIssue', 'syncAlert', 'failedSave']) el(id).hidden = true;
  for (const id of ['syncChoices', 'backupList', 'syncStatus', 'legacyStatus']) el(id).replaceChildren();
  for (const id of ['dataRecovery', 'accountBackups', 'birthdayAccount', 'premiumAccount']) el(id).open = false;
  el('managePremium').hidden = true;
  el('adminQuickActions').hidden = true;
  el('accountRole').textContent = 'Standard';
  el('paypalOffers').hidden = false;
  el('premiumAccount').hidden = true;
  el('premiumProgress').hidden = true;
  el('premiumStatus').textContent = '';
  support?.clear();
  support = undefined;
  admin = false;
  window.htAccount = undefined;
  active = undefined;
}

function accountControls(visitor) {
  el('accountTitle').textContent = visitor ? 'Mode visiteur' : 'Mon compte';
  el('accountRole').textContent = visitor ? 'Visiteur' : admin ? 'Administrateur · Premium' : 'Standard';
  el('adminQuickActions').hidden = visitor || !admin;
  el('paypalOffers').hidden = !visitor && admin;
  el('inboxBell').hidden = visitor;
  el('settingsInbox').hidden = visitor;
  el('premiumShortcut').hidden = visitor;
  el('syncNow').hidden = visitor;
  el('accountBackups').hidden = visitor;
  el('premiumAccount').hidden = visitor;
  el('signOut').textContent = visitor ? 'Retour à l’espace membre' : 'Se déconnecter';
}

async function refreshPremium() {
  const account = active;
  if (!account || !account.current()) return;
  const request = (account.premiumRequest || 0) + 1;
  account.premiumRequest = request;
  el('premiumProgress').hidden = true;
  if (account.admin) {
    el('accountRole').textContent = 'Administrateur · Premium';
    el('premiumStatus').textContent = 'Accès Premium permanent (administration).';
    el('paypalOffers').hidden = true;
    return;
  }
  el('premiumStatus').textContent = 'Chargement de votre offre…';
  try {
    const { data, error } = await client.from('ht_premium').select('premium_until,confirmed_videos')
      .eq('user_id', account.id).maybeSingle();
    if (error) throw error;
    if (account !== active || !account.current() || request !== account.premiumRequest) return;
    work.setPremium(data?.premium_until);
    if (data?.premium_until && Date.parse(data.premium_until) > Date.now()) {
      const expiresAt = new Date(data.premium_until).toLocaleDateString('fr-FR');
      el('premiumStatus').textContent = 'Premium actif jusqu’au ' + expiresAt + '.';
      el('accountRole').textContent = 'Premium';
      el('paypalOffers').hidden = true;
      return;
    }
    const watched = data?.confirmed_videos ?? 0;
    const remaining = 15 - watched;
    el('premiumStatus').textContent = 'Offre standard';
    el('accountRole').textContent = 'Standard';
    el('paypalOffers').hidden = false;
    el('premiumVideoCount').value = watched;
    el('premiumVideosRemaining').textContent = remaining === 1
      ? 'Il reste 1 vidéo à regarder.'
      : 'Il reste ' + remaining + ' vidéos à regarder.';
    el('premiumProgress').hidden = false;
  } catch {
    if (account === active && request === account.premiumRequest) {
      work.setPremium(null);
      el('accountRole').textContent = 'Standard';
      el('paypalOffers').hidden = false;
      el('premiumStatus').textContent = 'Offre temporairement indisponible.';
    }
  }
}
el('premiumAccount').ontoggle = () => { if (el('premiumAccount').open) refreshPremium(); };
document.addEventListener('ht-tab-change', () => { if (!el('settings').hidden || !el('home').hidden || !el('files').hidden) refreshPremium(); });
el('premiumShortcut').onclick = () => {
  document.querySelector('nav [data-tab="settings"]').click();
  el('settingsAccount').open = true;
  const premium = el('premiumAccount');
  premium.open = true;
  premium.scrollIntoView({ block: 'center', behavior: 'smooth' });
};

async function setup(session) {
  if (guestMode || !session || identity !== session.user.id || active?.id === identity || entering === generation) return;
  const request = generation;
  entering = request;
  const user = session.user;
  const current = () => request === generation && identity === user.id && !sessionStorage.getItem(recoveryKey);
  el('authForm').hidden = true;
  el('authLinks').hidden = true;
  notify('Chargement du compte…');
  try {
    const profile = await client.from('ht_members').select('suspended').eq('user_id', user.id).single();
    if (!current()) return;
    if (profile.data?.suspended) {
      authMode('suspended', 'Contactez l’administrateur pour réactiver votre accès.');
      return;
    }
    const offline = !!profile.error;
    if (offline && !(await readCache('account:' + user.id))?.known) throw profile.error;
    const sync = startSync(client, user, work, current);
    if (!await sync.open()) throw Error('Données indisponibles');
    if (!current()) return;
    active = { id: user.id, sync, user, current };
    window.htAccount = sync;
    const role = offline ? null : await client.from('ht_admin').select('user_id').eq('user_id', user.id).maybeSingle();
    if (!current()) return;
    admin = !!role?.data;
    active.admin = admin;
    work.setAdmin(admin);
    support = startSupport(client, user, admin, current);
    accountControls(false);
    el('accountEmail').textContent = user.email;
    el('workApp').hidden = false;
    el('accountGate').hidden = true;
    work.startTab();
    refreshPremium();
    work.startWeather();
    work.startBirthday('member:' + user.id);
    sync.refresh();
    support.badge();
  } catch (error) {
    if (current()) {
      console.warn('Compte indisponible', error?.code || error?.name);
      authMode('unavailable', 'Impossible de charger le compte. Vérifiez la connexion puis rechargez cette page.');
    }
  } finally {
    if (entering === request) entering = undefined;
  }
}

async function signOut(scope = 'local') {
  if (logoutInProgress) return;
  await active?.sync.flush().catch(() => {});
  if (active && !active.sync.canExit() && !confirm('Une saisie nécessite encore une sauvegarde. Se déconnecter quand même ?')) return;
  if (active && work.hasDayDraft() && !confirm('Une saisie de la journée est en cours. Se déconnecter ?')) return;
  logoutInProgress = true;
  const button = el('workApp').hidden ? el('authLogout') : el('signOut');
  button.disabled = true;
  try {
    const { error } = await client.auth.signOut({ scope });
    if (error) throw error;
    sessionStorage.removeItem(recoveryKey);
    identity = null;
    ++generation;
    hideWork();
    authMode('login', loginNotice || 'Vous êtes déconnecté.');
    loginNotice = undefined;
  } catch {
    const target = el('workApp').hidden ? el('authNotice') : el('syncStatus');
    target.textContent = 'Déconnexion impossible. Réessayez.';
  } finally {
    logoutInProgress = false;
    button.disabled = false;
  }
}

async function canChangeSpace() {
  const account = window.htAccount;
  await account?.flush().catch(() => {});
  if (account && !account.canExit()) return confirm('Une saisie nécessite une sauvegarde. Changer d’espace quand même ?');
  return !work.hasDayDraft() || confirm('Une journée est en cours de rédaction. Changer d’espace ?');
}

async function continueGuest() {
  if (guestMode || guestTransition) return;
  guestTransition = true;
  try {
    if (!await canChangeSpace()) return;
    guestMode = true;
    const turn = ++generation;
    hideWork();
    const guest = await openGuest(work, () => guestMode && generation === turn);
    if (!guest) throw Error('Espace visiteur interrompu');
    window.htAccount = guest;
    sessionStorage.setItem(guestKey, 'true');
    accountControls(true);
    el('syncStatus').textContent = 'Les données du visiteur sont enregistrées sur cet appareil.';
    el('workApp').hidden = false;
    el('accountGate').hidden = true;
    work.startTab();
    work.startWeather();
    work.startBirthday('visitor');
  } catch {
    guestMode = false;
    sessionStorage.removeItem(guestKey);
    authMode('login', 'Impossible d’ouvrir l’espace visiteur sur cet appareil.');
  } finally {
    guestTransition = false;
  }
}

async function leaveGuest() {
  if (guestTransition) return;
  guestTransition = true;
  try {
    if (!await canChangeSpace()) return;
    guestMode = false;
    sessionStorage.removeItem(guestKey);
    ++generation;
    hideWork();
    authMode('login');
    const { data } = await client.auth.getSession();
    if (data.session) {
      identity = data.session.user.id;
      setup(data.session);
    }
  } finally {
    guestTransition = false;
  }
}

el('authGuest').onclick = continueGuest;
el('signOut').onclick = () => guestMode ? leaveGuest() : signOut();
el('authLogout').onclick = () => signOut();
el('authLogin').onclick = () => authMode('login');
el('authSignup').onclick = () => authMode('signup');
el('authForgot').onclick = () => {
  const installed = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  authMode('forgot', installed
    ? 'Pour recevoir et ouvrir le lien dans le même navigateur, demandez-le depuis le site ouvert dans Safari ou Chrome.'
    : 'Ouvrez le lien reçu dans ce même navigateur.');
};
el('syncAlert').onclick = () => { work.tab('settings'); el('settingsAccount').open = true; };

el('authForm').onsubmit = async event => {
  event.preventDefault();
  const action = mode;
  const email = el('authEmail').value.trim();
  const password = el('authPassword').value;
  const button = el('authSubmit');
  button.disabled = true;
  notify('Veuillez patienter…');
  try {
    let result;
    if (action === 'signup') {
      rememberEmailRoute();
      result = await client.auth.signUp({ email, password, options: { emailRedirectTo: redirectTo } });
    } else if (action === 'forgot') {
      rememberEmailRoute();
      result = await client.auth.resetPasswordForEmail(email, { redirectTo });
    } else if (action === 'recovery') {
      if (!sessionStorage.getItem(recoveryKey)) throw Error('Lien expiré');
      result = await client.auth.updateUser({ password });
    } else {
      result = await client.auth.signInWithPassword({ email, password });
    }
    if (result.error) {
      if (action === 'login' && result.error.code === 'email_not_confirmed') {
        emailAction = email;
        el('authResend').hidden = false;
      }
      throw result.error;
    }
    el('authPassword').value = '';
    if (action === 'signup' && !result.data.session) {
      emailAction = email;
      authMode('login', 'Si l’inscription peut être confirmée, un lien vous a été envoyé par e-mail.');
    } else if (action === 'forgot') {
      authMode('login', 'Si cette adresse est associée à un compte, un lien vous a été envoyé.');
    } else if (action === 'recovery') {
      loginNotice = 'Mot de passe mis à jour. Vous pouvez vous reconnecter.';
      await signOut('global');
    }
  } catch (error) {
    notify(authError(error));
  } finally {
    button.disabled = false;
  }
};

el('authResend').onclick = async () => {
  const button = el('authResend');
  button.disabled = true;
  try {
    rememberEmailRoute();
    const { error } = await client.auth.resend({
      type: 'signup', email: el('authEmail').value.trim() || emailAction, options: { emailRedirectTo: redirectTo }
    });
    if (error) throw error;
    notify('Si une confirmation est nécessaire, un nouveau lien vous a été envoyé.');
  } catch (error) {
    notify(authError(error));
  } finally {
    button.disabled = false;
  }
};

client.auth.onAuthStateChange((event, session) => {
  const deliberateSignOut = event === 'SIGNED_OUT' && logoutInProgress;
  const next = session?.user?.id ?? null;
  if (!guestMode && (identity !== next || event === 'PASSWORD_RECOVERY')) ++generation;
  if (event === 'PASSWORD_RECOVERY' && next) sessionStorage.setItem(recoveryKey, next);
  if (event === 'SIGNED_OUT' || (next && sessionStorage.getItem(recoveryKey) !== next)) {
    sessionStorage.removeItem(recoveryKey);
  }
  identity = next;
  if (active && (active.id !== identity || sessionStorage.getItem(recoveryKey))) hideWork();
  if (deliberateSignOut || guestMode) return;
  // Supabase auth callbacks run under its session lock.
  setTimeout(() => {
    if (next !== identity || guestMode) return;
    if (!session) {
      if (!logoutInProgress) {
        const message = event === 'INITIAL_SESSION' && returnedFromEmail
          ? 'Si le lien a expiré, demandez un nouveau lien. Après confirmation, vous pouvez vous connecter.'
          : '';
        authMode('login', message);
      }
    } else if (sessionStorage.getItem(recoveryKey)) {
      authMode('recovery');
    } else {
      setup(session);
    }
  }, 0);
});

if (returnedFromEmail) sessionStorage.removeItem(guestKey);
else if (sessionStorage.getItem(guestKey) === 'true') continueGuest();

async function refreshVisible() {
  if (document.hidden || !active || checkingAccess) return;
  const account = active;
  checkingAccess = true;
  try {
    const profile = await client.from('ht_members').select('suspended').eq('user_id', account.id).maybeSingle();
    if (account !== active) return;
    if (profile.data?.suspended) {
      ++generation;
      hideWork();
      authMode('suspended', 'Contactez l’administrateur pour réactiver votre accès.');
      return;
    }
    if (profile.data && (admin || account.user.email?.toLowerCase() === 'tm--13@msn.com')) {
      const role = await client.from('ht_admin').select('user_id').eq('user_id', account.id).maybeSingle();
      if (account !== active) return;
      if (!role.error && !!role.data !== admin) {
        support?.clear();
        admin = !!role.data;
        account.admin = admin;
        work.setAdmin(admin);
        accountControls(false);
        ads.refresh();
        support = startSupport(client, account.user, admin, account.current);
      }
    }
    account.sync.refresh();
    support?.badge();
    refreshPremium();
  } catch {
    // The local work area remains available during a connection interruption.
  } finally {
    checkingAccess = false;
  }
}
window.addEventListener('online', refreshVisible);
window.addEventListener('focus', refreshVisible);
document.addEventListener('visibilitychange', refreshVisible);
setInterval(refreshVisible, 15000);

