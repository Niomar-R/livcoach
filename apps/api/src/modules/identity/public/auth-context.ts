import { SetMetadata, createParamDecorator, type ExecutionContext } from '@nestjs/common';

/** Geverifieerde identiteit van een request. Alleen de globale guard zet dit; handlers lezen het. */
export interface AuthContext {
  actor: 'user' | 'platform_admin';
  /** `user_id` of `platform_admin_id`. */
  subject: string;
  /** `null` voor platformbeheerders. Komt altijd uit het token, nooit uit clientinvoer. */
  tenantId: string | null;
  sessionId: string;
}

export interface AuthenticatedRequest {
  auth?: AuthContext;
}

/**
 * Poort waarmee de globale guard een sessie (laag 1) en de onderneming (laag 2) controleert. De
 * implementatie voor tenantgebruikers staat in Identity, die voor platformbeheerders in
 * Platform-identity.
 */
export interface SessionValidator {
  isSessionActive(auth: AuthContext): Promise<boolean>;
}
export const PLATFORM_SESSION_VALIDATOR = Symbol('PLATFORM_SESSION_VALIDATOR');

export const IS_PUBLIC_KEY = 'auth:public';
export const ACTOR_KEY = 'auth:actor';

/** Endpoint zonder toegangstoken (inloggen, uitnodiging, herstel). Een endpoint is standaard beschermd. */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC_KEY, true);

/** Endpoint voor platformbeheerders: een tenanttoken wordt geweigerd. Standaard is het actortype `user`. */
export const PlatformOnly = (): MethodDecorator & ClassDecorator =>
  SetMetadata(ACTOR_KEY, 'platform_admin');

export const CurrentAuth = createParamDecorator((_data: unknown, ctx: ExecutionContext) => {
  const request = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
  if (!request.auth) throw new Error('CurrentAuth used on a route without the auth guard');
  return request.auth;
});
