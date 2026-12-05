import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { AuditController } from './audit/audit.controller';
import { AuditInterceptor } from './audit/audit.interceptor';
import { AuditModule } from './audit/audit.module';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { PermissionsService } from './common/permissions.service';
import { SessionGuard } from './common/session.guard';
import { DbModule } from './db/db';
import { MembersController } from './members/members.controller';
import { MembersService } from './members/members.service';
import { MinutesModule } from './minutes/minutes.module';
import { AnalysisModule } from './phase4.module';
import { WorkspacesModule } from './phase3.module';
import { ReferenceController } from './reference/reference.controller';
import { ViewAsController } from './viewas/viewas.controller';
import { ViewAsService } from './viewas/viewas.service';

@Module({
  imports: [DbModule, AuditModule, MinutesModule, WorkspacesModule, AnalysisModule],
  controllers: [AuthController, MembersController, AuditController, ViewAsController, ReferenceController],
  providers: [
    AuthService, MembersService, ViewAsService, PermissionsService,
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
  ],
})
export class AppModule {}
