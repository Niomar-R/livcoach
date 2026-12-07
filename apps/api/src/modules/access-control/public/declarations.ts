import { SetMetadata } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import type { ModuleKey } from '@livcoach/domain';
import { ACTOR_KEY, IS_PUBLIC_KEY } from '../../identity/public/auth-context.js';
import type { PermissionCode } from './permissions.js';

/**
 * Declaratieve autorisatie (IDENTITY_ACCESS.md §7.1, SAAS_ARCHITECTURE.md §4.8). Elk endpoint
 * declareert precies één van:
 *
 *  - `@Public()`: zonder token (inloggen, uitnodiging, herstel, health);
 *  - `@PlatformOnly()`: Control Plane, alleen met een platformtoken;
 *  - voor een tenantgebruiker twee dingen: een moduleverklaring (`@RequiresModule('crm')` of
 *    `@NoModule()` voor identity-, auth- en onderneminginstellingen, die bij geen enkele module horen)
 *    én een rechtverklaring (`@RequiresPermission(...)` of `@AuthenticatedOnly()` voor "elke
 *    ingelogde gebruiker").
 *
 * Een endpoint zonder volledige declaratie wordt door de globale guard geweigerd; een test doorloopt
 * alle routes en faalt bij een route zonder declaratie.
 */
export const MODULE_KEY_META = 'authz:module';
export const NO_MODULE_META = 'authz:no-module';
export const PERMISSION_META = 'authz:permissions';
export const AUTHENTICATED_ONLY_META = 'authz:authenticated-only';

export const RequiresModule = (key: ModuleKey): MethodDecorator & ClassDecorator =>
  SetMetadata(MODULE_KEY_META, key);
export const NoModule = (): MethodDecorator & ClassDecorator => SetMetadata(NO_MODULE_META, true);
export const RequiresPermission = (
  ...codes: [PermissionCode, ...PermissionCode[]]
): MethodDecorator & ClassDecorator => SetMetadata(PERMISSION_META, codes);
export const AuthenticatedOnly = (): MethodDecorator & ClassDecorator =>
  SetMetadata(AUTHENTICATED_ONLY_META, true);

export type RouteDeclaration =
  | { kind: 'public' }
  | { kind: 'platform' }
  | {
      kind: 'tenant';
      module: ModuleKey | null;
      permissions: readonly PermissionCode[] | null;
      /** Wat ontbreekt of botst; leeg = volledig en consistent gedeclareerd. */
      problems: string[];
    };

type Target = object;

/** Eerste doel (handler vóór controller) dat de sleutel verklaart; zo overschrijft een handler zijn controller. */
function firstDeclaring(
  reflector: Reflector,
  targets: Target[],
  keys: string[],
): { index: number; key: string; value: unknown }[] | null {
  for (const [index, target] of targets.entries()) {
    const found = keys
      .map((key) => ({ index, key, value: reflector.get<unknown>(key, target as never) }))
      .filter((entry) => entry.value !== undefined);
    if (found.length > 0) return found;
  }
  return null;
}

/** Leest de declaratie van een route. Gedeeld door de guard en de routetest, zodat beide hetzelfde meten. */
export function resolveDeclaration(
  reflector: Reflector,
  handler: Target,
  controller: Target,
): RouteDeclaration {
  const targets = [handler, controller];
  if (firstDeclaring(reflector, targets, [IS_PUBLIC_KEY])) return { kind: 'public' };
  if (reflector.get<string | undefined>(ACTOR_KEY, handler as never) === 'platform_admin') {
    return { kind: 'platform' };
  }
  if (reflector.get<string | undefined>(ACTOR_KEY, controller as never) === 'platform_admin') {
    return { kind: 'platform' };
  }

  const problems: string[] = [];
  const moduleDecl = firstDeclaring(reflector, targets, [MODULE_KEY_META, NO_MODULE_META]);
  const permDecl = firstDeclaring(reflector, targets, [PERMISSION_META, AUTHENTICATED_ONLY_META]);

  let module: ModuleKey | null = null;
  if (!moduleDecl) problems.push('moduleverklaring ontbreekt (@RequiresModule of @NoModule)');
  else if (moduleDecl.length > 1) problems.push('@RequiresModule en @NoModule tegelijk');
  else if (moduleDecl[0]?.key === MODULE_KEY_META) module = moduleDecl[0].value as ModuleKey;

  let permissions: readonly PermissionCode[] | null = null;
  if (!permDecl)
    problems.push('rechtverklaring ontbreekt (@RequiresPermission of @AuthenticatedOnly)');
  else if (permDecl.length > 1) problems.push('@RequiresPermission en @AuthenticatedOnly tegelijk');
  else if (permDecl[0]?.key === PERMISSION_META) {
    permissions = permDecl[0].value as PermissionCode[];
  }
  return { kind: 'tenant', module, permissions, problems };
}
