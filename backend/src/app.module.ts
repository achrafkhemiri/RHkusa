import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './auth/auth.module';
import { PrismaModule } from './prisma/prisma.module';
import { RolesModule } from './roles/roles.module';
import { UsersModule } from './users/users.module';
import { OrganizationModule } from './organization/organization.module';
import { LeavesModule } from './leaves/leaves.module';
import { EmployeesModule } from './employees/employees.module';
import { NotificationsModule } from './notifications/notifications.module';
import { CertificatesModule } from './certificates/certificates.module';
import { PayrollModule } from './payroll/payroll.module';
import { AccountingModule } from './accounting/accounting.module';
import { LegalModule } from './legal/legal.module';
import { ProjectsModule } from './projects/projects.module';
import { TrainingModule } from './training/training.module';
import { ConfigurationModule } from './configuration/configuration.module';
import { WorkflowsModule } from './workflows/workflows.module';
import { AbsencesModule } from './absences/absences.module';
import { JobSheetsModule } from './job-sheets/job-sheets.module';
import { ResignationsModule } from './resignations/resignations.module';

@Module({
  imports: [
    PrismaModule,
    AuthModule,
    UsersModule,
    RolesModule,
    OrganizationModule,
    LeavesModule,
    EmployeesModule,
    NotificationsModule,
    CertificatesModule,
    PayrollModule,
    AccountingModule,
    LegalModule,
    ProjectsModule,
    TrainingModule,
    ConfigurationModule,
    WorkflowsModule,
    AbsencesModule,
    JobSheetsModule,
    ResignationsModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
