import type { TenantDetail } from '@livcoach/api-client';

export interface SectionProps {
  tenant: TenantDetail;
  onChanged: () => void;
  onMessage: (message: string | null) => void;
}
