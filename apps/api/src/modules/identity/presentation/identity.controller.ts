import { Body, Controller, Headers, HttpCode, Post } from '@nestjs/common';
import { IdentityService } from '../application/identity.service';

@Controller('auth')
export class IdentityController {
  constructor(private readonly identity: IdentityService) {}

  @Post('register')
  register(@Body() body: unknown) {
    return this.identity.register(body);
  }

  @HttpCode(200)
  @Post('login')
  login(@Body() body: unknown) {
    return this.identity.login(body);
  }

  @HttpCode(200)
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
