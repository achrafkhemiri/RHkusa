import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ConfigurationController } from './configuration.controller';
import { ReferenceDataService } from './reference-data.service';
import { WorkCalendarService } from './work-calendar.service';

@Module({
  imports: [AuthModule],
  controllers: [ConfigurationController],
  providers: [ReferenceDataService, WorkCalendarService],
  exports: [WorkCalendarService],
})
export class ConfigurationModule {}
