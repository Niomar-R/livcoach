import { Suspense } from 'react';
import { TenantList } from './TenantList';

export default function TenantsPage() {
  return (
    <Suspense fallback={<p role="status">Laden...</p>}>
      <TenantList />
    </Suspense>
  );
}
