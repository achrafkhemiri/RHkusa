import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { AccessTokenGuard } from '../auth/access-token.guard';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions } from '../auth/require-permissions.decorator';
import {
  CreatePayrollItemDto,
  CreatePayrollPeriodDto,
  CreateSalarySettingDto,
} from './dto/payroll.dto';
import { PayrollService } from './payroll.service';

@Controller('payroll')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class PayrollController {
  constructor(private readonly payrollService: PayrollService) {}

  @Get('employees')
  @RequirePermissions('payroll.read')
  employees() {
    return this.payrollService.listEmployees();
  }

  @Get('salary-settings')
  @RequirePermissions('payroll.read')
  salarySettings() {
    return this.payrollService.listSalarySettings();
  }

  @Post('salary-settings')
  @RequirePermissions('payroll.manage')
  createSalarySetting(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateSalarySettingDto,
  ) {
    return this.payrollService.createSalarySetting(dto, user.id);
  }

  @Get('periods')
  @RequirePermissions('payroll.read')
  periods() {
    return this.payrollService.listPeriods();
  }

  @Post('periods')
  @RequirePermissions('payroll.manage')
  createPeriod(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreatePayrollPeriodDto,
  ) {
    return this.payrollService.createPeriod(dto, user.id);
  }

  @Get('periods/:periodId')
  @RequirePermissions('payroll.read')
  period(@Param('periodId', new ParseUUIDPipe()) periodId: string) {
    return this.payrollService.getPeriod(periodId);
  }

  @Post('periods/:periodId/calculate')
  @RequirePermissions('payroll.manage')
  calculate(@Param('periodId', new ParseUUIDPipe()) periodId: string) {
    return this.payrollService.calculatePeriod(periodId);
  }

  @Post('periods/:periodId/validate')
  @RequirePermissions('payroll.manage')
  validate(
    @Param('periodId', new ParseUUIDPipe()) periodId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.payrollService.validatePeriod(periodId, user.id);
  }

  @Post('entries/:entryId/items')
  @RequirePermissions('payroll.manage')
  addItem(
    @Param('entryId', new ParseUUIDPipe()) entryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreatePayrollItemDto,
  ) {
    return this.payrollService.addItem(entryId, user.id, dto);
  }

  @Delete('entries/:entryId/items/:itemId')
  @RequirePermissions('payroll.manage')
  deleteItem(
    @Param('entryId', new ParseUUIDPipe()) entryId: string,
    @Param('itemId', new ParseUUIDPipe()) itemId: string,
  ) {
    return this.payrollService.deleteItem(entryId, itemId);
  }

  @Get('entries/:entryId/payslip')
  @RequirePermissions('payroll.read')
  async payslip(
    @Param('entryId', new ParseUUIDPipe()) entryId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const pdf = await this.payrollService.generatePayslip(entryId);
    response.setHeader('Content-Type', 'application/pdf');
    response.setHeader('Content-Length', pdf.buffer.length);
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${pdf.filename}"`,
    );
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(pdf.buffer);
  }
}
