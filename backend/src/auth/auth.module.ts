import { Module } from '@nestjs/common';
import { AccessTokenGuard } from './access-token.guard';
import { AccountService } from './account.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { PermissionsGuard } from './permissions.guard';

@Module({
  imports: [],
  controllers: [AuthController],
  providers: [AuthService, AccountService, AccessTokenGuard, PermissionsGuard],
  exports: [AccessTokenGuard, PermissionsGuard],
})
export class AuthModule {}
