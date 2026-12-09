import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { LegalController } from './legal.controller';
import { LegalService } from './legal.service';

@Module({
  imports: [AuthModule, NotificationsModule],
  controllers: [LegalController],
  providers: [LegalService],
})
export class LegalModule {}
