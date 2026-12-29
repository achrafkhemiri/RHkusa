import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { WorkflowsModule } from '../workflows/workflows.module';
import { AbsenceRequestsController } from './absence-requests.controller';
import { AbsenceRequestsService } from './absence-requests.service';

@Module({
  imports: [AuthModule, NotificationsModule, WorkflowsModule],
  controllers: [AbsenceRequestsController],
  providers: [AbsenceRequestsService],
})
export class AbsencesModule {}
