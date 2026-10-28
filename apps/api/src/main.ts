import { config } from 'dotenv';
import { resolve } from 'node:path';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { assertAuthRateLimitSecret } from './modules/identity/domain/auth-rate-limit';
import { configureApi } from './shared/http/configure-api';
config({ path: resolve(__dirname, '../../../.env') });

async function bootstrap() {
  assertAuthRateLimitSecret();
  const app = await NestFactory.create(AppModule, { bodyParser: true });
  app.setGlobalPrefix('v1');
  configureApi(app);
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 3000);
  // Internal-by-default bootstrap: explicitly set API_HOST for network deployments.
  await app.listen(port, process.env.API_HOST ?? '127.0.0.1');
}

bootstrap().catch((error: unknown) => {
  console.error(JSON.stringify({ event: 'api.bootstrap.failed', errorCode: 'API_STARTUP_FAILED' }));
  process.exitCode = 1;
});
