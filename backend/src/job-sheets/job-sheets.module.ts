import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { JobSheetsController } from './job-sheets.controller';
import { JobSheetsService } from './job-sheets.service';

@Module({
  imports: [AuthModule, NotificationsModule],
  controllers: [JobSheetsController],
  providers: [JobSheetsService],
  exports: [JobSheetsService],
})
export class JobSheetsModule {}
