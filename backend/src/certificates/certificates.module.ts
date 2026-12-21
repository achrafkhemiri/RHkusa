import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { WorkflowsModule } from '../workflows/workflows.module';
import { CertificateRequestsController } from './certificate-requests.controller';
import { CertificateRequestsService } from './certificate-requests.service';
import { CertificatesController } from './certificates.controller';
import { CertificatesService } from './certificates.service';

@Module({
  imports: [AuthModule, NotificationsModule, WorkflowsModule],
  controllers: [CertificateRequestsController, CertificatesController],
  providers: [CertificatesService, CertificateRequestsService],
})
export class CertificatesModule {}
