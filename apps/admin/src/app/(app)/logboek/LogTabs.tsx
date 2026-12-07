'use client';

import type {
  AuditLogEntry,
  AuditQuery,
  SecurityEventEntry,
  SecurityEventsQuery,
  TenantListItem,
} from '@livcoach/api-client';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { Button } from '../../../components/Button';
import { DataState } from '../../../components/DataState';
import { SelectField, TextField } from '../../../components/Field';
import { LoadMore } from '../../../components/LoadMore';
import { TableScroll } from '../../../components/TableScroll';
import { client } from '../../../lib/api';
import { formatDateTime, localDayToIso, shortId } from '../../../lib/format';
import { usePaginated } from '../../../lib/usePaginated';

const ACTOR_LABELS = {
  user: 'Gebruiker',
  platform_admin: 'Platformbeheerder',
  system: 'Systeem',
} as const;
type ActorType = keyof typeof ACTOR_LABELS;

interface Filters {
  tenantId: string;
  action: string; // actie (audit) of type gebeurtenis (beveiliging)
  actorType: ActorType | '';
  from: string;
  to: string;
}

const EMPTY: Filters = { tenantId: '', action: '', actorType: '', from: '', to: '' };

function tenantName(tenants: TenantListItem[], id: string | null): string {
  if (id === null) return 'Platform';
  return tenants.find((t) => t.id === id)?.name ?? shortId(id);
}

function dateRange(filters: Filters): { from?: string; to?: string } {
  const from = localDayToIso(filters.from);
  const to = localDayToIso(filters.to, 1);
  return { ...(from ? { from } : {}), ...(to ? { to } : {}) };
}

function FilterForm({
  tenants,
  draft,
  onDraft,
  onApply,
  onClear,
  kind,
}: {
  tenants: TenantListItem[];
  draft: Filters;
  onDraft: (next: Filters) => void;
  onApply: () => void;
  onClear: () => void;
  kind: 'audit' | 'security';
}) {
  const set = (patch: Partial<Filters>) => {
    onDraft({ ...draft, ...patch });
  };
  return (
    <form
      className="card stack"
      onSubmit={(event) => {
        event.preventDefault();
        onApply();
      }}
    >
      <div className="form-grid">
        <SelectField
          label="Onderneming"
          value={draft.tenantId}
          onChange={(event) => {
            set({ tenantId: event.target.value });
          }}
        >
          <option value="">Alle ondernemingen</option>
          {tenants.map((tenant) => (
            <option key={tenant.id} value={tenant.id}>
              {tenant.name}
            </option>
          ))}
        </SelectField>
        <TextField
          label={kind === 'audit' ? 'Actie' : 'Type gebeurtenis'}
          hint={kind === 'audit' ? 'Exacte actie, bijvoorbeeld platform.tenant.created' : undefined}
          autoCapitalize="none"
          spellCheck={false}
          value={draft.action}
          onChange={(event) => {
            set({ action: event.target.value });
          }}
        />
        {kind === 'audit' ? (
          <SelectField
            label="Soort actor"
            value={draft.actorType}
            onChange={(event) => {
              set({ actorType: event.target.value as ActorType | '' });
            }}
          >
            <option value="">Alle</option>
            {(Object.keys(ACTOR_LABELS) as ActorType[]).map((key) => (
              <option key={key} value={key}>
                {ACTOR_LABELS[key]}
              </option>
            ))}
          </SelectField>
        ) : null}
        <TextField
          label="Vanaf"
          type="date"
          value={draft.from}
          onChange={(event) => {
            set({ from: event.target.value });
          }}
        />
        <TextField
          label="Tot"
          type="date"
          value={draft.to}
          onChange={(event) => {
            set({ to: event.target.value });
          }}
        />
      </div>
      <div className="btn-group">
        <Button type="submit">Filter toepassen</Button>
        <Button variant="secondary" onClick={onClear}>
          Filters wissen
        </Button>
      </div>
    </form>
  );
}

function Details({ metadata }: { metadata: unknown }) {
  if (metadata === null || metadata === undefined) return <span className="muted">-</span>;
  return (
    <details>
      <summary>Details</summary>
      <pre>{JSON.stringify(metadata, null, 2)}</pre>
    </details>
  );
}

function Time({ iso }: { iso: string }) {
  return <time dateTime={iso}>{formatDateTime(iso)}</time>;
}

function LogTable({
  label,
  head,
  children,
}: {
  label: string;
  head: string[];
  children: ReactNode;
}) {
  return (
    <TableScroll label={`${label} (scrollbare tabel)`}>
      <table>
        <caption>{label}</caption>
        <thead>
          <tr>
            {head.map((title) => (
              <th key={title} scope="col">
                {title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </TableScroll>
  );
}

export function AuditTab({ tenants }: { tenants: TenantListItem[] }) {
  const [draft, setDraft] = useState<Filters>(EMPTY);
  const [applied, setApplied] = useState<Filters>(EMPTY);
  const list = usePaginated<AuditLogEntry>(
    (cursor) => {
      const query: AuditQuery = {
        limit: 50,
        ...(applied.tenantId ? { tenantId: applied.tenantId } : {}),
        ...(applied.action.trim() ? { action: applied.action.trim() } : {}),
        ...(applied.actorType ? { actorType: applied.actorType } : {}),
        ...dateRange(applied),
        ...(cursor ? { cursor } : {}),
      };
      return client.listAuditLogs(query);
    },
    [applied],
  );

  return (
    <>
      <FilterForm
        kind="audit"
        tenants={tenants}
        draft={draft}
        onDraft={setDraft}
        onApply={() => {
          setApplied(draft);
        }}
        onClear={() => {
          setDraft(EMPTY);
          setApplied(EMPTY);
        }}
      />
      <DataState
        status={list.status}
        error={list.error}
        onRetry={list.reload}
        empty={list.items.length === 0}
        emptyText="Geen auditgebeurtenissen gevonden."
      >
        <LogTable
          label="Auditlog"
          head={['Tijdstip', 'Actor', 'Actie', 'Onderneming', 'Doel', 'IP', 'Details']}
        >
          {list.items.map((entry) => (
            <tr key={entry.id}>
              <td>
                <Time iso={entry.occurredAt} />
              </td>
              <td className="wrap">
                {entry.actorType in ACTOR_LABELS
                  ? ACTOR_LABELS[entry.actorType as ActorType]
                  : entry.actorType}
                {entry.actorId ? ` (${shortId(entry.actorId)})` : ''}
              </td>
              <td className="wrap">{entry.action}</td>
              <td>{tenantName(tenants, entry.tenantId)}</td>
              <td className="wrap">
                {entry.targetType
                  ? `${entry.targetType}${entry.targetId ? ` ${shortId(entry.targetId)}` : ''}`
                  : '-'}
              </td>
              <td>{entry.ip ?? '-'}</td>
              <td>
                <Details metadata={entry.metadata} />
              </td>
            </tr>
          ))}
        </LogTable>
        <LoadMore
          shown={list.items.length}
          hasMore={list.nextCursor !== null}
          loading={list.loadingMore}
          error={list.moreError}
          onLoadMore={list.loadMore}
        />
      </DataState>
    </>
  );
}

export function SecurityTab({ tenants }: { tenants: TenantListItem[] }) {
  const [draft, setDraft] = useState<Filters>(EMPTY);
  const [applied, setApplied] = useState<Filters>(EMPTY);
  const list = usePaginated<SecurityEventEntry>(
    (cursor) => {
      const query: SecurityEventsQuery = {
        limit: 50,
        ...(applied.tenantId ? { tenantId: applied.tenantId } : {}),
        ...(applied.action.trim() ? { eventType: applied.action.trim() } : {}),
        ...dateRange(applied),
        ...(cursor ? { cursor } : {}),
      };
      return client.listSecurityEvents(query);
    },
    [applied],
  );

  return (
    <>
      <FilterForm
        kind="security"
        tenants={tenants}
        draft={draft}
        onDraft={setDraft}
        onApply={() => {
          setApplied(draft);
        }}
        onClear={() => {
          setDraft(EMPTY);
          setApplied(EMPTY);
        }}
      />
      <DataState
        status={list.status}
        error={list.error}
        onRetry={list.reload}
        empty={list.items.length === 0}
        emptyText="Geen beveiligingsgebeurtenissen gevonden."
      >
        <LogTable
          label="Beveiligingslog"
          head={['Tijdstip', 'Actor', 'Type', 'Onderneming', 'Doel', 'IP', 'Details']}
        >
          {list.items.map((entry) => (
            <tr key={entry.id}>
              <td>
                <Time iso={entry.occurredAt} />
              </td>
              <td className="wrap">{entry.actorType ?? '-'}</td>
              <td className="wrap">{entry.eventType}</td>
              <td>{tenantName(tenants, entry.tenantId)}</td>
              <td className="wrap">{entry.userId ? `gebruiker ${shortId(entry.userId)}` : '-'}</td>
              <td>{entry.ip ?? '-'}</td>
              <td>
                <Details metadata={entry.metadata} />
              </td>
            </tr>
          ))}
        </LogTable>
        <LoadMore
          shown={list.items.length}
          hasMore={list.nextCursor !== null}
          loading={list.loadingMore}
          error={list.moreError}
          onLoadMore={list.loadMore}
        />
      </DataState>
    </>
  );
}
