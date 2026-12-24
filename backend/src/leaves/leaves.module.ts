import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { LeavesController } from './leaves.controller';
import { LeavesService } from './leaves.service';
import { LeavePlanningController } from './leave-planning.controller';
import { LeavePlanningService } from './leave-planning.service';
import { LeaveExpiryController } from './leave-expiry.controller';
import { LeaveExpiryService } from './leave-expiry.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { ConfigurationModule } from '../configuration/configuration.module';
import { WorkflowsModule } from '../workflows/workflows.module';

@Module({
  imports: [
    AuthModule,
    NotificationsModule,
    ConfigurationModule,
    WorkflowsModule,
  ],
  controllers: [
    LeavesController,
    LeavePlanningController,
    LeaveExpiryController,
  ],
  providers: [LeavesService, LeavePlanningService, LeaveExpiryService],
})
export class LeavesModule {}
