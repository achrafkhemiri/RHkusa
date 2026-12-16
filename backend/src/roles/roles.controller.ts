import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { AccessTokenGuard } from '../auth/access-token.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions } from '../auth/require-permissions.decorator';
import { CreateRoleDto } from './dto/create-role.dto';
import { UpdateRolePermissionsDto } from './dto/update-role-permissions.dto';
import { UpdatePositionResponsibilitiesDto } from './dto/update-position-responsibilities.dto';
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

  /** Postes et responsabilités (droits ajoutés au rôle de l'employé qui occupe le poste). */
  @Get('positions')
  @RequirePermissions('role.read')
  positions() {
    return this.rolesService.positions();
  }

  @Put('positions/:id')
  @RequirePermissions('role.manage')
  updatePositionResponsibilities(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdatePositionResponsibilitiesDto,
  ) {
    return this.rolesService.updatePositionResponsibilities(id, dto);
  }

  @Post()
  @RequirePermissions('role.create')
  create(@Body() dto: CreateRoleDto) {
    return this.rolesService.create(dto);
  }

  @Put(':id/permissions')
  @RequirePermissions('role.manage')
  updatePermissions(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateRolePermissionsDto,
  ) {
    return this.rolesService.updatePermissions(id, dto.permissionIds);
  }
}
