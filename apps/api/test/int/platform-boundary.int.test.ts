import 'reflect-metadata';
import { Inject, Injectable } from '@nestjs/common';
import { MetadataScanner, ModulesContainer, Reflector } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveDeclaration } from '../../src/modules/access-control/public/declarations.js';
import { AuditService } from '../../src/modules/audit/public/audit.service.js';
import { APP_DATABASE } from '../../src/infrastructure/tokens.js';
import { createTestEnv, type TestEnv } from './helpers.js';

type Ctor = abstract new (...args: never[]) => unknown;

/**
 * Providers die de Control Plane mag gebruiken ondanks een eigen `APP_DATABASE`:
 * - `AuditService` (publieke interface van Audit) schrijft in de aangeleverde transactie; zijn eigen
 *   `APP_DATABASE` is alleen voor het vastleggen van een geweigerde tenant-toegang (`securityEvent`
 *   zonder transactie), niet voor platformacties.
 * Elke toevoeging hieraan is een architectuurbeslissing (D-061) en hoort in DECISIONS.md.
 */
const ALLOWED: ReadonlySet<Ctor> = new Set([AuditService]);

/**
 * BEKENDE SCHULD van vóór P2.1 (niet door deze slice veroorzaakt): drie platformpaden gebruiken nog de
 * applicatierol, elk met een eigen tenantcontext:
 * - `EntitlementService`: cache-invalidatie en herlezen bij een wijziging van abonnement of modules;
 * - `PasswordResetService`: wachtwoordreset van een tenantaccount door de platformbeheerder;
 * - `InvitationService`: uitnodigingen (eerste eigenaar) bij het aanmaken van een onderneming.
 * Ze staan hier uitdrukkelijk zodat elk NIEUW pad faalt; verwijder een regel zodra het pad naar de
 * platformrol (met een smalle policy of SECURITY DEFINER-functie) is verplaatst.
 */
const KNOWN_DEBT: ReadonlySet<string> = new Set([
  'EntitlementService',
  'PasswordResetService',
  'InvitationService',
]);

/** Tokens waarmee een klasse is gebonden: `@Inject(token)` of het typeparameter (emitDecoratorMetadata). */
function dependenciesOf(cls: Ctor): unknown[] {
  const types = (Reflect.getMetadata('design:paramtypes', cls) as unknown[] | undefined) ?? [];
  const injected =
    (Reflect.getMetadata('self:paramtypes', cls) as
      { index: number; param: unknown }[] | undefined) ?? [];
  const out = [...types];
  for (const { index, param } of injected) out[index] = param;
  return out;
}

/** Het pad van een klasse naar `APP_DATABASE`, of `null`. Volgt afhankelijkheden transitief. */
export function pathToAppDatabase(
  cls: Ctor,
  seen: Set<unknown> = new Set(),
  trail: string[] = [],
): string[] | null {
  if (seen.has(cls)) return null;
  seen.add(cls);
  for (const dep of dependenciesOf(cls)) {
    if (dep === APP_DATABASE && !KNOWN_DEBT.has(cls.name))
      return [...trail, cls.name, 'APP_DATABASE'];
    if (typeof dep === 'function' && !ALLOWED.has(dep as Ctor) && !KNOWN_DEBT.has(dep.name)) {
      const found = pathToAppDatabase(dep as Ctor, seen, [...trail, cls.name]);
      if (found) return found;
    }
  }
  return null;
}

describe('architectuur: de Control Plane gebruikt nooit de applicatiedatabase (D-061)', () => {
  let env: TestEnv;
  beforeAll(async () => {
    env = await createTestEnv();
  });
  afterAll(async () => {
    await env.close();
  });

  it('geen controller of provider onder de platformroutes hangt (transitief) af van APP_DATABASE', () => {
    const reflector = new Reflector();
    const scanner = new MetadataScanner();
    const platformControllers: Ctor[] = [];
    for (const moduleRef of env.app.get(ModulesContainer).values()) {
      for (const wrapper of moduleRef.controllers.values()) {
        const metatype = wrapper.metatype as Ctor | null;
        if (!metatype) continue;
        const path = String(Reflect.getMetadata('path', metatype));
        const proto = metatype.prototype as Record<string, unknown>;
        const platformHandler = scanner
          .getAllMethodNames(proto)
          .some(
            (name) =>
              Reflect.getMetadata('path', proto[name] as object) !== undefined &&
              resolveDeclaration(reflector, proto[name] as object, metatype).kind === 'platform',
          );
        if (platformHandler || path.startsWith('platform')) platformControllers.push(metatype);
      }
    }
    // Vangnet: de test moet de bekende platformcontrollers ook echt vinden.
    const names = platformControllers.map((c) => c.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'PlatformLogoController',
        'PlatformTenantsController',
        'PlatformBrandingController',
        'PlatformAuditController',
      ]),
    );
    const violations = platformControllers
      .map((c) => pathToAppDatabase(c))
      .filter((p): p is string[] => p !== null)
      .map((p) => p.join(' -> '));
    expect(violations).toEqual([]);
  });

  it('de test slaat aan als een platformprovider alsnog APP_DATABASE injecteert', () => {
    @Injectable()
    class Leaky {
      constructor(@Inject(APP_DATABASE) readonly db: unknown) {}
    }
    @Injectable()
    class Middle {
      constructor(readonly leaky: Leaky) {}
    }
    expect(pathToAppDatabase(Middle)).toEqual(['Middle', 'Leaky', 'APP_DATABASE']);
  });
});
