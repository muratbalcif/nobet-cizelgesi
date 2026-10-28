import { Body, Controller, Headers, HttpCode, Post, UseGuards } from '@nestjs/common';
import { AuthRateLimitGuard } from '../../../shared/security/auth-rate-limit.guard';
import { IdentityService } from '../application/identity.service';

@Controller('auth')
export class IdentityController {
  constructor(private readonly identity: IdentityService) {}

  @UseGuards(AuthRateLimitGuard)
  @Post('register')
  register(@Body() body: unknown) {
    return this.identity.register(body);
  }

  @HttpCode(200)
  @UseGuards(AuthRateLimitGuard)
  @Post('login')
  login(@Body() body: unknown) {
    return this.identity.login(body);
  }

  @HttpCode(200)
  @UseGuards(AuthRateLimitGuard)
  @Post('refresh')
  refresh(@Body() body: unknown) {
    return this.identity.refresh(body);
  }

  @HttpCode(200)
  @Post('logout')
  logout(@Headers('authorization') authorization?: string) {
    return this.identity.logout(authorization);
  }
}
