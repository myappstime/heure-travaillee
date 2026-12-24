import { createClient } from './vendor/supabase.js';
import { SUPABASE_KEY, SUPABASE_URL } from './supabase-public.js';
import { readCache } from './work-data.js';
import { startSync } from './sync.js';
import { startSupport } from './support.js';
import { openGuest } from './guest.js';

const el = id => document.getElementById(id);
const work = window.htWork;
const recoveryKey = 'ht-password-recovery';
const guestKey = 'ht-visitor';
const link = new URL(location.href);
const referralPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const initialReferral = link.searchParams.get('ref') || '';
if (referralPattern.test(initialReferral)) el('authReferral').value = initialReferral.toLowerCase();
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
const notify = message => { el('authNotice').textContent = message; };

function authMode(next, message = '') {
  mode = next;
  const [title, submit] = modes[mode];
  const canSubmit = !!submit;
  el('authTitle').textContent = title;
  el('authSubmit').textContent = submit;
  el('authForm').hidden = !canSubmit;
  el('authLinks').hidden = false;
  el('authReferralLabel').hidden = next !== 'signup';
  el('authReferral').disabled = next !== 'signup';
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
  el('premiumStatus').textContent = '';
  clearTimecoins();
  clearAdminReferrals();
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
  if(visitor || !admin) clearAdminReferrals();
  el('paypalOffers').hidden = !visitor && admin;
  el('inboxBell').hidden = visitor;
  el('settingsInbox').hidden = visitor;
  el('premiumShortcut').hidden = visitor;
  el('syncNow').hidden = visitor;
  el('accountBackups').hidden = visitor;
  el('premiumAccount').hidden = visitor;
  el('rewardsHeader').hidden = visitor || admin;
  el('timecoinShortcut').hidden = visitor || admin;
  el('signOut').textContent = visitor ? 'Retour à l’espace membre' : 'Se déconnecter';
}

const coinSteps=[10,15,20,25,30,40,50,60];
const coinOffers=[{days:1,cost:250},{days:7,cost:1250},{days:15,cost:2600},{days:30,cost:5000}];
const coinNumber = number => Number(number).toLocaleString('fr-FR');
let coinState, coinBusy=false, coinRequest=0, coinPending;
const coinNode=(tag,content,cls)=>{
  const item=document.createElement(tag);
  item.textContent=content;
  if(cls) item.className=cls;
  return item;
};

// Lecture seule. L'autorisation est également contrôlée par le serveur.
let adminReferralRequest=0, adminReferralOffset=0, adminReferralSearch='';
function clearAdminReferrals(){
  ++adminReferralRequest;
  adminReferralOffset=0;adminReferralSearch='';
  el('adminReferrals').open=false;
  el('adminReferralQuery').value='';
  for(const id of ['adminReferralConfirmed','adminReferralPending','adminReferralPoints','adminReferralMembers'])el(id).textContent='—';
  el('adminReferralRows').replaceChildren();
  el('adminReferralStatus').textContent='';
  el('adminReferralPage').textContent='';
  el('adminReferralPrev').disabled=true;el('adminReferralNext').disabled=true;
  el('adminReferralRefresh').disabled=false;
}
async function loadAdminReferrals(offset=0){
  const account=active;
  if(!account?.current()||!account.admin||!el('adminReferrals').open)return;
  const request=++adminReferralRequest;
  const search=adminReferralSearch;
  el('adminReferralStatus').textContent='Chargement des statistiques…';
  el('adminReferralRefresh').disabled=true;
  el('adminReferralPrev').disabled=true;el('adminReferralNext').disabled=true;
  try{
    const {data,error}=await client.rpc('ht_admin_referral_stats',{search_term:search,page_offset:offset});
    if(error||!data)throw error||Error('Réponse vide');
    if(account!==active||!account.current()||!account.admin||request!==adminReferralRequest)return;
    const total=Number(data.match_count||0), size=Number(data.page_size||25);
    if(offset>0&&offset>=total){await loadAdminReferrals(Math.max(0,Math.floor((total-1)/size)*size));return;}
    adminReferralOffset=offset;
    el('adminReferralConfirmed').textContent=coinNumber(data.confirmed||0);
    el('adminReferralPending').textContent=coinNumber(data.pending||0);
    el('adminReferralPoints').textContent=coinNumber(data.points||0);
    el('adminReferralMembers').textContent=coinNumber(data.active_referrers||0)+' / '+coinNumber(data.member_count||0);
    const rows=(Array.isArray(data.members)?data.members:[]).map(member=>{
      const row=coinNode('li','','referral-admin-row');
      row.append(coinNode('strong',member.email||'Membre'),coinNode('small',member.suspended?'Compte suspendu':'Compte membre'));
      const metrics=coinNode('div','','referral-admin-metrics');
      for(const [label,value] of [['Confirmés',member.confirmed],['Non crédités',member.pending],['TimeCoins',member.points]]){
        const cell=coinNode('div','');
        cell.append(coinNode('strong',coinNumber(value||0)),coinNode('small',label));
        metrics.append(cell);
      }
      row.append(metrics);return row;
    });
    el('adminReferralRows').replaceChildren(...(rows.length?rows:[coinNode('li','Aucun membre trouvé.')]));
    el('adminReferralPage').textContent=total?coinNumber(offset+1)+'–'+coinNumber(Math.min(offset+size,total))+' / '+coinNumber(total):'0 membre';
    el('adminReferralPrev').disabled=offset===0;
    el('adminReferralNext').disabled=offset+size>=total;
    el('adminReferralStatus').textContent='';
  }catch{
    if(account!==active||!account.admin||request!==adminReferralRequest)return;
    for(const id of ['adminReferralConfirmed','adminReferralPending','adminReferralPoints','adminReferralMembers'])el(id).textContent='—';
    el('adminReferralRows').replaceChildren();
    el('adminReferralPage').textContent='';
    el('adminReferralStatus').textContent='Statistiques indisponibles. Réessayez.';
  }finally{
    if(account===active&&account.admin&&request===adminReferralRequest)el('adminReferralRefresh').disabled=false;
  }
}
el('adminReferrals').ontoggle=()=>{if(el('adminReferrals').open)loadAdminReferrals(adminReferralOffset);};
el('adminReferralRefresh').onclick=()=>loadAdminReferrals(adminReferralOffset);
el('adminReferralForm').onsubmit=event=>{
  event.preventDefault();adminReferralSearch=el('adminReferralQuery').value.trim();loadAdminReferrals(0);
};
el('adminReferralPrev').onclick=()=>loadAdminReferrals(Math.max(0,adminReferralOffset-25));
el('adminReferralNext').onclick=()=>loadAdminReferrals(adminReferralOffset+25);

function clearTimecoins(){
  ++coinRequest;
  coinState=null; coinBusy=false;coinPending=null;
  el('timecoinShortcut').hidden=true;
  el('timecoinPanel').hidden=true;
  el('timecoinStatus').textContent='';
  el('timecoinBalance').textContent='—';
  el('referralLink').value='';
  el('referralCopy').disabled=true;
  el('referralShare').hidden=true;
  el('referralStats').textContent='—';
  el('referralNotice').textContent='';
  for(const id of ['timecoinSteps','timecoinOffers','timecoinHistory'])el(id).replaceChildren();
}
function renderTimecoins(){
  const data=coinState;
  const balance=Number(data?.balance||0);
  const completed=Number(data?.progress||0);
  el('timecoinBalance').textContent=data?coinNumber(balance):'—';
  const validCode = referralPattern.test(data?.referral_code || '');
  const inviteUrl = new URL(newPath, link.origin);
  if(validCode) inviteUrl.searchParams.set('ref',data.referral_code);
  el('referralLink').value=validCode?inviteUrl.href:'';
  el('referralCopy').disabled=!validCode || coinBusy;
  el('referralShare').hidden=!validCode || !navigator.share;
  el('referralShare').disabled=coinBusy;
  el('referralStats').textContent=validCode?coinNumber(data.referral_count||0)+' · +'+coinNumber(data.referral_points||0)+' TimeCoins':'—';
  el('timecoinProgress').textContent=completed+' / 8 aujourd’hui · remise à zéro à minuit (heure de Paris)';
  el('timecoinSteps').replaceChildren(...(data?.steps||coinSteps).map((reward,index)=>{
    const step=coinNode('div','','coin-step'+(index<completed?' done':index===completed?' next':''));
    step.append(coinNode('span',index<completed?'✓':'T','coins-symbol'),
      coinNode('strong','+'+reward+' pts'));
    step.setAttribute('aria-label','Étape '+(index+1)+', '+reward+' points'+(index<completed?', terminée':''));
    return step;
  }));
  el('timecoinWatch').disabled=true; // No provider SDK or authenticated callback is configured yet.
  el('timecoinWatch').textContent=data?.premium?'Vous bénéficiez déjà de Premium':'Publicités récompensées bientôt disponibles';
  el('timecoinAvailability').textContent=data?.premium
    ? 'Les récompenses publicitaires sont réservées aux comptes Standard. Vos TimeCoins restent utilisables.'
    : 'Les gains publicitaires seront disponibles après activation de la régie. Le parrainage est déjà disponible.';
  const offers=data?.offers||coinOffers;
  const goal=offers.find(item=>item.days===30)?.cost||5000;
  el('timecoinGoal').max=goal;
  el('timecoinGoal').value=Math.min(balance,goal);
  el('timecoinGoalLabel').textContent=coinNumber(balance)+' / '+coinNumber(goal)+' points pour 30 jours Premium';
  el('timecoinOffers').replaceChildren(...offers.map(offer=>{
    const row=coinNode('div','','coin-offer');
    const info=coinNode('div','');
    info.append(coinNode('strong','Premium · '+offer.days+' jour'+(offer.days===1?'':'s')),
      coinNode('small',coinNumber(offer.cost)+' TimeCoins · sans renouvellement payant'));
    const button=coinNode('button','Échanger');
    button.type='button';
    button.disabled=coinBusy||!data||balance<offer.cost;
    button.setAttribute('aria-label','Échanger '+offer.cost+' TimeCoins contre '+offer.days+' jours Premium');
    button.onclick=()=>redeemTimecoins(offer);
    row.append(info,button);
    return row;
  }));
  el('timecoinRefresh').disabled=coinBusy;
  el('timecoinHistory').replaceChildren(...(data?.history?.length?data.history.map(event=>
    coinNode('li',(event.delta>0?'+':'')+coinNumber(event.delta)+' pts · '+(event.referral?'Parrainage · ':'')+new Date(event.created_at).toLocaleString('fr-FR')))
    : [coinNode('li','Aucun échange ni gain enregistré.')]));
}
async function loadTimecoins(){
  const account=active;
  if(!account||account.admin||!account.current()||coinBusy)return;
  const request=++coinRequest;
  coinBusy=true;
  renderTimecoins();
  el('timecoinStatus').textContent='Chargement des TimeCoins…';
  try{
    const {data,error}=await client.rpc('ht_timecoin_status');
    if(error||!data)throw error||Error('Réponse vide');
    if(account!==active||!account.current()||request!==coinRequest)return;
    coinState=data;
    el('timecoinStatus').textContent='';
  }catch{
    if(account===active&&request===coinRequest){coinState=null;el('timecoinStatus').textContent='Les TimeCoins sont temporairement indisponibles. Réessayez.';}
  }finally{
    if(account===active&&request===coinRequest){coinBusy=false;renderTimecoins();}
  }
}
async function redeemTimecoins(offer){
  const account=active;
  if(!account||account.admin||!account.current()||coinBusy||!coinState||coinState.balance<offer.cost)return;
  if(!confirm('Échanger '+coinNumber(offer.cost)+' TimeCoins contre '+offer.days+' jour(s) Premium ? Aucun paiement ne sera demandé.'))return;
  if(coinPending?.days!==offer.days)coinPending={days:offer.days,id:crypto.randomUUID()};
  const request=++coinRequest;
  coinBusy=true; renderTimecoins();
  let redeemed=false;
  try{
    const {error}=await client.rpc('ht_redeem_timecoin',{duration_days:offer.days,exchange_id:coinPending.id});
    if(error)throw error;
    if(account!==active||!account.current()||request!==coinRequest)return;
    coinPending=null;
    redeemed=true;
    await refreshPremium();
  } catch {
    if(account===active&&request===coinRequest)el('timecoinStatus').textContent='Échange non confirmé. Actualisez le solde avant de réessayer.';
  } finally {
    if(account===active&&request===coinRequest){coinBusy=false;await loadTimecoins();
      if(account===active&&account.current())el('timecoinStatus').textContent=redeemed?'Échange confirmé : '+offer.days+' jour(s) Premium ajouté(s).':'Échange non confirmé. Vérifiez le solde avant de réessayer.';}
  }
}
el('timecoinShortcut').onclick=()=>{
  if(!active||active.admin||!active.current())return;
  el('timecoinPanel').hidden=!el('timecoinPanel').hidden;
  if(!el('timecoinPanel').hidden){loadTimecoins();el('timecoinPanel').scrollIntoView({block:'start'});}
};
el('timecoinRefresh').onclick=loadTimecoins;
el('referralCopy').onclick=async()=>{
  const account=active, url=el('referralLink').value;
  if(!account?.current()||!url)return;
  try { await navigator.clipboard.writeText(url);
    if(active===account)el('referralNotice').textContent='Lien copié !';
  }catch{
    if(active!==account)return;
    el('referralLink').focus();el('referralLink').select();
    el('referralNotice').textContent='Sélectionnez et copiez le lien.';
  }
};
el('referralShare').onclick=async()=>{
  const account=active, url=el('referralLink').value;
  if(!account?.current()||!url||!navigator.share)return;
  try { await navigator.share({title:'Chronova',text:'Rejoins-moi sur Chronova !',url}); }
  catch(error){if(error?.name!=='AbortError'&&active===account)el('referralNotice').textContent='Copiez le lien pour le partager.';}
};
el('rewardsHeader').onclick=()=>{
  if(!active?.current()||active.admin)return;
  work.tab('settings');el('settingsAccount').open=true;el('premiumAccount').open=true;
  el('timecoinPanel').hidden=false;loadTimecoins();el('timecoinPanel').scrollIntoView({block:'start'});
};

async function refreshPremium() {
  const account = active;
  if (!account || !account.current()) return;
  const request = (account.premiumRequest || 0) + 1;
  account.premiumRequest = request;
  if (account.admin) {
    el('accountRole').textContent = 'Administrateur · Premium';
    el('premiumStatus').textContent = 'Accès Premium permanent (administration).';
    el('paypalOffers').hidden = true;
    return;
  }
  el('premiumStatus').textContent = 'Chargement de votre offre…';
  try {
    const { data, error } = await client.from('ht_premium').select('premium_until')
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
    el('premiumStatus').textContent = 'Offre standard';
    el('accountRole').textContent = 'Standard';
    el('paypalOffers').hidden = false;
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
      const referral = el('authReferral').value.trim().toLowerCase();
      if(referral && !referralPattern.test(referral)){
        notify('Vérifiez le code de parrainage ou laissez-le vide.');
        return;
      }
      result = await client.auth.signUp({ email, password, options: { emailRedirectTo: redirectTo,
        ...(referral ? {data:{chronova_referral:referral}} : {}) } });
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
    if(action==='signup') {
      el('authReferral').value='';
      if(link.searchParams.has('ref')) { link.searchParams.delete('ref'); history.replaceState(null,'',link.href); }
    }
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
        if(event==='INITIAL_SESSION' && !returnedFromEmail && referralPattern.test(initialReferral))
          authMode('signup','Vous avez reçu une invitation Chronova.');
        else authMode('login', message);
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

