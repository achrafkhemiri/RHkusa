import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { JobSheetsModule } from '../job-sheets/job-sheets.module';
import { UsersModule } from '../users/users.module';
import { AccountIdentityController } from './account-identity.controller';
import { EmployeePhotoController } from './employee-photo.controller';
import { EmployeePhotoService } from './employee-photo.service';
import { EmployeesController } from './employees.controller';
import { EmployeesService } from './employees.service';

@Module({
  imports: [AuthModule, UsersModule, JobSheetsModule],
  controllers: [
    AccountIdentityController,
    EmployeePhotoController,
    EmployeesController,
  ],
  providers: [EmployeesService, EmployeePhotoService],
})
export class EmployeesModule {}
