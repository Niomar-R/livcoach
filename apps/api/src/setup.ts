import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AllExceptionsFilter } from './common/all-exceptions.filter.js';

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
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());

  const config = new DocumentBuilder()
    .setTitle('LivCoach API')
    .setDescription('LivCoach REST API')
    .setVersion('0.0.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup(`${GLOBAL_PREFIX}/docs`, app, document);
}
