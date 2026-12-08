'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Button } from '../../../../../components/Button';
import { DataState } from '../../../../../components/DataState';
import { ConfirmDialog } from '../../../../../components/Dialog';
import { ErrorNotice } from '../../../../../components/ErrorNotice';
import { LiveStatus } from '../../../../../components/Notice';
import { SelectField } from '../../../../../components/Field';
import { Badge, clientStatusTone } from '../../../../../components/StatusBadge';
import { Tabs } from '../../../../../components/Tabs';
import { client } from '../../../../../lib/api';
import { CLIENT_STATUSES, CLIENT_STATUS_LABELS, fullName, label } from '../../../../../lib/format';
import { useSession } from '../../../../../lib/session';
import { useAction } from '../../../../../lib/useAction';
import { useAsync } from '../../../../../lib/useAsync';
import { usePageTitle } from '../../../../../lib/usePageTitle';
import type { ClientStatus } from '@livcoach/api-client';
import { ConsentsTab, HistoryTab } from './ConsentsHistoryTabs';
import { DocumentsTab } from './DocumentsTab';
import { GoalsTab, NotesTab, PreferencesTab } from './DossierTabs';
import { IntakeTab } from './IntakeTab';
import { ClientPackagesTab } from './PackagesTab';
import { PrivacyTab } from './PrivacyTab';
import { ProfileTab } from './ProfileTab';

export default function ClientDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const session = useSession();
  const detail = useAsync(() => client.getClient(id), [id]);
  usePageTitle(detail.data ? fullName(detail.data) : 'Klant');
  const [tab, setTab] = useState('profile');
  const [message, setMessage] = useState<string | null>(null);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const action = useAction();
  const can = (code: string) => session.permissions.includes(code);
  const pkgsOn = session.modules.some((m) => m.key === 'crm' && m.enabled);

  const tabs = [
    { id: 'profile', label: 'Profiel', show: true },
    { id: 'goals', label: 'Doelen', show: can('crm.goals.read') },
    { id: 'preferences', label: 'Voorkeuren', show: can('crm.preferences.read') },
    { id: 'notes', label: 'Coachnotities', show: can('crm.notes.read') },
    { id: 'intake', label: 'Intake', show: can('crm.intakes.read') },
    { id: 'documents', label: 'Documenten', show: can('crm.documents.read') },
    { id: 'consents', label: 'Toestemmingen', show: can('crm.consents.read') },
    { id: 'history', label: 'Statusgeschiedenis', show: can('crm.clients.read') },
    { id: 'packages', label: 'Pakketten', show: pkgsOn && can('crm.packages.read') },
    {
      id: 'privacy',
      label: 'Privacy',
      show: can('privacy.export.request') || can('privacy.deletion.request'),
    },
  ].filter((t) => t.show);

  async function changeStatus(status: ClientStatus) {
    const ok = await action.run(() => client.setClientStatus(id, status));
    if (ok) {
      setMessage(`Status gewijzigd naar ${label(CLIENT_STATUS_LABELS, status)}.`);
      detail.reload();
    }
  }

  async function toggleArchive(archived: boolean) {
    const ok = await action.run(() =>
      archived ? client.restoreClient(id) : client.archiveClient(id),
    );
    setConfirmArchive(false);
    if (ok) {
      setMessage(archived ? 'Dossier hersteld.' : 'Dossier gearchiveerd.');
      detail.reload();
    }
  }

  return (
    <DataState
      status={detail.status === 'success' ? 'success' : detail.status}
      error={detail.error}
      onRetry={detail.reload}
      notFoundOn404
    >
      {detail.data ? (
        <div>
          <p>
            <Link href="/klanten">Alle klanten</Link>
          </p>
          <div className="page-head">
            <h1>{fullName(detail.data)}</h1>
            <div className="row row-center">
              <Badge tone={clientStatusTone(detail.data.status)}>
                {label(CLIENT_STATUS_LABELS, detail.data.status)}
              </Badge>
              {detail.data.archivedAt ? <Badge>Gearchiveerd</Badge> : null}
            </div>
          </div>
          <LiveStatus message={message} />
          <ErrorNotice error={action.error} />
          {can('crm.clients.write') ? (
            <div className="row card">
              <SelectField
                label="Status wijzigen"
                value={detail.data.status}
                disabled={action.busy}
                onChange={(e) => void changeStatus(e.target.value as ClientStatus)}
              >
                {CLIENT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {CLIENT_STATUS_LABELS[s]}
                  </option>
                ))}
              </SelectField>
              <Button
                variant="secondary"
                disabled={action.busy}
                onClick={() => {
                  if (detail.data?.archivedAt) void toggleArchive(true);
                  else setConfirmArchive(true);
                }}
              >
                {detail.data.archivedAt ? 'Dossier herstellen' : 'Dossier archiveren'}
              </Button>
            </div>
          ) : null}
          <Tabs label="Klantdossier" tabs={tabs} active={tab} onChange={setTab}>
            {tab === 'profile' ? (
              <ProfileTab detail={detail.data} onChanged={detail.reload} />
            ) : null}
            {tab === 'goals' ? <GoalsTab clientId={id} /> : null}
            {tab === 'preferences' ? <PreferencesTab clientId={id} /> : null}
            {tab === 'notes' ? <NotesTab clientId={id} /> : null}
            {tab === 'intake' ? <IntakeTab clientId={id} /> : null}
            {tab === 'documents' ? <DocumentsTab clientId={id} /> : null}
            {tab === 'consents' ? <ConsentsTab clientId={id} /> : null}
            {tab === 'history' ? <HistoryTab clientId={id} /> : null}
            {tab === 'privacy' ? (
              <PrivacyTab
                clientId={id}
                clientName={fullName(detail.data)}
                archived={detail.data.archivedAt != null}
              />
            ) : null}
            {tab === 'packages' ? <ClientPackagesTab clientId={id} /> : null}
          </Tabs>
          <ConfirmDialog
            open={confirmArchive}
            title="Dossier archiveren"
            confirmLabel="Archiveren"
            danger
            busy={action.busy}
            onConfirm={() => void toggleArchive(false)}
            onCancel={() => {
              setConfirmArchive(false);
            }}
          >
            <p>
              Het dossier verdwijnt uit de lijst en openstaande uitnodigingen vervallen. Niets wordt
              verwijderd; u kunt het dossier later herstellen.
            </p>
          </ConfirmDialog>
        </div>
      ) : null}
    </DataState>
  );
}
