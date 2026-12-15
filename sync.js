import { editCache, equal, localArchives, mergeData, readCache, validData } from './work-data.js';

const el = id => document.getElementById(id);
const dbResult = ({ data, error }) => {
  if (error) throw error;
  return data;
};

function normalize(raw, empty) {
  if (equal(raw, {})) return empty();
  if (!validData(raw)) throw Error('Format de données inconnu');
  return {
    ...raw,
    settings: { ...empty().settings, ...raw.settings },
    preferences: raw.preferences || {}
  };
}

function legacyData(empty) {
  const keys = ['horabtp', 'ht-update-backup'];
  let found = false;
  for (const key of keys) {
    const raw = localStorage.getItem(key);
    if (!raw) continue;
    found = true;
    try {
      const parsed = JSON.parse(raw);
      if (!validData(parsed)) throw Error('Sauvegarde illisible');
      const data = normalize(parsed, empty);
      data.preferences = {
        season: localStorage.getItem('ht-season') || 'auto',
        intensity: localStorage.getItem('ht-intensity') || 'low',
        weather: localStorage.getItem('ht-weather-enabled') === 'true',
        ...data.preferences
      };
      return { data, fallback: key !== 'horabtp' };
    } catch {
      // The update backup can still be imported if the main copy is damaged.
    }
  }
  return found ? { damaged: true, raw: localStorage.getItem('horabtp') || localStorage.getItem('ht-update-backup') } : null;
}

function status(message) {
  el('syncStatus').textContent = message;
  el('syncNow').title = message;
  el('syncAlert').hidden = !message.startsWith('Des modifications') && !message.startsWith('La dernière saisie');
}

function conflictLabel(path) {
  const [group, field] = path;
  switch (group) {
    case 'entries': return field ? 'Journée du ' + field : 'Journées';
    case 'settings': return window.htWork.settingLabel?.(field) || 'Réglage du contrat';
    case 'driving': return 'Conduite du mois ' + (field || '');
    case 'preferences': return ({ season: 'Thème saisonnier', intensity: 'Animations', weather: 'Météo' })[field] || 'Préférences';
    case 'running': return 'Pointage en cours';
    case 'convention': return 'Convention déclarée';
    case 'dark': return 'Mode clair ou sombre';
    case 'pause': return 'Pause';
    default: return group || 'Données';
  }
}

export function startSync(client, user, work, current) {
  const id = user.id;
  const key = 'account:' + id;
  let view, working, visibleConflict, write = Promise.resolve(), lastFailure, started = false;
  let source, pendingWrites = 0;
  const cached = () => readCache(key);
  const initial = () => ({ base: work.empty(), draft: work.empty(), revision: null, generation: 0 });
  const changed = (record, fields) => ({ ...record, ...fields, generation: record.generation + 1 });

  function show(record, force = false) {
    if (!current() || !record || equal(record.draft, view)) return;
    if (!force && (pendingWrites || work.busy())) {
      status('Données reçues. La vue sera actualisée après la saisie en cours.');
      return;
    }
    view = record.draft;
    work.replace(record.draft, { force });
  }

  function showConflict(conflict) {
    if (!current()) return;
    const { conflicts } = mergeData(conflict.base, conflict.local, conflict.remote);
    el('syncIssue').hidden = false;
    status('Des modifications se chevauchent. Choisissez les valeurs à conserver dans Réglages.');
    if (visibleConflict?.generation === conflict.generation && visibleConflict?.revision === conflict.revision
        && visibleConflict?.kind === conflict.kind) return;
    visibleConflict = conflict;
    const list = el('syncChoices');
    const info = document.createElement('p');
    info.textContent = conflict.kind === 'legacy'
      ? 'Les deux copies seront sauvegardées. Pour chaque conflit, choisissez la donnée de la version 1.6 ou celle du compte.'
      : 'Les deux copies seront sauvegardées. Choisissez la donnée à afficher pour chaque conflit.';
    list.replaceChildren(info);
    for (const { key, path } of conflicts) {
      const label = document.createElement('label');
      label.textContent = conflictLabel(path);
      const select = document.createElement('select');
      select.dataset.key = key;
      select.add(new Option('Choisir…', ''));
      select.add(new Option(conflict.kind === 'legacy' ? 'Version 1.6' : 'Cette saisie', 'local'));
      select.add(new Option(conflict.kind === 'tab' ? 'Autre onglet' : 'Donnée du compte', 'remote'));
      label.append(select);
      list.append(label);
    }
    for (const [which, label] of [['local', 'Télécharger la première copie'], ['remote', 'Télécharger la seconde copie']]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'alt';
      button.textContent = label;
      button.onclick = () => current() && work.download(conflict[which], 'heure-travaillee-' + which + '.json');
      list.append(button, ' ');
    }
  }

  function clearConflict() {
    visibleConflict = undefined;
    el('syncIssue').hidden = true;
    el('syncChoices').replaceChildren();
  }

  async function refreshOnce() {
    const record = (await cached()) || initial();
    if (!current()) return;
    if (record.conflict) {
      showConflict({ ...record.conflict, generation: record.generation });
      return;
    }
    const meta = dbResult(await client.from('ht_data').select('revision').eq('user_id', id).maybeSingle());
    if (!current()) return;
    if (!meta && record.revision !== null) throw Error('Données serveur temporairement inaccessibles');
    let revision = meta?.revision ?? null;
    let remote = record.base;
    if (revision !== record.revision) {
      const row = dbResult(await client.from('ht_data').select('payload,revision').eq('user_id', id).maybeSingle());
      if (!row) throw Error('Données serveur temporairement inaccessibles');
      revision = row.revision;
      remote = row ? normalize(row.payload, work.empty) : work.empty();
    }
    if (!current()) return;
    const merged = mergeData(record.base, record.draft, remote);
    if (merged.conflicts.length) {
      showConflict({ kind: 'cloud', generation: record.generation, revision, base: record.base, local: record.draft, remote });
      return;
    }
    const payload = merged.data;
    let accepted = remote;
    if (!equal(payload, remote)) {
      let response;
      if (revision === null) {
        response = await client.from('ht_data').insert({ user_id: id, payload }).select('revision').single();
        if (response.error?.code === '23505') return;
      } else {
        response = await client.from('ht_data').update({ payload }).eq('user_id', id)
          .eq('revision', revision).select('revision').maybeSingle();
        if (!response.error && !response.data) return;
      }
      revision = dbResult(response).revision;
      accepted = payload;
    }
    if (!current()) return;
    const updated = await editCache(id, latest => {
      latest ||= initial();
      if (latest.generation !== record.generation) return;
      if (latest.known && latest.revision === revision && equal(latest.draft, accepted)) return latest;
      return changed(latest, { base: accepted, draft: accepted, revision, known: true });
    });
    if (!current() || !updated) return;
    if (lastFailure) return;
    clearConflict();
    status('Synchronisé');
    if (source?.data && updated.legacyImported) {
      el('legacyStatus').textContent = 'Import enregistré dans ce compte. La sauvegarde 1.6 reste sur cet appareil.';
    }
    show(updated);
  }

  function refresh() {
    if (!current() || !started) return Promise.resolve();
    if (!working) {
      working = refreshOnce().catch(error => {
        if (!current() || lastFailure) return;
        console.warn('Synchronisation indisponible', error?.code || error?.name);
        status('Synchronisation en attente. Les modifications enregistrées restent sur cet appareil.');
      }).finally(() => { working = undefined; });
    }
    return working;
  }

  function save(next) {
    ++pendingWrites;
    const task = write.catch(() => {}).then(async () => {
      if (!current()) throw Error('Session terminée');
      const before = view;
      const record = await editCache(id, (latest, _claim, storage) => {
        latest ||= initial();
        if (latest.conflict) {
          storage.archive(next, 'Saisie pendant un conflit');
          return latest;
        }
        const merged = mergeData(before, next, latest.draft);
        if (merged.conflicts.length) {
          return changed(latest, {
            conflict: { kind: 'tab', base: before, local: next, remote: latest.draft }
          });
        }
        return changed(latest, { draft: merged.data });
      });
      if (!current()) return;
      if (record.conflict) {
        showConflict({ ...record.conflict, generation: record.generation });
        const error = Error('Conflit entre copies');
        error.name = 'WorkDataConflict';
        throw error;
      }
      view = next;
      lastFailure = undefined;
      status('Enregistré sur cet appareil · synchronisation en attente');
    }).finally(() => { --pendingWrites; });
    task.catch(() => {
      if (!current()) return;
      lastFailure = next;
      status('La dernière saisie nécessite une sauvegarde. Téléchargez-la dans Réglages ou réessayez.');
      el('failedSave').hidden = false;
    });
    task.then(() => {
      if (current() && !lastFailure) {
        el('failedSave').hidden = true;
        Promise.resolve(working).then(refresh);
      }
    }, () => {});
    write = task;
    return task;
  }

  async function importLegacy() {
    if (!source?.data || !current()) return;
    if (!confirm('Importer les données présentes sur cet appareil dans le compte ' + user.email + ' ?')) return;
    const record = await editCache(id, (latest, claim, storage) => {
      if (claim && claim !== id) throw Error('Cette sauvegarde est déjà associée à un autre compte.');
      latest ||= initial();
      if (latest.legacyImported) return latest;
      if (latest.conflict) throw Error('Résolvez d’abord les modifications en conflit.');
      storage.claim();
      const base = work.empty();
      const result = mergeData(base, source.data, latest.draft);
      if (result.conflicts.length) {
        return changed(latest, { conflict: { kind: 'legacy', base, local: source.data, remote: latest.draft } });
      }
      return changed(latest, { draft: result.data, legacyImported: true });
    });
    if (!current()) return;
    el('legacyImport').hidden = true;
    if (record.conflict) showConflict({ ...record.conflict, generation: record.generation });
    else {
      el('legacyStatus').textContent = 'Import enregistré sur cet appareil. Synchronisation en cours.';
      show(record, true);
      refresh();
    }
  }

  async function resolve() {
    const conflict = visibleConflict;
    if (!conflict || !current()) return;
    const options = Object.fromEntries([...el('syncChoices').querySelectorAll('select')]
      .map(select => [select.dataset.key, select.value]));
    const merged = mergeData(conflict.base, conflict.local, conflict.remote, options);
    if (merged.conflicts.length) {
      status('Faites un choix pour chaque modification en conflit.');
      return;
    }
    const record = await editCache(id, (latest, _claim, storage) => {
      latest ||= initial();
      if (latest.generation !== conflict.generation) return;
      storage.archive(conflict.local, 'Première copie avant fusion');
      storage.archive(conflict.remote, 'Seconde copie avant fusion');
      return changed(latest, {
        ...(conflict.kind === 'cloud' ? { base: conflict.remote, revision: conflict.revision } : {}),
        ...(conflict.kind === 'legacy' ? { legacyImported: true } : {}),
        conflict: null,
        draft: merged.data
      });
    });
    if (!current()) return;
    if (!record) {
      refresh();
      return;
    }
    if (conflict.kind === 'cloud') {
      // Keep the previous cloud snapshot retrievable on another device as well.
      try {
        dbResult(await client.from('ht_data_backups').insert({ user_id: id, payload: conflict.remote }));
      } catch {
        // Both alternatives already have durable copies in IndexedDB.
      }
    }
    if (!current()) return;
    lastFailure = undefined;
    el('failedSave').hidden = true;
    clearConflict();
    show(record, true);
    refresh();
  }

  async function restore(data) {
    if (!validData(data)) throw Error('Sauvegarde invalide');
    const next = normalize(data, work.empty);
    if (!current() || !confirm('Remplacer les données du compte par cette sauvegarde ? Une copie de l’état actuel sera conservée.')) return;
    const record = await editCache(id, (latest, _claim, storage) => {
      latest ||= initial();
      if (latest.conflict) throw Error('Résolvez d’abord le conflit de synchronisation');
      storage.archive(latest.draft, 'Avant restauration');
      return changed(latest, { draft: next });
    });
    show(record, true);
    refresh();
  }

  async function listBackups() {
    const container = el('backupList');
    const local = await localArchives(id);
    if (!current()) return;
    container.replaceChildren();
    function add(label, date, retrieve) {
      const line = document.createElement('p');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'alt';
      button.textContent = label + ' · ' + new Date(date).toLocaleString('fr-FR');
      button.onclick = async () => {
        try {
          const data = await retrieve();
          if (current()) work.download(data, 'heure-travaillee-sauvegarde.json');
        } catch {
          status('Cette sauvegarde est temporairement indisponible.');
        }
      };
      line.append(button);
      container.append(line);
    }
    local.forEach(archive => add(archive.reason, archive.date, () => archive.data));
    try {
      const cloud = dbResult(await client.from('ht_data_backups').select('id,created_at')
        .eq('user_id', id).order('created_at', { ascending: false }).limit(50));
      if (!current()) return;
      for (const { id: archiveId, created_at } of cloud) {
        add('Copie synchronisée avant fusion', created_at, async () => dbResult(
          await client.from('ht_data_backups').select('payload')
            .eq('user_id', id).eq('id', archiveId).single()
        ).payload);
      }
    } catch {
      if (current()) container.append('Sauvegardes en ligne temporairement indisponibles.');
    }
    if (!container.childNodes.length) container.textContent = 'Aucune sauvegarde de remplacement.';
  }

  async function open() {
    const record = await cached();
    if (!current()) return false;
    started = true;
    if (record?.known || record?.conflict || (record && !equal(record.draft, record.base))) {
      show(record, true);
      refresh();
    } else {
      await refresh();
      const loaded = await cached();
      if (!loaded?.known) return false;
      show(loaded, true);
    }
    if (!current()) return false;
    const owner = await readCache('legacy-owner');
    source = owner && owner !== id ? null : legacyData(work.empty);
    if (!current()) return false;
    el('legacyPanel').hidden = !source;
    el('legacyImport').hidden = !source?.data || !!(await cached())?.legacyImported;
    if (source) {
      el('legacyStatus').textContent = source.damaged
        ? 'La sauvegarde 1.6 est illisible. Vous pouvez télécharger le fichier d’origine.'
        : !el('legacyImport').hidden
          ? source.fallback ? 'Une sauvegarde de mise à jour 1.6 est disponible sur cet appareil.'
            : 'Des données de la version 1.6 sont présentes sur cet appareil.'
          : 'La sauvegarde 1.6 reste disponible sur cet appareil.';
    }
    return true;
  }

  el('syncNow').onclick = refresh;
  el('syncResolve').onclick = () => resolve().catch(() => status('Les choix n’ont pas pu être enregistrés.'));
  el('legacyImport').onclick = () => importLegacy().catch(error => { el('legacyStatus').textContent = error.message; });
  el('legacyExport').onclick = async () => {
    const owner = await readCache('legacy-owner');
    if (!current() || (owner && owner !== id)) return;
    if (source?.data) work.download(source.data, 'heure-travaillee-1.6.json');
    else if (source?.raw) {
      const url = URL.createObjectURL(new Blob([source.raw], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'heure-travaillee-1.6-original.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  };
  el('failedSave').onclick = () => lastFailure && work.download(lastFailure, 'heure-travaillee-saisie.json');
  el('accountBackups').ontoggle = () => {
    if (el('accountBackups').open) listBackups().catch(() => status('Sauvegardes locales indisponibles.'));
  };
  return { recoveryScope: 'member:' + id, open, save, restore, refresh, flush: () => write, canExit: () => !lastFailure };
}
