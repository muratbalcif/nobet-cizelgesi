import { Controller, Get, Module } from '@nestjs/common';
import { SessionGuard } from './shared/security/session.guard';
import { WorkspacePermissionGuard } from './shared/security/workspace-permission.guard';
import { AuthRateLimitGuard } from './shared/security/auth-rate-limit.guard';
import { PrismaService } from './shared/database/prisma.service';
import { IdentityService } from './modules/identity/application/identity.service';
import { IdentityController } from './modules/identity/presentation/identity.controller';
import { WorkspacesService } from './modules/tenancy/application/workspaces.service';
import { WorkspacesController } from './modules/tenancy/presentation/workspaces.controller';

@Controller('health')
class HealthController {
  @Get()
  check() {
    return { status: 'ok', service: 'nobet-api', pilot: 'healthcare' };
  }
}

@Module({
  controllers: [HealthController, IdentityController, WorkspacesController],
  providers: [PrismaService, IdentityService, WorkspacesService, SessionGuard, WorkspacePermissionGuard, AuthRateLimitGuard],
})
export class AppModule {}
