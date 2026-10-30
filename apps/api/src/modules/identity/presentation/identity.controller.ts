import { Body, Controller, Headers, HttpCode, Post, Req } from '@nestjs/common';
import { IdentityService } from '../application/identity.service';
import { Public } from '../../../shared/security/public.decorator';
import {
  ActionTokenDto,
  CredentialsDto,
  EmailDto,
  FirebaseSessionDto,
  LogoutDto,
  PasswordResetDto,
  RefreshTokenDto,
  RegistrationDto,
} from './auth.dto';

interface ClientRequest {
  ip: string;
}

@Controller('auth')
@Public()
export class IdentityController {
  constructor(private readonly identity: IdentityService) {}

  @HttpCode(202)
  @Post('register')
  register(@Body() body: RegistrationDto, @Req() request: ClientRequest) {
    return this.identity.register(body, request.ip);
  }

  @HttpCode(200)
  @Post('login')
  login(@Body() body: CredentialsDto, @Req() request: ClientRequest) {
    return this.identity.login(body, request.ip);
  }

  @HttpCode(200)
  @Post('firebase/session')
  firebaseSession(@Body() body: FirebaseSessionDto, @Req() request: ClientRequest) {
    return this.identity.firebaseSession(body, request.ip);
  }

  @HttpCode(200)
  @Post('refresh')
  refresh(@Body() body: RefreshTokenDto, @Req() request: ClientRequest) {
    return this.identity.refresh(body, request.ip);
  }

  @HttpCode(200)
  @Post('verify-email')
  verifyEmail(@Body() body: ActionTokenDto, @Req() request: ClientRequest) {
    return this.identity.verifyEmail(body, request.ip);
  }

  @HttpCode(202)
  @Post('resend-verification')
  resendVerification(@Body() body: EmailDto, @Req() request: ClientRequest) {
    return this.identity.resendVerification(body, request.ip);
  }

  @HttpCode(202)
  @Post('password/forgot')
  requestPasswordReset(@Body() body: EmailDto, @Req() request: ClientRequest) {
    return this.identity.requestPasswordReset(body, request.ip);
  }

  @HttpCode(200)
  @Post('password/reset')
  resetPassword(@Body() body: PasswordResetDto, @Req() request: ClientRequest) {
    return this.identity.resetPassword(body, request.ip);
  }

  @HttpCode(200)
  @Post('logout')
  logout(@Headers('authorization') authorization?: string, @Body() body?: LogoutDto) {
    return this.identity.logout(authorization, body);
  }
}
