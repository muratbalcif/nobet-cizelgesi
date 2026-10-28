import { Controller, Get, Module } from '@nestjs/common';

@Controller('health')
class HealthController {
  @Get()
  check() {
    return { status: 'ok', service: 'nobet-api', pilot: 'healthcare' };
  }
}

@Module({ controllers: [HealthController] })
export class AppModule {}
