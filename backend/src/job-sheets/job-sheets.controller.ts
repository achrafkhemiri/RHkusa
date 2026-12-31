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
import { organizationAudiences } from '../organization/audiences';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateJobSheetDto,
  JobSheetCategoryDto,
  UpdateEmployeeJobSheetsDto,
  UpdateJobSheetCategoryDto,
  UpdateJobSheetDto,
} from './dto/job-sheet.dto';
import { JobSheetsService } from './job-sheets.service';

/**
 * Fiches fonctionnelles : gérées par les RH (Configuration › Fiches fonctionnelles),
 * attribuées aux employés, consultées par chacun dans « Fiches fonctionnelles ».
 */
@Controller('job-sheets')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class JobSheetsController {
  constructor(
    private readonly jobSheets: JobSheetsService,
    private readonly prisma: PrismaService,
  ) {}

  /** Mes fiches (lecture seule), avec leur contenu. */
  @Get('mine')
  @RequirePermissions('jobsheet.self')
  mine(@CurrentUser() user: AuthenticatedUser) {
    return this.jobSheets.mySheets(user.id);
  }

  /** Organisation (entreprises > … > employés) de son périmètre, pour affecter une fiche. */
  @Get('audiences')
  @RequirePermissions('jobsheet.manage')
  audiences(@CurrentUser() user: AuthenticatedUser) {
    return organizationAudiences(this.prisma, user, 'jobsheet.manage');
  }

  @Get('categories')
  @RequirePermissions('jobsheet.read')
  listCategories() {
    return this.jobSheets.listCategories();
  }

  @Post('categories')
  @RequirePermissions('jobsheet.manage')
  createCategory(@Body() dto: JobSheetCategoryDto) {
    return this.jobSheets.createCategory(dto);
  }

  @Patch('categories/:id')
  @RequirePermissions('jobsheet.manage')
  updateCategory(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateJobSheetCategoryDto,
  ) {
    return this.jobSheets.updateCategory(id, dto);
  }

  @Delete('categories/:id')
  @RequirePermissions('jobsheet.manage')
  deleteCategory(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.jobSheets.deleteCategory(id);
  }

  /** Fiches d'un employé : en cours et historique. */
  @Get('employee/:employeeId')
  @RequirePermissions('jobsheet.read')
  employeeSheets(
    @CurrentUser() user: AuthenticatedUser,
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
  ) {
    return this.jobSheets.employeeSheets(user, employeeId);
  }

  @Put('employee/:employeeId')
  @RequirePermissions('jobsheet.manage')
  setEmployeeSheets(
    @CurrentUser() user: AuthenticatedUser,
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @Body() dto: UpdateEmployeeJobSheetsDto,
  ) {
    return this.jobSheets.setEmployeeSheets(user, employeeId, dto.sheetIds);
  }

  @Get()
  @RequirePermissions('jobsheet.read')
  listSheets() {
    return this.jobSheets.listSheets();
  }

  @Post()
  @RequirePermissions('jobsheet.manage')
  createSheet(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateJobSheetDto,
  ) {
    return this.jobSheets.createSheet(dto, user);
  }

  @Get(':id')
  @RequirePermissions('jobsheet.read')
  getSheet(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.jobSheets.getSheet(id);
  }

  @Get(':id/assignments')
  @RequirePermissions('jobsheet.read')
  sheetAssignees(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.jobSheets.sheetAssignees(user, id);
  }

  @Patch(':id')
  @RequirePermissions('jobsheet.manage')
  updateSheet(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateJobSheetDto,
  ) {
    return this.jobSheets.updateSheet(id, dto, user);
  }

  @Post(':id/duplicate')
  @RequirePermissions('jobsheet.manage')
  duplicateSheet(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.jobSheets.duplicateSheet(id, user.id);
  }

  @Delete(':id')
  @RequirePermissions('jobsheet.manage')
  deleteSheet(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.jobSheets.deleteSheet(id);
  }
}
