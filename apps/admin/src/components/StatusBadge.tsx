import type { TenantStatus } from '@livcoach/api-client';
import { TENANT_STATUS_LABELS } from '../lib/format';

export function StatusBadge({ status }: { status: TenantStatus }) {
  return <span className={`badge badge-${status}`}>{TENANT_STATUS_LABELS[status]}</span>;
}
