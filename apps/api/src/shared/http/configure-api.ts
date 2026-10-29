import { INestApplication, BadRequestException, ValidationPipe } from '@nestjs/common';
import { ApiExceptionFilter } from './api-exception.filter';

export function configureApi(app: INestApplication): void {
  app.useGlobalPipes(new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
    forbidUnknownValues: true,
    exceptionFactory: () => new BadRequestException('VALIDATION_FAILED'),
  }));
  app.useGlobalFilters(new ApiExceptionFilter());
}
