'use client';

import Link from 'next/link';
import { useState } from 'react';
import { DataState } from '../../../../components/DataState';
import { SelectField, TextField, Checkbox } from '../../../../components/Field';
import { LoadMore } from '../../../../components/LoadMore';
import { Badge, clientStatusTone } from '../../../../components/StatusBadge';
import { TableScroll } from '../../../../components/TableScroll';
import { client } from '../../../../lib/api';
import {
  CLIENT_STATUSES,
  CLIENT_STATUS_LABELS,
  formatDate,
  fullName,
  label,
} from '../../../../lib/format';
import { useCan } from '../../../../lib/session';
import { useDebounced } from '../../../../lib/useDebounced';
import { usePaginated } from '../../../../lib/usePaginated';
import { usePageTitle } from '../../../../lib/usePageTitle';
import type { ClientStatus } from '@livcoach/api-client';

export default function ClientsPage() {
  usePageTitle('Klanten');
  const canWrite = useCan('crm.clients.write');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<ClientStatus | ''>('');
  const [archived, setArchived] = useState(false);
  const search = useDebounced(q.trim(), 300);
  const list = usePaginated(
    (cursor) =>
      client.listClients({
        ...(cursor ? { cursor } : {}),
        ...(search ? { q: search } : {}),
        ...(status ? { status } : {}),
        ...(archived ? { archived: true } : {}),
        limit: 25,
        includeTotal: true,
      }),
    [search, status, archived],
  );
  return (
    <div>
      <div className="page-head">
        <h1>Klanten</h1>
        {canWrite ? (
          <Link className="button" href="/klanten/nieuw">
            Klant aanmaken
          </Link>
        ) : null}
      </div>
      <form
        className="row card"
        role="search"
        aria-label="Klanten zoeken"
        onSubmit={(e) => {
          e.preventDefault();
        }}
      >
        <TextField
          label="Zoeken op naam of e-mailadres"
          type="search"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
          }}
        />
        <SelectField
          label="Status"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as ClientStatus | '');
          }}
        >
          <option value="">Alle statussen</option>
          {CLIENT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {CLIENT_STATUS_LABELS[s]}
            </option>
          ))}
        </SelectField>
        <Checkbox
          label="Alleen gearchiveerd"
          checked={archived}
          onChange={(e) => {
            setArchived(e.target.checked);
          }}
        />
      </form>
      <DataState
        status={list.status}
        error={list.error}
        onRetry={list.reload}
        empty={list.items.length === 0}
        emptyText={
          search || status || archived
            ? 'Geen klanten gevonden met deze filters.'
            : 'U heeft nog geen klanten. Maak de eerste klant aan.'
        }
      >
        <TableScroll label="Klanten">
          <table>
            <caption className="visually-hidden">Klanten</caption>
            <thead>
              <tr>
                <th scope="col">Naam</th>
                <th scope="col">E-mailadres</th>
                <th scope="col">Status</th>
                <th scope="col">Account</th>
                <th scope="col">Aangemaakt</th>
              </tr>
            </thead>
            <tbody>
              {list.items.map((c) => (
                <tr key={c.id}>
                  <td>
                    <Link href={`/klanten/${c.id}`}>{fullName(c)}</Link>
                  </td>
                  <td className="wrap">{c.email}</td>
                  <td>
                    <Badge tone={clientStatusTone(c.status)}>
                      {label(CLIENT_STATUS_LABELS, c.status)}
                    </Badge>
                  </td>
                  <td>{c.hasAccount ? 'Ja' : 'Nee'}</td>
                  <td>{formatDate(c.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
        <LoadMore
          shown={list.items.length}
          hasMore={list.nextCursor !== null}
          loading={list.loadingMore}
          error={list.moreError}
          onLoadMore={list.loadMore}
        />
        {list.total !== undefined ? (
          <p className="muted">{list.total.toString()} klanten in totaal</p>
        ) : null}
      </DataState>
    </div>
  );
}
