import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { LeavesController } from './leaves.controller';
import { LeavesService } from './leaves.service';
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
  controllers: [LeavesController],
  providers: [LeavesService],
})
export class LeavesModule {}
