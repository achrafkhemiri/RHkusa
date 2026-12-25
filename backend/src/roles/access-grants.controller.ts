import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AccessTokenGuard } from '../auth/access-token.guard';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions } from '../auth/require-permissions.decorator';
import { AccessGrantsService } from './access-grants.service';
import {
  CreateAccessGrantDto,
  UpdateAccessGrantDto,
} from './dto/access-grant.dto';

/** Accès supplémentaires à des unités précises (Rôles et permissions › Accès supplémentaires). */
@Controller('access-grants')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class AccessGrantsController {
  constructor(private readonly grants: AccessGrantsService) {}

  @Get()
  @RequirePermissions('role.read')
  list() {
    return this.grants.list();
  }

  @Get('options')
  @RequirePermissions('role.manage')
  options() {
    return this.grants.options();
  }

  @Post()
  @RequirePermissions('role.manage')
  create(
    @Body() dto: CreateAccessGrantDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.grants.create(dto, user.id);
  }

  @Patch(':id')
  @RequirePermissions('role.manage')
  update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateAccessGrantDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.grants.update(id, dto, user.id);
  }

  @Delete(':id')
  @RequirePermissions('role.manage')
  remove(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.grants.remove(id);
  }
}
