import { INestApplication, BadRequestException, ValidationPipe } from '@nestjs/common';
import { ValidationError } from 'class-validator';
import { ApiExceptionFilter } from './api-exception.filter';

function flattenValidationErrors(errors: ValidationError[], parent = ''): Array<{ field: string; rules: string[] }> {
  return errors.flatMap((error) => {
    const field = parent ? `${parent}.${error.property}` : error.property;
    const current = error.constraints
      ? [{ field, rules: Object.keys(error.constraints).sort() }]
      : [];
    return [...current, ...flattenValidationErrors(error.children ?? [], field)];
  });
}

export function configureApi(app: INestApplication): void {
  app.useGlobalPipes(new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
    forbidUnknownValues: true,
    exceptionFactory: (errors) => new BadRequestException({
      code: 'VALIDATION_FAILED',
      errors: flattenValidationErrors(errors),
    }),
  }));
  app.useGlobalFilters(new ApiExceptionFilter());
}
