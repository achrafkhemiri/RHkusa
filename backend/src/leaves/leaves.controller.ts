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
  CreateLeaveRequestDto,
  CreateLeaveTypeDto,
  ReviewLeaveRequestDto,
  SetLeaveBalanceDto,
  UpdateLeaveTypeDto,
} from './dto/leave.dto';
import { LeavesService } from './leaves.service';

@Controller('leaves')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class LeavesController {
  constructor(private readonly leavesService: LeavesService) {}

  @Get('types')
  @RequirePermissions('leave.read')
  types(@CurrentUser() user: AuthenticatedUser) {
    return this.leavesService.listTypes(
      user.permissions.includes('leave.manage') ||
        user.permissions.includes('leave.configure'),
    );
  }

  @Post('types')
  @RequirePermissions('leave.configure')
  createType(@Body() dto: CreateLeaveTypeDto) {
    return this.leavesService.createType(dto);
  }

  @Patch('types/:id')
  @RequirePermissions('leave.configure')
  updateType(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateLeaveTypeDto,
  ) {
    return this.leavesService.updateType(id, dto);
  }

  @Delete('types/:id')
  @RequirePermissions('leave.configure')
  deleteType(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.leavesService.deleteType(id);
  }

  @Get('employees')
  @RequireAnyPermission('leave.manage', 'leave.configure')
  employees() {
    return this.leavesService.listEmployees();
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
  @RequireAnyPermission('leave.manage', 'leave.configure')
  balances(
    @Query(
      'year',
      new DefaultValuePipe(String(new Date().getFullYear())),
      ParseIntPipe,
    )
    year: number,
  ) {
    return this.leavesService.listBalances(year);
  }

  @Put('balances')
  @RequirePermissions('leave.configure')
  setBalance(@Body() dto: SetLeaveBalanceDto) {
    return this.leavesService.setBalance(dto);
  }

  @Get('requests/mine')
  @RequirePermissions('leave.read')
  myRequests(@CurrentUser() user: AuthenticatedUser) {
    return this.leavesService.myRequests(user.id);
  }

  @Get('requests')
  @RequirePermissions('leave.manage')
  requests() {
    return this.leavesService.listRequests();
  }

  @Post('requests')
  @RequirePermissions('leave.request')
  createRequest(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateLeaveRequestDto,
  ) {
    return this.leavesService.createRequest(user.id, dto);
  }

  @Patch('requests/:id/decision')
  @RequirePermissions('leave.manage')
  decideRequest(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReviewLeaveRequestDto,
  ) {
    return this.leavesService.decideRequest(id, user.id, dto);
  }

  @Patch('requests/:id/cancel')
  @RequirePermissions('leave.request')
  cancelRequest(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.leavesService.cancelRequest(id, user.id);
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
    return this.leavesService.calendar(
      user.id,
      user.permissions.includes('leave.manage'),
      year,
      month,
    );
  }
}
