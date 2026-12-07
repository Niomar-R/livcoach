'use client';

import type { TenantStatus } from '@livcoach/api-client';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { DataState } from '../../../components/DataState';
import { SelectField, TextField } from '../../../components/Field';
import { LoadMore } from '../../../components/LoadMore';
import { StatusBadge } from '../../../components/StatusBadge';
import { TableScroll } from '../../../components/TableScroll';
import { client } from '../../../lib/api';
import { formatDate, TENANT_STATUS_LABELS } from '../../../lib/format';
import { useDebounced } from '../../../lib/useDebounced';
import { usePageTitle } from '../../../lib/usePageTitle';
import { usePaginated } from '../../../lib/usePaginated';

const STATUSES = Object.keys(TENANT_STATUS_LABELS) as TenantStatus[];

function parseStatus(value: string | null): TenantStatus | '' {
  return STATUSES.find((status) => status === value) ?? '';
}

export function TenantList() {
  usePageTitle('Ondernemingen');
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const status = parseStatus(params.get('status'));
  const urlSearch = params.get('search') ?? '';

  const [searchInput, setSearchInput] = useState(urlSearch);
  const search = useDebounced(searchInput.trim(), 300);

  // Houd de URL in sync met het (gedebouncete) zoekveld.
  useEffect(() => {
    if (search === urlSearch) return;
    const next = new URLSearchParams(params.toString());
    if (search) next.set('search', search);
    else next.delete('search');
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname);
  }, [search]);

  function changeStatus(value: string) {
    const next = new URLSearchParams(params.toString());
    if (value) next.set('status', value);
    else next.delete('status');
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname);
  }

  const list = usePaginated(
    (cursor) =>
      client.listTenants({
        limit: 25,
        ...(status ? { status } : {}),
        ...(search ? { search } : {}),
        ...(cursor ? { cursor } : { includeTotal: true }),
      }),
    [status, search],
  );

  return (
    <>
      <div className="row row-center" style={{ justifyContent: 'space-between' }}>
        <h1>Ondernemingen</h1>
        <Link className="button" href="/ondernemingen/nieuw">
          Onderneming aanmaken
        </Link>
      </div>

      <form
        className="row card"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
        }}
      >
        <TextField
          label="Zoeken op naam of slug"
          type="search"
          value={searchInput}
          onChange={(event) => {
            setSearchInput(event.target.value);
          }}
        />
        <SelectField
          label="Status"
          value={status}
          onChange={(event) => {
            changeStatus(event.target.value);
          }}
        >
          <option value="">Alle</option>
          {STATUSES.map((value) => (
            <option key={value} value={value}>
              {TENANT_STATUS_LABELS[value]}
            </option>
          ))}
        </SelectField>
      </form>

      <DataState
        status={list.status}
        error={list.error}
        onRetry={list.reload}
        empty={list.items.length === 0}
        emptyText="Geen ondernemingen gevonden."
      >
        {list.total !== undefined ? <p>Totaal: {list.total.toString()}</p> : null}
        <TableScroll label="Ondernemingen (scrollbare tabel)">
          <table>
            <caption>Ondernemingen</caption>
            <thead>
              <tr>
                <th scope="col">Naam</th>
                <th scope="col">Slug</th>
                <th scope="col">Status</th>
                <th scope="col">Plan</th>
                <th scope="col">Aangemaakt</th>
              </tr>
            </thead>
            <tbody>
              {list.items.map((tenant) => (
                <tr key={tenant.id}>
                  <th scope="row">
                    <Link href={`/ondernemingen/${tenant.id}`}>{tenant.name}</Link>
                  </th>
                  <td className="wrap">{tenant.slug}</td>
                  <td>
                    <StatusBadge status={tenant.status} />
                  </td>
                  <td>{tenant.planName ?? '-'}</td>
                  <td>{formatDate(tenant.createdAt)}</td>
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
      </DataState>
    </>
  );
}
