import { type CanActivate, type ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ForbiddenApiException, UnauthenticatedException } from '../../../common/api-exception.js';
import { AuditService } from '../../audit/public/audit.service.js';
import type { AuthenticatedRequest } from '../../identity/public/auth-context.js';
import { EntitlementService } from '../../subscriptions/application/entitlement.service.js';
import { PermissionService } from '../application/permission.service.js';
import { resolveDeclaration } from '../public/declarations.js';

interface RouteRequest extends AuthenticatedRequest {
  method: string;
  route?: { path?: string };
  path: string;
  ip?: string;
}

/**
 * Globale guard voor laag 3 (module) en laag 4 (recht) van IDENTITY_ACCESS.md §7.1; draait ná de
 * `AuthGuard` (laag 1 en 2). Faalt gesloten: een endpoint zonder volledige declaratie, of een request
 * zonder geverifieerde identiteit, wordt geweigerd. Geweigerde toegang op laag 3 en 4 komt in
 * `security_events`. De tenant komt uit de geverifieerde sessie, nooit uit de request.
 */
@Injectable()
export class AuthorizationGuard implements CanActivate {
  private readonly logger = new Logger(AuthorizationGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly entitlements: EntitlementService,
    private readonly permissions: PermissionService,
    private readonly audit: AuditService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const declaration = resolveDeclaration(
      this.reflector,
      context.getHandler(),
      context.getClass(),
    );
    if (declaration.kind === 'public') return true;

    const request = context.switchToHttp().getRequest<RouteRequest>();
    const auth = request.auth;
    if (!auth) throw new UnauthenticatedException();
    // De AuthGuard heeft het tokentype al gecontroleerd; platform- en tenanttokens zijn niet uitwisselbaar.
    if (declaration.kind === 'platform') {
      if (auth.actor !== 'platform_admin') throw new UnauthenticatedException();
      return true;
    }
    if (auth.actor !== 'user' || !auth.tenantId) throw new UnauthenticatedException();

    const route = `${request.method} ${request.route?.path ?? request.path}`;
    if (declaration.problems.length > 0) {
      this.logger.error(
        `endpoint zonder geldige autorisatieverklaring: ${route}: ${declaration.problems.join('; ')}`,
      );
      throw new ForbiddenApiException(
        'endpoint_not_declared',
        'Dit endpoint heeft geen geldige autorisatieverklaring.',
      );
    }

    const { tenantId } = auth;
    const actor = { type: 'user' as const, id: auth.subject };

    if (declaration.module && !(await this.entitlements.isEnabled(tenantId, declaration.module))) {
      await this.audit.securityEventDetached(tenantId, {
        eventType: 'module_access_denied',
        actor,
        ip: request.ip ?? null,
        metadata: { layer: 3, module: declaration.module, route },
      });
      throw new ForbiddenApiException(
        'module_disabled',
        'Deze module is niet ingeschakeld voor uw onderneming.',
      );
    }

    if (declaration.permissions) {
      const granted = await this.permissions.permissionsOf(tenantId, auth.subject);
      const missing = declaration.permissions.filter((p) => !granted.has(p));
      if (missing.length > 0) {
        await this.audit.securityEventDetached(tenantId, {
          eventType: 'permission_denied',
          actor,
          ip: request.ip ?? null,
          metadata: { layer: 4, missing, route },
        });
        throw new ForbiddenApiException('permission_denied', 'U heeft geen recht voor deze actie.');
      }
    }
    return true;
  }
}
