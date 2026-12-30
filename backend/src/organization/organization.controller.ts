import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { createReadStream } from 'node:fs';
import { AccessTokenGuard } from '../auth/access-token.guard';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions } from '../auth/require-permissions.decorator';
import {
  AssignEmployeeDto,
  CreateBranchDto,
  CreateCompanyDto,
  CreateDepartmentDto,
  CreateTeamDto,
  UpdateBranchDto,
  UpdateCompanyDto,
  UpdateDepartmentDto,
  UpdateTeamDto,
} from './dto/organization.dto';
import { LogoUpload, OrganizationService } from './organization.service';

const MAX_LOGO_SIZE = 2 * 1024 * 1024;
const LOGO_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

@Controller('organization')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class OrganizationController {
  constructor(private readonly organizationService: OrganizationService) {}

  @Get('org-chart')
  @RequirePermissions('organization.read')
  orgChart(@CurrentUser() user: AuthenticatedUser) {
    return this.organizationService.orgChart(user);
  }

  @Post('companies')
  @RequirePermissions('organization.manage')
  async createCompany(
    @Body() dto: CreateCompanyDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.organizationService.assertManagesUnit(user, 'new-company');
    return this.organizationService.createCompany(dto);
  }

  @Post('companies/:id/logo')
  @RequirePermissions('organization.manage')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_LOGO_SIZE, files: 1 },
      fileFilter: (_request, file, callback) => {
        if (!LOGO_MIME_TYPES.has(file.mimetype)) {
          callback(
            new BadRequestException(
              'Le logo doit être une image PNG, JPEG ou WebP de 2 Mo maximum.',
            ),
            false,
          );
          return;
        }
        callback(null, true);
      },
    }),
  )
  async uploadCompanyLogo(
    @Param('id', new ParseUUIDPipe()) id: string,
    @UploadedFile() file: LogoUpload | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    if (!file) {
      throw new BadRequestException('Choisissez une image pour le logo.');
    }
    await this.organizationService.assertManagesUnit(user, 'company', id);
    return this.organizationService.setCompanyLogo(id, file);
  }

  @Delete('companies/:id/logo')
  @RequirePermissions('organization.manage')
  async removeCompanyLogo(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.organizationService.assertManagesUnit(user, 'company', id);
    return this.organizationService.removeCompanyLogo(id);
  }

  @Get('companies/:id/logo')
  @RequirePermissions('organization.read')
  async companyLogo(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const logo = await this.organizationService.companyLogoFile(id);
    response.setHeader('Content-Type', logo.mimeType);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, no-cache');
    return new StreamableFile(createReadStream(logo.path));
  }

  @Post('branches')
  @RequirePermissions('organization.manage')
  async createBranch(
    @Body() dto: CreateBranchDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.organizationService.assertManagesUnit(
      user,
      'company',
      dto.companyId,
    );
    return this.organizationService.createBranch(dto, user.id);
  }

  @Post('departments')
  @RequirePermissions('organization.manage')
  async createDepartment(
    @Body() dto: CreateDepartmentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await (dto.branchId
      ? this.organizationService.assertManagesUnit(user, 'branch', dto.branchId)
      : this.organizationService.assertManagesUnit(
          user,
          'company',
          dto.companyId,
        ));
    return this.organizationService.createDepartment(dto, user.id);
  }

  @Post('teams')
  @RequirePermissions('organization.manage')
  async createTeam(
    @Body() dto: CreateTeamDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.organizationService.assertManagesUnit(
      user,
      'department',
      dto.departmentId,
    );
    return this.organizationService.createTeam(dto, user.id);
  }

  @Patch('companies/:id')
  @RequirePermissions('organization.manage')
  async updateCompany(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateCompanyDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.organizationService.assertManagesUnit(user, 'company', id);
    return this.organizationService.updateCompany(id, dto, user.id);
  }

  @Delete('companies/:id')
  @RequirePermissions('organization.manage')
  async deleteCompany(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.organizationService.assertManagesUnit(user, 'company', id);
    return this.organizationService.deleteCompany(id);
  }

  @Patch('branches/:id')
  @RequirePermissions('organization.manage')
  async updateBranch(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateBranchDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.organizationService.assertManagesUnit(user, 'branch', id);
    return this.organizationService.updateBranch(id, dto, user.id);
  }

  @Delete('branches/:id')
  @RequirePermissions('organization.manage')
  async deleteBranch(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.organizationService.assertManagesUnit(user, 'branch', id);
    return this.organizationService.deleteBranch(id);
  }

  @Patch('departments/:id')
  @RequirePermissions('organization.manage')
  async updateDepartment(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateDepartmentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.organizationService.assertManagesUnit(user, 'department', id);
    return this.organizationService.updateDepartment(id, dto, user.id);
  }

  @Delete('departments/:id')
  @RequirePermissions('organization.manage')
  async deleteDepartment(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.organizationService.assertManagesUnit(user, 'department', id);
    return this.organizationService.deleteDepartment(id);
  }

  @Post('departments/:id/employees')
  @RequirePermissions('organization.manage')
  async assignToDepartment(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AssignEmployeeDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.organizationService.assertManagesUnit(user, 'department', id);
    return this.organizationService.assignEmployee(
      { departmentId: id },
      dto.employeeId,
      user.id,
    );
  }

  @Post('teams/:id/employees')
  @RequirePermissions('organization.manage')
  async assignToTeam(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AssignEmployeeDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.organizationService.assertManagesUnit(user, 'team', id);
    return this.organizationService.assignEmployee(
      { teamId: id },
      dto.employeeId,
      user.id,
    );
  }

  @Patch('teams/:id')
  @RequirePermissions('organization.manage')
  async updateTeam(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateTeamDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.organizationService.assertManagesUnit(user, 'team', id);
    return this.organizationService.updateTeam(id, dto, user.id);
  }

  @Delete('teams/:id')
  @RequirePermissions('organization.manage')
  async deleteTeam(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.organizationService.assertManagesUnit(user, 'team', id);
    return this.organizationService.deleteTeam(id, user.id);
  }
}
