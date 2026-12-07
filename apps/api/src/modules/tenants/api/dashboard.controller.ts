import { Controller, Get, Inject } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOkResponse, ApiProperty, ApiTags } from '@nestjs/swagger';
import type { PlatformDatabase } from '@livcoach/database';
import { PLATFORM_DATABASE } from '../../../infrastructure/tokens.js';
import { PlatformOnly } from '../../identity/public/auth-context.js';

export class TenantCountsDto {
  @ApiProperty() pending!: number;
  @ApiProperty() active!: number;
  @ApiProperty() suspended!: number;
  @ApiProperty() closed!: number;
  @ApiProperty() total!: number;
}

export class DashboardDto {
  @ApiProperty({ type: TenantCountsDto }) tenants!: TenantCountsDto;
}

/** Basisoverzicht voor de Control Plane: alleen aantallen, nooit gegevens uit een dossier. */
@ApiTags('platform-dashboard')
@ApiBearerAuth()
@ApiCookieAuth()
@PlatformOnly()
@Controller('platform/dashboard')
export class PlatformDashboardController {
  constructor(@Inject(PLATFORM_DATABASE) private readonly db: PlatformDatabase) {}

  @Get()
  @ApiOkResponse({ type: DashboardDto })
  async get(): Promise<DashboardDto> {
    const groups = await this.db.transaction((tx) =>
      tx.tenant.groupBy({ by: ['status'], _count: { _all: true } }),
    );
    const counts: TenantCountsDto = { pending: 0, active: 0, suspended: 0, closed: 0, total: 0 };
    for (const group of groups) {
      if (group.status in counts && group.status !== 'total') {
        counts[group.status as 'pending' | 'active' | 'suspended' | 'closed'] = group._count._all;
      }
      counts.total += group._count._all;
    }
    return { tenants: counts };
  }
}
