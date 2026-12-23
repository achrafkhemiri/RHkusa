import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { UsersModule } from '../users/users.module';
import { EmployeePhotoController } from './employee-photo.controller';
import { EmployeePhotoService } from './employee-photo.service';
import { EmployeesController } from './employees.controller';
import { EmployeesService } from './employees.service';

@Module({
  imports: [AuthModule, UsersModule],
  controllers: [EmployeePhotoController, EmployeesController],
  providers: [EmployeesService, EmployeePhotoService],
})
export class EmployeesModule {}
