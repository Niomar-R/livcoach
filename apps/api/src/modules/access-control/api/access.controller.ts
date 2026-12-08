import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOkResponse, ApiProperty, ApiTags } from '@nestjs/swagger';
import { type AuthContext, CurrentAuth } from '../../identity/public/auth-context.js';
import { PermissionService } from '../application/permission.service.js';
import { AuthenticatedOnly, NoModule } from '../public/declarations.js';

export class OwnAccessDto {
  @ApiProperty({
    isArray: true,
    type: String,
    description:
      'Alle rechten van de ingelogde gebruiker (`module.onderwerp.actie`), gesorteerd. Dezelfde gegevens als de guards gebruiken (D-127); alleen voor het tonen van navigatie, de beslissing blijft bij de backend.',
  })
  permissions!: string[];
}

/**
 * De eigen rechten van de ingelogde gebruiker. Trainer Web en de apps bouwen hun navigatie op uit
 * dezelfde gegevens als de guards (IDENTITY_ACCESS.md §7.4); de rechten staan niet in het token (§5).
 */
@ApiTags('tenant-access')
@ApiBearerAuth()
@ApiCookieAuth()
@NoModule()
@Controller('tenant/access')
export class OwnAccessController {
  constructor(private readonly permissions: PermissionService) {}

  @AuthenticatedOnly()
  @Get()
  @ApiOkResponse({ type: OwnAccessDto })
  async get(@CurrentAuth() auth: AuthContext): Promise<OwnAccessDto> {
    const granted = await this.permissions.permissionsOf(auth.tenantId as string, auth.subject);
    return { permissions: [...granted].sort() };
  }
}
