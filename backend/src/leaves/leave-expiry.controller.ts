import {
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AccessTokenGuard } from '../auth/access-token.guard';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { employeeScopeWhere, scopeFor } from '../auth/data-scope';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermissions } from '../auth/require-permissions.decorator';
import { RemindBalanceDto } from './dto/leave.dto';
import { LeaveExpiryService } from './leave-expiry.service';

const thisYear = () => String(new Date().getFullYear());

/** Soldes à échéance : suivi des jours restants et rappels aux employés (RH). */
@Controller('leaves')
@UseGuards(AccessTokenGuard, PermissionsGuard)
export class LeaveExpiryController {
  constructor(private readonly expiry: LeaveExpiryService) {}

  @Get('expiry')
  @RequirePermissions('leave.all.read')
  overview(
    @CurrentUser() user: AuthenticatedUser,
    @Query('year', new DefaultValuePipe(thisYear()), ParseIntPipe) year: number,
  ) {
    return this.expiry.overview(
      year,
      new Date(),
      employeeScopeWhere(scopeFor(user, 'leave.all.read'), user.id),
    );
  }

  @Post('types/:id/expiry-reminders')
  @RequirePermissions('leave.manage')
  remind(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: RemindBalanceDto,
  ) {
    return this.expiry.remindEmployees(
      id,
      dto,
      new Date(),
      employeeScopeWhere(scopeFor(user, 'leave.manage'), user.id),
    );
  }
}
