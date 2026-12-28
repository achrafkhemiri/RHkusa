import {
  Body,
  Controller,
  DefaultValuePipe,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AccessTokenGuard } from '../auth/access-token.guard';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { PermissionsGuard } from '../auth/permissions.guard';
import {
  RequireAnyPermission,
  RequirePermissions,
} from '../auth/require-permissions.decorator';
import {
  CancelLeaveRequestDto,
  CompanyLeaveTypeSettingDto,
  CreateLeaveRequestDto,
  CreateLeaveTypeDto,
  ReviewLeaveRequestDto,
  SetLeaveBalanceDto,
  UpdateLeaveTypeDto,
} from './dto/leave.dto';
import { CONFIG_MANAGE } from '../configuration/configuration.permissions';
import { LeavesService } from './leaves.service';

@Controller('leaves')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class LeavesController {
  constructor(private readonly leavesService: LeavesService) {}

  @Get('types')
  @RequirePermissions('leave.read')
  async types(@CurrentUser() user: AuthenticatedUser) {
    const manager =
      user.permissions.includes('leave.manage') ||
      user.permissions.includes('leave.configure') ||
      user.permissions.includes(CONFIG_MANAGE);
    // Un employé ne voit que les types communs et ceux de son entreprise.
    return this.leavesService.listTypes(
      manager,
      manager ? undefined : await this.leavesService.companyOfUser(user.id),
    );
  }

  @Post('types')
  @RequirePermissions(CONFIG_MANAGE)
  createType(@Body() dto: CreateLeaveTypeDto) {
    return this.leavesService.createType(dto);
  }

  @Patch('types/:id')
  @RequirePermissions(CONFIG_MANAGE)
  updateType(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateLeaveTypeDto,
  ) {
    return this.leavesService.updateType(id, dto);
  }

  /** Personnalisation d'un type commun pour une entreprise. */
  @Put('types/:id/companies/:companyId')
  @RequirePermissions(CONFIG_MANAGE)
  saveCompanySetting(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Body() dto: CompanyLeaveTypeSettingDto,
  ) {
    return this.leavesService.saveCompanySetting(id, companyId, dto);
  }

  @Delete('types/:id/companies/:companyId')
  @RequirePermissions(CONFIG_MANAGE)
  resetCompanySetting(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
  ) {
    return this.leavesService.resetCompanySetting(id, companyId);
  }

  @Delete('types/:id')
  @RequirePermissions(CONFIG_MANAGE)
  deleteType(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.leavesService.deleteType(id);
  }

  @Get('employees')
  @RequireAnyPermission('leave.all.read', 'leave.configure')
  employees(@CurrentUser() user: AuthenticatedUser) {
    return this.leavesService.listEmployees(user);
  }

  @Get('balances/mine')
  @RequirePermissions('leave.read')
  myBalances(
    @CurrentUser() user: AuthenticatedUser,
    @Query(
      'year',
      new DefaultValuePipe(String(new Date().getFullYear())),
      ParseIntPipe,
    )
    year: number,
  ) {
    return this.leavesService.myBalances(user.id, year);
  }

  @Get('balances')
  @RequireAnyPermission('leave.all.read', 'leave.configure')
  balances(
    @CurrentUser() user: AuthenticatedUser,
    @Query(
      'year',
      new DefaultValuePipe(String(new Date().getFullYear())),
      ParseIntPipe,
    )
    year: number,
  ) {
    return this.leavesService.listBalances(year, user);
  }

  @Put('balances')
  @RequirePermissions('leave.configure')
  setBalance(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SetLeaveBalanceDto,
  ) {
    return this.leavesService.setBalance(dto, user);
  }

  @Get('requests/mine')
  @RequirePermissions('leave.read')
  myRequests(@CurrentUser() user: AuthenticatedUser) {
    return this.leavesService.myRequests(user);
  }

  @Get('requests')
  @RequirePermissions('leave.all.read')
  requests(@CurrentUser() user: AuthenticatedUser) {
    return this.leavesService.listRequests(user);
  }

  /** Demandes dont l'étape en cours revient à l'utilisateur (chef d'équipe, manager, RH…). */
  @Get('requests/to-approve')
  @RequirePermissions('leave.read')
  requestsToApprove(@CurrentUser() user: AuthenticatedUser) {
    return this.leavesService.requestsToApprove(user);
  }

  /** Durée estimée (jours travaillés de l'entreprise de l'employé) et présence d'une fiche employé. */
  @Get('requests/estimate')
  @RequirePermissions('leave.request')
  estimateRequest(
    @CurrentUser() user: AuthenticatedUser,
    @Query('startDate') startDate: string,
    @Query('endDate') endDate: string,
    @Query('leaveTypeId') leaveTypeId?: string,
  ) {
    return this.leavesService.estimateRequest(
      user.id,
      startDate,
      endDate,
      leaveTypeId || undefined,
    );
  }

  @Post('requests')
  @RequirePermissions('leave.request')
  createRequest(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateLeaveRequestDto,
  ) {
    return this.leavesService.createRequest(user.id, dto);
  }

  /** Le droit de décider dépend de l'étape en cours (vérifié par le service). */
  @Patch('requests/:id/decision')
  @RequirePermissions('leave.read')
  decideRequest(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReviewLeaveRequestDto,
  ) {
    return this.leavesService.decideRequest(id, user, dto);
  }

  @Patch('requests/:id/cancel')
  @RequirePermissions('leave.request')
  cancelRequest(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CancelLeaveRequestDto,
  ) {
    return this.leavesService.cancelRequest(id, user.id, dto?.reason);
  }

  @Get('calendar')
  @RequirePermissions('leave.read')
  calendar(
    @CurrentUser() user: AuthenticatedUser,
    @Query(
      'year',
      new DefaultValuePipe(String(new Date().getFullYear())),
      ParseIntPipe,
    )
    year: number,
    @Query(
      'month',
      new DefaultValuePipe(String(new Date().getMonth() + 1)),
      ParseIntPipe,
    )
    month: number,
  ) {
    return this.leavesService.calendar(user, year, month);
  }
}
