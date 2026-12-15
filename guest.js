import { editCache, localArchives, mergeData, readCache, validData } from './work-data.js';

const GUEST = 'local-visitor';
const el = id => document.getElementById(id);

export async function openGuest(work, current) {
  const cached = await readCache('account:' + GUEST);
  let base = cached?.draft || work.empty();
  let write = Promise.resolve();
  let failed;

  function save(next) {
    write = write.catch(() => {}).then(async () => {
      await editCache(GUEST, (latest, _claim, storage) => {
        const saved = latest?.draft || work.empty();
        const merged = mergeData(base, next, saved);
        if (!merged.conflicts.length) return { draft: merged.data };
        storage.archive(saved, 'Saisie conservée depuis un autre onglet');
        const choices = Object.fromEntries(merged.conflicts.map(({ key }) => [key, 'local']));
        return { draft: mergeData(base, next, saved, choices).data };
      });
      base = next;
      failed = undefined;
      if (current()) {
        el('failedSave').hidden = true;
        el('syncStatus').textContent = 'Données enregistrées sur cet appareil.';
      }
    }).catch(error => {
      failed = next;
      if (current()) {
        el('failedSave').hidden = false;
        el('syncStatus').textContent = 'Saisie non enregistrée. Téléchargez une copie avant de quitter.';
      }
      throw error;
    });
    write.catch(() => {});
    return write;
  }

  async function restore(data) {
    if (!validData(data)) throw Error('Sauvegarde invalide');
    if (!confirm('Restaurer cette sauvegarde sur cet appareil ? Une copie de l’état actuel sera conservée.')) return;
    await write;
    await editCache(GUEST, (latest, _claim, storage) => {
      if (latest?.draft) storage.archive(latest.draft, 'Avant restauration');
      return { draft: data };
    });
    base = data;
    if (current()) work.replace(data, { force: true });
  }

  if (!current()) return;
  work.replace(base, { force: true });
  el('failedSave').onclick = () => failed && work.download(failed, 'heure-travaillee-visiteur.json');
  el('accountBackups').ontoggle = async () => {
    if (!el('accountBackups').open || !current()) return;
    const list = el('backupList');
    try {
      const archives = await localArchives(GUEST);
      if (!current()) return;
      list.replaceChildren();
      for (const archive of archives) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'alt';
        button.textContent = archive.reason + ' · ' + new Date(archive.date).toLocaleString('fr-FR');
        button.onclick = () => work.download(archive.data);
        list.append(button);
      }
      if (!archives.length) list.textContent = 'Aucune sauvegarde de remplacement.';
    } catch {
      if (current()) list.textContent = 'Sauvegardes locales indisponibles.';
    }
  };
  return { recoveryScope: GUEST, save, restore, flush: () => write, canExit: () => !failed };
}
