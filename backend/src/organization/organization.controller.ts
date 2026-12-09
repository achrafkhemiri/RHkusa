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
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions } from '../auth/require-permissions.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import {
  CreateBranchDto,
  CreateCompanyDto,
  CreateDepartmentDto,
  CreateEmployeeDto,
  CreatePositionDto,
  CreateTeamDto,
  UpdateBranchDto,
  UpdateCompanyDto,
  UpdateDepartmentDto,
  UpdateEmployeePositionDto,
  UpdatePositionDto,
  UpdateTeamDto,
} from './dto/organization.dto';
import { OrganizationService } from './organization.service';

@Controller('organization')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class OrganizationController {
  constructor(private readonly organizationService: OrganizationService) {}

  @Get('org-chart')
  @RequirePermissions('organization.read')
  orgChart() {
    return this.organizationService.orgChart();
  }

  @Post('companies')
  @RequirePermissions('organization.manage')
  createCompany(@Body() dto: CreateCompanyDto) {
    return this.organizationService.createCompany(dto);
  }

  @Post('branches')
  @RequirePermissions('organization.manage')
  createBranch(@Body() dto: CreateBranchDto) {
    return this.organizationService.createBranch(dto);
  }

  @Post('departments')
  @RequirePermissions('organization.manage')
  createDepartment(@Body() dto: CreateDepartmentDto) {
    return this.organizationService.createDepartment(dto);
  }

  @Post('teams')
  @RequirePermissions('organization.manage')
  createTeam(@Body() dto: CreateTeamDto) {
    return this.organizationService.createTeam(dto);
  }

  @Post('positions')
  @RequirePermissions('organization.manage')
  createPosition(@Body() dto: CreatePositionDto) {
    return this.organizationService.createPosition(dto);
  }

  @Patch('companies/:id')
  @RequirePermissions('organization.manage')
  updateCompany(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateCompanyDto,
  ) {
    return this.organizationService.updateCompany(id, dto);
  }

  @Delete('companies/:id')
  @RequirePermissions('organization.manage')
  deleteCompany(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.organizationService.deleteCompany(id);
  }

  @Patch('branches/:id')
  @RequirePermissions('organization.manage')
  updateBranch(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateBranchDto,
  ) {
    return this.organizationService.updateBranch(id, dto);
  }

  @Delete('branches/:id')
  @RequirePermissions('organization.manage')
  deleteBranch(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.organizationService.deleteBranch(id);
  }

  @Patch('departments/:id')
  @RequirePermissions('organization.manage')
  updateDepartment(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateDepartmentDto,
  ) {
    return this.organizationService.updateDepartment(id, dto);
  }

  @Delete('departments/:id')
  @RequirePermissions('organization.manage')
  deleteDepartment(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.organizationService.deleteDepartment(id);
  }

  @Patch('teams/:id')
  @RequirePermissions('organization.manage')
  updateTeam(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateTeamDto,
  ) {
    return this.organizationService.updateTeam(id, dto);
  }

  @Delete('teams/:id')
  @RequirePermissions('organization.manage')
  deleteTeam(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.organizationService.deleteTeam(id);
  }

  @Patch('positions/:id')
  @RequirePermissions('organization.manage')
  updatePosition(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdatePositionDto,
  ) {
    return this.organizationService.updatePosition(id, dto);
  }

  @Delete('positions/:id')
  @RequirePermissions('organization.manage')
  deletePosition(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.organizationService.deletePosition(id);
  }

  @Post('employees')
  @RequirePermissions('organization.manage')
  createEmployee(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateEmployeeDto,
  ) {
    return this.organizationService.createEmployee(dto, user.id);
  }

  @Patch('employees/:id/position')
  @RequirePermissions('organization.manage')
  assignEmployeePosition(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateEmployeePositionDto,
  ) {
    return this.organizationService.assignEmployeePosition(
      id,
      dto.positionId,
      user.id,
    );
  }
}
