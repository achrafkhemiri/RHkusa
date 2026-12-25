import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AccessGrantsController } from './access-grants.controller';
import { AccessGrantsService } from './access-grants.service';
import { RolesController } from './roles.controller';
import { RolesService } from './roles.service';

@Module({
  imports: [AuthModule],
  controllers: [RolesController, AccessGrantsController],
  providers: [RolesService, AccessGrantsService],
})
export class RolesModule {}
