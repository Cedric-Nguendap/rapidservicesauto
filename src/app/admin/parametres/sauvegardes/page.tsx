import { Download } from 'lucide-react';
import type { Metadata } from 'next';
import { formatBytes, getBackupOverview, PASSPHRASE_MIN, type BackupHealth, type BackupRun } from '@/modules/backups';
import { requireStaff } from '@/modules/identity/session';
import { ButtonLink } from '@/ui/button';
import { can } from '@/platform/rbac';
import { Alert, Card, DataTable, Details, formatDateTime, PageHeader, Pill, TabLinks, type Tone } from '@/ui/display';
import { ActionButton, ActionForm, CheckboxField, SelectField, SubmitButton, SwitchField, TextArea, TextField } from '@/ui/form';
import { SETTINGS_TABS } from '../tabs';
import { requestBackupAction, saveBackupConfigAction, testBackupAction } from './actions';

export const metadata: Metadata = { title: 'Sauvegardes' };

const HEALTH: Record<BackupHealth, { tone: Tone; label: string }> = {
  ok: { tone: 'success', label: 'À jour' },
  disabled: { tone: 'neutral', label: 'Désactivées' },
  never: { tone: 'warning', label: 'Jamais réalisée' },
  late: { tone: 'warning', label: 'En retard' },
  failed: { tone: 'danger', label: 'Dernier essai en échec' },
};

const STATUS: Record<string, { tone: Tone; label: string }> = {
  running: { tone: 'info', label: 'En cours' },
  succeeded: { tone: 'success', label: 'Réussie' },
  failed: { tone: 'danger', label: 'Échec' },
};

function duration(run: BackupRun) {
  if (!run.finishedAt) return '—';
  const seconds = Math.max(1, Math.round((run.finishedAt.getTime() - run.startedAt.getTime()) / 1000));
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, '0')} s`;
}

function content(run: BackupRun) {
  if (run.status === 'failed') return <span className="text-danger-700">{run.error ?? 'Échec'}</span>;
  if (run.status === 'running') return <span className="text-steel-500">Base, fichiers puis copie hors serveur…</span>;
  const parts = [`Base ${formatBytes(run.databaseBytes)}`];
  if (run.filesBytes !== null) parts.push(`fichiers du serveur ${formatBytes(run.filesBytes)}`);
  if (run.mirroredCount) parts.push(`${run.mirroredCount} fichier(s) Google Cloud copié(s) (${formatBytes(run.mirroredBytes)})`);
  return (
    <span className="flex flex-col gap-0.5">
      <span>{parts.join(' · ')}</span>
      {run.notes && <span className="text-xs text-yellow-800">{run.notes}</span>}
    </span>
  );
}

function Downloads({ run, stored }: { run: BackupRun; stored: Set<string> }) {
  if (run.status !== 'succeeded') return <span className="text-steel-500">—</span>;
  const files = [
    { part: 'base', name: run.databaseFile, label: 'Base' },
    { part: 'fichiers', name: run.filesFile, label: 'Fichiers' },
  ].filter((f): f is { part: string; name: string; label: string } => !!f.name);
  const available = files.filter((f) => stored.has(f.name));
  if (!available.length) {
    return <span className="text-xs text-steel-500">{run.offsite ? 'Supprimée du serveur · reste sur Google Cloud' : 'Supprimée du serveur'}</span>;
  }
  return (
    <span className="flex flex-wrap gap-2">
      {available.map((f) => (
        <ButtonLink key={f.part} href={`/api/admin/sauvegardes/${run.id}/${f.part}`} download={f.name} variant="neutral" size="sm"
          title={f.name} aria-label={`Télécharger ${f.label.toLowerCase()} du ${formatDateTime(run.startedAt)}`}>
          <Download size={16} strokeWidth={1.75} aria-hidden="true" />{f.label}
        </ButtonLink>
      ))}
    </span>
  );
}

function HealthAlert({ health, lastError }: { health: BackupHealth; lastError: string | null }) {
  switch (health) {
    case 'disabled':
      return <Alert tone="warning" title="Sauvegardes désactivées">Aucune copie de la base de données n’est faite. Renseignez les réglages ci-dessous et activez-les.</Alert>;
    case 'never':
      return <Alert tone="warning" title="Aucune sauvegarde réussie pour l’instant">Lancez « Sauvegarder maintenant » pour vérifier que tout fonctionne.</Alert>;
    case 'late':
      return <Alert tone="warning" title="Sauvegarde en retard">La dernière sauvegarde réussie date de plus de 36 heures. Vérifiez l’historique ci-dessous.</Alert>;
    case 'failed':
      return <Alert tone="danger" title="Le dernier essai a échoué">{lastError ?? 'Voir l’historique.'} Un nouvel essai a lieu 30 minutes plus tard (3 essais par jour au plus).</Alert>;
    default:
      return null;
  }
}

export default async function BackupsPage() {
  const actor = await requireStaff('settings.read');
  const { config, runs, lastSuccess, running, health, next, imminent, stored } = await getBackupOverview(actor);
  const editable = can(actor, 'settings.manage');
  const lastFailed = runs.find((r) => r.status !== 'running');
  return (
    <>
      <PageHeader title="Paramètres" subtitle="Sauvegarde automatique de tout le système : base de données et fichiers, chiffrés, chaque jour à l’heure choisie (heure du Gabon)." />
      <TabLinks items={SETTINGS_TABS} current="/admin/parametres/sauvegardes" />
      <HealthAlert health={health} lastError={lastFailed?.status === 'failed' ? lastFailed.error : null} />
      <div className="grid items-start gap-5 xl:grid-cols-2">
        <Card title="État" action={<Pill tone={HEALTH[health].tone}>{HEALTH[health].label}</Pill>}>
          <Details items={[
            ['Dernière sauvegarde réussie', lastSuccess ? `${formatDateTime(lastSuccess.finishedAt)}${lastSuccess.offsite ? ' · copiée hors serveur' : ' · sur le serveur seulement'}` : '—'],
            ['Prochaine sauvegarde', running ? 'Sauvegarde en cours…' : !next ? '— (désactivées)' : imminent ? 'Dans les prochaines minutes' : formatDateTime(next)],
            ['Destination', config.destination === 'gcs' ? `Serveur + Google Cloud (gs://${config.bucket})` : 'Serveur seulement'],
            ['Conservation sur le serveur', `${config.keepDays} jours`],
          ]} />
          {config.destination === 'local' && (
            <p className="text-sm text-yellow-800">
              Une sauvegarde gardée uniquement sur le serveur disparaît avec lui : choisissez la destination Google Cloud.
            </p>
          )}
          {editable && (
            <div className="flex flex-wrap gap-2">
              <ActionButton action={requestBackupAction} variant="primary" disabled={running || !config.hasPassphrase}>Sauvegarder maintenant</ActionButton>
              <ActionButton action={testBackupAction} disabled={!config.hasPassphrase}>Tester la configuration</ActionButton>
            </div>
          )}
        </Card>

        <Card title="Réglages">
          <ActionForm action={saveBackupConfigAction} success="toast" className="flex flex-col gap-4">
            <fieldset disabled={!editable} className="contents">
              <SwitchField name="enabled" label="Sauvegarde automatique chaque jour" defaultChecked={config.enabled} />
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField name="time" label="Heure (heure du Gabon)" type="time" required defaultValue={config.time} hint="De préférence la nuit, quand la boutique est calme." />
                <TextField name="keepDays" label="Conservation sur le serveur (jours)" type="number" inputMode="numeric" min={1} max={365} required defaultValue={String(config.keepDays)} />
              </div>
              <TextField name="passphrase" label="Phrase de chiffrement" type="password" autoComplete="new-password" minLength={PASSPHRASE_MIN}
                hint={config.hasPassphrase
                  ? 'Enregistrée. Laisser vide pour la conserver. Si vous la changez, gardez l’ancienne : elle reste nécessaire pour les sauvegardes déjà faites.'
                  : `${PASSPHRASE_MIN} caractères minimum. Notez-la hors du système (gestionnaire de mots de passe) : sans elle, les sauvegardes sont illisibles.`} />
              <SelectField name="destination" label="Destination" defaultValue={config.destination} options={[
                { value: 'gcs', label: 'Serveur + Google Cloud Storage (recommandé)' },
                { value: 'local', label: 'Serveur seulement' },
              ]} />
              <div className="flex flex-col gap-4 rounded-sm border border-steel-200 bg-steel-50 p-4">
                <p className="text-sm font-semibold text-steel-900">Google Cloud Storage</p>
                <TextField name="bucket" label="Compartiment des sauvegardes" placeholder="rsa-sauvegardes" defaultValue={config.bucket ?? ''}
                  hint="Un compartiment dédié, distinct de ceux des photos et des documents." />
                <TextField name="projectId" label="Identifiant du projet (facultatif)" placeholder="mon-projet-123" defaultValue={config.projectId ?? ''} />
                <TextArea name="credentials" label="Clé du compte de service des sauvegardes (JSON)" rows={4}
                  hint={`${config.hasCredentials ? 'Clé enregistrée. Laisser vide pour la conserver. ' : ''}Rôle conseillé : « Créateur des objets Storage » sur ce seul compartiment (écriture sans effacement).${config.storageOnGcs ? ' Vide : la clé du stockage des fichiers est utilisée.' : ''}`} />
                {config.hasCredentials && config.storageOnGcs && <CheckboxField name="clearCredentials" label="Utiliser plutôt la clé du stockage des fichiers" />}
                <CheckboxField name="includeFiles" label="Copier aussi les photos et documents" defaultChecked={config.includeFiles}
                  hint={config.storageOnGcs ? 'Copie incrémentale des compartiments de stockage : seuls les nouveaux fichiers partent chaque nuit.' : 'Fichiers enregistrés sur le serveur, archivés et chiffrés avec la base.'} />
              </div>
              {editable && <SubmitButton className="self-start">Enregistrer</SubmitButton>}
            </fieldset>
          </ActionForm>
        </Card>
      </div>

      <Card title="Historique">
        <DataTable rows={runs} rowKey={(r) => r.id} empty="Aucune sauvegarde pour l’instant." columns={[
          { header: 'Date', primary: true, cell: (r) => <span className="whitespace-nowrap">{formatDateTime(r.startedAt)}</span> },
          { header: 'Déclenchement', cell: (r) => (r.trigger === 'manual' ? 'Manuelle' : 'Planifiée') },
          { header: 'Statut', cell: (r) => <Pill tone={STATUS[r.status]?.tone ?? 'neutral'}>{STATUS[r.status]?.label ?? r.status}</Pill> },
          { header: 'Contenu', cell: content },
          { header: 'Destination', cell: (r) => <span className="font-mono text-xs">{r.destination}</span> },
          { header: 'Durée', align: 'right', cell: duration },
          ...(editable ? [{ header: 'Télécharger', cell: (r: BackupRun) => <Downloads run={r} stored={stored} /> }] : []),
        ]} />
        {editable && (
          <p className="text-sm text-steel-600">
            Les fichiers téléchargés restent chiffrés : la phrase de chiffrement est nécessaire pour les relire. Gardez-les en lieu sûr ; chaque téléchargement est inscrit au journal d’audit.
          </p>
        )}
      </Card>

      <Card title="Restaurer une sauvegarde">
        <p className="text-sm text-steel-700">
          Une commande remet tout le système dans l’état d’une sauvegarde : base de données et fichiers du serveur. Elle vérifie d’abord le
          fichier et la phrase de chiffrement, demande confirmation, puis bascule en quelques secondes ; l’ancienne base est gardée sous un autre nom.
        </p>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-steel-700">
          <li>Arrêter le worker : <span className="font-mono">docker service scale rsa_worker=0</span>.</li>
          <li>Dans le conteneur web : <span className="font-mono">node dist/restore-backup.js --derniere</span> (ou le chemin d’un fichier téléchargé ci-dessus).</li>
          <li>Redémarrer l’application et le worker, puis lancer « Sauvegarder maintenant ». Procédure complète : guide de déploiement, « Restaurer une sauvegarde ».</li>
        </ol>
        <p className="text-sm text-steel-600">Faites un essai de restauration sur une base de test au moins une fois : une sauvegarde jamais relue n’est pas une garantie.</p>
      </Card>
    </>
  );
}
