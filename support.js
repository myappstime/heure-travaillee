import {showMemberProfile,closeProfileCard} from './profiles.js';
const el = id => document.getElementById(id);
const categories = { request: 'Demande', bug: 'Bug', suggestion: 'Suggestion', message: 'Message privé' };
const states = { pending: 'Nouvelle', in_progress: 'En cours', resolved: 'Résolue', closed: 'Fermée' };
const kinds = { signup: 'Nouvelle inscription', request: 'Nouvelle demande ou conversation',
  message: 'Nouveau message', reply: 'Réponse de l’administrateur' };
const PAGE = 25;
const date = value => new Date(value).toLocaleString('fr-FR');
const DAY = 86400000;
const remainingDays = expires => Math.max(0, Math.ceil(((Date.parse(expires) || 0) - Date.now()) / DAY));

function checked({ data, error }) {
  if (error) throw error;
  return data;
}

function node(tag, text, className) {
  const item = document.createElement(tag);
  item.textContent = text;
  if (className) item.className = className;
  return item;
}

function action(text, handler) {
  const button = node('button', text, 'alt');
  button.type = 'button';
  button.onclick = handler;
  return button;
}

export function startSupport(client, user, admin, current) {
  const uid = user.id;
  let threadId, memberId, latestNotice, threads = [], notices = [], members = [], messages = [];
  let threadEpoch = 0, memberEpoch = 0, badgeTask, newDraft, replyDraft;
  const say = message => { if (current()) el('supportStatus').textContent = message; };
  const problem = () => say('L’opération a échoué. Vérifiez la connexion et réessayez.');
  const visible = () => current() && !el('support').hidden;
  el('supportTitle').textContent = admin ? 'Administration et messagerie' : 'Messagerie';
  el('membersButton').hidden = !admin;
  const managePremium = el('managePremium');
  managePremium.hidden = !admin;
  managePremium.onclick = () => {
    if (!admin || !current()) return;
    el('inboxBell').click();
    listMembers(true)
      .then(() => { if (visible()) el('membersPanel').scrollIntoView({ block: 'start' }); })
      .catch(problem);
  };
  el('adminMembersShortcut').onclick = () => { if(admin && current()) managePremium.click(); };
  el('newRequest').hidden = admin;
  function setBadge(count) {
    el('inboxBadge').hidden = !count;
    el('inboxBadge').textContent = count > 99 ? '99+' : String(count || '');
    el('inboxBell').setAttribute('aria-label', count
      ? 'Messagerie, ' + count + (count === 1 ? ' notification non lue' : ' notifications non lues')
      : 'Messagerie et notifications');
  }

  function paintNotifications() {
    el('supportNotifications').hidden = !notices.length;
    const list = el('notificationList');
    list.replaceChildren();
    for (const notice of notices) {
      const row = node('article', '', 'thread-row unread');
      row.append(action(kinds[notice.kind] || 'Notification', () => selectNotification(notice).catch(problem)),
        node('small', date(notice.created_at)));
      list.append(row);
    }
  }

  function badge() {
    if (!current()) return Promise.resolve();
    if (!badgeTask) {
      badgeTask = (async () => {
        const query = () => client.from('ht_notifications').select('id,kind,request_id,member_id,created_at', { count: 'exact' })
          .eq('recipient_id', uid).is('read_at', null).order('id', { ascending: false });
        const response = await query().limit(PAGE);
        const data = checked(response);
        if (!current()) return;
        notices = data;
        latestNotice = data[0]?.id;
        setBadge(response.count);
        if (visible()) paintNotifications();
      })().catch(() => {
        if (visible()) say('Notifications temporairement indisponibles.');
      }).finally(() => { badgeTask = undefined; });
    }
    return badgeTask;
  }

  async function mark(where) {
    if (!current()) return;
    const update = client.from('ht_notifications').update({ read_at: new Date().toISOString() })
      .eq('recipient_id', uid).is('read_at', null);
    checked(await where(update));
    await badgeTask;
    await badge();
  }

  async function selectNotification(notice) {
    if (notice.request_id) {
      if (!await openThread(notice.request_id)) return;
    } else if (notice.member_id && admin) {
      await listMembers(true, notice.member_id);
    }
    await mark(query => query.eq('id', notice.id));
  }

  async function listThreads(reset) {
    const start = reset ? 0 : threads.length;
    const data = checked(await client.from('ht_requests').select('id,user_id,subject,category,status,created_at')
      .order('created_at', { ascending: false }).order('id', { ascending: false }).range(start, start + PAGE - 1));
    if (!current()) return;
    threads = reset ? data : [...threads, ...data];
    const list = el('threads');
    list.replaceChildren();
    if (!threads.length) list.append(node('p', 'Aucune conversation.'));
    for (const thread of threads) {
      const row = node('article', '', 'thread-row');
      row.append(action(thread.subject, () => openThread(thread.id).catch(problem)), node('small', states[thread.status]));
      list.append(row);
    }
    el('threadMore').hidden = data.length < PAGE;
  }

  function filterMembers() {
    const search=el('memberSearch').value.trim().toLocaleLowerCase('fr-FR');
    const status=el('memberFilter').value;
    let shown=0;
    for (const row of el('memberList').querySelectorAll('article')) {
      const match = (!search || row.dataset.email.includes(search))
        && (status === 'all' || (status === 'suspended' ? row.dataset.suspended==='true' :
          row.dataset.tier===status && row.dataset.suspended!=='true'));
      row.hidden=!match;
      if(match) shown++;
    }
    el('memberCount').textContent=shown+' / '+members.length+' membre(s) affiché(s)'
      +(el('memberMore').hidden?'':' · Charger plus pour élargir les résultats');
  }
  el('memberSearch').oninput=filterMembers;
  el('memberFilter').onchange=filterMembers;

  async function listMembers(reset, selected) {
    if (!admin) return;
    const epoch = ++memberEpoch;
    const valid = () => current() && epoch === memberEpoch;
    const start = reset ? 0 : members.length;
    const response = await client.from('ht_members').select('user_id,email,suspended,created_at')
      .neq('user_id', uid).order('created_at', { ascending: false }).order('user_id').range(start, start + PAGE - 1);
    const data = checked(response);
    if (!valid()) return;
    const next = reset ? data : [...members, ...data];
    if (selected && !next.some(member => member.user_id === selected)) {
      const member = checked(await client.from('ht_members').select('user_id,email,suspended,created_at')
        .eq('user_id', selected).maybeSingle());
      if (member) next.unshift(member);
    }
    const ids = (reset ? next : data).map(member => member.user_id);
    const expiries = ids.length ? await client.rpc('ht_member_premium_status', { member_ids: ids }) : { data: [] };
    if (!valid()) return;
    const access = new Map((expiries.data || []).map(row => [row.user_id, row.premium_until]));
    for (const member of next) {
      if (access.has(member.user_id)) member.premiumUntil = access.get(member.user_id);
    }
    members = next;
    el('membersPanel').hidden = false;
    const list = el('memberList');
    list.replaceChildren();
    let selectedRow;
    if (!members.length) list.append(node('p', 'Aucun autre membre.'));
    for (const member of members) {
      const row = node('article', '');
      row.dataset.email=member.email.toLocaleLowerCase('fr-FR');
      row.dataset.suspended=String(member.suspended);
      const buttons = node('div', '', 'member-actions');
      const suspend = action(member.suspended ? 'Réactiver' : 'Suspendre', async () => {
        if (!confirm((member.suspended ? 'Réactiver ' : 'Suspendre ') + member.email + ' ?')) return;
        suspend.disabled = true;
        try {
          checked(await client.from('ht_members').update({ suspended: !member.suspended })
            .eq('user_id', member.user_id).select('user_id').single());
          await listMembers(true, member.user_id);
        } catch { problem(); }
        finally { suspend.disabled = false; }
      });
      const contact = action('Écrire', () => openComposer(member));
      contact.disabled = member.suspended;
      const identity = node('div', '', 'member-identity');
      const badge = node('span', '', 'member-tier');
      const detail = node('details', '', 'member-access');
      detail.append(node('summary', 'Gérer le Premium'));
      const expiry = node('p', '', 'member-expiry');
      const controls = node('div', '', 'premium-gift-controls');
      const label = node('label', 'Durée');
      const duration = document.createElement('select');
      duration.setAttribute('aria-label', 'Durée Premium pour ' + member.email);
      for (let days = 1; days <= 30; days++) {
        const option = node('option', days + (days === 1 ? ' jour' : ' jours'));
        option.value = String(days);
        duration.append(option);
      }
      const month = node('option', '1 mois');
      month.value = 'month';
      duration.append(month);
      duration.value = '7';
      let busy = false;

      function updateAccess() {
        const days = remainingDays(member.premiumUntil);
        badge.textContent = member.premiumUntil === undefined ? 'Statut indisponible' : days ? '♛ Premium' : 'Standard';
        badge.classList.toggle('member-tier-active', days > 0);
        row.classList.toggle('member-premium', days > 0);
        row.dataset.tier=member.premiumUntil===undefined?'unknown':days?'premium':'standard';
        expiry.textContent = days > 0
          ? days + (days === 1 ? ' jour restant · jusqu’au ' : ' jours restants · jusqu’au ') + date(member.premiumUntil)
          : member.premiumUntil === undefined ? 'Statut Premium temporairement indisponible.' : 'Aucun jour Premium restant.';
        add.disabled = busy || member.suspended;
        duration.disabled = busy;
        remove.disabled = busy || !days || duration.value === 'month';
      }

      async function changeAccess(withdraw) {
        if (!admin || !current() || busy || (withdraw ? remove.disabled : add.disabled)) return;
        const chosen = duration.value;
        const days = Number(chosen);
        const label = chosen === 'month' ? '1 mois' : days + (days === 1 ? ' jour' : ' jours');
        const preview = Math.max(0, remainingDays(member.premiumUntil) - days);
        const question = withdraw
          ? 'Retirer ' + label + ' Premium à ' + member.email + ' ? ' + (preview ? 'Il restera environ ' + preview + ' jour(s).' : 'Son accès Premium prendra fin.')
          : 'Ajouter ' + label + ' Premium à ' + member.email + ' ?';
        if (!confirm(question)) return;
        busy = true;
        updateAccess();
        try {
          const rpc = withdraw ? 'ht_remove_premium_days' : chosen === 'month' ? 'ht_offer_premium_month' : 'ht_offer_premium_days';
          const args = { member_id: member.user_id };
          if (chosen !== 'month') args.duration_days = days;
          const expiresAt = checked(await client.rpc(rpc, args));
          if (!current()) return;
          member.premiumUntil = expiresAt;
          const latest = members.find(item => item.user_id === member.user_id);
          if (latest) latest.premiumUntil = expiresAt;
          const suffix = remainingDays(expiresAt) ? ' jusqu’au ' + date(expiresAt) : ' · accès expiré';
          say((withdraw ? 'Jours Premium retirés à ' : 'Premium offert à ') + member.email + suffix + '.');
        } catch { problem(); }
        finally {
          busy = false;
          if (current()) { updateAccess(); filterMembers(); }
        }
      }

      const add = action('Ajouter des jours', () => changeAccess(false));
      const remove = action('Retirer des jours', () => changeAccess(true));
      add.classList.add('premium-gift');
      remove.classList.add('premium-remove');
      duration.onchange = updateAccess;
      label.append(duration);
      controls.append(label, add, remove);
      detail.append(controls);
      const username=member.email.split('@')[0] || 'Membre';
      const avatar=node('span',username.slice(0,2).toLocaleUpperCase('fr-FR'),'member-avatar');
      avatar.setAttribute('aria-hidden','true');
      const person=node('div','','member-person');
      person.append(node('strong',username),node('small',member.email,'account-email'));
      identity.append(avatar,person,badge);
      const viewProfile=action('Voir le profil',()=>showMemberProfile(client,member,()=>admin&&current()));
      buttons.append(viewProfile,contact, suspend);
      row.append(identity,expiry,node('p', (member.suspended ? 'Suspendu' : 'Actif') + ' · Inscription le ' + date(member.created_at)), detail,buttons);
      updateAccess();
      if (member.user_id === selected) selectedRow = row;
      list.append(row);
    }
    el('memberMore').hidden = data.length < PAGE;
    if(selectedRow){el('memberSearch').value='';el('memberFilter').value='all';}
    filterMembers();
    selectedRow?.scrollIntoView({ block: 'center' });
  }

  async function listMessages(id, epoch, reset) {
    const start = reset ? 0 : messages.length;
    const data = checked(await client.from('ht_messages').select('id,body,sender_id,created_at')
      .eq('request_id', id).order('created_at', { ascending: false }).order('id', { ascending: false })
      .range(start, start + PAGE - 1));
    if (!current() || epoch !== threadEpoch) return false;
    messages = reset ? data : [...messages, ...data];
    const list = el('threadMessages');
    list.replaceChildren();
    for (const message of [...messages].reverse()) {
      const row = node('article', '');
      const author = message.sender_id === uid ? 'Vous' : admin ? 'Membre' : 'Administration';
      row.append(node('small', author + ' · ' + date(message.created_at)),
        node('p', message.body, 'thread-body'));
      list.append(row);
    }
    el('messageMore').hidden = data.length < PAGE;
    return true;
  }

  async function openThread(id) {
    if (threadId && threadId !== id && el('replyBody').value.trim()
        && !confirm('Quitter la réponse en cours de rédaction ?')) return false;
    const epoch = ++threadEpoch;
    const marker = latestNotice;
    const thread = checked(await client.from('ht_requests').select('id,user_id,subject,category,status')
      .eq('id', id).single());
    if (!current() || epoch !== threadEpoch) return false;
    if (threadId !== id) {
      el('replyBody').value = '';
      replyDraft = undefined;
    }
    threadId = id;
    el('threadTitle').textContent = thread.subject;
    el('threadInfo').textContent = (categories[thread.category] || thread.category) + ' · ' + states[thread.status];
    el('threadStatusLabel').hidden = !admin;
    el('threadStatus').value = thread.status;
    el('replyForm').hidden = thread.status === 'closed';
    el('threadPanel').hidden = false;
    if (!await listMessages(id, epoch, true)) return false;
    if (marker) await mark(query => query.eq('request_id', id).lte('id', marker));
    if (epoch === threadEpoch) el('threadPanel').scrollIntoView({ block: 'start' });
    return true;
  }

  function openComposer(member) {
    if (!current()) return;
    if (memberId !== member?.user_id && el('requestBody').value.trim()
        && !confirm('Quitter le message en cours de rédaction ?')) return;
    if (memberId !== member?.user_id) {
      el('requestForm').reset();
      newDraft = undefined;
    }
    memberId = member?.user_id;
    el('requestFormTitle').textContent = member ? 'Écrire à ' + member.email : 'Nouvelle conversation';
    el('requestCategoryLabel').hidden = !!member;
    el('requestForm').hidden = false;
    el('requestSubject').focus();
  }

  function submission(form, operation) {
    form.onsubmit = async event => {
      event.preventDefault();
      if (!current()) return;
      const button = form.querySelector('button[type=submit]');
      button.disabled = true;
      say('Envoi en cours…');
      try { await operation(); }
      catch { problem(); }
      finally { button.disabled = false; }
    };
  }

  submission(el('requestForm'), async () => {
    const subject = el('requestSubject').value.trim();
    const body = el('requestBody').value.trim();
    if (!subject || !body) {
      say('Renseignez l’objet et le message.');
      return;
    }
    const category = memberId ? 'message' : el('requestCategory').value;
    const fingerprint = JSON.stringify([subject, body, category, memberId]);
    if (newDraft?.fingerprint !== fingerprint) {
      newDraft = { fingerprint, request: crypto.randomUUID(), message: crypto.randomUUID() };
    }
    const id = newDraft.request;
    const response = await client.rpc('ht_open_request', {
      actor_id: uid, request_id: id, message_id: newDraft.message,
      subject, category, body, member_id: memberId || null
    });
    if (response.error?.code === '23505') {
      checked(await client.from('ht_requests').select('id').eq('id', id).single());
    } else checked(response);
    if (!current()) return;
    el('requestForm').reset();
    el('requestForm').hidden = true;
    newDraft = undefined;
    say('Message envoyé.');
    await listThreads(true);
    await openThread(id);
  });

  submission(el('replyForm'), async () => {
    const id = threadId;
    const body = el('replyBody').value.trim();
    if (!id || !body) {
      say('Renseignez votre réponse.');
      return;
    }
    if (replyDraft?.thread !== id || replyDraft?.body !== body) {
      replyDraft = { id: crypto.randomUUID(), thread: id, body };
    }
    const message = replyDraft.id;
    const response = await client.from('ht_messages').insert({ id: message, request_id: id, sender_id: uid, body });
    if (response.error?.code === '23505') {
      checked(await client.from('ht_messages').select('id').eq('id', message).eq('request_id', id)
        .eq('sender_id', uid).single());
    } else checked(response);
    if (!current()) return;
    if (threadId === id && el('replyBody').value.trim() === body) el('replyBody').value = '';
    if (replyDraft?.id === message) replyDraft = undefined;
    say('Réponse envoyée.');
    if (threadId === id) await listMessages(id, threadEpoch, true);
  });

  el('inboxBell').onclick = () => {
    window.htWork.tab('support');
    badge();
    listThreads(true).catch(problem);
  };
  el('supportRefresh').onclick = async () => {
    say('');
    try {
      await Promise.all([badge(), listThreads(true)]);
      if (threadId) await openThread(threadId);
    } catch { problem(); }
  };
  el('membersButton').onclick = () => listMembers(true).catch(problem);
  el('memberMore').onclick = () => listMembers(false).catch(problem);
  el('threadMore').onclick = () => listThreads(false).catch(problem);
  el('messageMore').onclick = () => threadId && listMessages(threadId, threadEpoch, false).catch(problem);
  el('newRequest').onclick = () => openComposer();
  el('cancelRequest').onclick = () => {
    el('requestForm').hidden = true;
    el('requestForm').reset();
    newDraft = undefined;
  };
  el('markAll').onclick = () => {
    const limit = latestNotice;
    if (limit) mark(query => query.lte('id', limit)).catch(problem);
  };
  el('threadStatus').onchange = async () => {
    const id = threadId;
    const status = el('threadStatus').value;
    if (!admin || !id) return;
    try {
      checked(await client.from('ht_requests').update({ status }).eq('id', id).select('id').single());
      if (threadId === id) await openThread(id);
      await listThreads(true);
    } catch { problem(); }
  };

  function clear() {
    closeProfileCard();
    ++threadEpoch;
    ++memberEpoch;
    members=[];
    el('memberSearch').value='';
    el('memberFilter').value='all';
    el('memberCount').textContent='';
    setBadge(0);
    for (const name of ['threadMessages', 'threads', 'memberList', 'notificationList']) el(name).replaceChildren();
    for (const name of ['requestForm', 'replyForm']) el(name).reset();
    for (const name of ['requestForm', 'threadPanel', 'membersPanel', 'supportNotifications']) el(name).hidden = true;
    for (const name of ['threadTitle', 'threadInfo', 'supportStatus']) el(name).textContent = '';
  }
  clear();
  return { badge, clear };
}

