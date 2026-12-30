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
import {
  RequireAnyPermission,
  RequirePermissions,
} from '../auth/require-permissions.decorator';
import {
  CreateResignationDto,
  ResignationNoteDto,
  ReinstateEmployeeDto,
  ResignationRuleDto,
  ReviewResignationDto,
  StartResignationDto,
  UpdateResignationDto,
} from './dto/resignation.dto';
import { ResignationsService } from './resignations.service';

/** Procédures de démission (Gestion des demandes) et leurs règles (Configuration). */
@Controller('resignations')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class ResignationsController {
  constructor(private readonly resignations: ResignationsService) {}

  @Get('rules')
  @RequireAnyPermission('config.manage', 'resignation.read')
  rules() {
    return this.resignations.rules();
  }

  @Put('rules/:contractTypeId')
  @RequirePermissions('config.manage')
  setRule(
    @Param('contractTypeId', new ParseUUIDPipe()) contractTypeId: string,
    @Body() dto: ResignationRuleDto,
  ) {
    return this.resignations.setRule(contractTypeId, dto);
  }

  @Delete('rules/:contractTypeId')
  @RequirePermissions('config.manage')
  resetRule(
    @Param('contractTypeId', new ParseUUIDPipe()) contractTypeId: string,
  ) {
    return this.resignations.resetRule(contractTypeId);
  }

  /** Réintégration d'un employé parti : dernière démission clôturée. */
  @Get('employees/:employeeId/reinstatement')
  @RequirePermissions('employee.manage')
  reinstatement(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.resignations.reinstatement(employeeId, user);
  }

  @Post('employees/:employeeId/reinstate')
  @RequirePermissions('employee.manage')
  reinstate(
    @Param('employeeId', new ParseUUIDPipe()) employeeId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReinstateEmployeeDto,
  ) {
    return this.resignations.reinstate(employeeId, user, dto);
  }

  @Get('preview')
  @RequirePermissions('resignation.request')
  preview(@CurrentUser() user: AuthenticatedUser) {
    return this.resignations.preview(user.id);
  }

  @Get('mine')
  @RequirePermissions('resignation.request')
  mine(@CurrentUser() user: AuthenticatedUser) {
    return this.resignations.mine(user);
  }

  @Get('to-approve')
  @RequirePermissions('resignation.request')
  toApprove(@CurrentUser() user: AuthenticatedUser) {
    return this.resignations.toApprove(user);
  }

  @Get('candidates')
  @RequirePermissions('resignation.manage')
  candidates(@CurrentUser() user: AuthenticatedUser) {
    return this.resignations.candidates(user);
  }

  @Get()
  @RequirePermissions('resignation.read')
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.resignations.list(user);
  }

  @Post()
  @RequirePermissions('resignation.request')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateResignationDto,
  ) {
    return this.resignations.create(user.id, dto);
  }

  @Post('start')
  @RequirePermissions('resignation.manage')
  start(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: StartResignationDto,
  ) {
    return this.resignations.start(user, dto);
  }

  /** Le droit de décider dépend de l'étape du circuit. */
  @Patch(':id/decision')
  @RequirePermissions('resignation.request')
  decide(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReviewResignationDto,
  ) {
    return this.resignations.decide(id, user, dto);
  }

  @Patch(':id')
  @RequirePermissions('resignation.manage')
  update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateResignationDto,
  ) {
    return this.resignations.update(id, user, dto);
  }

  @Patch(':id/close')
  @RequirePermissions('resignation.manage')
  close(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ResignationNoteDto,
  ) {
    return this.resignations.close(id, user, dto);
  }

  @Patch(':id/cancel')
  @RequireAnyPermission('resignation.request', 'resignation.manage')
  cancel(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ResignationNoteDto,
  ) {
    return this.resignations.cancel(id, user, dto);
  }
}
