import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bodyParser: true });
  app.setGlobalPrefix('v1');
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 3000);
  // Internal-by-default bootstrap: explicitly set API_HOST for network deployments.
  await app.listen(port, process.env.API_HOST ?? '127.0.0.1');
}

bootstrap().catch((error: unknown) => {
  console.error('Unable to start API', error);
  process.exitCode = 1;
});
