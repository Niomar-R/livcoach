import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AllExceptionsFilter } from './common/all-exceptions.filter.js';
import { type AppConfig, originAllowed } from './config/app-config.js';
import { APP_CONFIG } from './infrastructure/tokens.js';

export const GLOBAL_PREFIX = 'api/v1';

/** Gedeelde applicatieconfiguratie, zowel voor main.ts als voor tests. */
export function configureApp(app: INestApplication): void {
  // `req.ip` mag alleen een proxy-header volgen als we de proxy vertrouwen (TRUST_PROXY_HOPS).
  const hops = Number(process.env.TRUST_PROXY_HOPS ?? 0);
  (app.getHttpAdapter().getInstance() as { set(name: string, value: unknown): void }).set(
    'trust proxy',
    Number.isInteger(hops) && hops > 0 ? hops : false,
  );
  app.setGlobalPrefix(GLOBAL_PREFIX);

  // CORS met credentials alleen voor geconfigureerde origins (`API_CORS_ORIGINS`, exacte vergelijking
  // of één wildcardlabel); elke andere origin krijgt geen CORS-headers en wordt door de browser geblokkeerd.
  // Origins staan nooit als `*`: dat is niet te combineren met cookies en wordt bij het laden geweigerd.
  // (Een minimale testmodule zonder InfrastructureModule heeft geen configuratie: dan staat er geen origin toe.)
  let allowedOrigins: AppConfig['web']['allowedOrigins'] = [];
  try {
    allowedOrigins = app.get<AppConfig>(APP_CONFIG).web.allowedOrigins;
  } catch {
    allowedOrigins = [];
  }
  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (error: Error | null, allow?: boolean) => void,
    ) => callback(null, originAllowed(origin, allowedOrigins)),
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'Idempotency-Key',
      'X-CSRF-Token',
      'X-Auth-Mode',
    ],
    exposedHeaders: ['Retry-After', 'ETag'],
    maxAge: 600,
  });

  // Antwoorden van de auth-endpoints bevatten tokens of zetten cookies: nooit cachen.
  const http = app.getHttpAdapter().getInstance() as {
    use(
      handler: (
        req: { path: string },
        res: { setHeader(n: string, v: string): void },
        next: () => void,
      ) => void,
    ): void;
  };
  http.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.path.includes('/auth/')) res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());

  const config = new DocumentBuilder()
    .setTitle('LivCoach API')
    .setDescription('LivCoach REST API')
    .setVersion('0.0.0')
    .addBearerAuth()
    .addCookieAuth('__Host-lc_pat', { type: 'apiKey', in: 'cookie' }, 'cookie')
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup(`${GLOBAL_PREFIX}/docs`, app, document);
}
