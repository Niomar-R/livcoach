'use client';

import type { PlatformUser } from '@livcoach/api-client';
import { useState } from 'react';
import { Button } from '../../../../components/Button';
import { ConfirmDialog } from '../../../../components/Dialog';
import { DataState } from '../../../../components/DataState';
import { LoadMore } from '../../../../components/LoadMore';
import { TableScroll } from '../../../../components/TableScroll';
import { client } from '../../../../lib/api';
import { formatDateTime } from '../../../../lib/format';
import { usePaginated } from '../../../../lib/usePaginated';

type Pending = { kind: 'block' | 'unblock' | 'reset'; user: PlatformUser };

export function UsersSection({
  tenantId,
  onMessage,
}: {
  tenantId: string;
  onMessage: (message: string | null) => void;
}) {
  const users = usePaginated(
    (cursor) => client.listUsers(tenantId, { limit: 25, ...(cursor ? { cursor } : {}) }),
    [tenantId],
  );
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function confirm() {
    if (!pending || busy) return;
    setBusy(true);
    setError(null);
    const { kind, user } = pending;
    try {
      if (kind === 'block') {
        const result = await client.blockUser(tenantId, user.id);
        onMessage(
          `Account ${user.email} geblokkeerd. ${result.sessionsRevoked.toString()} sessies beëindigd.`,
        );
      } else if (kind === 'unblock') {
        await client.unblockUser(tenantId, user.id);
        onMessage(`Account ${user.email} gedeblokkeerd.`);
      } else {
        await client.startPasswordReset(tenantId, user.id);
        onMessage(`Wachtwoordherstel is verstuurd naar ${user.email}`);
      }
      setPending(null);
      if (kind !== 'reset') users.reload();
    } catch (e: unknown) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const dialog = pending
    ? {
        block: {
          title: 'Account blokkeren?',
          text: `${pending.user.email} kan niet meer inloggen en alle sessies worden beëindigd.`,
          label: 'Bevestigen',
        },
        unblock: {
          title: 'Account deblokkeren?',
          text: `${pending.user.email} kan weer inloggen.`,
          label: 'Bevestigen',
        },
        reset: {
          title: 'Wachtwoordherstel versturen?',
          text: `Er wordt een e-mail met een herstellink gestuurd naar ${pending.user.email}.`,
          label: 'Bevestigen',
        },
      }[pending.kind]
    : null;

  return (
    <section className="card" aria-labelledby="sec-users">
      <h2 id="sec-users">Accounts</h2>
      <DataState
        status={users.status}
        error={users.error}
        onRetry={users.reload}
        empty={users.items.length === 0}
        emptyText="Geen accounts gevonden."
      >
        <TableScroll label="Accounts (scrollbare tabel)">
          <table>
            <caption>Accounts</caption>
            <thead>
              <tr>
                <th scope="col">E-mailadres</th>
                <th scope="col">Status</th>
                <th scope="col">Laatst ingelogd</th>
                <th scope="col">Acties</th>
              </tr>
            </thead>
            <tbody>
              {users.items.map((user) => {
                const active = user.status === 'active';
                return (
                  <tr key={user.id}>
                    <th scope="row" className="wrap">
                      {user.email}
                    </th>
                    <td>{active ? 'Actief' : 'Gedeactiveerd'}</td>
                    <td>{user.lastLoginAt ? formatDateTime(user.lastLoginAt) : 'Nog nooit'}</td>
                    <td>
                      <div className="btn-group">
                        <Button
                          variant="secondary"
                          small
                          aria-label={`${active ? 'Blokkeren' : 'Deblokkeren'}: ${user.email}`}
                          onClick={() => {
                            setError(null);
                            setPending({ kind: active ? 'block' : 'unblock', user });
                          }}
                        >
                          {active ? 'Blokkeren' : 'Deblokkeren'}
                        </Button>
                        <Button
                          variant="secondary"
                          small
                          aria-label={`Wachtwoordherstel versturen: ${user.email}`}
                          onClick={() => {
                            setError(null);
                            setPending({ kind: 'reset', user });
                          }}
                        >
                          Wachtwoordherstel versturen
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableScroll>
        <LoadMore
          shown={users.items.length}
          hasMore={users.nextCursor !== null}
          loading={users.loadingMore}
          error={users.moreError}
          onLoadMore={users.loadMore}
        />
      </DataState>
      <ConfirmDialog
        open={pending !== null}
        title={dialog?.title ?? ''}
        danger={pending?.kind === 'block'}
        busy={busy}
        error={error}
        confirmLabel={dialog?.label}
        onConfirm={() => void confirm()}
        onCancel={() => {
          setPending(null);
        }}
      >
        <p>{dialog?.text}</p>
      </ConfirmDialog>
    </section>
  );
}
