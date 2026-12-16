import { Module } from '@nestjs/common';
import { UsersService } from './users.service';

/** Les comptes sont créés avec les fiches employés : ce module ne fournit plus que des services. */
@Module({
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
