import { createHash } from 'node:crypto';
import {
  type CallHandler,
  type ExecutionContext,
  Inject,
  Injectable,
  type NestInterceptor,
  SetMetadata,
  UseInterceptors,
  applyDecorators,
  createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiHeader } from '@nestjs/swagger';
import type { AppDatabase, PlatformDatabase, TenantTransaction } from '@livcoach/database';
import { uuidv7 } from '@livcoach/domain';
import type { Observable } from 'rxjs';
import { tap } from 'rxjs';
import {
  ApiException,
  BadRequestApiException,
  ConflictApiException,
} from '../common/api-exception.js';
import type { AppConfig } from '../config/app-config.js';
import { APP_CONFIG } from './tokens.js';

/**
 * Idempotency-Key (SAAS_ARCHITECTURE.md §4.9, D-072).
 *
 * Twee onderdelen: een decorator + interceptor (`@Idempotent`) die de header valideert en een
 * vingerafdruk van het verzoek maakt, en `IdempotencyService`, die de sleutel in DÉZELFDE
 * databasetransactie vastlegt als het effect. Zo bestaat er geen tussentoestand: een sleutel is
 * er alleen als het effect er ook is.
 *
 * Gelijktijdige verzoeken met dezelfde sleutel: de unieke index laat de tweede wachten tot de eerste
 * is gecommit en geeft dan hetzelfde antwoord (of voert het uit als de eerste terugrolde).
 */
export interface IdempotencyContext {
  key: string;
  /** `<METHOD> <routepad>`. */
  endpoint: string;
  /** SHA-256 over methode, route, parameters, query en body. */
  requestHash: string;
  /** Door de service gezet als het antwoord uit een eerder verzoek komt. */
  replayed: boolean;
}

export interface IdempotentResult<T> {
  value: T;
  replayed: boolean;
}

interface IdempotentRequest {
  method: string;
  route?: { path?: string };
  path: string;
  headers: Record<string, string | string[] | undefined>;
  params: unknown;
  query: unknown;
  body: unknown;
  idempotency?: IdempotencyContext;
}

interface ResponseLike {
  setHeader(name: string, value: string): void;
}

export const IDEMPOTENT_METADATA = 'idempotency:options';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** Canonieke JSON (gesorteerde sleutels), zodat dezelfde inhoud altijd dezelfde hash geeft. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const options = this.reflector.get<{ required: boolean } | undefined>(
      IDEMPOTENT_METADATA,
      context.getHandler(),
    );
    const http = context.switchToHttp();
    const request = http.getRequest<IdempotentRequest>();
    const raw = request.headers['idempotency-key'];
    const header = Array.isArray(raw) ? undefined : raw;

    if (Array.isArray(raw) || (header !== undefined && !UUID.test(header))) {
      throw new BadRequestApiException(
        'invalid_idempotency_key',
        'De header Idempotency-Key moet een UUID zijn.',
      );
    }
    if (header === undefined) {
      if (options?.required) {
        throw new BadRequestApiException(
          'idempotency_key_required',
          'De header Idempotency-Key is verplicht voor dit endpoint.',
        );
      }
      return next.handle();
    }

    const endpoint = `${request.method.toUpperCase()} ${request.route?.path ?? request.path}`;
    const ctx: IdempotencyContext = {
      key: header.toLowerCase(),
      endpoint,
      requestHash: createHash('sha256')
        .update(
          canonicalJson({
            endpoint,
            params: request.params,
            query: request.query,
            body: request.body,
          }),
        )
        .digest('hex'),
      replayed: false,
    };
    request.idempotency = ctx;
    const response = http.getResponse<ResponseLike>();
    return next.handle().pipe(
      tap(() => {
        if (ctx.replayed) response.setHeader('Idempotent-Replayed', 'true');
      }),
    );
  }
}

/**
 * Markeert een endpoint als idempotent: valideert `Idempotency-Key` (UUID) en maakt de context
 * beschikbaar via `@IdempotencyKey()`. Met `required: true` is de header verplicht.
 */
export function Idempotent(options: { required?: boolean } = {}): MethodDecorator {
  return applyDecorators(
    SetMetadata(IDEMPOTENT_METADATA, { required: options.required ?? false }),
    UseInterceptors(IdempotencyInterceptor),
    ApiHeader({
      name: 'Idempotency-Key',
      required: options.required ?? false,
      description:
        'UUID. Dezelfde sleutel met dezelfde inhoud geeft het eerdere antwoord; met andere inhoud 409.',
    }),
  ) as MethodDecorator;
}

/** De idempotentiecontext van het verzoek, of `undefined` zonder (geldige) header. */
export const IdempotencyKey = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): IdempotencyContext | undefined =>
    ctx.switchToHttp().getRequest<IdempotentRequest>().idempotency,
);

export interface IdempotencyActor {
  type: 'user' | 'platform_admin';
  id: string;
}

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

class IdempotencyKeyReusedException extends ConflictApiException {
  constructor() {
    super(
      'idempotency_key_reused',
      'Deze Idempotency-Key is al gebruikt voor een verzoek met andere inhoud.',
    );
  }
}

@Injectable()
export class IdempotencyService {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  /** Voert `effect` uit in een tenanttransactie, met de sleutel in dezelfde transactie. */
  runInTenant<T>(
    db: AppDatabase,
    tenantId: string,
    actorId: string,
    ctx: IdempotencyContext | undefined,
    effect: (tx: TenantTransaction) => Promise<T>,
  ): Promise<IdempotentResult<T>> {
    return db.withTenant(tenantId, (tx) =>
      this.execute(tx, { tenantId, actor: { type: 'user', id: actorId } }, ctx, () => effect(tx)),
    );
  }

  /** Zoals `runInTenant`, voor de platformscope (`tenant_id` NULL) met de platformrol. */
  runInPlatform<T>(
    db: PlatformDatabase,
    adminId: string,
    ctx: IdempotencyContext | undefined,
    effect: (tx: TenantTransaction) => Promise<T>,
  ): Promise<IdempotentResult<T>> {
    return db.transaction((tx) =>
      this.execute(
        tx,
        { tenantId: null, actor: { type: 'platform_admin', id: adminId } },
        ctx,
        () => effect(tx),
      ),
    );
  }

  /**
   * Kern. `effect` moet een JSON-waarde teruggeven die geen geheimen bevat: ze wordt bewaard en bij
   * een herhaling letterlijk teruggegeven. Een fout in `effect` rolt de transactie terug, dus ook de
   * sleutel: het verzoek mag dan opnieuw.
   */
  private async execute<T>(
    tx: TenantTransaction,
    scope: { tenantId: string | null; actor: IdempotencyActor },
    ctx: IdempotencyContext | undefined,
    effect: () => Promise<T>,
  ): Promise<IdempotentResult<T>> {
    if (!ctx) return { value: await effect(), replayed: false };

    const { tenantId, actor } = scope;
    const expiresAt = new Date(Date.now() + this.config.idempotencyTtlSeconds * 1000);
    const id = uuidv7();
    // Nieuw, of een verlopen rij overnemen; een lopende of geslaagde rij blijft staan.
    const claimed =
      tenantId === null
        ? await tx.$queryRaw<{ id: string }[]>`
            INSERT INTO idempotency_keys (id, tenant_id, endpoint, key, request_hash, actor_type, actor_id, expires_at)
            VALUES (${id}::uuid, NULL, ${ctx.endpoint}, ${ctx.key}, ${ctx.requestHash}, ${actor.type}, ${actor.id}::uuid, ${expiresAt}::timestamptz)
            ON CONFLICT (endpoint, key) WHERE tenant_id IS NULL DO UPDATE
              SET request_hash = EXCLUDED.request_hash, actor_type = EXCLUDED.actor_type,
                  actor_id = EXCLUDED.actor_id, response = NULL, expires_at = EXCLUDED.expires_at,
                  created_at = now()
              WHERE idempotency_keys.expires_at <= now()
            RETURNING id`
        : await tx.$queryRaw<{ id: string }[]>`
            INSERT INTO idempotency_keys (id, tenant_id, endpoint, key, request_hash, actor_type, actor_id, expires_at)
            VALUES (${id}::uuid, ${tenantId}::uuid, ${ctx.endpoint}, ${ctx.key}, ${ctx.requestHash}, ${actor.type}, ${actor.id}::uuid, ${expiresAt}::timestamptz)
            ON CONFLICT (tenant_id, endpoint, key) DO UPDATE
              SET request_hash = EXCLUDED.request_hash, actor_type = EXCLUDED.actor_type,
                  actor_id = EXCLUDED.actor_id, response = NULL, expires_at = EXCLUDED.expires_at,
                  created_at = now()
              WHERE idempotency_keys.expires_at <= now()
            RETURNING id`;

    const owned = claimed[0];
    if (!owned) {
      const existing = await tx.idempotencyKey.findFirst({
        where: { tenantId, endpoint: ctx.endpoint, key: ctx.key },
        select: { requestHash: true, actorId: true, response: true },
      });
      // Zelfde sleutel met andere inhoud of van een andere actor: nooit een antwoord van iemand anders teruggeven.
      if (!existing || existing.requestHash !== ctx.requestHash || existing.actorId !== actor.id) {
        throw new IdempotencyKeyReusedException();
      }
      if (existing.response === null) {
        // Kan niet voorkomen (sleutel en antwoord worden in één transactie gecommit); fail closed.
        throw new ApiException(409, 'idempotency_in_progress', 'Het verzoek wordt nog verwerkt.');
      }
      ctx.replayed = true;
      return { value: existing.response as T, replayed: true };
    }

    const value = JSON.parse(JSON.stringify(await effect())) as T;
    await tx.idempotencyKey.update({
      where: { id: owned.id },
      data: { response: value as unknown as JsonValue as object },
    });
    return { value, replayed: false };
  }
}
