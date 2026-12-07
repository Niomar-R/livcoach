'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { DataState } from '../../../../components/DataState';
import { LiveStatus } from '../../../../components/Notice';
import { StatusBadge } from '../../../../components/StatusBadge';
import { client } from '../../../../lib/api';
import { isApiError } from '../../../../lib/errors';
import { useAsync } from '../../../../lib/useAsync';
import { usePageTitle } from '../../../../lib/usePageTitle';
import { BrandingSection } from './BrandingSection';
import { LogoSection } from './LogoSection';
import { ModulesSection } from './ModulesSection';
import { StatusSection } from './StatusSection';
import { SubscriptionSection } from './SubscriptionSection';
import { UsersSection } from './UsersSection';
import { formatDate } from '../../../../lib/format';

export default function TenantDetailPage() {
  const { id } = useParams<{ id: string }>();
  const tenant = useAsync(() => client.getTenant(id), [id]);
  const plans = useAsync(() => client.listPlans({ limit: 100 }), []);
  const [message, setMessage] = useState<string | null>(null);
  const data = tenant.data;
  usePageTitle(data?.name ?? 'Onderneming');

  if (!data) {
    if (tenant.status === 'error' && isApiError(tenant.error, 404)) {
      return (
        <>
          <h1>Onderneming niet gevonden.</h1>
          <p>
            <Link href="/ondernemingen">Terug naar ondernemingen</Link>
          </p>
        </>
      );
    }
    return (
      <>
        <h1>Onderneming</h1>
        <DataState status={tenant.status} error={tenant.error} onRetry={tenant.reload}>
          {null}
        </DataState>
      </>
    );
  }

  return (
    <>
      <h1>{data.name}</h1>
      <ul className="meta-list">
        <li>
          <StatusBadge status={data.status} />
        </li>
        <li>Slug: {data.slug}</li>
        <li>Ondernemingscode: {data.loginCode}</li>
        <li>Aangemaakt: {formatDate(data.createdAt)}</li>
      </ul>
      <LiveStatus message={message} />
      <StatusSection tenant={data} onChanged={tenant.reload} onMessage={setMessage} />
      <SubscriptionSection
        tenant={data}
        plans={plans}
        onChanged={tenant.reload}
        onMessage={setMessage}
      />
      <ModulesSection tenant={data} onChanged={tenant.reload} onMessage={setMessage} />
      <BrandingSection tenant={data} onChanged={tenant.reload} onMessage={setMessage} />
      <LogoSection tenant={data} onChanged={tenant.reload} onMessage={setMessage} />
      <UsersSection tenantId={data.id} onMessage={setMessage} />
    </>
  );
}
