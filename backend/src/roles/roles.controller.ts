import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { AccessTokenGuard } from '../auth/access-token.guard';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions } from '../auth/require-permissions.decorator';
import { CreateRoleDto } from './dto/create-role.dto';
import { RenameRoleDto } from './dto/rename-role.dto';
import { UpdateRoleScopeDto } from './dto/update-role-scope.dto';
import { UpdateMemberPermissionsDto } from './dto/update-member-permissions.dto';
import { UpdateMemberScopeDto } from './dto/update-member-scope.dto';
import { UpdateRolePermissionsDto } from './dto/update-role-permissions.dto';
import { RolesService } from './roles.service';

@Controller('roles')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class RolesController {
  constructor(private readonly rolesService: RolesService) {}

  @Get()
  @RequirePermissions('role.read')
  list() {
    return this.rolesService.list();
  }

  @Get('permissions')
  @RequirePermissions('role.read')
  permissions() {
    return this.rolesService.permissions();
  }

  @Post()
  @RequirePermissions('role.create')
  create(@Body() dto: CreateRoleDto, @CurrentUser() user: AuthenticatedUser) {
    return this.rolesService.create(dto, user.id);
  }

  @Put(':id/permissions')
  @RequirePermissions('role.manage')
  updatePermissions(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateRolePermissionsDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.rolesService.updatePermissions(id, dto.permissionIds, user.id);
  }

  /** Niveau de visibilité des données (équipe, département, branche, entreprise…). */
  @Put(':id/scope')
  @RequirePermissions('role.manage')
  updateScope(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateRoleScopeDto,
  ) {
    return this.rolesService.updateScope(id, dto.dataScope);
  }

  /** Personnes qui ont ce rôle, avec leur périmètre propre éventuel. */
  @Get(':id/members')
  @RequirePermissions('role.read')
  members(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.rolesService.members(id);
  }

  /** Périmètre propre à une personne pour ce rôle (null : celui du rôle). */
  @Put(':id/members/:userId/scope')
  @RequirePermissions('role.manage')
  updateMemberScope(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @Body() dto: UpdateMemberScopeDto,
  ) {
    return this.rolesService.updateMemberScope(
      id,
      userId,
      dto.dataScope ?? null,
    );
  }

  /** Permissions en plus d'une personne pour ce rôle ([] : seulement celles du rôle). */
  @Put(':id/members/:userId/permissions')
  @RequirePermissions('role.manage')
  updateMemberPermissions(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @Body() dto: UpdateMemberPermissionsDto,
  ) {
    return this.rolesService.updateMemberPermissions(
      id,
      userId,
      dto.permissionCodes,
    );
  }

  /** Change le nom affiché ; le code (utilisé par le code) ne change jamais. */
  @Patch(':id')
  @RequirePermissions('role.manage')
  rename(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: RenameRoleDto,
  ) {
    return this.rolesService.rename(id, dto.name);
  }

  @Delete(':id')
  @RequirePermissions('role.manage')
  remove(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.rolesService.remove(id);
  }
}
