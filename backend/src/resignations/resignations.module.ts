import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { WorkflowsModule } from '../workflows/workflows.module';
import { ResignationsController } from './resignations.controller';
import { ResignationsService } from './resignations.service';

@Module({
  imports: [AuthModule, NotificationsModule, WorkflowsModule],
  controllers: [ResignationsController],
  providers: [ResignationsService],
})
export class ResignationsModule {}
